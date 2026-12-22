import { openEnvironmentPeer } from "@covecode/libp2p-tunnel/desktop";
import { peerHttpClient } from "@covecode/libp2p-tunnel/http-client";
import { PeerLinkError } from "@t3tools/contracts";
import { RelayControlPlanePublicConfig } from "@t3tools/contracts/relay";
import { isLocalLoopbackHost, isTailnetHost } from "@t3tools/shared/hostClassification";
import {
  formatLibp2pPeerUrl,
  parseLibp2pPeerUrl,
  type Libp2pPeerAddress,
} from "@t3tools/shared/peerUrl";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

export interface ClientLibp2pTunnel {
  readonly fetch: (request: Request) => Promise<Response>;
  readonly stop: () => Promise<void>;
}

const openDefaultClientTunnel = async (options: {
  readonly targetPeerId: string;
  readonly relayMultiaddrs: readonly string[];
  readonly directMultiaddrs?: readonly string[];
}): Promise<ClientLibp2pTunnel> => {
  const peer = await openEnvironmentPeer(options);
  const client = peerHttpClient((signal) => peer.openFrameStream(signal));
  return {
    fetch: (request) => client.fetch(request),
    stop: () => peer.stop(),
  };
};

// `serveBrowserStream` rewrites Host to `cove.invalid` over plain HTTP, so OAuth
// issuer and resource metadata on the peer match this synthetic base URL.
const TUNNEL_HTTP_BASE_URL = "http://cove.invalid";
const RELAY_CACHE_TTL_MS = 60_000;
const RELAY_DISCOVERY_TIMEOUT = Duration.seconds(5);
const TUNNEL_IDLE_TTL_MS = 5 * 60 * 1000;
const MAX_IDLE_TUNNELS = 16;

class RelayDiscoveryError extends Schema.TaggedError<
  RelayDiscoveryError,
  { readonly brand: unique symbol }
>()("RelayDiscoveryError", {
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

const encodeAddressKey = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      relayMultiaddrs: Schema.Array(Schema.String),
      directMultiaddrs: Schema.Array(Schema.String),
    }),
  ),
);

interface RelayCacheEntry {
  readonly expiresAt: number;
  readonly relayMultiaddrs: ReadonlyArray<string>;
}

interface PooledTunnel {
  readonly peerId: string;
  readonly addressKey: string;
  readonly tunnelPromise: Promise<ClientLibp2pTunnel>;
  tunnel: ClientLibp2pTunnel | undefined;
  inFlight: number;
  lastUsedAt: number;
  retired: boolean;
  stopped: boolean;
}

export const CreateLibp2pClientTunnel = Context.Reference<typeof openDefaultClientTunnel>(
  "t3/peer/PeerTransport/CreateLibp2pClientTunnel",
  { defaultValue: () => openDefaultClientTunnel },
);

export class PeerTransport extends Context.Service<
  PeerTransport,
  {
    readonly normalizeUrl: (url: string) => Effect.Effect<string, PeerLinkError>;
    readonly endpointFor: (
      normalizedUrl: string,
    ) => Effect.Effect<{ readonly baseUrl: string; readonly httpClient: HttpClient.HttpClient }>;
  }
>()("t3/peer/PeerTransport") {}

const normalizePeerUrl = (url: string): Effect.Effect<string, PeerLinkError> => {
  const p2p = parseLibp2pPeerUrl(url);
  if (p2p !== null) {
    return Effect.succeed(formatLibp2pPeerUrl(p2p));
  }
  if (url.trim().toLowerCase().startsWith("libp2p:")) {
    return Effect.fail(
      new PeerLinkError({
        reason: "unreachable",
        message: "That address is not a valid Cove peer address.",
      }),
    );
  }
  const parsed = URL.parse(url);
  if (parsed === null || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
    return Effect.fail(
      new PeerLinkError({
        reason: "unreachable",
        // Never echo the raw URL: it may carry a username, password, or query.
        message: "That address is not an http or https address.",
      }),
    );
  }
  if (
    parsed.protocol === "http:" &&
    !isLocalLoopbackHost(parsed.hostname) &&
    !isTailnetHost(parsed.hostname)
  ) {
    return Effect.fail(
      new PeerLinkError({
        reason: "unreachable",
        message: `${parsed.origin} is plain http, which would send the link's credentials unencrypted. Use its https address, or its Tailscale address.`,
      }),
    );
  }
  return Effect.succeed(parsed.origin);
};

