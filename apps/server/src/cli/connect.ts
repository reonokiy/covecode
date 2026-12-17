import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  AuthRelayReadScope,
  AuthRelayWriteScope,
  type EnvironmentConnectReachability,
  formatConnectReachable,
} from "@t3tools/contracts";
import { RelayOkResponse } from "@t3tools/contracts/relay";
import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";
import { withRelayClientTracing } from "@t3tools/shared/relayTracing";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as References from "effect/References";
import { Command, Flag, GlobalFlag, Prompt } from "effect/cli";
import * as CliError from "effect/cli/CliError";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as BootService from "../cloud/bootService.ts";
import * as CliState from "../cloud/CliState.ts";
import * as CliTokenManager from "../cloud/CliTokenManager.ts";
import * as EnvironmentKeys from "../cloud/environmentKeys.ts";
import * as HostEnrollment from "../cloud/HostEnrollment.ts";
import { formatReachabilityFailure } from "../cloud/ConnectReachability.ts";
import { filterRelayResponse } from "../cloud/relayResponse.ts";
import {
  CLOUD_ENDPOINT_RUNTIME_CONFIG,
  CLOUD_LINK_REVOKED,
  CLOUD_LINKED_USER_ID,
  isAgentActivityPublishingEnabledValue,
  PUBLISH_AGENT_ACTIVITY_SECRET,
  RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
  RELAY_URL_SECRET,
} from "../cloud/config.ts";
import { optionalRelayUrlConfig } from "../cloud/publicConfig.ts";
import * as RelayTracing from "../cloud/relayTracing.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ExternalLauncher from "../process/externalLauncher.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  isProcessAlive,
  readLiveServerRuntimeState,
  readPersistedServerRuntimeState,
  type PersistedServerRuntimeState,
} from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import * as RunningServer from "./runningServer.ts";
import { resolveHostCliHint } from "./invocation.ts";
import * as CliService from "./service.ts";

const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Emit JSON instead of human-readable output."),
  Flag.withDefault(false),
);

export const headlessFlag = Flag.Boolean("headless").pipe(
  Flag.withDescription(
    "Sign in with a URL and code on any device. Automatic without a terminal or over SSH.",
  ),
  Flag.withDefault(false),
);

export const controlPlaneFlag = Flag.String("control-plane").pipe(
  Flag.withDescription(
    "Control panel address for Cove Connect, for example https://cp.example.com (equivalent to COVECODE_RELAY_URL).",
  ),
  Flag.optional,
);

export const parseControlPlaneFlag = Effect.fn("cloud.cli.parse_control_plane_flag")(function* (
  flag: Option.Option<string>,
) {
  if (Option.isNone(flag)) return Option.none<string>();
  const normalized = normalizeSecureRelayUrl(flag.value);
  if (normalized === null) {
    return yield* new CliError.UserError({
      cause: "control-plane",
      userMessage: "Control panel address must be an HTTPS origin (or HTTP on localhost).",
    });
  }
  return Option.some(normalized);
});

const readSecretRelayUrl = (secrets: ServerSecretStore.ServerSecretStore["Service"]) =>
  secrets.get(RELAY_URL_SECRET).pipe(
    Effect.map((bytes) =>
      Option.flatMap(bytes, (value) =>
        Option.fromNullishOr(normalizeSecureRelayUrl(bytesToString(value))),
      ),
    ),
    Effect.orElseSucceed(() => Option.none<string>()),
  );

const readConfiguredControlPlaneUrl = Effect.fn("cloud.cli.read_configured_control_plane")(
  function* () {
    const envRelayUrl = yield* optionalRelayUrlConfig;
    if (Option.isSome(envRelayUrl)) {
      return envRelayUrl;
    }
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const { entries } = yield* CliService.readServiceEnv(baseDir);
    const serviceRelayUrl =
      normalizeSecureRelayUrl(entries.COVECODE_RELAY_URL ?? "") ??
      normalizeSecureRelayUrl(entries.T3CODE_RELAY_URL ?? "");
    if (serviceRelayUrl !== null) {
      return Option.some(serviceRelayUrl);
    }
    const storedCliRelayUrl = yield* CliTokenManager.readStoredCliRelayUrl();
    if (Option.isSome(storedCliRelayUrl)) {
      return storedCliRelayUrl;
    }
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    return yield* readSecretRelayUrl(secrets);
  },
);

