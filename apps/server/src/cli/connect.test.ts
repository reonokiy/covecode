// @effect-diagnostics nodeBuiltinImport:off - CLI integration exercises the Node HTTP boundary.
import * as NodeHttp from "node:http";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import { afterEach, vi } from "vite-plus/test";

import { makeCli } from "../binCli.ts";
import * as BootService from "../cloud/bootService.ts";
import { CLOUD_CLI_DESIRED_LINK_SECRET } from "../cloud/CliState.ts";
import {
  CLOUD_ENDPOINT_RUNTIME_CONFIG,
  CLOUD_LINKED_USER_ID,
  RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
  RELAY_URL_SECRET,
} from "../cloud/config.ts";
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "../serverRuntimeState.ts";
import { runCloudCommand, waitForReachability } from "./connect.ts";
import { resolveHostCliCommand } from "./invocation.ts";

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer))(
  "t3 connect next steps",
  (it) => {
    it.effect.each([
      { subcommand: "status", hint: "connect link" },
      { subcommand: "publish", hint: "connect login" },
    ])("t3 connect $subcommand names `t3 $hint` with --base-dir", ({ subcommand, hint }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-connect-hint-test-" });

        yield* Command.runWith(makeCli(), { version: "0.0.0" })([
          "connect",
          subcommand,
          "--base-dir",
          baseDir,
        ]);

        const { command } = yield* resolveHostCliCommand(hint, ["--base-dir", baseDir]);
        assert.include((yield* TestConsole.logLines).join("\n"), `\`${command}\``);
      }).pipe(
        Effect.scoped,
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      ),
    );
  },
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer))(
  "t3 connect unlink and status",
  (it) => {
    const runConnect = (
      recordedPid: number,
      options?: {
        readonly portFreed?: boolean;
        readonly command?: "unlink" | "status";
        readonly linkMode?: "managed" | "publish_only";
        /** Linked from desktop, web, or mobile: no CLI-desired link is stored. */
        readonly linkedByApp?: boolean;
      },
    ) =>
      Effect.gen(function* () {
        const requests: Array<string> = [];
        const warnings: Array<string> = [];
        const server = yield* Effect.acquireRelease(
          Effect.callback<NodeHttp.Server>((resume) => {
            const listening = NodeHttp.createServer((request, response) => {
              requests.push(`${request.method} ${request.url}`);
              response.writeHead(200, { "content-type": "application/json" });
              response.end(JSON.stringify({ ok: true, endpointRuntimeStatus: null }));
            });
            listening.listen(0, "127.0.0.1", () => resume(Effect.succeed(listening)));
          }),
          (listening) => Effect.sync(() => listening.close()),
        );
        const address = server.address();
        if (address === null || typeof address === "string") {
          return yield* Effect.die(new Error("Expected a TCP address"));
        }
        if (options?.portFreed) {
          yield* Effect.callback<void>((resume) => {
            server.close(() => resume(Effect.void));
          });
        }

        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-connect-unlink-test-" });
        const state = yield* makePersistedServerRuntimeState({
          config: { host: "127.0.0.1", devUrl: undefined },
          port: address.port,
        });
        yield* persistServerRuntimeState({
          path: `${baseDir}/userdata/server-runtime.json`,
          state: { ...state, pid: recordedPid },
        });
        if (options?.command === "status") {
          // Status asks the server for reachability only for a managed link.
          yield* fs.makeDirectory(`${baseDir}/userdata/secrets`, { recursive: true });
          yield* options.linkedByApp
            ? Effect.all([
                fs.writeFileString(
                  `${baseDir}/userdata/secrets/${CLOUD_LINKED_USER_ID}.bin`,
                  "user_app_linked",
                ),
                fs.writeFileString(
                  `${baseDir}/userdata/secrets/${CLOUD_ENDPOINT_RUNTIME_CONFIG}.bin`,
                  "{}",
                ),
                fs.writeFileString(
                  `${baseDir}/userdata/secrets/${RELAY_ENVIRONMENT_CREDENTIAL_SECRET}.bin`,
                  "relay_credential",
                ),
              ])
            : fs.writeFileString(
                `${baseDir}/userdata/secrets/${CLOUD_CLI_DESIRED_LINK_SECRET}.bin`,
                options.linkMode ?? "managed",
              );
        }

        yield* Command.runWith(makeCli(), { version: "0.0.0" })([
          "connect",
          options?.command ?? "unlink",
          "--base-dir",
          baseDir,
        ]).pipe(
          // TestConsole has no reader for Console.warn.
          Effect.updateService(Console.Console, (console) => ({
            ...console,
            warn: (...args: ReadonlyArray<unknown>) => {
              warnings.push(args.join(" "));
            },
          })),
        );

        return { requests, warnings, printed: (yield* TestConsole.logLines).join("\n") };
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      );

    // Above Linux's PID ceiling, as in pair.test.ts: no process can hold it.
    const deadPid = 4_194_305;

    it.effect("does not tell the user to restart a server that is gone", () =>
      Effect.gen(function* () {
        const { printed, warnings } = yield* runConnect(deadPid, { portFreed: true });

        assert.include(printed, "Cove Connect is disabled locally.");
        assert.notInclude(warnings.join("\n"), "Restart that server");
      }),
    );

    it.effect("does not send a token to whatever took over a dead server's port", () =>
      Effect.gen(function* () {
        const { requests } = yield* runConnect(deadPid);

        assert.deepEqual(requests, []);
      }),
    );

    it.effect("status does not send a token to whatever took over a dead server's port", () =>
      Effect.gen(function* () {
        const { requests } = yield* runConnect(deadPid, { command: "status" });

        assert.deepEqual(requests, []);
      }),
    );

    it.effect("status asks a running server to check reachability", () =>
      Effect.gen(function* () {
        const { requests } = yield* runConnect(process.pid, { command: "status" });

        assert.deepEqual(requests, ["POST /api/connect/reachability"]);
      }),
    );

    it.effect("status checks reachability for an environment linked from the app", () =>
      Effect.gen(function* () {
        const { requests, printed } = yield* runConnect(process.pid, {
          command: "status",
          linkedByApp: true,
        });

        assert.deepEqual(requests, ["POST /api/connect/reachability"]);
        assert.notInclude(printed, "Exposure: disabled");
        assert.notInclude(printed, "Authorization: missing");
        assert.notInclude(printed, "Next:");
      }),
    );

    it.effect("status does not report a publish-only link as exposed", () =>
      Effect.gen(function* () {
        const { printed } = yield* runConnect(process.pid, {
          command: "status",
          linkMode: "publish_only",
        });

        assert.include(printed, "Exposure: publish-only");
        assert.notInclude(printed, "Other devices can reach this machine");
      }),
    );

    it.effect("asks a running server to stop its tunnel", () =>
      Effect.gen(function* () {
        const { requests, printed, warnings } = yield* runConnect(process.pid);

        assert.deepEqual(requests, ["POST /api/connect/unlink"]);
        assert.include(printed, "Cove Connect is disabled locally.");
        assert.notInclude(warnings.join("\n"), "Restart that server");
      }),
    );
  },
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer))(
  "t3 connect link next step",
  (it) => {
    it.effect("tells the user to restart a server that is already running, not to start one", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-connect-link-test-" });
        yield* fs.makeDirectory(`${baseDir}/userdata/secrets`, { recursive: true });
        yield* fs.writeFileString(
          `${baseDir}/userdata/secrets/cloud-cli-oauth-token.bin`,
          JSON.stringify({
            accessToken: "access",
            refreshToken: "refresh",
            expiresAtEpochMs: 4_102_444_800_000,
            identity: "user@example.com",
            relayUrl: "https://relay.example.test",
          }),
        );
        const state = yield* makePersistedServerRuntimeState({
          config: { host: "127.0.0.1", devUrl: undefined },
          port: 3773,
        });
        yield* persistServerRuntimeState({
          path: `${baseDir}/userdata/server-runtime.json`,
          state: { ...state, pid: process.pid },
        });

        yield* Command.runWith(makeCli(), { version: "0.0.0" })([
          "connect",
          "link",
          "--headless",
          "--base-dir",
          baseDir,
        ]).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))));

        const printed = (yield* TestConsole.logLines).join("\n");
        const restart = yield* resolveHostCliCommand("service restart", ["--base-dir", baseDir]);
        const serve = yield* resolveHostCliCommand("serve", ["--base-dir", baseDir]);
        assert.include(printed, "✓ Authorized as user@example.com");
        assert.include(printed, `\`${restart.command}\``);
        assert.notInclude(printed, `\`${serve.command}\``);
      }).pipe(
        Effect.scoped,
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provide(Layer.fresh(TestConsole.layer)),
      ),
    );
  },
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer))(
  "cove connect unlink control-plane scoping",
  (it) => {
    it.effect(
      "revokes using RELAY_URL_SECRET + matching token.relayUrl without env vars and ignores mismatched tokens",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-connect-unlink-cp-" });
          yield* fs.makeDirectory(`${baseDir}/userdata/secrets`, { recursive: true });

          const requests: Array<{
            readonly url: string;
            readonly method: string;
            readonly authorization: string | undefined;
          }> = [];
          const server = yield* Effect.acquireRelease(
            Effect.callback<NodeHttp.Server>((resume) => {
              const listening = NodeHttp.createServer((request, response) => {
                requests.push({
                  url: request.url ?? "",
                  method: request.method ?? "",
                  authorization: request.headers.authorization,
                });
                response.writeHead(200, { "content-type": "application/json" });
                response.end(JSON.stringify({ ok: true }));
              });
              listening.listen(0, "127.0.0.1", () => resume(Effect.succeed(listening)));
            }),
            (listening) => Effect.sync(() => listening.close()),
          );
          const address = server.address();
          if (address === null || typeof address === "string") {
            return yield* Effect.die(new Error("Expected a TCP address"));
          }
          const cp1Url = `http://127.0.0.1:${address.port}`;

          yield* fs.writeFileString(`${baseDir}/userdata/secrets/${RELAY_URL_SECRET}.bin`, cp1Url);
          yield* fs.writeFileString(
            `${baseDir}/userdata/secrets/cloud-cli-oauth-token.bin`,
            JSON.stringify({
              accessToken: "cp2-token",
              refreshToken: "refresh",
              expiresAtEpochMs: 4_102_444_800_000,
              relayUrl: "https://cp2.example.test",
            }),
          );

          yield* Command.runWith(makeCli(), { version: "0.0.0" })([
            "connect",
            "unlink",
            "--base-dir",
            baseDir,
          ]).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))));

          assert.deepEqual(requests, []);

          yield* fs.writeFileString(`${baseDir}/userdata/secrets/${RELAY_URL_SECRET}.bin`, cp1Url);
          yield* fs.writeFileString(
            `${baseDir}/userdata/secrets/cloud-cli-oauth-token.bin`,
            JSON.stringify({
              accessToken: "cp1-token",
              refreshToken: "refresh",
              expiresAtEpochMs: 4_102_444_800_000,
              relayUrl: cp1Url,
            }),
          );

          yield* Command.runWith(makeCli(), { version: "0.0.0" })([
            "connect",
            "unlink",
            "--base-dir",
            baseDir,
          ]).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))));

          assert.equal(requests.length, 1);
          assert.equal(requests[0]?.method, "DELETE");
          assert.isTrue(requests[0]?.url.startsWith("/v1/client/environment-links/"));
          assert.equal(requests[0]?.authorization, "Bearer cp1-token");
          assert.include(
            (yield* TestConsole.logLines).join("\n"),
            "Revoked the relay-side environment record.",
          );
        }).pipe(
          Effect.scoped,
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provide(Layer.fresh(TestConsole.layer)),
        ),
    );
  },
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer))(
  "cove connect blocking foreground server",
  (it) => {
    afterEach(() => vi.restoreAllMocks());

    it.effect(
      "waitForReachability aborts immediately when an unmanaged server blocks the service",
      () =>
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            Effect.sync(() => process.exitCode),
            (previous) =>
              Effect.sync(() => {
                process.exitCode = previous;
              }),
          );
          process.exitCode = undefined;

          const requests: Array<string> = [];
          const server = yield* Effect.acquireRelease(
            Effect.callback<NodeHttp.Server>((resume) => {
              const listening = NodeHttp.createServer((request, response) => {
                requests.push(`${request.method} ${request.url}`);
                response.writeHead(200, { "content-type": "application/json" });
                response.end(JSON.stringify({ status: "reachable" }));
              });
              listening.listen(0, "127.0.0.1", () => resume(Effect.succeed(listening)));
            }),
            (listening) => Effect.sync(() => listening.close()),
          );
          const address = server.address();
          if (address === null || typeof address === "string") {
            return yield* Effect.die(new Error("Expected a TCP address"));
          }

          const fs = yield* FileSystem.FileSystem;
          const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-connect-blocker-" });
          const state = yield* makePersistedServerRuntimeState({
            config: { host: "127.0.0.1", devUrl: undefined },
            port: address.port,
          });
          yield* persistServerRuntimeState({
            path: `${baseDir}/userdata/server-runtime.json`,
            state: { ...state, pid: process.pid },
          });

          yield* Command.runWith(
            Command.make("wait", {}).pipe(
              Command.withHandler(() =>
                runCloudCommand(
                  { baseDir: Option.some(baseDir) },
                  waitForReachability({ serviceInstalled: true, baseDir: Option.some(baseDir) }),
                  { quietLogs: true },
                ),
              ),
            ),
            { version: "0.0.0" },
          )([]);

          assert.deepEqual(requests, []);
          assert.equal(process.exitCode, 1);
          const errors = (yield* TestConsole.errorLines).join("\n");
          assert.include(errors, "Cove Connect is waiting for another Cove Code server to stop");
          assert.include(errors, `http://127.0.0.1:${address.port} (pid ${process.pid}`);
        }).pipe(
          Effect.scoped,
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provide(
            Layer.mergeAll(
              ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
              Layer.fresh(TestConsole.layer),
            ),
          ),
        ),
    );

    it.effect("connect status reports the blocking unmanaged server instead of not_linked", () =>
      Effect.gen(function* () {
        const requests: Array<string> = [];
        const server = yield* Effect.acquireRelease(
          Effect.callback<NodeHttp.Server>((resume) => {
            const listening = NodeHttp.createServer((request, response) => {
              requests.push(`${request.method} ${request.url}`);
              response.writeHead(200, { "content-type": "application/json" });
              response.end(
                JSON.stringify({
                  status: "unreachable",
                  checkedAt: "2026-10-19T00:00:00.000Z",
                  cause: "not_linked",
                  reason: "The server has not set up a Cove Connect tunnel.",
                  hint: null,
                  fix: "Run `cove connect`, then restart Cove Code so it applies the link.",
                }),
              );
            });
            listening.listen(0, "127.0.0.1", () => resume(Effect.succeed(listening)));
          }),
          (listening) => Effect.sync(() => listening.close()),
        );
        const address = server.address();
        if (address === null || typeof address === "string") {
          return yield* Effect.die(new Error("Expected a TCP address"));
        }

        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-connect-status-blk-" });
        yield* fs.makeDirectory(`${baseDir}/userdata/secrets`, { recursive: true });
        yield* fs.writeFileString(
          `${baseDir}/userdata/secrets/${CLOUD_CLI_DESIRED_LINK_SECRET}.bin`,
          "managed",
        );
        const state = yield* makePersistedServerRuntimeState({
          config: { host: "127.0.0.1", devUrl: undefined },
          port: address.port,
        });
        yield* persistServerRuntimeState({
          path: `${baseDir}/userdata/server-runtime.json`,
          state: { ...state, pid: process.pid },
        });
        vi.spyOn(BootService, "layer").mockReturnValue(
          Layer.succeed(
            BootService.BootService,
            BootService.BootService.of({
              status: Effect.succeed({
                supported: true,
                installed: true,
                current: true,
                unitPath: "/home/me/.config/systemd/user/cove.service",
                logPath: "/home/me/.cove/userdata/logs/boot-service.log",
              }),
              withStopped: (operation) => operation,
              restart: Effect.succeed("restarted" as const),
              install: () => Effect.die("unused"),
              uninstall: Effect.succeed(false),
            }),
          ),
        );

        yield* Command.runWith(makeCli(), { version: "0.0.0" })([
          "connect",
          "status",
          "--base-dir",
          baseDir,
        ]);

        assert.deepEqual(requests, ["POST /api/connect/reachability"]);
        const printed = (yield* TestConsole.logLines).join("\n");
        assert.include(printed, "Cove Connect is waiting for another Cove Code server to stop");
        assert.include(printed, `http://127.0.0.1:${address.port} (pid ${process.pid}`);
        assert.notInclude(printed, "The server has not set up a Cove Connect tunnel.");
        assert.notInclude(printed, "Start Cove to provision");
      }).pipe(
        Effect.scoped,
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      ),
    );
  },
);
