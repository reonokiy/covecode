// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect Crypto lacks Ed25519 key pair generation.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Node HTTP server hosts the control plane API.
import * as NodeHttp from "node:http";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Socket stream type for rejecting HTTP upgrade requests.
import type * as NodeStream from "node:stream";
import * as NodeCryptoLayer from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  encodeLibp2pPrivateKey,
  environmentPeerIdFromKey,
  loadOrCreateLibp2pPrivateKey,
} from "@covecode/libp2p-tunnel";
import { RelayApi } from "@t3tools/contracts/relay";
import { normalizeRelayIssuer } from "@t3tools/shared/relayJwt";

import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as PushJobs from "./agentActivity/PushJobs.ts";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Etag from "effect/http/Etag";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as RelayConfiguration from "./Config.ts";
import * as WebCrypto from "./WebCrypto.ts";
import * as AgentActivityPublisher from "./agentActivity/AgentActivityPublisher.ts";
import * as AgentActivityRows from "./agentActivity/AgentActivityRows.ts";
import * as ApnsClient from "./agentActivity/ApnsClient.ts";
import * as ApnsDeliveries from "./agentActivity/ApnsDeliveries.ts";
import * as ApnsDeliveryQueue from "./agentActivity/ApnsDeliveryQueue.ts";
import * as ApnsProviderTokens from "./agentActivity/ApnsProviderTokens.ts";
import * as DeliveryAttempts from "./agentActivity/DeliveryAttempts.ts";
import * as Devices from "./agentActivity/Devices.ts";
import * as FcmAssertionSigner from "./agentActivity/FcmAssertionSigner.ts";
import * as FcmClient from "./agentActivity/FcmClient.ts";
import * as FcmDeliveries from "./agentActivity/FcmDeliveries.ts";
import * as FcmDeliveryQueueSender from "./agentActivity/FcmDeliveryQueueSender.ts";
import * as LiveActivities from "./agentActivity/LiveActivities.ts";
import * as MobileRegistrations from "./agentActivity/MobileRegistrations.ts";

import * as CloudMintSigner from "./auth/CloudMintSigner.ts";
import * as DpopProofs from "./auth/DpopProofs.ts";
import * as OidcAuth from "./auth/OidcAuth.ts";
import * as RelayTokens from "./auth/RelayTokens.ts";
import * as RelayDb from "./db.ts";
import {
  extractEndpointKeyFromPath,
  extractEndpointKeyFromSubdomainHost,
} from "./deploymentConfig.ts";
import * as EnvironmentConnector from "./environments/EnvironmentConnector.ts";
import * as EnvironmentCredentials from "./environments/EnvironmentCredentials.ts";
import * as EnvironmentLinker from "./environments/EnvironmentLinker.ts";
import * as EnvironmentLinks from "./environments/EnvironmentLinks.ts";
import * as EnvironmentPublishSignatures from "./environments/EnvironmentPublishSignatures.ts";
import * as HostRequests from "./environments/HostRequests.ts";
import * as Libp2pTunnelRegistry from "./environments/Libp2pTunnelRegistry.ts";
import * as ManagedEndpointAllocations from "./environments/ManagedEndpointAllocations.ts";
import * as ManagedEndpointProvider from "./environments/ManagedEndpointProvider.ts";
import * as ManagedTunnelLimits from "./environments/ManagedTunnelLimits.ts";
import * as HeldHooks from "./hooks/HeldHooks.ts";
import * as HookForwarder from "./hooks/HookForwarder.ts";
import * as HookInbox from "./hooks/HookInbox.ts";
import * as RelayHttpApi from "./http/Api.ts";

const MAX_HTTP_BODY_BYTES = 4 * 1024 * 1024;
const CLEANUP_INTERVAL = Duration.minutes(15);