export const resolveControlPlaneUrl = Effect.fn("cloud.cli.resolve_control_plane")(
  function* (options: {
    readonly controlPlane: Option.Option<string>;
    readonly interactive: boolean;
  }) {
    const explicit = yield* parseControlPlaneFlag(options.controlPlane);
    if (Option.isSome(explicit)) {
      return explicit;
    }
    const configured = yield* readConfiguredControlPlaneUrl();
    if (Option.isSome(configured)) {
      return configured;
    }
    if (!options.interactive) {
      return yield* new CliError.UserError({
        cause: "control-plane",
        userMessage:
          "Control panel address is required for Cove Connect. Pass --control-plane <url> or set COVECODE_RELAY_URL.",
      });
    }
    const prompted = yield* Prompt.run(
      Prompt.String({
        message: "Control panel address (e.g. https://cp.example.com):",
        validate: (value) => {
          const normalized = normalizeSecureRelayUrl(value);
          return normalized === null
            ? Effect.fail("Enter an HTTPS address, or use HTTP on localhost.")
            : Effect.succeed(normalized);
        },
      }),
    ).pipe(Effect.catchTags({ QuitError: () => Effect.succeed(null) }));
    return Option.fromNullishOr(prompted);
  },
);

export const rejectControlPlaneSwitchIfLinked = Effect.fn("cloud.cli.reject_control_plane_switch")(
  function* (targetRelayUrl: string, baseDir: Option.Option<string>) {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const [linkedUserId, revoked, linkedRelayUrl] = yield* Effect.all([
      secrets.get(CLOUD_LINKED_USER_ID),
      secrets.get(CLOUD_LINK_REVOKED),
      readSecretRelayUrl(secrets),
    ]);
    if (
      Option.isSome(linkedUserId) &&
      Option.isNone(revoked) &&
      Option.isSome(linkedRelayUrl) &&
      linkedRelayUrl.value !== targetRelayUrl
    ) {
      const logoutCommand = yield* resolveHostCliHint("connect logout", baseDir);
      return yield* new CliError.UserError({
        cause: "control-plane",
        userMessage: `This machine is already linked to ${linkedRelayUrl.value}. Run \`${logoutCommand}\` first to switch control panels.`,
      });
    }
  },
);

/**
 * Inside an SSH session there is no local browser to complete the loopback
 * OAuth callback, so the device authorization grant is the only flow that
 * can work.
 */
const headlessSessionConfig = Config.all({
  sshConnection: Config.String("SSH_CONNECTION").pipe(Config.option),
  sshTty: Config.String("SSH_TTY").pipe(Config.option),
}).pipe(
  Config.map(({ sshConnection, sshTty }) => Option.isSome(sshConnection) || Option.isSome(sshTty)),
);

const showDeviceAuthorizationPrompt = (prompt: CliTokenManager.DeviceAuthorizationPrompt) =>
  Console.log(formatDeviceAuthorizationPrompt(prompt));

function formatDeviceAuthorizationPrompt(
  prompt: CliTokenManager.DeviceAuthorizationPrompt,
): string {
  const minutes = Math.max(1, Math.round(Duration.toMinutes(prompt.expiresIn)));
  return [
    "Sign in to Cove Connect. Open on any device:",
    `  ${prompt.verificationUriComplete ?? prompt.verificationUri}`,
    `Code: ${prompt.userCode}`,
    `Waiting for approval. Expires in ${minutes} min. Ctrl+C cancels.`,
  ].join("\n");
}

const authorizeCli = Effect.fn("cloud.cli.authorize")(function* (options: {
  readonly headless: boolean;
  readonly relayUrl: string;
}) {
  const tokens = yield* CliTokenManager.CloudCliTokenManager;
  const authOptions: CliTokenManager.CloudCliAuthOptions = { relayUrl: options.relayUrl };
  // Without a terminal, no key press can open a browser, so sign in with a code.
  const useOutOfBandOAuth =
    options.headless ||
    (yield* headlessSessionConfig) ||
    !(process.stdin.isTTY && process.stdout.isTTY);
  if (!useOutOfBandOAuth) {
    const authorization = yield* tokens.get(authOptions);
    if (authorization._tag === "Authorized") {
      return authorization.token.identity ?? null;
    }
  }
  const existing = yield* tokens.getExisting(authOptions).pipe(
    Effect.catchTags({
      CloudCliCredentialRefreshError: () =>
        Console.log("Cove Connect sign-in expired. Sign in again.").pipe(Effect.as(Option.none())),
    }),
  );
  if (Option.isSome(existing)) {
    return existing.value.identity ?? null;
  }
  const { token, identity } = yield* CliTokenManager.deviceAuthorizationLogin(
    showDeviceAuthorizationPrompt,
    authOptions,
  ).pipe(
    Effect.mapError((cause) =>
      CliTokenManager.isCloudCliTokenManagerError(cause)
        ? cause
        : new CliTokenManager.CloudCliAuthorizationError({ cause }),
    ),
  );
  yield* tokens.store(token);
  return identity;
});

function bytesToString(value: Uint8Array): string {
  return new TextDecoder().decode(value);
}

function stringToBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

