// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- libp2p-tunnel is a standalone transport package with no Effect dependency.
import { CODE_P2P, CODE_P2P_CIRCUIT, multiaddr } from "@multiformats/multiaddr";
import { raceSignal } from "race-signal";
import type { Connection, Libp2p, PeerId } from "@libp2p/interface";

import { runTimedDial, type DialAttemptLog } from "./diagnostics.ts";

export type ActivePeerTransport = "direct" | "relay" | "disconnected";

const STREAM_NEGOTIATION_TIMEOUT_MS = 8_000;

const isRelayRejection = (error: unknown): boolean =>
  error instanceof AggregateError
    ? error.errors.length > 0 && error.errors.every(isRelayRejection)
    : error instanceof Error && error.name === "InvalidMessageError";

// libp2p coalesces pending dials by destination peer and tries its addresses serially.
// Race the first hops instead, then open the circuit over an established relay connection.
async function raceRelays(node: Libp2p, addresses: readonly string[], lifetime: AbortSignal) {
  const finished = new AbortController();
  const signal = AbortSignal.any([lifetime, finished.signal, AbortSignal.timeout(10_000)]);
  if (addresses.length === 0) throw new Error("No relay addresses available");
  if (addresses.length === 1) return node.dial(multiaddr(addresses[0]!), { signal });

  const parallel = Math.min(4, addresses.length);
  let next = parallel;
  let pendingCircuit: Promise<Connection> | undefined;
  let circuitsTried = 0;
  // Reserve half the overall budget for the final circuit and first-hop handshakes.
  const hopTimeout = Math.min(3_000, Math.ceil(5_000 / (addresses.length - 1)));
  const dial = async (index: number): Promise<Connection> => {
    if (index > 0 && !signal.aborted) {
      const delay = AbortSignal.any([signal, AbortSignal.timeout(index * 200)]);
      await new Promise<void>((resolve) =>
        delay.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    for (;;) {
      signal.throwIfAborted();
      try {
        const circuit = multiaddr(addresses[index]!);
        const relay = circuit.decapsulateCode(CODE_P2P_CIRCUIT);
        if (relay.getComponents().at(-1)?.code !== CODE_P2P) {
          throw new Error("Relay address is missing its peer ID");
        }
        await node.dial(relay, {
          signal:
            next < addresses.length
              ? AbortSignal.any([signal, AbortSignal.timeout(2_000)])
              : signal,
        });
        // Separate the destination dials so a relay that stalls during HOP cannot
        // make libp2p attach the next ready circuit to the same timed-out request.
        const open = () => {
          circuitsTried += 1;
          return node.dial(circuit, {
            signal:
              circuitsTried < addresses.length
                ? AbortSignal.any([signal, AbortSignal.timeout(hopTimeout)])
                : signal,
          });
        };
        pendingCircuit = pendingCircuit ? pendingCircuit.catch(open) : open();
        return await pendingCircuit;
      } catch (error) {
        if (next >= addresses.length) throw error;
        index = next++;
      }
    }
  };
  try {
    return await Promise.any(Array.from({ length: parallel }, (_, index) => dial(index)));
  } finally {
    finished.abort();
  }
}

export async function dialRelayCircuits(
  node: Libp2p,
  peer: PeerId,
  addresses: readonly string[],
  signal: AbortSignal,
  attempts: DialAttemptLog,
) {
  try {
    return await runTimedDial(
      attempts,
      "relay",
      addresses,
      () => raceRelays(node, addresses, signal),
      (conn) => conn.remoteAddr.toString(),
    );
  } catch (error) {
    if (
      !signal.aborted &&
      !isRelayRejection(error) &&
      node.getConnections(peer).every((conn) => conn.status !== "open")
    ) {
      evictStaleRelayConnections(node, peer, "Relay dial failed; evicting stale relay connection");
    }
    throw error;
  }
}

function evictStaleRelayConnections(node: Libp2p, targetPeer: PeerId, reason: string) {
  for (const other of node.getConnections()) {
    if (!other.remotePeer.equals(targetPeer)) {
      other.abort(new Error(reason));
    }
  }
}

export function createPeerConnector(options: {
  readonly node: Libp2p;
  readonly peer: PeerId;
  readonly preferDirect: boolean;
  readonly dial: (signal: AbortSignal) => Promise<Connection>;
  readonly canUpgrade?: () => boolean;
  readonly upgradeDirect?: (signal: AbortSignal) => Promise<Connection>;
  readonly upgradeIntervalMs?: number;
}) {
  const lifetime = new AbortController();
  const upgradeIntervalMs = options.upgradeIntervalMs ?? 30_000;
  let dialing: Promise<Connection> | undefined;
  let upgrading: Promise<unknown> | undefined;
  let lastUpgradeAttempt = 0;

  const selectPreferredConnection = (): Connection | undefined => {
    const open = options.node.getConnections(options.peer).filter((conn) => conn.status === "open");
    if (open.length === 0) return undefined;
    if (options.preferDirect) {
      const direct = open.find((conn) => conn.direct && conn.limits === undefined);
      if (direct) return direct;
    }
    return open[0];
  };

  const getActiveTransport = (): ActivePeerTransport => {
    const selected = selectPreferredConnection();
    if (!selected) return "disconnected";
    return selected.direct ? "direct" : "relay";
  };

  const ensureConnection = (): Promise<Connection> => {
    const existing = selectPreferredConnection();
    if (existing) {
      if (
        !existing.direct &&
        options.preferDirect &&
        options.upgradeDirect &&
        (options.canUpgrade?.() ?? true) &&
        !upgrading &&
        Date.now() - lastUpgradeAttempt > upgradeIntervalMs
      ) {
        lastUpgradeAttempt = Date.now();
        upgrading = options
          .upgradeDirect(lifetime.signal)
          .catch(() => {})
          .finally(() => {
            upgrading = undefined;
          });
      }
      return Promise.resolve(existing);
    }

    dialing ??= options.dial(lifetime.signal).finally(() => {
      dialing = undefined;
    });
    return dialing;
  };

  const evictStaleConnection = (conn: Connection, protocols: readonly string[]) => {
    // Keep connections carrying an established writable stream (e.g. a live
    // PeerWebSocket under transient load) so congestion never causes a drop.
    if (
      conn.streams.some(
        (stream) =>
          stream.status === "open" &&
          stream.writeStatus === "writable" &&
          stream.protocol !== undefined &&
          protocols.includes(stream.protocol),
      )
    ) {
      return;
    }
    conn.abort(new Error("Tunnel stream negotiation timed out"));
    if (!conn.direct) {
      evictStaleRelayConnections(
        options.node,
        options.peer,
        "Relay connection evicted after tunnel stall",
      );
    }
  };

  const openStream = async (protocol: string | string[], signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const conn = await raceSignal(ensureConnection(), signal);
    if (!conn.remotePeer.equals(options.peer)) {
      throw new Error("Unexpected environment peer");
    }
    const timeout = new AbortController();
    const timer = setTimeout(
      () => timeout.abort(new Error("Tunnel stream negotiation timed out")),
      STREAM_NEGOTIATION_TIMEOUT_MS,
    );
    if (typeof timer === "object" && timer !== null && "unref" in timer) {
      timer.unref();
    }
    try {
      const stream = await conn.newStream(protocol, {
        runOnLimitedConnection: true,
        signal: signal
          ? AbortSignal.any([signal, lifetime.signal, timeout.signal])
          : AbortSignal.any([lifetime.signal, timeout.signal]),
      });
      return {
        stream,
        transport: (conn.direct ? "direct" : "relay") as "direct" | "relay",
      };
    } catch (error) {
      if (timeout.signal.aborted && !lifetime.signal.aborted && !signal?.aborted) {
        evictStaleConnection(conn, Array.isArray(protocol) ? protocol : [protocol]);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  const close = async () => {
    lifetime.abort();
    await options.node.stop();
  };

  return {
    signal: lifetime.signal,
    ensureConnection,
    getActiveTransport,
    openStream,
    close,
  };
}