const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const createTunnel = yield* CreateLibp2pClientTunnel;
  const clock = yield* Clock.Clock;
  const baseFetchClient = Context.get(
    yield* Layer.build(FetchHttpClient.layer),
    HttpClient.HttpClient,
  );

  // Never follow redirects from an origin checked for credentials or relay config.
  const directPeerHttpClient = HttpClient.transform(httpClient, (response) =>
    Effect.provideService(response, FetchHttpClient.RequestInit, { redirect: "manual" }),
  );
  const discoveryClient = directPeerHttpClient.pipe(HttpClient.filterStatusOk);

  const relayCache = new Map<string, RelayCacheEntry>();
  const relayInFlight = new Map<
    string,
    Deferred.Deferred<ReadonlyArray<string> | undefined, RelayDiscoveryError>
  >();
  const relayGenerations = new Map<string, number>();

  const pool = new Map<string, PooledTunnel>();
  const allEntries = new Set<PooledTunnel>();
  let disposed = false;

  const invalidateRelay = (relayOrigin: string | undefined) => {
    if (relayOrigin === undefined) return;
    relayCache.delete(relayOrigin);
    relayInFlight.delete(relayOrigin);
    relayGenerations.set(relayOrigin, (relayGenerations.get(relayOrigin) ?? 0) + 1);
  };

  const stopEntry = (entry: PooledTunnel): Promise<void> => {
    entry.retired = true;
    allEntries.delete(entry);
    if (entry.stopped) return Promise.resolve();
    entry.stopped = true;
    if (entry.tunnel !== undefined) {
      return entry.tunnel.stop().catch(() => {});
    }
    return entry.tunnelPromise.then(
      (tunnel) => tunnel.stop().catch(() => {}),
      () => {},
    );
  };

  const evictIdleTunnels = (now: number) => {
    const idle: Array<PooledTunnel> = [];
    for (const entry of pool.values()) {
      if (entry.inFlight > 0) continue;
      if (now - entry.lastUsedAt > TUNNEL_IDLE_TTL_MS) {
        pool.delete(entry.peerId);
        void stopEntry(entry);
      } else {
        idle.push(entry);
      }
    }
    if (idle.length > MAX_IDLE_TUNNELS) {
      idle.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
      const excess = idle.length - MAX_IDLE_TUNNELS;
      for (let i = 0; i < excess; i++) {
        const entry = idle[i]!;
        pool.delete(entry.peerId);
        void stopEntry(entry);
      }
    }
  };

  const releaseEntry = (entry: PooledTunnel) => {
    entry.inFlight -= 1;
    entry.lastUsedAt = clock.currentTimeMillisUnsafe();
    if (entry.retired && entry.inFlight === 0) void stopEntry(entry);
    else evictIdleTunnels(entry.lastUsedAt);
  };

  // Fetch resolves at headers. A retired tunnel must outlive every open response body.
  const holdResponse = (entry: PooledTunnel, result: Response, signal: AbortSignal) => {
    if (!result.body) return result;
    const reader = result.body.getReader();
    entry.inFlight += 1;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const abort = () => {
          controller.error(signal.reason);
          void reader.cancel(signal.reason).catch(() => {});
        };
        const release = () => {
          signal.removeEventListener("abort", abort);
          releaseEntry(entry);
        };
        void reader.closed.then(release, release);
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      },
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    });
    return new Response(body, result);
  };

  const invalidateEntry = (entry: PooledTunnel, relayOrigin: string | undefined) => {
    if (pool.get(entry.peerId) === entry) {
      pool.delete(entry.peerId);
    }
    entry.retired = true;
    invalidateRelay(relayOrigin);
  };

  const acquireEntry = (
    peerId: string,
    addressKey: string,
    relayMultiaddrs: ReadonlyArray<string>,
    directMultiaddrs: ReadonlyArray<string>,
    now: number,
  ): PooledTunnel => {
    evictIdleTunnels(now);
    let existing = pool.get(peerId);
    if (existing !== undefined && existing.addressKey !== addressKey) {
      pool.delete(peerId);
      existing.retired = true;
      if (existing.inFlight === 0) {
        void stopEntry(existing);
      }
      existing = undefined;
    }
    if (existing === undefined) {
      const entry: PooledTunnel = {
        peerId,
        addressKey,
        tunnelPromise: createTunnel({
          targetPeerId: peerId,
          relayMultiaddrs,
          directMultiaddrs,
        }).then(
          (tunnel) => {
            if (entry.stopped || disposed) {
              void tunnel.stop().catch(() => {});
              throw new Error("Peer tunnel closed");
            }
            entry.tunnel = tunnel;
            return tunnel;
          },
          (error) => {
            if (pool.get(peerId) === entry) {
              pool.delete(peerId);
            }
            entry.retired = true;
            entry.stopped = true;
            allEntries.delete(entry);
            throw error;
          },
        ),
        tunnel: undefined,
        inFlight: 0,
        lastUsedAt: now,
        retired: false,
        stopped: false,
      };
      pool.set(peerId, entry);
      allEntries.add(entry);
      existing = entry;
    }
    existing.inFlight += 1;
    existing.lastUsedAt = now;
    return existing;
  };

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      disposed = true;
      pool.clear();
      const entries = [...allEntries];
      allEntries.clear();
      yield* Effect.forEach(entries, (entry) => Effect.promise(() => stopEntry(entry)), {
        concurrency: 8,
        discard: true,
      });
    }),
  );

  const fetchControlPlane = Effect.fn("PeerTransport.fetchControlPlane")(function* (
    relayOrigin: string,
  ) {
    return yield* discoveryClient.get(`${relayOrigin}/.well-known/cove-control-plane`).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(RelayControlPlanePublicConfig)),
      Effect.scoped,
      Effect.timeout(RELAY_DISCOVERY_TIMEOUT),
      Effect.map((config) => (config.libp2p.enabled ? config.libp2p.relayMultiaddrs : [])),
      Effect.mapError(
        (cause) =>
          new RelayDiscoveryError({
            detail: `Failed to discover libp2p relay configuration from ${relayOrigin}`,
            cause,
          }),
      ),
    );
  });

  const discoverRelay = Effect.fn("PeerTransport.discoverRelay")(function* (relayOrigin: string) {
    while (true) {
      const now = yield* Clock.currentTimeMillis;
      const cached = relayCache.get(relayOrigin);
      if (cached !== undefined && now < cached.expiresAt) {
        return cached.relayMultiaddrs;
      }
      const existing = relayInFlight.get(relayOrigin);
      if (existing !== undefined) {
        const result = yield* Deferred.await(existing);
        if (result !== undefined) return result;
        continue;
      }
      const generation = relayGenerations.get(relayOrigin) ?? 0;
      const deferred = yield* Deferred.make<
        ReadonlyArray<string> | undefined,
        RelayDiscoveryError
      >();
      relayInFlight.set(relayOrigin, deferred);
      return yield* fetchControlPlane(relayOrigin).pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* () {
            if (relayInFlight.get(relayOrigin) === deferred) {
              relayInFlight.delete(relayOrigin);
            }
            if (Exit.isSuccess(exit)) {
              const finishedAt = yield* Clock.currentTimeMillis;
              if ((relayGenerations.get(relayOrigin) ?? 0) === generation) {
                relayCache.set(relayOrigin, {
                  expiresAt: finishedAt + RELAY_CACHE_TTL_MS,
                  relayMultiaddrs: exit.value,
                });
              }
              yield* Deferred.succeed(deferred, exit.value);
            } else if (Cause.hasInterruptsOnly(exit.cause)) {
              yield* Deferred.succeed(deferred, undefined);
            } else {
              yield* Deferred.failCause(deferred, exit.cause);
            }
          }),
        ),
      );
    }
  });

  const resolveRelayMultiaddrs = Effect.fn("PeerTransport.resolveRelayMultiaddrs")(function* (
    p2p: Libp2pPeerAddress,
  ) {
    if (p2p.relayOrigin === undefined) {
      return p2p.relayMultiaddrs;
    }
    const discovered = yield* discoverRelay(p2p.relayOrigin).pipe(
      Effect.catch((error) =>
        p2p.relayMultiaddrs.length > 0 || p2p.directMultiaddrs.length > 0
          ? Effect.succeed<ReadonlyArray<string>>([])
          : Effect.fail(error),
      ),
    );
    const merged = [...new Set([...discovered, ...p2p.relayMultiaddrs])];
    if (merged.length === 0 && p2p.directMultiaddrs.length === 0) {
      return yield* new RelayDiscoveryError({
        detail: `No libp2p relay addresses available from ${p2p.relayOrigin}`,
      });
    }
    return merged;
  });

  const makeTunnelHttpClient = (p2p: Libp2pPeerAddress): HttpClient.HttpClient =>
    HttpClient.transform(baseFetchClient, (response, request) =>
      Effect.gen(function* () {
        if (disposed) {
          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              cause: new Error("PeerTransport closed"),
            }),
          });
        }
        const relayMultiaddrs = yield* resolveRelayMultiaddrs(p2p).pipe(
          Effect.mapError(
            (cause) =>
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({ request, cause }),
              }),
          ),
        );
        const addressKey = encodeAddressKey({
          relayMultiaddrs,
          directMultiaddrs: p2p.directMultiaddrs,
        });
        return yield* Effect.acquireUseRelease(
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            disposed
              ? Effect.fail(
                  new HttpClientError.HttpClientError({
                    reason: new HttpClientError.TransportError({
                      request,
                      cause: new Error("PeerTransport closed"),
                    }),
                  }),
                )
              : Effect.succeed(
                  acquireEntry(p2p.peerId, addressKey, relayMultiaddrs, p2p.directMultiaddrs, now),
                ),
          ),
          (entry) =>
            Effect.gen(function* () {
              const tunnel = yield* Effect.tryPromise({
                try: () => entry.tunnelPromise,
                catch: (cause) =>
                  new HttpClientError.HttpClientError({
                    reason: new HttpClientError.TransportError({ request, cause }),
                  }),
              }).pipe(
                Effect.tapError(() => Effect.sync(() => invalidateEntry(entry, p2p.relayOrigin))),
              );
              const tunnelFetch: typeof globalThis.fetch = async (input, init) => {
                const webRequest =
                  input instanceof Request && init === undefined ? input : new Request(input, init);
                try {
                  const result = await tunnel.fetch(webRequest);
                  return holdResponse(entry, result, webRequest.signal);
                } catch (error) {
                  if (!webRequest.signal.aborted) {
                    invalidateEntry(entry, p2p.relayOrigin);
                  }
                  throw error;
                }
              };
              return yield* response.pipe(
                Effect.provideService(FetchHttpClient.Fetch, tunnelFetch),
                Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
              );
            }),
          (entry) => Effect.sync(() => releaseEntry(entry)),
        );
      }),
    );

  const normalizeUrl = Effect.fn("PeerTransport.normalizeUrl")(function (url: string) {
    return normalizePeerUrl(url);
  });

  const endpointFor = Effect.fn("PeerTransport.endpointFor")(function (normalizedUrl: string) {
    const p2p = parseLibp2pPeerUrl(normalizedUrl);
    if (p2p === null) {
      return Effect.succeed({
        baseUrl: normalizedUrl,
        httpClient: directPeerHttpClient,
      });
    }
    return Effect.succeed({
      baseUrl: TUNNEL_HTTP_BASE_URL,
      httpClient: makeTunnelHttpClient(p2p),
    });
  });

  return PeerTransport.of({ normalizeUrl, endpointFor });
});

export const layer: Layer.Layer<PeerTransport, never, HttpClient.HttpClient> = Layer.effect(
  PeerTransport,
  make,
);