interface CloudCliStatus {
  readonly desired: boolean;
  readonly authenticated: boolean;
  readonly linked: boolean;
  readonly revoked: boolean;
  readonly cloudUserId: string | null;
  readonly relayUrl: string | null;
  readonly publishAgentActivity: boolean;
  readonly linkMode: CliState.CliDesiredLinkMode;
  /** `null` when no server answered the live check, or none ran because no tunnel is wanted. */
  readonly reachability: EnvironmentConnectReachability | null;
}

function formatCloudStatus(
  status: CloudCliStatus,
  commands: {
    readonly link: string;
    readonly serviceStatus: string;
    readonly serviceRestart: string;
    readonly connectStatus: string;
  },
  options?: {
    readonly json?: boolean;
    readonly blockingAlert?: string;
    readonly serviceServesThisHome?: boolean;
  },
): string {
  if (options?.json) {
    return JSON.stringify(status, null, 2);
  }

  const provisioned = status.revoked
    ? "removed from Cove Connect"
    : status.linked
      ? "provisioned"
      : status.desired && status.authenticated
        ? "pending server startup"
        : "not provisioned";
  const publishOnly = status.desired && status.linkMode === "publish_only";
  const blockedByForeground =
    options?.blockingAlert !== undefined &&
    status.desired &&
    !publishOnly &&
    !status.linked &&
    !status.revoked;
  // An app-made link needs no CLI credential once provisioned.
  const nextStep =
    (status.desired && status.linked && !status.revoked) || blockedByForeground
      ? undefined
      : !status.authenticated
        ? `Run \`${commands.link}\` to authorize and enable Cove Connect.`
        : status.revoked
          ? `Run \`${commands.link}\` to link this environment again.`
          : !status.desired
            ? `Run \`${commands.link}\` to enable Cove Connect.`
            : publishOnly
              ? "Start Cove to provision the environment link."
              : status.reachability?.status === "unreachable" &&
                  status.reachability.cause === "not_linked"
                ? options?.serviceServesThisHome
                  ? `If Cove Code just started, wait a few seconds and run \`${commands.connectStatus}\`. Otherwise restart it with \`${commands.serviceRestart}\` to apply the link.`
                  : `If Cove Code just started, wait a few seconds and run \`${commands.connectStatus}\`. Otherwise stop and start the server again to apply the link.`
                : "Start Cove to provision the environment link and launch its managed tunnel.";

  return [
    "Cove Connect",
    `  Exposure: ${publishOnly ? "publish-only" : status.desired ? "enabled" : "disabled"}`,
    `  Authorization: ${status.authenticated ? "stored credential" : "missing"}`,
    `  Environment link: ${provisioned}`,
    `  Relay: ${status.relayUrl ?? "not provisioned"}`,
    `  Publish agent activity: ${status.publishAgentActivity ? "enabled" : "disabled"}`,
    ...(!status.desired
      ? []
      : publishOnly
        ? [
            "",
            "This link only publishes agent activity. Remote access through Cove Connect is off, so other devices need their own route to this machine, such as LAN or Tailscale.",
          ]
        : blockedByForeground
          ? ["", options.blockingAlert]
          : status.reachability === null
            ? [
                "",
                `No running server answered, so reachability was not checked. Check the background service with \`${commands.serviceStatus}\`.`,
              ]
            : status.reachability.status === "reachable"
              ? [
                  "",
                  `✓ Other devices can reach this machine · ${formatConnectReachable(status.reachability)}`,
                ]
              : ["", formatReachabilityFailure(status.reachability)]),
    ...(nextStep ? ["", `Next: ${nextStep}`] : []),
  ].join("\n");
}

const CLOUD_CLI_LIVE_SERVER_TIMEOUT = Duration.seconds(5);

type LiveCloudActionResult =
  | { readonly status: "not-running" }
  | { readonly status: "server-gone" }
  | { readonly status: "succeeded" }
  | { readonly status: "failed"; readonly cause: Cause.Cause<unknown> };

const runLiveCloudUnlink = Effect.fn("cloud.cli.run_live_unlink")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const runtimeState = yield* readPersistedServerRuntimeState(config.serverRuntimeStatePath);
  if (Option.isNone(runtimeState)) {
    return { status: "not-running" } satisfies LiveCloudActionResult;
  }
  // A killed server leaves its record behind, and another process may own its port by now.
  if (!isProcessAlive(runtimeState.value.pid)) {
    return { status: "server-gone" } satisfies LiveCloudActionResult;
  }

  const result = yield* Effect.exit(
    RunningServer.serverClient(runtimeState.value.origin, [AuthRelayWriteScope]).pipe(
      Effect.flatMap((client) => client.connect.unlink({ headers: {} })),
      Effect.timeout(CLOUD_CLI_LIVE_SERVER_TIMEOUT),
      Effect.scoped,
    ),
  );
  return Exit.isSuccess(result)
    ? ({ status: "succeeded" } satisfies LiveCloudActionResult)
    : ({ status: "failed", cause: result.cause } satisfies LiveCloudActionResult);
});