export interface ControlPlaneServerOptions {
  readonly host?: string;
  readonly port?: number;
  readonly publicUrl?: string;
  readonly databaseUrl?: string;
  readonly relayDbLayer?: Layer.Layer<RelayDb.RelayDb | RelayDb.RelayTransactions>;
  readonly oidc: RelayConfiguration.OidcProviderConfiguration | null;
  readonly oidcAuthLayer?: Layer.Layer<
    OidcAuth.OidcAuth,
    never,
    RelayConfiguration.RelayConfiguration
  >;
  readonly cloudMintPrivateKey?: string;
  readonly cloudMintPublicKey?: string;
  readonly apns?: RelayConfiguration.ApnsCredentials | null;
  readonly fcmServiceAccount?: string;
  readonly apnsDeliveryJobSigningSecret?: string;
  readonly managedEndpointBaseDomain?: string;
  readonly managedEndpointNamespace?: string;
  readonly defaultMaxManagedTunnels?: number;
  readonly libp2p?: {
    readonly enabled?: boolean;
    readonly listenMultiaddrs?: ReadonlyArray<string>;
    readonly replicaMultiaddrs?: ReadonlyArray<string>;
    readonly announceMultiaddrs?: ReadonlyArray<string>;
    readonly privateKey?: string;
    readonly tunnelSecret?: string;
    readonly connectionLimits?: NonNullable<
      RelayConfiguration.Libp2pGatewayConfiguration["connectionLimits"]
    >;
  };
}

interface GeneratedControlPlaneSecrets {
  readonly signingPrivateKey: string;
  readonly signingPublicKey: string;
  readonly tunnelSecret: string;
  readonly apnsJobSecret: string;
  readonly libp2pPrivateKey: string;
  readonly libp2pPeerId: string;
}

export async function generateControlPlaneSecrets(): Promise<GeneratedControlPlaneSecrets> {
  const pair = NodeCrypto.generateKeyPairSync("ed25519", {
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });
  const libp2pKey = await loadOrCreateLibp2pPrivateKey();
  const libp2pPrivateKey = encodeLibp2pPrivateKey(libp2pKey);
  return {
    signingPrivateKey: pair.privateKey.trim(),
    signingPublicKey: pair.publicKey.trim(),
    tunnelSecret: NodeCrypto.randomBytes(32).toString("base64url"),
    apnsJobSecret: NodeCrypto.randomBytes(32).toString("base64url"),
    libp2pPrivateKey,
    libp2pPeerId: environmentPeerIdFromKey(Buffer.from(libp2pPrivateKey, "base64")),
  };
}

export interface ControlPlaneServerHandle {
  readonly host: string;
  readonly port: number;
  readonly baseUrl: string;
  readonly relayIssuer: string;
  readonly libp2pPeerId: string | null;
  readonly getLibp2pMultiaddrs: () => ReadonlyArray<string>;
  readonly stop: () => Promise<void>;
}

const checkRateLimit = (
  db: RelayDb.RelayDb["Service"],
  prefix: string,
  limit: number,
  periodSeconds: number,
) =>
  Effect.fn("cp.rate_limit.check")(function* (key: string) {
    const rows = yield* db.$client
      .unsafe(
        `INSERT INTO cove_hook_windows AS w VALUES ($1, ARRAY[statement_timestamp()], statement_timestamp()+$3 * interval '1 second')
         ON CONFLICT (bucket) DO UPDATE SET hits=ARRAY(
           SELECT t FROM unnest(w.hits) t WHERE t > statement_timestamp()-$3 * interval '1 second'
         ) || excluded.hits, expires_at=excluded.expires_at
         WHERE cardinality(w.hits)<$2 OR w.hits[1] <= statement_timestamp()-$3 * interval '1 second'
         RETURNING bucket`,
        [prefix + ":" + key, limit, periodSeconds],
      )
      .pipe(Effect.orDie);
    return rows.length > 0;
  });

const makeHookRateLimiter = (db: RelayDb.RelayDb["Service"]) =>
  HookForwarder.HookRateLimiter.of({
    allowHook: checkRateLimit(
      db,
      "hook",
      HookForwarder.RELAY_HOOK_RATE_LIMIT.limit,
      HookForwarder.RELAY_HOOK_RATE_LIMIT.periodSeconds,
    ),
    allowEndpoint: checkRateLimit(
      db,
      "endpoint",
      HookForwarder.RELAY_HOOK_ENDPOINT_RATE_LIMIT.limit,
      HookForwarder.RELAY_HOOK_ENDPOINT_RATE_LIMIT.periodSeconds,
    ),
  });

function normalizePem(value: string): string {
  const trimmed = value.trim();
  const unquoted =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ? trimmed.slice(1, -1)
      : trimmed;
  return unquoted.replace(/\\n/gu, "\n").trim();
}

function deriveEd25519PublicKeyPem(privateKeyPem: string): string {
  let keyObject: NodeCrypto.KeyObject;
  try {
    keyObject = NodeCrypto.createPrivateKey(privateKeyPem);
  } catch {
    throw new Error("Invalid COVE_CP_SIGNING_PRIVATE_KEY");
  }
  if (keyObject.asymmetricKeyType !== "ed25519") {
    throw new Error("COVE_CP_SIGNING_PRIVATE_KEY must be an Ed25519 private key");
  }
  return NodeCrypto.createPublicKey(keyObject)
    .export({ format: "pem", type: "spki" })
    .toString()
    .trim();
}

