// oxlint-disable effecttsgo/global-date -- libp2p-tunnel is a standalone transport package with no Effect dependency.
import type { Connection } from "@libp2p/interface";

export type P2pActiveTransport = "direct" | "relay" | "disconnected";

export interface P2pConnectionSnapshot {
  readonly id: string;
  readonly remotePeer: string;
  readonly remoteAddr: string;
  readonly status: string;
  readonly direction: "inbound" | "outbound";
  readonly direct: boolean;
  readonly limited: boolean;
  readonly streams: number;
}

export type P2pDialAttemptPhase = "direct" | "refresh-direct" | "mdns" | "relay" | "upgrade-direct";

export interface P2pDialAttempt {
  readonly at: string;
  readonly phase: P2pDialAttemptPhase;
  readonly outcome: "ok" | "error";
  readonly durationMs: number;
  readonly addresses: readonly string[];
  readonly remoteAddr?: string;
  readonly error?: string;
}

export interface ClientP2pTunnelDiagnostics {
  readonly localPeerId: string;
  readonly targetPeerId: string;
  readonly transport: P2pActiveTransport;
  readonly mode: "p2p" | "relay" | "lan";
  readonly connections: readonly P2pConnectionSnapshot[];
  readonly directMultiaddrs: readonly string[];
  readonly relayMultiaddrs: readonly string[];
  readonly discoveredMultiaddrs?: readonly string[];
  readonly attempts: readonly P2pDialAttempt[];
  readonly lastError?: string;
}

export interface EnvironmentTunnelDiagnostics {
  readonly peerId: string;
  readonly state: "connecting" | "connected" | "reconnecting" | "stopped";
  readonly enableP2p: boolean;
  readonly readyConnections: number;
  readonly configuredRelays: readonly string[];
  readonly directMultiaddrs: readonly string[];
  readonly circuitMultiaddrs: readonly string[];
  readonly connections: readonly P2pConnectionSnapshot[];
  readonly lastError?: string;
}

export interface DialAttemptLog {
  record: (entry: P2pDialAttempt) => void;
  list: () => readonly P2pDialAttempt[];
  lastError: () => string | undefined;
}

/** Captures serializable connection fields from live libp2p connections. */
export function snapshotConnections(connections: readonly Connection[]): P2pConnectionSnapshot[] {
  return connections.map((connection) => ({
    id: connection.id,
    remotePeer: connection.remotePeer.toString(),
    remoteAddr: connection.remoteAddr.toString(),
    status: connection.status,
    direction: connection.direction,
    direct: connection.direct,
    limited: connection.limits !== undefined,
    streams: connection.streams.length,
  }));
}

/** Keeps a bounded ring buffer of recent dial attempts and the most recent failure. */
export function createDialAttemptLog(maxEntries = 20): DialAttemptLog {
  const entries: P2pDialAttempt[] = [];
  let recentError: string | undefined;

  return {
    record(entry) {
      entries.push(entry);
      if (entries.length > maxEntries) {
        entries.splice(0, entries.length - maxEntries);
      }
      recentError = entry.outcome === "error" ? entry.error : undefined;
    },
    list() {
      return [...entries];
    },
    lastError() {
      return recentError;
    },
  };
}

/** Times a single dial or address-refresh attempt and records its outcome. */
export async function runTimedDial<T>(
  log: DialAttemptLog,
  phase: P2pDialAttemptPhase,
  addresses: readonly string[],
  fn: () => Promise<T>,
  extractRemoteAddr?: (result: T) => string | undefined,
): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await fn();
    const remoteAddr = extractRemoteAddr?.(result);
    log.record({
      at: new Date().toISOString(),
      phase,
      outcome: "ok",
      durationMs: Date.now() - startedAt,
      addresses,
      ...(remoteAddr !== undefined ? { remoteAddr } : {}),
    });
    return result;
  } catch (error) {
    log.record({
      at: new Date().toISOString(),
      phase,
      outcome: "error",
      durationMs: Date.now() - startedAt,
      addresses,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