// One check probes the endpoint, the tunnel edge, and Tailscale, each with its own timeout.
const CLOUD_CLI_REACHABILITY_TIMEOUT = Duration.seconds(30);
const CLOUD_CLI_REACHABILITY_WAIT = Duration.seconds(60);
const CLOUD_CLI_REACHABILITY_RETRY = Duration.seconds(5);

/** Asks the running server to check Cove Connect now. `null` when no server answers. */
const checkLiveReachability = Effect.fn("cloud.cli.check_live_reachability")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const runtimeState = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
  if (Option.isNone(runtimeState)) return null;
  return yield* RunningServer.serverClient(runtimeState.value.origin, [AuthRelayReadScope]).pipe(
    Effect.flatMap((client) => client.connect.checkReachability({ headers: {} })),
    Effect.timeout(CLOUD_CLI_REACHABILITY_TIMEOUT),
    Effect.scoped,
    Effect.orElseSucceed(() => null),
  );
});

function formatAlertBox(text: string): string {
  const lines = text.split("\n");
  const width = Math.max(...lines.map((line) => line.length));
  const color = process.stdout.isTTY === true && !process.env.NO_COLOR;
  const red = (line: string) => (color ? `\x1b[1;31m${line}\x1b[0m` : line);
  return [
    `┌${"─".repeat(width + 2)}┐`,
    ...lines.map((line) => `│ ${line.padEnd(width)} │`),
    `└${"─".repeat(width + 2)}┘`,
  ]
    .map(red)
    .join("\n");
}

const formatBlockingForegroundServerAlert = Effect.fn(
  "cloud.cli.format_blocking_foreground_server_alert",
)(function* (server: PersistedServerRuntimeState, baseDir: Option.Option<string>) {
  const platform = yield* HostProcess.Platform;
  const [restartCommand, statusCommand] = yield* Effect.all([
    resolveHostCliHint("service restart", baseDir),
    resolveHostCliHint("connect status", baseDir),
  ]);
  const stopHint = CliService.formatStopForegroundServerHint(server.pid, platform);
  return [
    "✕ Cove Connect is waiting for another Cove Code server to stop",
    `  Another server started outside the background service owns this Cove home: ${CliService.formatForegroundServer(server)}.`,
    "  The background service stays idle until that server stops, so it has not set up Cove Connect yet.",
    `  Fix: ${stopHint}, then run \`${restartCommand}\` and \`${statusCommand}\`.`,
  ].join("\n");
});

export const reportBlockingForegroundServer = Effect.fn(
  "cloud.cli.report_blocking_foreground_server",
)(function* (server: PersistedServerRuntimeState, baseDir: Option.Option<string>) {
  const alert = yield* formatBlockingForegroundServerAlert(server, baseDir);
  yield* Console.error(formatAlertBox(alert));
  yield* Effect.sync(() => {
    process.exitCode = 1;
  });
});

/**
 * Waits for the server that `cove connect` just started to prove other devices
 * can reach it, so a broken tunnel fails setup instead of looking green.
 */
export const waitForReachability = Effect.fn("cloud.cli.wait_for_reachability")(
  function* (options?: {
    readonly baseDir?: Option.Option<string>;
    readonly serviceInstalled?: boolean;
  }) {
    const baseDir = options?.baseDir ?? Option.none<string>();
    const serviceInstalled = options?.serviceInstalled === true;
    const config = yield* ServerConfig.ServerConfig;
    const readBlocker = () =>
      serviceInstalled
        ? CliService.findForegroundServer({
            serverRuntimeStatePath: config.serverRuntimeStatePath,
            serviceInstalled: true,
          })
        : Effect.undefined;
    const initialBlocker = yield* readBlocker();
    if (initialBlocker !== undefined) {
      yield* reportBlockingForegroundServer(initialBlocker, baseDir);
      return;
    }
    yield* Console.log("Checking Cove Connect...");
    const deadline =
      (yield* Clock.currentTimeMillis) + Duration.toMillis(CLOUD_CLI_REACHABILITY_WAIT);
    let last: EnvironmentConnectReachability | null = null;
    while (true) {
      const blocker = yield* readBlocker();
      if (blocker !== undefined) {
        yield* reportBlockingForegroundServer(blocker, baseDir);
        return;
      }
      last = (yield* checkLiveReachability()) ?? last;
      if (last?.status === "reachable") {
        yield* Console.log("✓ Cove Connect is reachable.");
        return;
      }
      if ((yield* Clock.currentTimeMillis) >= deadline) break;
      yield* Effect.sleep(CLOUD_CLI_REACHABILITY_RETRY);
    }
    yield* Console.error(
      formatAlertBox(
        last === null
          ? "✕ Could not check Cove Connect\n  The Cove server on this machine did not answer.\n  Fix: run `cove service status`, then `cove connect status`."
          : formatReachabilityFailure(last),
      ),
    );
    yield* Effect.sync(() => {
      process.exitCode = 1;
    });
  },
);