function resolveControlPlaneSecrets(options: ControlPlaneServerOptions) {
  if (!options.cloudMintPrivateKey) {
    if (options.cloudMintPublicKey) {
      throw new Error("COVE_CP_SIGNING_PUBLIC_KEY requires COVE_CP_SIGNING_PRIVATE_KEY");
    }
    throw new Error("COVE_CP_SIGNING_PRIVATE_KEY is required");
  }
  const cloudMintPrivateKey = normalizePem(options.cloudMintPrivateKey);
  if (!cloudMintPrivateKey) {
    throw new Error("COVE_CP_SIGNING_PRIVATE_KEY is required");
  }
  const cloudMintPublicKey = options.cloudMintPublicKey
    ? normalizePem(options.cloudMintPublicKey)
    : deriveEd25519PublicKeyPem(cloudMintPrivateKey);

  if (!options.libp2p?.tunnelSecret) {
    throw new Error("COVE_CP_TUNNEL_SECRET is required");
  }

  const libp2pEnabled = options.libp2p?.enabled ?? true;
  if (libp2pEnabled && !options.libp2p?.privateKey) {
    throw new Error("COVE_CP_LIBP2P_PRIVATE_KEY is required when libp2p is enabled");
  }

  if (options.apns && !options.apnsDeliveryJobSigningSecret) {
    throw new Error("COVE_CP_APNS_JOB_SECRET is required when APNs is configured");
  }

  if (options.libp2p?.replicaMultiaddrs && !options.publicUrl) {
    throw new Error("COVE_CP_PUBLIC_URL is required when COVE_CP_LIBP2P_REPLICAS is set");
  }

  return {
    cloudMintPrivateKey,
    cloudMintPublicKey,
    tunnelSecret: options.libp2p.tunnelSecret,
    apnsDeliveryJobSigningSecret:
      options.apnsDeliveryJobSigningSecret ?? NodeCrypto.randomBytes(32).toString("base64url"),
    libp2pPrivateKey: options.libp2p?.privateKey,
  };
}

async function listenHttpServer(
  server: NodeHttp.Server,
  host: string,
  port: number,
): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("cove-cp HTTP server failed to resolve listening port"));
        return;
      }
      resolve(address.port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

async function closeHttpServer(server: NodeHttp.Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

async function readNodeRequestBody(req: NodeHttp.IncomingMessage): Promise<Uint8Array> {
  const chunks: Array<Buffer> = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_HTTP_BODY_BYTES) {
      throw new Error(`Request body exceeded ${MAX_HTTP_BODY_BYTES} bytes`);
    }
    chunks.push(buf);
  }
  return new Uint8Array(Buffer.concat(chunks, total));
}

function resolveRequestScheme(req: NodeHttp.IncomingMessage): "http" | "https" {
  const forwarded = req.headers["x-forwarded-proto"];
  if (typeof forwarded === "string") {
    const first = forwarded.split(",", 1)[0]?.trim().toLowerCase();
    if (first === "https" || first === "http") return first;
  }
  return "http";
}

