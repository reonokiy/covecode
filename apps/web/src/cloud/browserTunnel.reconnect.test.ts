// oxlint-disable effecttsgo/node-builtin-import -- starts a loopback HTTP/WebSocket RPC origin server for the real libp2p browser-tunnel E2E test.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  createEnvironmentLibp2pTunnel,
  createRelayLibp2pNode,
  type EnvironmentLibp2pTunnel,
} from "@covecode/libp2p-tunnel";
import { openBrowserTunnel } from "@covecode/libp2p-tunnel/browser";
import { TokenStore } from "@t3tools/client-runtime/authorization";
import {
  Connection,
  Connectivity,
  CredentialStore,
  EnvironmentRegistry,
  EnvironmentSupervisor,
  ProfileStore,
  RelayConnectionRegistration,
  RelayConnectionTarget,
  Wakeups,
  connectionStatusText,
  presentConnectionDiagnosis,
  presentConnectionState,
  type ConnectionProfile,
  type ConnectionTarget,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import {
  ClientCapabilities,
  Persistence,
  PlatformConnectionSource,
} from "@t3tools/client-runtime/platform";
import { ManagedRelay, createEnvironmentTunnels } from "@t3tools/client-runtime/relay";
import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import {
  AuthAccessTokenType,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ExecutionEnvironmentDescriptor,
  ServerConfig,
  type ServerConfig as ServerConfigType,
  ServerConfigStreamEvent,
  WS_METHODS,
} from "@t3tools/contracts";
import type { RelayManagedEndpoint } from "@t3tools/contracts/relay";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { vi } from "vite-plus/test";

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MINE_ENV_ID = EnvironmentId.make("env-mine");
const MINE_LABEL = "mine";
const MINE_TARGET = new RelayConnectionTarget({
  environmentId: MINE_ENV_ID,
  label: MINE_LABEL,
});

const MINE_DESCRIPTOR: ExecutionEnvironmentDescriptor = {
  environmentId: MINE_ENV_ID,
  label: MINE_LABEL,
  platform: {
    os: "linux",
    arch: "x64",
  },
  serverVersion: "0.1.1304-test",
  orchestrationProtocolVersion: 2,
  capabilities: {
    repositoryIdentity: true,
    connectionProbe: true,
  },
};

const MINE_SERVER_CONFIG: ServerConfigType = {
  environment: MINE_DESCRIPTOR,
  auth: {
    policy: "loopback-browser",
    bootstrapMethods: ["one-time-token"],
    sessionMethods: ["browser-session-cookie", "bearer-access-token"],
    sessionCookieName: "t3_session",
  },
  cwd: "/tmp/mine-workspace",
  keybindingsConfigPath: "/tmp/mine-workspace/keybindings.json",
  keybindings: [],
  issues: [],
  providers: [],
  availableEditors: [],
  observability: {
    logsDirectoryPath: "/tmp/mine-logs",
    localTracingEnabled: false,
    otlpTracesEnabled: false,
    otlpMetricsEnabled: false,
    otlpLogsEnabled: false,
  },
  settings: DEFAULT_SERVER_SETTINGS,
};

const encodeDescriptor = Schema.encodeSync(ExecutionEnvironmentDescriptor);
const encodeServerConfig = Schema.encodeSync(ServerConfig);
const encodeServerConfigEvent = Schema.encodeSync(ServerConfigStreamEvent);
const ENCODED_DESCRIPTOR = encodeDescriptor(MINE_DESCRIPTOR);
const ENCODED_SERVER_CONFIG = encodeServerConfig(MINE_SERVER_CONFIG);

const RpcIncomingMessage = Schema.Struct({
  _tag: Schema.String,
  id: Schema.optional(Schema.Union([Schema.String, Schema.Number])),
  tag: Schema.optional(Schema.String),
});
const decodeIncomingJson = Schema.decodeUnknownSync(Schema.fromJsonString(RpcIncomingMessage));

function writeWsFrame(socket: NodeNet.Socket, opcode: number, payload: Buffer) {
  if (socket.destroyed || !socket.writable) return;
  let header: Buffer;
  if (payload.length < 126) {
    header = Buffer.from([0x80 | opcode, payload.length]);
  } else if (payload.length < 65_536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function sendWsJson(socket: NodeNet.Socket, value: unknown) {
  writeWsFrame(socket, 0x1, Buffer.from(JSON.stringify(value), "utf8"));
}

interface RpcOriginFixture {
  readonly port: number;
  readonly httpPaths: string[];
  readonly getProbeCount: () => number;
  readonly getWsOpenCount: () => number;
  readonly getWsCloseCount: () => number;
  readonly pushConfigEvent: (event: ServerConfigStreamEvent) => void;
  readonly close: () => Promise<void>;
}

async function startRpcOriginFixture(): Promise<RpcOriginFixture> {
  const httpPaths: string[] = [];
  const activeSockets = new Set<NodeNet.Socket>();
  let latestConfigSub: {
    readonly socket: NodeNet.Socket;
    readonly requestId: string | number;
  } | null = null;
  let probeCount = 0;
  let wsOpenCount = 0;
  let wsCloseCount = 0;

  const server = NodeHttp.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    httpPaths.push(`${req.method ?? "GET"} ${pathname}`);
    res.setHeader("content-type", "application/json");
    if (req.method === "GET" && pathname === "/healthz") {
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "GET" && pathname === "/.well-known/t3/environment") {
      res.statusCode = 200;
      res.end(JSON.stringify(ENCODED_DESCRIPTOR));
      return;
    }
    if (req.method === "POST" && pathname === "/oauth/token") {
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          access_token: "test-dpop-access-token",
          issued_token_type: AuthAccessTokenType,
          token_type: "DPoP",
          expires_in: 3_600,
          scope: "orchestration:read",
        }),
      );
      return;
    }
    if (
      req.method === "POST" &&
      (pathname === "/api/auth/websocket-ticket/rpc" || pathname === "/api/auth/websocket-ticket")
    ) {
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          ticket: "test-ws-ticket",
          expiresAt: "2030-01-01T00:00:00.000Z",
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not_found" }));
  });

  server.on("upgrade", (req, socket: NodeNet.Socket, head) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const key = req.headers["sec-websocket-key"];
    if (pathname !== "/ws" || typeof key !== "string") {
      socket.destroy();
      return;
    }
    const accept = NodeCrypto.createHash("sha1")
      .update(key + WS_MAGIC_GUID)
      .digest("base64");
    const responseHeaders = [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n");
    socket.write(responseHeaders);
    activeSockets.add(socket);
    wsOpenCount += 1;

    let buffer: Buffer = head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
    const handleTextMessage = (raw: string) => {
      const message = decodeIncomingJson(raw);
      if (message._tag === "Ping") {
        sendWsJson(socket, { _tag: "Pong" });
        return;
      }
      if (message._tag !== "Request" || message.id === undefined) return;
      if (message.tag === WS_METHODS.subscribeServerConfig) {
        latestConfigSub = { socket, requestId: message.id };
        sendWsJson(socket, {
          _tag: "Chunk",
          requestId: message.id,
          values: [{ version: 1, type: "snapshot", config: ENCODED_SERVER_CONFIG }],
        });
        return;
      }
      if (message.tag === WS_METHODS.serverProbe) {
        probeCount += 1;
        sendWsJson(socket, {
          _tag: "Exit",
          requestId: message.id,
          exit: { _tag: "Success", value: {} },
        });
      }
    };

    const consumeFrames = () => {
      while (buffer.length >= 2) {
        const first = buffer[0]!;
        const second = buffer[1]!;
        const opcode = first & 0x0f;
        const masked = (second & 0x80) !== 0;
        let payloadLength = second & 0x7f;
        let offset = 2;
        if (payloadLength === 126) {
          if (buffer.length < offset + 2) return;
          payloadLength = buffer.readUInt16BE(offset);
          offset += 2;
        } else if (payloadLength === 127) {
          if (buffer.length < offset + 8) return;
          payloadLength = Number(buffer.readBigUInt64BE(offset));
          offset += 8;
        }
        const maskLength = masked ? 4 : 0;
        if (buffer.length < offset + maskLength + payloadLength) return;
        const mask = masked ? buffer.subarray(offset, offset + 4) : null;
        offset += maskLength;
        const payload = Buffer.from(buffer.subarray(offset, offset + payloadLength));
        buffer = buffer.subarray(offset + payloadLength);
        if (mask) {
          for (let i = 0; i < payload.length; i += 1) {
            payload[i] = payload[i]! ^ mask[i % 4]!;
          }
        }
        if (opcode === 0x1) {
          handleTextMessage(payload.toString("utf8"));
        } else if (opcode === 0x8) {
          writeWsFrame(socket, 0x8, Buffer.alloc(0));
          socket.end();
          return;
        } else if (opcode === 0x9) {
          writeWsFrame(socket, 0xa, payload);
        }
      }
    };

    socket.on("data", (chunk: Buffer) => {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
      consumeFrames();
    });
    socket.once("close", () => {
      activeSockets.delete(socket);
      wsCloseCount += 1;
      if (latestConfigSub?.socket === socket) {
        latestConfigSub = null;
      }
    });
    consumeFrames();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const address = server.address() as NodeNet.AddressInfo;
  return {
    port: address.port,
    httpPaths,
    getProbeCount: () => probeCount,
    getWsOpenCount: () => wsOpenCount,
    getWsCloseCount: () => wsCloseCount,
    pushConfigEvent: (event) => {
      if (!latestConfigSub) {
        throw new Error("No active server.subscribeConfig subscription");
      }
      sendWsJson(latestConfigSub.socket, {
        _tag: "Chunk",
        requestId: latestConfigSub.requestId,
        values: [encodeServerConfigEvent(event)],
      });
    },
    close: async () => {
      for (const socket of activeSockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const watchStates = Effect.fn("watchStates")(function* (
  state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>,
) {
  const subscribed = yield* Deferred.make<void>();
  const states: SupervisorConnectionState[] = [];
  const waiters: Array<{
    readonly predicate: (state: SupervisorConnectionState) => boolean;
    readonly deferred: Deferred.Deferred<SupervisorConnectionState>;
  }> = [];
  yield* SubscriptionRef.changes(state).pipe(
    Stream.runForEach((next) =>
      Effect.gen(function* () {
        yield* Deferred.succeed(subscribed, undefined);
        states.push(next);
        for (let i = waiters.length - 1; i >= 0; i -= 1) {
          const waiter = waiters[i]!;
          if (waiter.predicate(next)) {
            waiters.splice(i, 1);
            yield* Deferred.succeed(waiter.deferred, next);
          }
        }
      }),
    ),
    Effect.forkScoped,
  );
  yield* Deferred.await(subscribed);
  return {
    states,
    awaitFrom: (fromIndex: number, predicate: (state: SupervisorConnectionState) => boolean) =>
      Effect.gen(function* () {
        for (let i = fromIndex; i < states.length; i += 1) {
          if (predicate(states[i]!)) return states[i]!;
        }
        const deferred = yield* Deferred.make<SupervisorConnectionState>();
        waiters.push({ predicate, deferred });
        return yield* Deferred.await(deferred);
      }),
  };
});

const makeFullStackHarness = Effect.fn("BrowserTunnelReconnectHarness.make")(function* () {
  const tempDir = yield* Effect.acquireRelease(
    Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "cove-e2e-tunnel-"))),
    (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
  );
  const keyPath = NodePath.join(tempDir, "mine-env.key");

  const origin = yield* Effect.acquireRelease(
    Effect.promise(() => startRpcOriginFixture()),
    (fixture) => Effect.promise(() => fixture.close()),
  );
  const relay = yield* Effect.acquireRelease(
    Effect.promise(() =>
      createRelayLibp2pNode({
        listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
        validateRegistration: () => true,
      }),
    ),
    (node) => Effect.promise(() => node.stop()),
  );

  const startEnvTunnel = () =>
    Effect.promise(async () => {
      const tunnel = await createEnvironmentLibp2pTunnel({
        endpointId: MINE_ENV_ID,
        endpointKey: MINE_LABEL,
        connectorToken: "test-token",
        relayMultiaddrs: relay.getMultiaddrs(),
        localHost: "127.0.0.1",
        localPort: origin.port,
        enableP2p: false,
        keyPath,
      });
      await tunnel.waitForRelayReservation(10_000);
      return tunnel;
    });

  let envTunnel: EnvironmentLibp2pTunnel | null = yield* startEnvTunnel();
  const envPeerId = envTunnel.peerId;
  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      if (envTunnel) {
        const current = envTunnel;
        envTunnel = null;
        await current.stop();
      }
    }),
  );

  const peers = new Map<string, Awaited<ReturnType<typeof openBrowserTunnel>>>();
  let browserTunnelSequence = 0;
  let activeHost: string | null = null;
  const peerSocketCloseEvents: CloseEvent[] = [];
  const nextCloseWaiters: Array<(event: CloseEvent) => void> = [];

  const tunnels = createEnvironmentTunnels({
    verifyPeer: async () => {},
    open: async (dial) => {
      const peer = await openBrowserTunnel(dial);
      browserTunnelSequence += 1;
      const host = `mine-${browserTunnelSequence}.cove.invalid`;
      peers.set(host, peer);
      activeHost = host;
      return {
        httpBaseUrl: `https://${host}/`,
        wsBaseUrl: `wss://${host}/ws`,
        inspect: () => peer.getDiagnostics(),
        updateAddresses: (next) => peer.updateAddresses(next),
        close: () => {
          peers.delete(host);
          if (activeHost === host) activeHost = null;
          void peer.close();
        },
      };
    },
  });
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      const openPeers = [...peers.values()];
      peers.clear();
      tunnels.clear();
      return Effect.forEach(openPeers, (peer) => Effect.promise(() => peer.close()), {
        concurrency: "unbounded",
      });
    }),
  );

  const tunnelFetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const peer = peers.get(new URL(request.url).hostname);
    if (!peer) {
      throw new TypeError("Environment tunnel closed");
    }
    return peer.fetch(request);
  };

  const layerWebSocket = Layer.succeed(Socket.WebSocketConstructor, (url, protocols) => {
    const parsed = new URL(url);
    const peer = peers.get(parsed.hostname);
    if (!peer) {
      throw new Error("Environment tunnel closed");
    }
    const socket = peer.socket(
      parsed,
      typeof protocols === "string" || Array.isArray(protocols) ? protocols : undefined,
    );
    socket.addEventListener(
      "close",
      (event) => {
        const closeEvent = event as CloseEvent;
        peerSocketCloseEvents.push(closeEvent);
        const resolve = nextCloseWaiters.shift();
        resolve?.(closeEvent);
      },
      { once: true },
    );
    return socket as unknown as globalThis.WebSocket;
  });

  const layerHttp = layerRemoteHttpClient(tunnelFetch);
  const currentEndpoint = (): RelayManagedEndpoint => ({
    httpBaseUrl: "https://relay.invalid/t/mine/",
    wsBaseUrl: "wss://relay.invalid/t/mine/ws",
    providerKind: "libp2p_tunnel",
    libp2pPeerId: envPeerId,
    libp2pRelayMultiaddrs: relay.getMultiaddrs(),
    libp2pDirectMultiaddrs: [],
    transportMode: "relay",
  });

  const unsupportedRelayMethod = (name: string) => () =>
    Effect.die(new Error(`Unexpected ManagedRelayClient.${name} call in E2E test`));

  const layerManagedRelay = Layer.succeed(
    ManagedRelay.ManagedRelayClient,
    ManagedRelay.ManagedRelayClient.of({
      tunnels,
      relayUrl: "https://relay.invalid",
      connectEnvironment: ({ environmentId }) =>
        Effect.succeed({
          environmentId,
          endpoint: currentEndpoint(),
          credential: "test-bootstrap-credential",
          expiresAt: "2030-01-01T00:00:00.000Z",
        }),
      listEnvironments: () => Effect.succeed([]),
      listDevices: () => Effect.succeed([]),
      listHostRequests: () => Effect.succeed([]),
      approveHostRequest: unsupportedRelayMethod("approveHostRequest"),
      rejectHostRequest: unsupportedRelayMethod("rejectHostRequest"),
      createEnvironmentLinkChallenge: unsupportedRelayMethod("createEnvironmentLinkChallenge"),
      linkEnvironment: unsupportedRelayMethod("linkEnvironment"),
      unlinkEnvironment: unsupportedRelayMethod("unlinkEnvironment"),
      getEnvironmentStatus: unsupportedRelayMethod("getEnvironmentStatus"),
      registerDevice: unsupportedRelayMethod("registerDevice"),
      unregisterDevice: unsupportedRelayMethod("unregisterDevice"),
      registerLiveActivity: unsupportedRelayMethod("registerLiveActivity"),
      getAgentActivitySnapshot: unsupportedRelayMethod("getAgentActivitySnapshot"),
      resetTokenCache: Effect.void,
    }),
  );

  const layerSigner = Layer.succeed(
    ManagedRelay.ManagedRelayDpopSigner,
    ManagedRelay.ManagedRelayDpopSigner.of({
      thumbprint: Effect.succeed("test-dpop-thumbprint"),
      createProof: () => Effect.succeed("test-dpop-proof"),
    }),
  );

  const storedTargets: ConnectionTarget[] = [];
  const storedProfiles = new Map<string, ConnectionProfile>();
  const storedTokens = new Map<EnvironmentId, TokenStore.RemoteDpopAccessToken>();

  const layerStores = Layer.mergeAll(
    CredentialStore.layerMemory(),
    Layer.succeed(
      ProfileStore.ConnectionProfileStore,
      ProfileStore.make({
        get: (id) => Effect.sync(() => Option.fromNullishOr(storedProfiles.get(id))),
        put: (profile) => Effect.sync(() => void storedProfiles.set(profile.connectionId, profile)),
        remove: (id) => Effect.sync(() => void storedProfiles.delete(id)),
      }),
    ),
    Layer.succeed(
      TokenStore.RemoteDpopAccessTokenStore,
      TokenStore.make({
        get: (id) => Effect.sync(() => Option.fromNullishOr(storedTokens.get(id))),
        put: (token) => Effect.sync(() => void storedTokens.set(token.environmentId, token)),
        remove: (id) => Effect.sync(() => void storedTokens.delete(id)),
      }),
    ),
    Layer.succeed(
      Persistence.ConnectionTargetStore,
      Persistence.ConnectionTargetStore.of({
        list: Effect.sync(() => [...storedTargets]),
        listDisabled: Effect.succeed([]),
        listRemoved: Effect.succeed([]),
        listPinned: Effect.succeed([]),
      }),
    ),
    Layer.succeed(
      Persistence.ConnectionRegistrationStore,
      Persistence.ConnectionRegistrationStore.of({
        register: (registration) =>
          Effect.sync(() => {
            storedTargets.push(registration.target);
          }),
        setRoutes: () => Effect.void,
        remove: () => Effect.void,
        setEnabled: () => Effect.void,
        forgetRemoved: Effect.void,
        setPinned: () => Effect.void,
      }),
    ),
    Layer.succeed(
      Persistence.EnvironmentCacheStore,
      Persistence.EnvironmentCacheStore.of({
        loadShell: () => Effect.succeedNone,
        saveShell: () => Effect.void,
        loadThread: () => Effect.succeedNone,
        saveThread: () => Effect.void,
        removeThread: () => Effect.void,
        loadServerConfig: () => Effect.succeedNone,
        saveServerConfig: () => Effect.void,
        loadVcsRefs: () => Effect.succeedNone,
        saveVcsRefs: () => Effect.void,
        removeVcsRefs: () => Effect.void,
        clearVcsRefs: () => Effect.void,
        clear: () => Effect.void,
      }),
    ),
  );

  const layerCapabilities = Layer.succeedContext(
    Context.make(
      ClientCapabilities.CloudSession,
      ClientCapabilities.CloudSession.of({
        identity: Effect.succeedSome({ accountId: "account-test" }),
        clerkToken: Effect.succeed("test-clerk-token"),
      }),
    ).pipe(
      Context.add(
        ClientCapabilities.AnalyticsDevice,
        ClientCapabilities.AnalyticsDevice.of({ id: Effect.succeedNone }),
      ),
      Context.add(
        ClientCapabilities.PrimaryEnvironmentAuth,
        ClientCapabilities.PrimaryEnvironmentAuth.of({ bearerToken: Effect.succeedNone }),
      ),
      Context.add(
        ClientCapabilities.RelayDeviceIdentity,
        ClientCapabilities.RelayDeviceIdentity.of({ deviceId: Effect.succeedNone }),
      ),
      Context.add(
        ClientCapabilities.ClientPresentation,
        ClientCapabilities.ClientPresentation.of({ metadata: { surface: "web" } }),
      ),
      Context.add(
        ClientCapabilities.SshEnvironmentGateway,
        ClientCapabilities.SshEnvironmentGateway.of({
          provision: () => Effect.die(new Error("Unexpected SSH provision call")),
          prepare: () => Effect.die(new Error("Unexpected SSH prepare call")),
          disconnect: () => Effect.void,
        }),
      ),
    ),
  );

  const layerPlatform = Layer.mergeAll(
    layerWebSocket,
    layerHttp,
    layerManagedRelay,
    layerSigner,
    layerStores,
    layerCapabilities,
    Connectivity.layer({ status: Effect.succeed("online"), changes: Stream.empty }),
    Wakeups.layer({ changes: Stream.empty }),
    Layer.succeed(
      PlatformConnectionSource.PlatformConnectionSource,
      PlatformConnectionSource.PlatformConnectionSource.of({ registrations: Stream.empty }),
    ),
  );

  const connectionContext = yield* Layer.build(Connection.layer.pipe(Layer.provide(layerPlatform)));
  const registry = Context.get(connectionContext, EnvironmentRegistry.EnvironmentRegistry);
  yield* registry.register(new RelayConnectionRegistration({ target: MINE_TARGET }));
  const supervisor = yield* registry.run(MINE_ENV_ID, EnvironmentSupervisor.EnvironmentSupervisor);

  return {
    origin,
    relay,
    supervisor,
    peerSocketCloseEvents,
    isEnvTunnelConnected: () => envTunnel?.isConnected() ?? false,
    nextPeerSocketClose: () => {
      const promise = new Promise<CloseEvent>((resolve) => {
        nextCloseWaiters.push(resolve);
      });
      return Effect.promise(() => promise);
    },
    fetchOverActiveBrowserTunnel: (path: string) =>
      Effect.promise(async () => {
        if (!activeHost) throw new Error("No active browser tunnel");
        return tunnelFetch(`https://${activeHost}${path}`);
      }),
    abortActiveBrowserTunnel: () =>
      Effect.promise(async () => {
        const host = activeHost;
        const peer = host ? peers.get(host) : undefined;
        tunnels.clear();
        if (host) peers.delete(host);
        activeHost = null;
        if (peer) await peer.close();
      }),
    stopEnvTunnel: () =>
      Effect.promise(async () => {
        if (!envTunnel) return;
        const current = envTunnel;
        envTunnel = null;
        await current.stop();
      }),
    restartEnvTunnel: () =>
      Effect.gen(function* () {
        if (envTunnel) return;
        envTunnel = yield* startEnvTunnel();
      }),
  };
});