type RelayUnlinkResult =
  | { readonly status: "not-authenticated" }
  | { readonly status: "revoked" }
  | { readonly status: "not-linked" };

type CloudDisconnectOperation = "live-server-unlink" | "relay-environment-unlink";

const logCloudDisconnectFailure = (
  operation: CloudDisconnectOperation,
  clearAuthorization: boolean,
  cause: Cause.Cause<unknown>,
) =>
  Effect.logWarning("Cove Connect disconnect operation failed.").pipe(
    Effect.annotateLogs({
      operation,
      clearAuthorization,
      cause: Cause.pretty(cause),
    }),
  );

const unlinkRelayEnvironment = Effect.fn("cloud.cli.unlink_relay_environment")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const installedRelayUrl = yield* readSecretRelayUrl(secrets);
  const tokens = yield* CliTokenManager.CloudCliTokenManager;
  const token = yield* tokens.getExisting(
    Option.isSome(installedRelayUrl) ? { relayUrl: installedRelayUrl.value } : undefined,
  );
  if (Option.isNone(token)) {
    return { status: "not-authenticated" } satisfies RelayUnlinkResult;
  }

  const tokenRelayUrl =
    normalizeSecureRelayUrl(token.value.relayUrl ?? "") ??
    Option.getOrNull(yield* optionalRelayUrlConfig.pipe(Effect.orElseSucceed(() => Option.none())));
  const relayUrl = Option.getOrNull(installedRelayUrl) ?? tokenRelayUrl;
  if (relayUrl === null || (tokenRelayUrl !== null && tokenRelayUrl !== relayUrl)) {
    return { status: "not-authenticated" } satisfies RelayUnlinkResult;
  }

  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const environmentId = yield* environment.getEnvironmentId;
  const httpClient = yield* HttpClient.HttpClient;
  const response = yield* HttpClientRequest.delete(
    `${relayUrl}/v1/client/environment-links/${encodeURIComponent(environmentId)}`,
  ).pipe(
    HttpClientRequest.bearerToken(CliTokenManager.relayBearerToken(token.value)),
    httpClient.execute,
    Effect.flatMap(filterRelayResponse),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(RelayOkResponse)),
    withRelayClientTracing,
  );
  return response.ok
    ? ({ status: "revoked" } satisfies RelayUnlinkResult)
    : ({ status: "not-linked" } satisfies RelayUnlinkResult);
});

/**
 * Prints the local disconnect outcome, then whether the relay record was revoked.
 * A missing CLI login or a failed relay DELETE leaves that record registered, so
 * those outcomes warn to deregister it from the Cove Connect account page.
 */
const reportCloudDisconnectResults = Effect.fn("cloud.cli.report_disconnect_results")(
  function* (input: {
    readonly clearAuthorization: boolean;
    readonly liveResult: LiveCloudActionResult;
    readonly relayResult: Exit.Exit<RelayUnlinkResult, unknown>;
  }) {
    if (input.liveResult.status === "failed") {
      yield* logCloudDisconnectFailure(
        "live-server-unlink",
        input.clearAuthorization,
        input.liveResult.cause,
      );
      yield* Console.warn(
        "Cove Connect is disabled, but the running server could not stop its tunnel.\nRestart that server to stop the connector.",
      );
    } else {
      yield* Console.log("Cove Connect is disabled locally.");
    }

    if (Exit.isFailure(input.relayResult)) {
      yield* logCloudDisconnectFailure(
        "relay-environment-unlink",
        input.clearAuthorization,
        input.relayResult.cause,
      );
      yield* Console.warn(
        input.clearAuthorization
          ? "Could not revoke the relay-side environment record before signing out.\nThe stored CLI authorization was still removed locally."
          : "Could not revoke the relay-side environment record yet.\nRun `cove connect unlink` again when the relay is reachable, or deregister it from the Cove Connect page of your T3 account.",
      );
    } else if (input.relayResult.value.status === "not-authenticated") {
      yield* Console.warn(
        "The relay-side environment record was not revoked.\nDeregister it from the Cove Connect page of your T3 account, or run `cove connect login` and retry.",
      );
    } else if (input.relayResult.value.status === "revoked") {
      yield* Console.log("Revoked the relay-side environment record.");
    }
  },
);