async function nodeToWebRequest(req: NodeHttp.IncomingMessage): Promise<Request> {
  const method = (req.method ?? "GET").toUpperCase();
  const host = req.headers.host ?? "127.0.0.1";
  const scheme = resolveRequestScheme(req);
  const url = `${scheme}://${host}${req.url ?? "/"}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { method, headers });
  }
  const body = await readNodeRequestBody(req);
  return new Request(url, {
    method,
    headers,
    ...(body.byteLength > 0 ? { body: Uint8Array.from(body) } : {}),
  });
}

async function writeWebResponseToNode(
  webResponse: Response,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  if (res.writableEnded) return;
  res.statusCode = webResponse.status;
  const setCookies =
    typeof webResponse.headers.getSetCookie === "function"
      ? webResponse.headers.getSetCookie()
      : [];
  if (setCookies.length > 0) {
    res.setHeader("set-cookie", setCookies);
  }
  webResponse.headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    res.setHeader(key, value);
  });
  const body = new Uint8Array(await webResponse.arrayBuffer());
  res.end(body);
}

export async function startControlPlaneServer(
  options: ControlPlaneServerOptions,
): Promise<ControlPlaneServerHandle> {
  if (!options.relayDbLayer && !options.databaseUrl) {
    throw new Error("cove-cp requires either databaseUrl or relayDbLayer");
  }

  const secrets = resolveControlPlaneSecrets(options);
  const host = options.host ?? "0.0.0.0";
  const requestedPort = options.port ?? 8787;
  const httpServer = NodeHttp.createServer();
  const actualPort = await listenHttpServer(httpServer, host, requestedPort);

  const connectHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const relayIssuer = options.publicUrl
    ? normalizeRelayIssuer(options.publicUrl)
    : `http://${connectHost}:${actualPort}`;
  const scope = await Effect.runPromise(Scope.make());

  try {
    const bootEffect = Effect.gen(function* () {
      const memoMap = yield* Layer.makeMemoMap;

      const libp2pEnabled = options.libp2p?.enabled ?? true;
      const config: RelayConfiguration.RelayConfiguration["Service"] = {
        relayIssuer,
        oidc: options.oidc,
        libp2p: {
          enabled: libp2pEnabled,
          ...(options.libp2p?.replicaMultiaddrs
            ? { replicaMultiaddrs: options.libp2p.replicaMultiaddrs }
            : {}),
          listenMultiaddrs: options.libp2p?.listenMultiaddrs ?? [
            "/ip4/0.0.0.0/tcp/4001",
            "/ip4/0.0.0.0/tcp/4002/ws",
          ],
          announceMultiaddrs: options.libp2p?.announceMultiaddrs ?? [],
          ...(secrets.libp2pPrivateKey !== undefined
            ? { privateKey: Redacted.make(secrets.libp2pPrivateKey) }
            : {}),
          tunnelSecret: Redacted.make(secrets.tunnelSecret),
          ...(options.libp2p?.connectionLimits !== undefined
            ? { connectionLimits: options.libp2p.connectionLimits }
            : {}),
        },
        apns: options.apns ?? null,
        ...(options.fcmServiceAccount !== undefined
          ? { fcmServiceAccount: Redacted.make(options.fcmServiceAccount) }
          : {}),
        apnsDeliveryJobSigningSecret: Redacted.make(secrets.apnsDeliveryJobSigningSecret),
        cloudMintPrivateKey: Redacted.make(secrets.cloudMintPrivateKey),
        cloudMintPublicKey: secrets.cloudMintPublicKey,
        managedEndpointBaseDomain: options.managedEndpointBaseDomain,
        managedEndpointNamespace: options.managedEndpointNamespace,
        ...(options.defaultMaxManagedTunnels !== undefined
          ? { defaultMaxManagedTunnels: options.defaultMaxManagedTunnels }
          : {}),
      };

      const platformLayer = Layer.mergeAll(
        NodeServices.layer,
        NodeCryptoLayer.layer,
        NodeHttpPlatform.layer,
        FetchHttpClient.layer,
        Etag.layerWeak,
        Layer.succeed(WebCrypto.WebCrypto, { subtle: globalThis.crypto.subtle }),
      );

      const dbLayer =
        options.relayDbLayer ?? RelayDb.layerPostgres(Redacted.make(options.databaseUrl!));
      const configLayer = RelayConfiguration.layer(config);
      const baseLayer = Layer.mergeAll(platformLayer, configLayer, dbLayer);

      const oidcAuthLayer = (options.oidcAuthLayer ?? OidcAuth.layer).pipe(
        Layer.provideMerge(baseLayer),
      );
      const cloudMintSignerLayer = CloudMintSigner.layer.pipe(Layer.provideMerge(baseLayer));
      const dpopProofsLayer = DpopProofs.layer.pipe(Layer.provideMerge(baseLayer));
      const relayTokensLayer = RelayTokens.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(baseLayer, cloudMintSignerLayer)),
      );

      const linksLayer = EnvironmentLinks.layer.pipe(Layer.provideMerge(baseLayer));
      const credentialsLayer = EnvironmentCredentials.layer.pipe(Layer.provideMerge(baseLayer));
      const allocationsLayer = ManagedEndpointAllocations.layer.pipe(Layer.provideMerge(baseLayer));
      const tunnelLimitsLayer = ManagedTunnelLimits.layer.pipe(Layer.provideMerge(baseLayer));
      const tunnelRegistryLayer = (
        libp2pEnabled ? Libp2pTunnelRegistry.layerLive : Libp2pTunnelRegistry.layerDisabled
      ).pipe(Layer.provideMerge(Layer.mergeAll(baseLayer, allocationsLayer, linksLayer)));
      const tunnelHttpClientLayer = Layer.fresh(FetchHttpClient.layer).pipe(
        Layer.provide(
          Layer.effect(
            FetchHttpClient.Fetch,
            Effect.gen(function* () {
              const registry = yield* Libp2pTunnelRegistry.Libp2pTunnelRegistry;
              const fallback = yield* FetchHttpClient.Fetch;
              return Libp2pTunnelRegistry.makeInternalTunnelFetch(registry, fallback);
            }),
          ),
        ),
        Layer.provide(tunnelRegistryLayer),
      );
      const managedEndpointProviderLayer = ManagedEndpointProvider.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(baseLayer, allocationsLayer, tunnelLimitsLayer)),
      );
      const environmentLinkerLayer = EnvironmentLinker.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            baseLayer,
            cloudMintSignerLayer,
            dpopProofsLayer,
            relayTokensLayer,
            linksLayer,
            credentialsLayer,
            managedEndpointProviderLayer,
          ),
        ),
      );
      const environmentConnectorLayer = EnvironmentConnector.layer.pipe(
        Layer.provide(tunnelHttpClientLayer),
        Layer.provideMerge(
          Layer.mergeAll(
            baseLayer,
            cloudMintSignerLayer,
            linksLayer,
            allocationsLayer,
            tunnelRegistryLayer,
          ),
        ),
      );
      const publishSignaturesLayer = EnvironmentPublishSignatures.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(baseLayer, dpopProofsLayer)),
      );
      const hostRequestStoreLayer = HostRequests.layerStore.pipe(Layer.provideMerge(baseLayer));
      const hostRequestsLayer = HostRequests.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            baseLayer,
            hostRequestStoreLayer,
            RelayHttpApi.layerOidcAccountAddresses,
            dpopProofsLayer,
            relayTokensLayer,
            environmentLinkerLayer,
          ),
        ),
      );

      const devicesLayer = Devices.layer.pipe(Layer.provideMerge(baseLayer));
      const liveActivitiesLayer = LiveActivities.layer.pipe(Layer.provideMerge(baseLayer));
      const agentActivityRowsLayer = AgentActivityRows.layer.pipe(Layer.provideMerge(baseLayer));
      const deliveryAttemptsLayer = DeliveryAttempts.layer.pipe(Layer.provideMerge(baseLayer));
      const apnsProviderTokensLayer = ApnsProviderTokens.layer;
      const apnsClientLayer = ApnsClient.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(baseLayer, apnsProviderTokensLayer)),
      );
      const fcmAssertionSignerLayer = FcmAssertionSigner.layer.pipe(Layer.provideMerge(baseLayer));
      const fcmClientLayer = FcmClient.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(baseLayer, fcmAssertionSignerLayer)),
      );

      const dbContext = yield* Layer.buildWithMemoMap(dbLayer, memoMap, scope);
      const db = Context.get(dbContext, RelayDb.RelayDb);
      const apnsQueueLayer = (
        config.apns
          ? ApnsDeliveryQueue.layerInProcess((job) =>
              PushJobs.enqueue("apns", job.payload.target.deviceId, job).pipe(
                Effect.provideService(RelayDb.RelayDb, db),
              ),
            )
          : ApnsDeliveryQueue.layerNoop
      ).pipe(Layer.provideMerge(baseLayer));
      const fcmSenderLayer = config.fcmServiceAccount
        ? FcmDeliveryQueueSender.layerInProcess((job) =>
            PushJobs.enqueue("fcm", job.deviceId, job).pipe(
              Effect.provideService(RelayDb.RelayDb, db),
            ),
          )
        : FcmDeliveryQueueSender.layerNoop;

      const apnsDeliveriesLayer = ApnsDeliveries.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            baseLayer,
            deliveryAttemptsLayer,
            liveActivitiesLayer,
            apnsQueueLayer,
            apnsClientLayer,
            agentActivityRowsLayer,
          ),
        ),
      );
      const fcmDeliveriesLayer = FcmDeliveries.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            baseLayer,
            fcmSenderLayer,
            fcmClientLayer,
            liveActivitiesLayer,
            agentActivityRowsLayer,
            linksLayer,
          ),
        ),
      );
      const agentActivityPublisherLayer = AgentActivityPublisher.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            baseLayer,
            agentActivityRowsLayer,
            linksLayer,
            liveActivitiesLayer,
            apnsDeliveriesLayer,
            fcmDeliveriesLayer,
          ),
        ),
      );
      const mobileRegistrationsLayer = MobileRegistrations.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            baseLayer,
            agentActivityRowsLayer,
            devicesLayer,
            liveActivitiesLayer,
            agentActivityPublisherLayer,
          ),
        ),
      );

      const hookRateLimiterLayer = Layer.succeed(
        HookForwarder.HookRateLimiter,
        makeHookRateLimiter(db),
      );
      const hostRequestRateLimiterLayer = Layer.succeed(HostRequests.HostRequestRateLimiter, {
        allowCreate: checkRateLimit(
          db,
          "host_req",
          HostRequests.HOST_REQUEST_CREATE_RATE_LIMIT.limit,
          HostRequests.HOST_REQUEST_CREATE_RATE_LIMIT.periodSeconds,
        ),
      });
      const agentActivityPublishRateLimiterLayer = Layer.succeed(
        AgentActivityPublisher.AgentActivityPublishRateLimiter,
        {
          allow: checkRateLimit(
            db,
            "activity",
            AgentActivityPublisher.AGENT_ACTIVITY_PUBLISH_RATE_LIMIT.limit,
            AgentActivityPublisher.AGENT_ACTIVITY_PUBLISH_RATE_LIMIT.periodSeconds,
          ),
        },
      );
      const hookInboxLayer = HookInbox.layerPostgres.pipe(Layer.provideMerge(baseLayer));
      const heldHooksLayer = HeldHooks.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            baseLayer,
            linksLayer,
            allocationsLayer,
            hookInboxLayer,
            tunnelRegistryLayer,
          ),
        ),
      );
      const hookForwarderLayer = HookForwarder.layer.pipe(
        Layer.provide(tunnelHttpClientLayer),
        Layer.provideMerge(
          Layer.mergeAll(
            baseLayer,
            cloudMintSignerLayer,
            hookRateLimiterLayer,
            hookInboxLayer,
            heldHooksLayer,
          ),
        ),
      );

      const sharedServicesLayer = Layer.mergeAll(
        baseLayer,
        oidcAuthLayer,
        cloudMintSignerLayer,
        dpopProofsLayer,
        relayTokensLayer,
        linksLayer,
        credentialsLayer,
        allocationsLayer,
        tunnelLimitsLayer,
        tunnelRegistryLayer,
        managedEndpointProviderLayer,
        environmentLinkerLayer,
        environmentConnectorLayer,
        publishSignaturesLayer,
        hostRequestRateLimiterLayer,
        agentActivityPublishRateLimiterLayer,
        hostRequestsLayer,
        devicesLayer,
        liveActivitiesLayer,
        agentActivityRowsLayer,
        deliveryAttemptsLayer,
        apnsProviderTokensLayer,
        apnsClientLayer,
        fcmAssertionSignerLayer,
        fcmClientLayer,
        apnsQueueLayer,
        fcmSenderLayer,
        apnsDeliveriesLayer,
        fcmDeliveriesLayer,
        agentActivityPublisherLayer,
        mobileRegistrationsLayer,
        hookRateLimiterLayer,
        hookInboxLayer,
        heldHooksLayer,
        hookForwarderLayer,
      );

      const sharedContext = yield* Layer.buildWithMemoMap(sharedServicesLayer, memoMap, scope);
      const tunnelRegistry = Context.get(sharedContext, Libp2pTunnelRegistry.Libp2pTunnelRegistry);
      const tunnelHttpClientContext = yield* Layer.buildWithMemoMap(
        tunnelHttpClientLayer,
        memoMap,
        scope,
      );
      const tunnelHttpClient = Context.get(tunnelHttpClientContext, HttpClient.HttpClient);

      const heldHooks = Context.get(sharedContext, HeldHooks.HeldHooks);
      yield* HookInbox.deliverOne((key) =>
        heldHooks
          .resolveEndpoint(key)
          .pipe(
            Effect.map((endpoint) => (endpoint?.holdWhileOffline ? endpoint.httpBaseUrl : null)),
          ),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Webhook inbox unavailable", { cause }).pipe(Effect.as(false)),
        ),
        Effect.flatMap((worked) => (worked ? Effect.void : Effect.sleep("1 second"))),
        Effect.forever,
        Effect.provideService(HttpClient.HttpClient, tunnelHttpClient),
        Effect.provideContext(sharedContext),
        Effect.forkIn(scope),
      );
      if (config.apns !== null) {
        const apnsDeliveries = Context.get(sharedContext, ApnsDeliveries.ApnsDeliveries);
        yield* PushJobs.worker("apns", apnsDeliveries.processSignedJob).pipe(
          Effect.provideContext(sharedContext),
          Effect.forkIn(scope),
        );
      }
      if (config.fcmServiceAccount) {
        const fcm = Context.get(sharedContext, FcmDeliveries.FcmDeliveries);
        yield* PushJobs.worker("fcm", fcm.process).pipe(
          Effect.provideContext(sharedContext),
          Effect.forkIn(scope),
        );
      }

      const cleanupStep = Effect.gen(function* () {
        const claimed = yield* db.$client.unsafe(
          `INSERT INTO cove_maintenance AS m VALUES ('cleanup', now()+$1 * interval '1 millisecond')
           ON CONFLICT (task) DO UPDATE SET next_run=excluded.next_run WHERE m.next_run<=now() RETURNING task`,
          [Duration.toMillis(CLEANUP_INTERVAL)],
        );
        if (!claimed.length) return;
        yield* db.$client.unsafe("DELETE FROM cove_held_hooks WHERE expires_at<=now()");
        const dpop = Context.get(sharedContext, DpopProofs.DpopProofReplay);
        const rows = Context.get(sharedContext, AgentActivityRows.AgentActivityRows);
        const attempts = Context.get(sharedContext, DeliveryAttempts.DeliveryAttempts);
        const hostRequests = Context.get(sharedContext, HostRequests.HostRequests);
        const liveActivities = Context.get(sharedContext, LiveActivities.LiveActivities);
        const devices = Context.get(sharedContext, Devices.Devices);
        const links = Context.get(sharedContext, EnvironmentLinks.EnvironmentLinks);
        const credentials = Context.get(
          sharedContext,
          EnvironmentCredentials.EnvironmentCredentials,
        );
        const publisher = Context.get(sharedContext, AgentActivityPublisher.AgentActivityPublisher);

        yield* db.$client
          .unsafe("DELETE FROM cove_hook_windows WHERE expires_at<now()")
          .pipe(Effect.catchCause(Effect.logWarning));
        yield* dpop.pruneExpired.pipe(
          Effect.catch((error) => Effect.logWarning("Failed to prune DPoP proofs", { error })),
        );
        yield* rows.prune.pipe(
          Effect.catch((error) =>
            Effect.logWarning("Failed to prune agent activity rows", { error }),
          ),
        );
        yield* attempts.pruneExpired.pipe(
          Effect.catch((error) =>
            Effect.logWarning("Failed to prune delivery attempts", { error }),
          ),
        );
        yield* hostRequests.pruneExpired.pipe(
          Effect.catch((error) =>
            Effect.logWarning("Failed to prune expired host requests", { error }),
          ),
        );
        yield* liveActivities.clearExpiredAggregates.pipe(
          Effect.catch((error) =>
            Effect.logWarning("Failed to clear expired Live Activity aggregates", { error }),
          ),
        );
        yield* devices.pruneTokenless.pipe(
          Effect.catch((error) =>
            Effect.logWarning("Failed to prune tokenless devices", { error }),
          ),
        );
        yield* links.pruneRevoked.pipe(
          Effect.catch((error) =>
            Effect.logWarning("Failed to prune revoked environment links", { error }),
          ),
        );
        yield* credentials.pruneRevoked.pipe(
          Effect.catch((error) =>
            Effect.logWarning("Failed to prune revoked environment credentials", { error }),
          ),
        );
        yield* publisher.endIdleLiveActivities.pipe(
          Effect.catch((error) =>
            Effect.logWarning("Failed to end idle Live Activities", { error }),
          ),
        );
      });

      yield* Effect.sleep(CLEANUP_INTERVAL).pipe(
        Effect.andThen(
          cleanupStep.pipe(
            Effect.catchCause(Effect.logWarning),
            Effect.repeat(Schedule.spaced(CLEANUP_INTERVAL)),
          ),
        ),
        Effect.asVoid,
        Effect.forkIn(scope),
      );

      return { memoMap, sharedContext, tunnelRegistry, config };
    }).pipe(Effect.provide(NodeServices.layer));

    const { memoMap, sharedContext, tunnelRegistry, config } = await Effect.runPromise(bootEffect);

    const sharedContextLayer = Layer.succeedContext(sharedContext);
    const authLayers = Layer.mergeAll(
      RelayHttpApi.layerClientAuth,
      RelayHttpApi.layerEnvironmentAuth,
      RelayHttpApi.layerDpopClientAuth,
    ).pipe(Layer.provide(sharedContextLayer));

    const routeGroupLayers = Layer.mergeAll(
      RelayHttpApi.layerHealthApi,
      RelayHttpApi.layerMetadataApi,
      RelayHttpApi.layerMobileApi,
      RelayHttpApi.layerHostEnrollmentApi,
      RelayHttpApi.layerClientApi,
      RelayHttpApi.layerTokenApi,
      RelayHttpApi.layerDpopClientApi,
      RelayHttpApi.layerServerApi,
      HookForwarder.layerApi,
    ).pipe(
      Layer.provideMerge(authLayers),
      HttpRouter.provideRequest(sharedContextLayer),
      Layer.provide(sharedContextLayer),
    );

    const httpApiLayer = HttpApiBuilder.layer(RelayApi).pipe(
      Layer.provide(routeGroupLayers),
      Layer.provide(sharedContextLayer),
    );

    const rootRouteLayer = HttpRouter.add(
      "GET",
      "/",
      HttpServerResponse.jsonUnsafe({
        ok: true,
        service: "cove-cp",
        issuer: config.relayIssuer,
        controlPlaneConfig: "/.well-known/cove-control-plane",
      }),
    );

    const httpAppLayer = Layer.mergeAll(
      httpApiLayer,
      rootRouteLayer,
      RelayHttpApi.layerNotFoundRoute,
      RelayHttpApi.layerCors,
    ).pipe(Layer.provide(sharedContextLayer));

    const { handler: webHandler, dispose: disposeWebHandler } = HttpRouter.toWebHandler(
      httpAppLayer,
      {
        memoMap,
        routerConfig: RelayHttpApi.RELAY_HTTP_ROUTER_CONFIG,
      },
    );

    const resolveEndpointKey = (req: NodeHttp.IncomingMessage) => {
      const pathEndpointKey = extractEndpointKeyFromPath(req.url ?? "/");
      if (pathEndpointKey !== null) {
        return { endpointKey: pathEndpointKey, stripPathPrefix: `/t/${pathEndpointKey}` };
      }
      const subdomainKey = extractEndpointKeyFromSubdomainHost(
        req.headers.host,
        config.managedEndpointBaseDomain,
      );
      if (subdomainKey !== null) {
        return { endpointKey: subdomainKey, stripPathPrefix: undefined };
      }
      return null;
    };

    httpServer.on("request", (req, res) => {
      const match = resolveEndpointKey(req);
      if (match) {
        const path = (req.url ?? "").slice(match.stripPathPrefix?.length ?? 0);
        if (req.method === "GET" && path === "/.well-known/cove-tunnel") {
          const online = tunnelRegistry.routes
            ? Effect.runPromise(tunnelRegistry.routes([match.endpointKey])).then(
                (rows) => rows.length > 0,
              )
            : Promise.resolve(tunnelRegistry.isEndpointConnected(match.endpointKey));
          void online.then(
            (ready) => {
              if (ready) res.writeHead(200).end();
              else
                res
                  .writeHead(503, { "content-type": "application/json" })
                  .end('{"error":"tunnel_unavailable"}');
            },
            () => res.writeHead(503).end(),
          );
        } else {
          res.writeHead(404, { "content-type": "application/json" }).end('{"error":"not_found"}');
        }
        return;
      }

      void (async () => {
        try {
          const webRequest = await nodeToWebRequest(req);
          const webResponse = await webHandler(webRequest);
          await writeWebResponseToNode(webResponse, res);
        } catch {
          if (!res.headersSent && !res.writableEnded) {
            res.statusCode = 500;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error: "internal_server_error" }));
          }
        }
      })();
    });

    httpServer.on("upgrade", (_req, socket: NodeStream.Duplex) => {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    });

    return {
      host,
      port: actualPort,
      baseUrl: `http://${connectHost}:${actualPort}`,
      relayIssuer,
      libp2pPeerId: tunnelRegistry.peerId,
      getLibp2pMultiaddrs: () => tunnelRegistry.getMultiaddrs(),
      stop: async () => {
        await closeHttpServer(httpServer);
        await disposeWebHandler().catch(() => {});
        await Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => {});
      },
    };
  } catch (error) {
    await closeHttpServer(httpServer);
    await Effect.runPromise(Scope.close(scope, Exit.void));
    throw error;
  }
}
