// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- libp2p-tunnel is a standalone transport package with no Effect dependency.
import { raceSignal } from "race-signal";
import type { Connection, Libp2p, PeerId } from "@libp2p/interface";

export type ActivePeerTransport = "direct" | "relay" | "disconnected";

const STREAM_NEGOTIATION_TIMEOUT_MS = 8_000;

export const isRelayRejection = (error: unknown): boolean =>
  error instanceof AggregateError
    ? error.errors.length > 0 && error.errors.every(isRelayRejection)
    : error instanceof Error && error.name === "InvalidMessageError";

export function evictStaleRelayConnections(node: Libp2p, targetPeer: PeerId, reason: string) {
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