export const disconnectCloud = Effect.fn("cloud.cli.disconnect")(function* (options: {
  readonly clearAuthorization: boolean;
}) {
  yield* CliState.setCliDesiredCloudLink(false);
  // Drop any open host request first, under its lock, so the server cannot
  // activate it after the live unlink below.
  const hostRequest = yield* HostEnrollment.withHostRequestLock(
    HostEnrollment.removeLocalHostRequestUnlocked(),
  );
  if (hostRequest !== null && HostEnrollment.isActiveHostRequestStatus(hostRequest.status)) {
    yield* HostEnrollment.cancelHostRequest(hostRequest).pipe(
      Effect.provide(EnvironmentKeys.layer),
      Effect.timeout("5 seconds"),
      Effect.ignore,
    );
  }
  const liveResult = yield* runLiveCloudUnlink();
  const relayResult = yield* Effect.exit(unlinkRelayEnvironment());
  yield* CliState.clearPersistedCloudLink;

  if (options.clearAuthorization) {
    const tokens = yield* CliTokenManager.CloudCliTokenManager;
    yield* tokens.clear;
  }

  yield* reportCloudDisconnectResults({
    clearAuthorization: options.clearAuthorization,
    liveResult,
    relayResult,
  });

  if (options.clearAuthorization) {
    yield* Console.log(
      "Signed out of Cove Connect locally.\nThe background service is managed separately with `cove service`.",
    );
  }
  return liveResult;
});

export const runCloudCommand = Effect.fn("cloud.cli.run_cloud_command")(function* <A, E>(
  flags: { readonly baseDir: Option.Option<string> },
  run: Effect.Effect<
    A,
    E,
    | ServerSecretStore.ServerSecretStore
    | CliTokenManager.CloudCliTokenManager
    | EnvironmentAuth.EnvironmentAuth
    | BootService.BootService
    | SecureRandom.SecureRandom
    | Signature.Signature
    | FileSystem.FileSystem
    | Path.Path
    | HttpClient.HttpClient
    | Prompt.Environment
    | ServerConfig.ServerConfig
    | ServerEnvironment.ServerEnvironmentIdentity
    | ManagedPolicy.ManagedPolicy
    | ProcessRunner.ProcessRunner
  >,
  options?: {
    readonly quietLogs?: boolean;
  },
) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig(flags, logLevel, options);
  const minimumLogLevel = options?.quietLogs ? "Error" : config.logLevel;
  const layerRuntime = Layer.mergeAll(
    ServerSecretStore.layer,
    CliTokenManager.layer.pipe(
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(ExternalLauncher.layer),
    ),
    EnvironmentAuth.layerRuntime,
    CliService.layer(config),
    ProcessRunner.layer,
    RelayTracing.layerHeadlessRelayClient.pipe(Layer.provide(ManagedPolicy.layer)),
  ).pipe(
    Layer.provideMerge(ServerConfig.layer(config)),
    Layer.provide(Layer.succeed(References.MinimumLogLevel, minimumLogLevel)),
  );
  return yield* run.pipe(Effect.provide(layerRuntime));
});

/** Status, unlink, and logout stay available so a machine can leave Connect the policy turned off. */
export const requireConnectAllowed = Effect.gen(function* () {
  const policy = yield* ManagedPolicy.ManagedPolicy;
  if (!ManagedLimits.allowsConnect(policy)) {
    return yield* ManagedLimits.refuseConnect(policy);
  }
});

const connectedAs = (identity: string | null): string => (identity ? ` as ${identity}` : "");

const linkEnvironmentForConnect = Effect.fn("cloud.cli.link_environment")(function* (options: {
  readonly headless: boolean;
  readonly relayUrl: string;
  readonly publishOnly?: boolean;
}) {
  const publishOnly = options.publishOnly ?? false;
  const identity = yield* authorizeCli({ headless: options.headless, relayUrl: options.relayUrl });
  yield* CliState.setCliDesiredCloudLink(true, publishOnly ? "publish_only" : "managed");
  if (yield* CliState.dropRevokedCloudLink) {
    yield* Console.log("Replacing the link Cove Connect revoked.");
  }
  if (publishOnly) {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    yield* secrets.set(PUBLISH_AGENT_ACTIVITY_SECRET, stringToBytes("true"));
  }
  return { identity, relayUrl: options.relayUrl } as const;
});
export { linkEnvironmentForConnect };

const connectLoginCommand = Command.make("login", {
  ...projectLocationFlags,
  headless: headlessFlag,
  controlPlane: controlPlaneFlag,
}).pipe(
  Command.withDescription("Authorize the Cove Connect CLI without enabling remote access."),
  Command.withHandler((flags) =>
    runCloudCommand(
      flags,
      Effect.gen(function* () {
        yield* requireConnectAllowed;
        yield* Console.log("Cove Connect\n");
        const relayUrl = yield* resolveControlPlaneUrl({
          controlPlane: flags.controlPlane,
          interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
        });
        if (Option.isNone(relayUrl)) {
          yield* Console.log("Nothing changed.");
          return;
        }
        yield* rejectControlPlaneSwitchIfLinked(relayUrl.value, flags.baseDir);
        const identity = yield* authorizeCli({
          headless: flags.headless,
          relayUrl: relayUrl.value,
        });
        yield* Console.log(`✓ Signed in${connectedAs(identity)}`);
      }),
    ),
  ),
);