describe("browser libp2p tunnel E2E reconnect lifecycle", () => {
  it.live(
    "keeps a relayed browser-tunnel RPC session continuously connected across multiple 10s monitor ticks",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

        const harness = yield* makeFullStackHarness();
        const watcher = yield* watchStates(harness.supervisor.state);
        const connectedState = yield* watcher.awaitFrom(0, (state) => state.phase === "connected");
        expect(connectedState.generation).toBe(1);
        expect(presentConnectionState(connectedState)).toEqual({
          phase: "connected",
          error: null,
          traceId: null,
        });
        expect(
          presentConnectionDiagnosis({
            hostLabel: MINE_LABEL,
            state: connectedState,
            via: "relay",
          }),
        ).toBeNull();
        expect(harness.origin.httpPaths).toEqual(
          expect.arrayContaining([
            "GET /.well-known/t3/environment",
            "POST /oauth/token",
            "POST /api/auth/websocket-ticket/rpc",
          ]),
        );

        const connectedMark = watcher.states.length;

        const activeSession = Option.getOrThrow(
          yield* SubscriptionRef.get(harness.supervisor.session),
        );
        const configStarted = yield* Deferred.make<void>();
        const receivedUpdates: ServerConfigStreamEvent[] = [];
        const updateWaiters: Array<(event: ServerConfigStreamEvent) => void> = [];
        yield* activeSession.subscribeServerConfig({}).pipe(
          Stream.runForEach((event) =>
            event.type === "snapshot"
              ? Deferred.succeed(configStarted, undefined).pipe(Effect.asVoid)
              : Effect.sync(() => {
                  receivedUpdates.push(event);
                  updateWaiters.shift()?.(event);
                }),
          ),
          Effect.forkScoped,
        );
        yield* Deferred.await(configStarted);

        // Advance across three 10s libp2p ConnectionMonitor intervals while exchanging live RPCs & HTTP fetches.
        for (const tick of [1, 2, 3]) {
          yield* Effect.promise(() => vi.advanceTimersByTimeAsync(10_000));
          yield* activeSession.probe;

          const nextUpdate = Effect.promise(
            () =>
              new Promise<ServerConfigStreamEvent>((resolve) => {
                updateWaiters.push(resolve);
              }),
          );
          harness.origin.pushConfigEvent({
            version: 1,
            type: "keybindingsUpdated",
            payload: {
              keybindings: [
                {
                  command: "terminal.toggle",
                  shortcut: {
                    key: String(tick),
                    metaKey: false,
                    ctrlKey: false,
                    shiftKey: false,
                    altKey: false,
                    modKey: true,
                  },
                },
              ],
              issues: [],
            },
          });
          const update = yield* nextUpdate;
          expect(update.type).toBe("keybindingsUpdated");

          const healthRes = yield* harness.fetchOverActiveBrowserTunnel("/healthz");
          expect(healthRes.status).toBe(200);
        }

        const finalState = yield* SubscriptionRef.get(harness.supervisor.state);
        expect(finalState.phase).toBe("connected");
        expect(finalState.generation).toBe(1);
        expect(
          watcher.states.slice(connectedMark).some((state) => state.phase !== "connected"),
        ).toBe(false);
        expect(harness.peerSocketCloseEvents).toHaveLength(0);
        expect(harness.origin.getWsCloseCount()).toBe(0);
        expect(harness.origin.getProbeCount()).toBe(3);
        expect(receivedUpdates).toHaveLength(3);
        expect(
          presentConnectionDiagnosis({
            hostLabel: MINE_LABEL,
            state: finalState,
            via: "relay",
          }),
        ).toBeNull();
      }),
  );

  it.live(
    "transitions to Reconnecting and recovers automatically when an active browser tunnel connection aborts while mine's relay tunnel stays healthy",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeFullStackHarness();
        const watcher = yield* watchStates(harness.supervisor.state);
        const initialState = yield* watcher.awaitFrom(0, (state) => state.phase === "connected");
        expect(initialState.generation).toBe(1);

        const firstSession = Option.getOrThrow(
          yield* SubscriptionRef.get(harness.supervisor.session),
        );
        yield* firstSession.probe;

        const mark = watcher.states.length;
        const closePromise = harness.nextPeerSocketClose();

        // Abort the client-side browser tunnel transport while mine's own relay reservation stays online.
        yield* harness.abortActiveBrowserTunnel();

        const closeEvent = yield* closePromise;
        expect(closeEvent).toMatchObject({ code: 1006, wasClean: false });

        const reconnectingState = yield* watcher.awaitFrom(
          mark,
          (state) =>
            state.phase === "backoff" || (state.phase === "connecting" && state.attempt >= 2),
        );
        const presentation = presentConnectionState(reconnectingState);
        expect(presentation.phase).toBe("reconnecting");
        expect(connectionStatusText(presentation)).toContain("Reconnecting...");
        expect(harness.isEnvTunnelConnected()).toBe(true);
        expect(harness.relay.isEndpointConnected(MINE_LABEL)).toBe(true);

        const recoveredState = yield* watcher.awaitFrom(
          mark,
          (state) => state.phase === "connected" && state.generation === 2,
        );
        expect(recoveredState.phase).toBe("connected");
        expect(recoveredState.generation).toBe(2);
        expect(
          presentConnectionDiagnosis({
            hostLabel: MINE_LABEL,
            state: recoveredState,
            via: "relay",
          }),
        ).toBeNull();

        const secondSession = Option.getOrThrow(
          yield* SubscriptionRef.get(harness.supervisor.session),
        );
        yield* secondSession.probe;
        expect(harness.origin.getProbeCount()).toBe(2);
      }),
  );

  it.live(
    "reports \"This device can't reach mine's tunnel\" on a genuine tunnel outage and recovers once the tunnel returns",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeFullStackHarness();
        const watcher = yield* watchStates(harness.supervisor.state);
        const initialState = yield* watcher.awaitFrom(0, (state) => state.phase === "connected");
        expect(initialState.generation).toBe(1);

        const mark = watcher.states.length;
        const closePromise = harness.nextPeerSocketClose();

        // Genuine tunnel disconnect: stop mine's environment tunnel while the relay remains up.
        yield* harness.stopEnvTunnel();

        const closeEvent = yield* closePromise;
        expect(closeEvent).toMatchObject({ code: 1006, wasClean: false });

        const failedState = yield* watcher.awaitFrom(
          mark,
          (state) =>
            (state.phase === "backoff" || state.phase === "connecting") &&
            state.lastFailure !== null,
        );
        const presentation = presentConnectionState(failedState);
        expect(presentation.phase).toBe("reconnecting");
        expect(presentation.error).not.toBeNull();

        const diagnosis = presentConnectionDiagnosis({
          hostLabel: MINE_LABEL,
          state: failedState,
          via: "relay",
        });
        expect(diagnosis).not.toBeNull();
        expect(diagnosis?.headline).toBe("This device can't reach mine's tunnel");
        expect(diagnosis?.hops.map((hop) => `${hop.hop}:${hop.result}`)).toEqual([
          "device:ok",
          "relay:ok",
          "tunnel:failed",
          "server:unchecked",
        ]);

        // Restore mine's environment tunnel with the same peer identity and verify full recovery.
        const recoverMark = watcher.states.length;
        yield* harness.restartEnvTunnel();
        yield* harness.supervisor.retryNow;

        const recoveredState = yield* watcher.awaitFrom(
          recoverMark,
          (state) => state.phase === "connected" && state.generation === 2,
        );
        expect(recoveredState.phase).toBe("connected");
        expect(recoveredState.generation).toBe(2);
        expect(
          presentConnectionDiagnosis({
            hostLabel: MINE_LABEL,
            state: recoveredState,
            via: "relay",
          }),
        ).toBeNull();

        const recoveredSession = Option.getOrThrow(
          yield* SubscriptionRef.get(harness.supervisor.session),
        );
        yield* recoveredSession.probe;
        expect(harness.origin.getProbeCount()).toBe(1);
      }),
  );
});
