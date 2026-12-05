import type { LanPeer } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import type { RelayClientEnvironmentRecord, RelayManagedEndpoint } from "@t3tools/contracts/relay";

const nowIso = () => DateTime.formatIso(DateTime.nowUnsafe());

const MAX_INACTIVE_TUNNEL_RECORDS = 20;

export interface EnvironmentTunnelDial {
  readonly discoveryBaseUrl?: string;
  readonly peerId: string;
  readonly direct: readonly string[];
  readonly relays: readonly string[];
}

export interface ClientTunnelConnectionSnapshot {
  readonly id: string;
  readonly remotePeer: string;
  readonly remoteAddr: string;
  readonly status: string;
  readonly direction: "inbound" | "outbound";
  readonly direct: boolean;
  readonly limited: boolean;
  readonly streams: number;
}

export interface ClientTunnelDialAttempt {
  readonly at: string;
  readonly phase: "direct" | "refresh-direct" | "mdns" | "relay" | "upgrade-direct";
  readonly outcome: "ok" | "error";
  readonly durationMs: number;
  readonly addresses: readonly string[];
  readonly remoteAddr?: string;
  readonly error?: string;
}

export interface ClientTunnelLiveInspection {
  readonly localPeerId: string;
  readonly targetPeerId: string;
  readonly transport: "direct" | "relay" | "disconnected";
  readonly mode: "p2p" | "relay" | "lan";
  readonly connections: readonly ClientTunnelConnectionSnapshot[];
  readonly directMultiaddrs: readonly string[];
  readonly relayMultiaddrs: readonly string[];
  readonly discoveredMultiaddrs?: readonly string[];
  readonly attempts: readonly ClientTunnelDialAttempt[];
  readonly lastError?: string;
}

export type ClientTunnelLifecycleState = "connecting" | "connected" | "failed" | "closed";

export interface ClientTunnelRecord {
  readonly key: string;
  readonly kind: "managed" | "lan";
  readonly environmentId: string | null;
  readonly peerId: string;
  readonly discoveryBaseUrl: string | null;
  readonly directMultiaddrs: readonly string[];
  readonly relayMultiaddrs: readonly string[];
  readonly state: ClientTunnelLifecycleState;
  readonly startedAt: string;
  readonly connectedAt: string | null;
  readonly updatedAt: string;
  readonly lastError: string | null;
  readonly live: ClientTunnelLiveInspection | null;
}

export interface OpenEnvironmentTunnel {
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly close: () => void;
  readonly inspect?: () =>
    | ClientTunnelLiveInspection
    | null
    | Promise<ClientTunnelLiveInspection | null>;
}

export class LanPeerTransport extends Context.Service<
  LanPeerTransport,
  {
    readonly openPairing: (
      peer: LanPeer & { readonly discoveryBaseUrl: string },
    ) => Promise<OpenEnvironmentTunnel>;
    readonly prepare: (
      peer: LanPeer & { readonly discoveryBaseUrl: string },
    ) => Promise<OpenEnvironmentTunnel>;
    readonly release: (peerId: string) => void;
  }
>()("@t3tools/client-runtime/relay/environmentTunnel/LanPeerTransport") {}

type LiveTunnel = OpenEnvironmentTunnel & {
  readonly updateAddresses: (input: EnvironmentTunnelDial) => void | Promise<void>;
};

interface StoredTunnelEntry {
  readonly record: ClientTunnelRecord;
  readonly tunnel?: OpenEnvironmentTunnel;
  readonly token: symbol;
}