const connectLinkCommand = Command.make("link", {
  ...projectLocationFlags,
  headless: headlessFlag,
  controlPlane: controlPlaneFlag,
  publishOnly: Flag.Boolean("publish-only").pipe(
    Flag.withDescription(
      "Link to publish agent activity only, with no managed tunnel. Reach this environment out of band (e.g. Tailscale).",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Authorize this environment for Cove Connect on next start."),
  Command.withHandler((flags) =>
    runCloudCommand(
      flags,
      Effect.gen(function* () {
        yield* requireConnectAllowed;
        yield* Console.log("Cove Connect\n");
        const relayUrl = yield* resolveControlPlaneUrl({
          controlPlane: flags.controlPlane,
          interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
        });
        if (Option.isNone(relayUrl)) {
          yield* Console.log("Nothing changed.");
          return;
        }
        yield* rejectControlPlaneSwitchIfLinked(relayUrl.value, flags.baseDir);
        const linked = yield* linkEnvironmentForConnect({
          headless: flags.headless,
          publishOnly: flags.publishOnly,
          relayUrl: relayUrl.value,
        });
        if (linked) {
          const config = yield* ServerConfig.ServerConfig;
          const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
          const purpose = flags.publishOnly
            ? "publish agent activity (no managed tunnel)"
            : "make this machine reachable";
          const next = Option.isSome(running)
            ? `A Cove Code server is already running. Restart it to ${purpose}: run \`${yield* resolveHostCliHint("service restart", flags.baseDir)}\` for the background service, or stop the server and start it again.`
            : flags.publishOnly
              ? `Start Cove to ${purpose}.`
              : `Start the server with \`${yield* resolveHostCliHint("serve", flags.baseDir)}\` to ${purpose}.`;
          yield* Console.log(`✓ Authorized${connectedAs(linked.identity)}\n\nNext\n  ${next}`);
        }
      }),
    ),
  ),
);

const connectStatusCommand = Command.make("status", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Show Cove Connect setup and check that other devices can reach this machine.",
  ),
  Command.withHandler((flags) =>
    runCloudCommand(
      flags,
      Effect.gen(function* () {
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const tokens = yield* CliTokenManager.CloudCliTokenManager;
        const config = yield* ServerConfig.ServerConfig;
        const bootService = yield* BootService.BootService;
        const [
          cliDesired,
          managedTunnel,
          cliAuthenticated,
          relayCredential,
          cloudUserId,
          relayUrl,
          storedCliRelayUrl,
          publishAgentActivity,
          revoked,
          linkMode,
          serviceStatus,
        ] = yield* Effect.all(
          [
            CliState.readCliDesiredCloudLink,
            secrets.get(CLOUD_ENDPOINT_RUNTIME_CONFIG),
            tokens.hasCredential,
            secrets.get(RELAY_ENVIRONMENT_CREDENTIAL_SECRET),
            secrets.get(CLOUD_LINKED_USER_ID),
            secrets.get(RELAY_URL_SECRET),
            CliTokenManager.readStoredCliRelayUrl(),
            secrets.get(PUBLISH_AGENT_ACTIVITY_SECRET),
            secrets.get(CLOUD_LINK_REVOKED),
            CliState.readCliDesiredLinkMode,
            bootService.status.pipe(Effect.orElseSucceed(() => undefined)),
          ],
          { concurrency: "unbounded" },
        );
        // A link made in the desktop, web, or mobile app saves the tunnel config but no CLI marker.
        const desired = cliDesired || Option.isSome(managedTunnel);
        // Such a link authorizes the environment with its relay credential, not a CLI sign-in.
        const authenticated = cliAuthenticated || Option.isSome(relayCredential);
        // A publish-only link has no tunnel for other devices to reach.
        const serviceServesThisHome =
          serviceStatus?.installed === true && serviceStatus.otherBaseDir === undefined;
        const foregroundServer = serviceServesThisHome
          ? yield* CliService.findForegroundServer({
              serverRuntimeStatePath: config.serverRuntimeStatePath,
              serviceInstalled: true,
            })
          : undefined;
        const reachability =
          desired && linkMode === "managed" ? yield* checkLiveReachability() : null;
        const status: CloudCliStatus = {
          desired,
          authenticated,
          linked: Option.isSome(cloudUserId),
          revoked: Option.isSome(cloudUserId) && Option.isSome(revoked),
          cloudUserId: Option.isSome(cloudUserId) ? bytesToString(cloudUserId.value) : null,
          relayUrl: Option.isSome(relayUrl)
            ? bytesToString(relayUrl.value)
            : Option.getOrNull(storedCliRelayUrl),
          publishAgentActivity: isAgentActivityPublishingEnabledValue(
            Option.isSome(publishAgentActivity) ? bytesToString(publishAgentActivity.value) : null,
          ),
          linkMode,
          reachability,
        };
        const blockingAlert =
          !flags.json &&
          foregroundServer !== undefined &&
          status.desired &&
          status.linkMode !== "publish_only" &&
          !status.linked &&
          !status.revoked
            ? yield* formatBlockingForegroundServerAlert(foregroundServer, flags.baseDir)
            : undefined;
        const commands = {
          link: yield* resolveHostCliHint("connect link", flags.baseDir),
          serviceStatus: yield* resolveHostCliHint("service status", flags.baseDir),
          serviceRestart: yield* resolveHostCliHint("service restart", flags.baseDir),
          connectStatus: yield* resolveHostCliHint("connect status", flags.baseDir),
        };
        yield* Console.log(
          formatCloudStatus(status, commands, {
            json: flags.json,
            ...(blockingAlert === undefined ? {} : { blockingAlert }),
            serviceServesThisHome,
          }),
        );
      }),
      {
        quietLogs: flags.json,
      },
    ),
  ),
);

const connectPublishCommand = Command.make("publish", {
  ...projectLocationFlags,
  disable: Flag.Boolean("disable").pipe(
    Flag.withDescription("Stop publishing agent activity to your mobile clients."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Toggle publishing agent activity (push notifications and Live Activities) to your mobile clients.",
  ),
  Command.withHandler((flags) =>
    runCloudCommand(
      flags,
      Effect.gen(function* () {
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const tokens = yield* CliTokenManager.CloudCliTokenManager;
        const enabled = !flags.disable;
        if (enabled) yield* requireConnectAllowed;
        yield* secrets.set(
          PUBLISH_AGENT_ACTIVITY_SECRET,
          stringToBytes(enabled ? "true" : "false"),
        );
        if (!enabled) {
          // Cancel unprovisioned publish-only links too, or the next start will recreate them.
          // Managed links also serve the tunnel and must survive.
          const linkedNow = Option.isSome(yield* secrets.get(CLOUD_LINKED_USER_ID));
          if (!linkedNow && (yield* CliState.readCliDesiredLinkMode) === "publish_only") {
            yield* CliState.setCliDesiredCloudLink(false);
            yield* Console.log("Cancelled the pending publish-only Cove Connect link.");
          }
          yield* Console.log("Publishing agent activity disabled.");
          return;
        }

        yield* Console.log("Publishing agent activity enabled.");
        const linked = Option.isSome(yield* secrets.get(CLOUD_LINKED_USER_ID));
        if (linked) {
          return;
        }

        if (!(yield* tokens.hasCredential)) {
          const loginCommand = yield* resolveHostCliHint("connect login", flags.baseDir);
          yield* Console.log(
            `Run \`${loginCommand}\` first so this environment can be authorized to publish.`,
          );
          return;
        }
        // A desired managed link already covers publishing and must not be downgraded.
        if (yield* CliState.readCliDesiredCloudLink) {
          yield* Console.log(
            "A Cove Connect link is already pending. Start Cove to finish provisioning it; publishing starts once it links.",
          );
          return;
        }
        yield* CliState.setCliDesiredCloudLink(true, "publish_only");
        yield* Console.log(
          "Restart Cove to finish authorizing this environment to publish (no managed tunnel is created).",
        );
      }),
    ),
  ),
);

const connectPeerIdCommand = Command.make("peer-id", { ...projectLocationFlags }).pipe(
  Command.withDescription("Show this environment's libp2p identity for device pairing."),
  Command.withHandler(
    Effect.fn("cloud.cli.peerId")(function* (flags) {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: true,
      });
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { ENVIRONMENT_PEER_KEY_FILE, environmentPeerIdFromKey } = yield* Effect.promise(
        () => import("@covecode/libp2p-tunnel"),
      );
      const key = yield* fs.readFile(path.join(config.stateDir, ENVIRONMENT_PEER_KEY_FILE));
      yield* Console.log(environmentPeerIdFromKey(key));
    }),
  ),
);

const connectUnlinkCommand = Command.make("unlink", {
  ...projectLocationFlags,
}).pipe(
  Command.withDescription("Disable Cove Connect while retaining the stored authorization."),
  Command.withHandler((flags) =>
    runCloudCommand(flags, disconnectCloud({ clearAuthorization: false })),
  ),
);

const connectLogoutCommand = Command.make("logout", {
  ...projectLocationFlags,
}).pipe(
  Command.withDescription("Disable Cove Connect and clear the stored CLI authorization."),
  Command.withHandler((flags) =>
    runCloudCommand(flags, disconnectCloud({ clearAuthorization: true })),
  ),
);

// `cove connect` itself is `cove up --connect`, in up.ts.
export const connectSubcommands = [
  connectLoginCommand,
  connectPeerIdCommand,
  connectLinkCommand,
  connectPublishCommand,
  connectStatusCommand,
  connectUnlinkCommand,
  connectLogoutCommand,
] as const;