export interface VerifyEnvironmentPeerContext {
  readonly environmentLabel?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

export function createEnvironmentTunnels(platform: {
  readonly verifyPeer: (
    environmentId: string,
    peerId: string,
    context?: VerifyEnvironmentPeerContext,
  ) => Promise<void>;
  readonly open: (input: EnvironmentTunnelDial) => Promise<LiveTunnel>;
}) {
  interface Session {
    readonly token: symbol;
    readonly abortController: AbortController;
    requested: EnvironmentTunnelDial;
    applied: EnvironmentTunnelDial;
    pending: Promise<LiveTunnel>;
    updates?: Promise<LiveTunnel>;
  }
  const active = new Map<string, Session>();
  const activePairings = new Map<string, symbol>();
  const observed = new Map<string, RelayManagedEndpoint>();
  const observedLabels = new Map<string, string>();
  const records = new Map<string, StoredTunnelEntry>();
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const isEntryActive = (key: string, entry: StoredTunnelEntry) =>
    active.has(key) ||
    activePairings.has(key) ||
    entry.record.state === "connecting" ||
    entry.record.state === "connected";

  const pruneRecords = () => {
    let inactiveCount = 0;
    for (const [key, entry] of records) {
      if (!isEntryActive(key, entry)) inactiveCount += 1;
    }
    if (inactiveCount <= MAX_INACTIVE_TUNNEL_RECORDS) return;
    for (const [key, entry] of records) {
      if (inactiveCount <= MAX_INACTIVE_TUNNEL_RECORDS) break;
      if (!isEntryActive(key, entry)) {
        records.delete(key);
        inactiveCount -= 1;
      }
    }
  };

  const putRecord = (key: string, entry: StoredTunnelEntry) => {
    records.delete(key);
    records.set(key, entry);
    pruneRecords();
    notify();
  };

  const startRecord = (
    recordKey: string,
    kind: "managed" | "lan",
    environmentId: string | null,
    input: EnvironmentTunnelDial,
  ): symbol => {
    const token = Symbol(recordKey);
    const startedAt = nowIso();
    putRecord(recordKey, {
      token,
      record: {
        key: recordKey,
        kind,
        environmentId,
        peerId: input.peerId,
        discoveryBaseUrl: input.discoveryBaseUrl ?? null,
        directMultiaddrs: [...input.direct],
        relayMultiaddrs: [...input.relays],
        state: "connecting",
        startedAt,
        connectedAt: null,
        updatedAt: startedAt,
        lastError: null,
        live: null,
      },
    });
    return token;
  };

  const markConnected = (
    recordKey: string,
    token: symbol,
    tunnel: OpenEnvironmentTunnel,
    applied: EnvironmentTunnelDial,
  ) => {
    const existing = records.get(recordKey);
    if (!existing || existing.token !== token) return;
    const connectedAt = nowIso();
    putRecord(recordKey, {
      token,
      tunnel,
      record: {
        ...existing.record,
        discoveryBaseUrl: applied.discoveryBaseUrl ?? null,
        directMultiaddrs: [...applied.direct],
        relayMultiaddrs: [...applied.relays],
        state: "connected",
        connectedAt,
        updatedAt: connectedAt,
        lastError: null,
      },
    });
  };

  const markAddressesUpdated = (
    recordKey: string,
    token: symbol,
    applied: EnvironmentTunnelDial,
  ) => {
    const existing = records.get(recordKey);
    if (!existing || existing.token !== token) return;
    putRecord(recordKey, {
      token,
      ...(existing.tunnel ? { tunnel: existing.tunnel } : {}),
      record: {
        ...existing.record,
        discoveryBaseUrl: applied.discoveryBaseUrl ?? null,
        directMultiaddrs: [...applied.direct],
        relayMultiaddrs: [...applied.relays],
        updatedAt: nowIso(),
      },
    });
  };

  const markFailed = (recordKey: string, token: symbol, error: unknown) => {
    const existing = records.get(recordKey);
    if (!existing || existing.token !== token) return;
    putRecord(recordKey, {
      token,
      record: {
        ...existing.record,
        state: "failed",
        updatedAt: nowIso(),
        lastError: error instanceof Error ? error.message : String(error),
      },
    });
  };

  const markClosed = (key: string, token?: symbol) => {
    const existing = records.get(key);
    if (!existing) return;
    if (token !== undefined && existing.token !== token) return;
    if (existing.record.state === "closed" || existing.record.state === "failed") return;
    putRecord(key, {
      token: existing.token,
      record: {
        ...existing.record,
        state: "closed",
        updatedAt: nowIso(),
      },
    });
  };

  const sameList = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((entry, index) => entry === b[index]);
  const sameAddresses = (a: EnvironmentTunnelDial, b: EnvironmentTunnelDial) =>
    a.discoveryBaseUrl === b.discoveryBaseUrl &&
    sameList(a.direct, b.direct) &&
    sameList(a.relays, b.relays);

  function release(id: string) {
    const session = active.get(id);
    active.delete(id);
    if (session) {
      session.abortController.abort();
      markClosed(id, session.token);
    }
    void session?.pending.then(
      (tunnel) => tunnel.close(),
      () => {},
    );
  }

  function open(
    id: string,
    kind: "managed" | "lan",
    environmentId: string | null,
    input: EnvironmentTunnelDial,
    verify?: (signal: AbortSignal) => Promise<void>,
  ) {
    const current = active.get(id);
    if (current?.requested.peerId === input.peerId) {
      current.requested = input;
      if (current.updates) return current.updates;
      if (sameAddresses(current.applied, input)) return current.pending;
      const pending = current.pending.then(async (tunnel) => {
        try {
          while (active.get(id) === current) {
            const latest = current.requested;
            if (sameAddresses(current.applied, latest)) return tunnel;
            try {
              await tunnel.updateAddresses(latest);
            } catch (error) {
              if (!sameAddresses(latest, current.requested)) continue;
              throw error;
            }
            current.applied = latest;
            markAddressesUpdated(id, current.token, latest);
          }
          throw new Error("Tunnel connection changed");
        } finally {
          delete current.updates;
        }
      });
      current.updates = pending;
      return pending;
    }
    release(id);
    const token = startRecord(id, kind, environmentId, input);
    const abortController = new AbortController();
    const connect = async (): Promise<LiveTunnel> => {
      if (active.get(id) !== session) {
        throw new Error("Tunnel connection changed");
      }
      await verify?.(abortController.signal);
      while (active.get(id) === session) {
        const latest = session.requested;
        let tunnel: LiveTunnel;
        try {
          tunnel = await platform.open(latest);
        } catch (error) {
          if (!sameAddresses(latest, session.requested)) continue;
          throw error;
        }
        if (active.get(id) === session) {
          session.applied = latest;
          markConnected(id, token, tunnel, latest);
          return tunnel;
        }
        tunnel.close();
      }
      throw new Error("Tunnel connection changed");
    };
    const session: Session = {
      token,
      abortController,
      requested: input,
      applied: input,
      pending: Promise.resolve()
        .then(connect)
        .catch((error) => {
          if (active.get(id) === session) {
            active.delete(id);
            markFailed(id, token, error);
          }
          throw error;
        }),
    };
    active.set(id, session);
    return session.pending;
  }

  return {
    lan: LanPeerTransport.of({
      openPairing: async (peer) => {
        const recordKey = "lan-pairing:" + peer.peerId;
        const input: EnvironmentTunnelDial = { ...peer, relays: [] };
        const token = startRecord(recordKey, "lan", null, input);
        activePairings.set(recordKey, token);
        try {
          const tunnel = await platform.open(input);
          markConnected(recordKey, token, tunnel, input);
          return {
            httpBaseUrl: tunnel.httpBaseUrl,
            wsBaseUrl: tunnel.wsBaseUrl,
            ...(tunnel.inspect ? { inspect: tunnel.inspect } : {}),
            close: () => {
              if (activePairings.get(recordKey) === token) {
                activePairings.delete(recordKey);
              }
              markClosed(recordKey, token);
              tunnel.close();
            },
          };
        } catch (error) {
          if (activePairings.get(recordKey) === token) {
            activePairings.delete(recordKey);
          }
          markFailed(recordKey, token, error);
          throw error;
        }
      },
      prepare: (peer) => open("lan:" + peer.peerId, "lan", null, { ...peer, relays: [] }),
      release: (peerId) => release("lan:" + peerId),
    }),
    observeEndpoints(
      environments: ReadonlyArray<
        Pick<RelayClientEnvironmentRecord, "environmentId" | "endpoint"> & {
          readonly label?: string;
        }
      >,
    ) {
      observed.clear();
      observedLabels.clear();
      for (const { environmentId, endpoint, label } of environments) {
        observed.set(environmentId, endpoint);
        if (label) {
          observedLabels.set(environmentId, label);
        }
      }
    },
    prepare(
      environmentId: string,
      endpoint: RelayManagedEndpoint,
      options?: { readonly cached: boolean; readonly environmentLabel?: string | undefined },
    ): Promise<OpenEnvironmentTunnel> {
      const listed = observed.get(environmentId);
      if (!options?.cached) {
        observed.delete(environmentId);
      } else if (
        endpoint.providerKind === "libp2p_tunnel" &&
        listed?.providerKind === "libp2p_tunnel" &&
        listed.libp2pPeerId === endpoint.libp2pPeerId &&
        (listed.libp2pDirectMultiaddrs?.length || listed.libp2pRelayMultiaddrs?.length)
      ) {
        endpoint = listed;
      }
      const key = "managed:" + environmentId;
      const current = active.get(key);
      if (
        endpoint.providerKind !== "libp2p_tunnel" ||
        !endpoint.libp2pPeerId ||
        (!endpoint.libp2pRelayMultiaddrs?.length &&
          !endpoint.libp2pDirectMultiaddrs?.length &&
          current?.requested.peerId !== endpoint.libp2pPeerId)
      ) {
        release(key);
        return Promise.reject(new Error("The environment has no authenticated tunnel endpoint"));
      }
      const input: EnvironmentTunnelDial = {
        peerId: endpoint.libp2pPeerId,
        direct: endpoint.libp2pDirectMultiaddrs ?? [],
        relays: endpoint.libp2pRelayMultiaddrs ?? [],
      };
      const environmentLabel = options?.environmentLabel ?? observedLabels.get(environmentId);
      return open(key, "managed", environmentId, input, (signal) =>
        platform.verifyPeer(environmentId, input.peerId, { environmentLabel, signal }),
      );
    },
    release(environmentId: string) {
      release("managed:" + environmentId);
    },
    clear() {
      observed.clear();
      observedLabels.clear();
      for (const id of active.keys()) if (id.startsWith("managed:")) release(id);
    },
    async snapshot(): Promise<readonly ClientTunnelRecord[]> {
      const ordered = [...records.values()].reverse();
      return Promise.all(
        ordered.map(async (entry) => {
          if (entry.record.state !== "connected" || !entry.tunnel?.inspect) {
            return entry.record;
          }
          const live = await Promise.resolve()
            .then(() => entry.tunnel!.inspect!())
            .catch(() => null);
          return live ? { ...entry.record, live } : entry.record;
        }),
      );
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
