import {
  connectionRoutes,
  hasRelayRoute,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import type { ClientTunnelRecord, Discovery } from "@t3tools/client-runtime/relay";
import type { ServerP2pDiagnosticsResult } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import type { BrowserTunnelRuntimeInfo } from "../../cloud/browserTunnel";
import type { VerifiedPeerPin } from "../../cloud/environmentTunnel";

export type MultiaddrProtocolTag = "RELAY" | "WS" | "QUIC" | "TCP" | "ADDR";

export interface HostMultiaddrEntry {
  readonly address: string;
  readonly protocol: MultiaddrProtocolTag;
  readonly source: "circuit" | "direct" | "lan";
}

export interface UnifiedP2pPeerRow {
  readonly key: string;
  readonly source: "route" | "tunnel-only";
  readonly environmentId: string | null;
  readonly label: string;
  readonly routeKind: "managed" | "lan" | "both";
  readonly enabled: boolean;
  readonly connectionPhase: string;
  readonly discoveryAvailability: Discovery.RelayEnvironmentAvailability | null;
  readonly discoveryOfflineReason: string | null;
  readonly discoveryEndpointFailure: string | null;
  readonly discoveryError: string | null;
  readonly peerId: string | null;
  readonly pinnedPeerId: string | null;
  readonly pinMatches: boolean | null;
  readonly transportMode: "p2p" | "relay" | "lan" | null;
  readonly directMultiaddrs: readonly string[];
  readonly relayMultiaddrs: readonly string[];
  readonly discoveredMultiaddrs: readonly string[];
  readonly discoveryBaseUrl: string | null;
  readonly primaryTunnel: ClientTunnelRecord | null;
  readonly tunnels: readonly ClientTunnelRecord[];
  readonly openConnectionCount: number;
  readonly lastError: string | null;
}

export interface ClientTunnelSummary {
  readonly total: number;
  readonly active: number;
  readonly direct: number;
  readonly relay: number;
  readonly connecting: number;
  readonly failed: number;
  readonly closed: number;
}

export interface P2pRouteEnvironmentInput {
  readonly environmentId: string;
  readonly label: string;
  readonly entry: ConnectionCatalogEntry;
  readonly connection: { readonly phase: string };
}

export interface ConfiguredP2pRouteRow {
  readonly environmentId: string;
  readonly label: string;
  readonly routeKind: "managed" | "lan" | "both";
  readonly enabled: boolean;
  readonly connectionPhase: string;
  readonly discoveryAvailability: Discovery.RelayEnvironmentAvailability | null;
  readonly discoveryOfflineReason: string | null;
  readonly discoveryEndpointFailure: string | null;
  readonly discoveryError: string | null;
  readonly peerId: string | null;
  readonly pinnedPeerId: string | null;
  readonly pinMatches: boolean | null;
  readonly transportMode: "p2p" | "relay" | null;
  readonly directMultiaddrs: readonly string[];
  readonly relayMultiaddrs: readonly string[];
  readonly discoveryBaseUrl: string | null;
}

export function shortenPeerId(peerId: string): string {
  if (peerId.length <= 22) return peerId;
  return `${peerId.slice(0, 10)}…${peerId.slice(-8)}`;
}

export function summarizeClientTunnels(
  tunnels: readonly ClientTunnelRecord[],
): ClientTunnelSummary {
  let active = 0;
  let direct = 0;
  let relay = 0;
  let connecting = 0;
  let failed = 0;
  let closed = 0;

  for (const tunnel of tunnels) {
    switch (tunnel.state) {
      case "connected":
        active += 1;
        if (tunnel.live?.transport === "direct") direct += 1;
        else if (tunnel.live?.transport === "relay") relay += 1;
        break;
      case "connecting":
        connecting += 1;
        break;
      case "failed":
        failed += 1;
        break;
      case "closed":
        closed += 1;
        break;
    }
  }

  return {
    total: tunnels.length,
    active,
    direct,
    relay,
    connecting,
    failed,
    closed,
  };
}

function sanitizeOriginUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return `${parsed.origin}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return null;
  }
}

function uniqueStrings(values: readonly (readonly string[] | undefined)[]): string[] {
  const seen = new Set<string>();
  for (const group of values) {
    if (!group) continue;
    for (const item of group) {
      if (item.length > 0) seen.add(item);
    }
  }
  return [...seen];
}

export function buildConfiguredP2pRoutes(
  environments: readonly P2pRouteEnvironmentInput[],
  discovery: Discovery.RelayEnvironmentDiscoveryState,
  verifiedPeers: readonly VerifiedPeerPin[],
): ReadonlyArray<ConfiguredP2pRouteRow> {
  const pinsByEnv = new Map(verifiedPeers.map((pin) => [pin.environmentId, pin.peerId] as const));
  const seenEnvironmentIds = new Set<string>();
  const rows: ConfiguredP2pRouteRow[] = [];

  for (const environment of environments) {
    const managed = hasRelayRoute(environment.entry);
    const lanRoute = connectionRoutes(environment.entry).find(
      (route) =>
        Option.isSome(route.profile) &&
        route.profile.value._tag === "BearerConnectionProfile" &&
        route.profile.value.lanPeer !== undefined,
    );
    const lanProfile =
      lanRoute &&
      Option.isSome(lanRoute.profile) &&
      lanRoute.profile.value._tag === "BearerConnectionProfile"
        ? lanRoute.profile.value
        : undefined;
    const discovered = discovery.environments.get(environment.environmentId);

    if (!managed && !lanProfile && !discovered) continue;
    seenEnvironmentIds.add(environment.environmentId);

    const hasManaged = managed || discovered !== undefined;
    const hasLan = lanProfile?.lanPeer !== undefined;
    const routeKind: ConfiguredP2pRouteRow["routeKind"] =
      hasManaged && hasLan ? "both" : hasManaged ? "managed" : "lan";

    const discoveredEndpoint = discovered?.environment.endpoint;
    const peerId = discoveredEndpoint?.libp2pPeerId ?? lanProfile?.lanPeer?.peerId ?? null;
    const pinnedPeerId = pinsByEnv.get(environment.environmentId) ?? null;
    const discoveryStatus =
      discovered && Option.isSome(discovered.status) ? discovered.status.value : null;
    const discoveryError =
      discovered && Option.isSome(discovered.error) ? discovered.error.value.message : null;

    rows.push({
      environmentId: environment.environmentId,
      label: environment.label,
      routeKind,
      enabled: environment.entry.enabled,
      connectionPhase: environment.connection.phase,
      discoveryAvailability: discovered?.availability ?? null,
      discoveryOfflineReason: discoveryStatus?.offlineReason ?? null,
      discoveryEndpointFailure: discoveryStatus?.endpointFailure ?? null,
      discoveryError,
      peerId,
      pinnedPeerId,
      pinMatches: pinnedPeerId !== null && peerId !== null ? pinnedPeerId === peerId : null,
      transportMode: discoveredEndpoint?.transportMode ?? null,
      directMultiaddrs: uniqueStrings([
        discoveredEndpoint?.libp2pDirectMultiaddrs,
        lanProfile?.lanPeer?.direct,
      ]),
      relayMultiaddrs: uniqueStrings([discoveredEndpoint?.libp2pRelayMultiaddrs]),
      discoveryBaseUrl: sanitizeOriginUrl(lanProfile?.httpBaseUrl),
    });
  }

  const discoveryOnly = [...discovery.environments.entries()]
    .filter(([environmentId]) => !seenEnvironmentIds.has(environmentId))
    .toSorted(([, left], [, right]) =>
      left.environment.label.localeCompare(right.environment.label),
    );

  for (const [environmentId, discovered] of discoveryOnly) {
    const endpoint = discovered.environment.endpoint;
    const peerId = endpoint.libp2pPeerId ?? null;
    const pinnedPeerId = pinsByEnv.get(environmentId) ?? null;
    const discoveryStatus = Option.isSome(discovered.status) ? discovered.status.value : null;
    const discoveryError = Option.isSome(discovered.error) ? discovered.error.value.message : null;

    rows.push({
      environmentId,
      label: discovered.environment.label,
      routeKind: "managed",
      enabled: false,
      connectionPhase: "unadded",
      discoveryAvailability: discovered.availability,
      discoveryOfflineReason: discoveryStatus?.offlineReason ?? null,
      discoveryEndpointFailure: discoveryStatus?.endpointFailure ?? null,
      discoveryError,
      peerId,
      pinnedPeerId,
      pinMatches: pinnedPeerId !== null && peerId !== null ? pinnedPeerId === peerId : null,
      transportMode: endpoint.transportMode ?? null,
      directMultiaddrs: uniqueStrings([endpoint.libp2pDirectMultiaddrs]),
      relayMultiaddrs: uniqueStrings([endpoint.libp2pRelayMultiaddrs]),
      discoveryBaseUrl: null,
    });
  }

  return rows;
}

export function buildSanitizedP2pDiagnosticsReport(input: {
  readonly capturedAt: string;
  readonly runtime: {
    readonly kind: "desktop" | "browser";
    readonly browser?: BrowserTunnelRuntimeInfo;
  };
  readonly controlPlane: {
    readonly url: string | null;
    readonly authStatus: "signed-in" | "signed-out" | "loading" | "unavailable";
  };
  readonly clientTunnels: readonly ClientTunnelRecord[];
  readonly configuredRoutes: readonly ConfiguredP2pRouteRow[];
  readonly verifiedPeers: readonly VerifiedPeerPin[];
  readonly selectedEnvironmentId: string | null;
  readonly hostDiagnostics: ServerP2pDiagnosticsResult | null;
}): string {
  const report = {
    capturedAt: input.capturedAt,
    runtime: input.runtime,
    controlPlane: {
      url: sanitizeOriginUrl(input.controlPlane.url),
      authStatus: input.controlPlane.authStatus,
    },
    selectedEnvironmentId: input.selectedEnvironmentId,
    clientTunnels: input.clientTunnels.map((tunnel) => ({
      key: tunnel.key,
      kind: tunnel.kind,
      environmentId: tunnel.environmentId,
      peerId: tunnel.peerId,
      discoveryBaseUrl: sanitizeOriginUrl(tunnel.discoveryBaseUrl),
      directMultiaddrs: tunnel.directMultiaddrs,
      relayMultiaddrs: tunnel.relayMultiaddrs,
      state: tunnel.state,
      startedAt: tunnel.startedAt,
      connectedAt: tunnel.connectedAt,
      updatedAt: tunnel.updatedAt,
      lastError: tunnel.lastError,
      live: tunnel.live,
    })),
    configuredRoutes: input.configuredRoutes,
    verifiedPeers: input.verifiedPeers,
    hostDiagnostics: input.hostDiagnostics
      ? {
          readAt: DateTime.formatIso(input.hostDiagnostics.readAt),
          managedTunnel: {
            ...input.hostDiagnostics.managedTunnel,
            relayUrl: sanitizeOriginUrl(input.hostDiagnostics.managedTunnel.relayUrl),
            publicHttpBaseUrl: sanitizeOriginUrl(
              input.hostDiagnostics.managedTunnel.publicHttpBaseUrl,
            ),
            localOrigin: sanitizeOriginUrl(input.hostDiagnostics.managedTunnel.localOrigin),
          },
          lanHost: input.hostDiagnostics.lanHost,
          reachability: Option.getOrNull(input.hostDiagnostics.reachability),
        }
      : null,
  };

  return JSON.stringify(report, null, 2);
}

/** Classifies a multiaddr into a short protocol badge tag. */
export function detectMultiaddrProtocol(addr: string): MultiaddrProtocolTag {
  if (addr.includes("/p2p-circuit")) return "RELAY";
  if (addr.includes("/wss") || addr.includes("/ws")) return "WS";
  if (addr.includes("/quic")) return "QUIC";
  if (addr.includes("/tcp")) return "TCP";
  return "ADDR";
}

/** Extracts an actionable CLI command from a reachability fix string when present. */
export function extractReachabilityCommand(fix: string): string | null {
  const backtickMatch = /`([^`]+)`/.exec(fix);
  if (backtickMatch?.[1]) {
    const trimmed = backtickMatch[1].trim();
    if (trimmed.length > 0) return trimmed;
  }
  const trimmedFix = fix.trim();
  if (trimmedFix.startsWith("tailscale ")) {
    const beforeParen = trimmedFix.split("(")[0]?.trim() ?? "";
    return beforeParen.length > 0 ? beforeParen : null;
  }
  return null;
}

/** Returns "HTTPS" or "HTTP" for valid HTTP(S) URLs, otherwise null. */
export function formatUrlProtocolBadge(url: string | null): "HTTPS" | "HTTP" | null {
  if (!url) return null;
  try {
    const protocol = new URL(url).protocol;
    if (protocol === "https:") return "HTTPS";
    if (protocol === "http:") return "HTTP";
    return null;
  } catch {
    return null;
  }
}

/** Collects deduplicated host multiaddrs tagged with protocol and origin source. */
export function buildHostMultiaddrEntries(
  hostData: ServerP2pDiagnosticsResult,
): ReadonlyArray<HostMultiaddrEntry> {
  const seen = new Set<string>();
  const entries: HostMultiaddrEntry[] = [];
  const groups: ReadonlyArray<readonly [HostMultiaddrEntry["source"], readonly string[]]> = [
    ["circuit", hostData.managedTunnel.circuitMultiaddrs],
    ["direct", hostData.managedTunnel.directMultiaddrs],
    ["lan", hostData.lanHost.directMultiaddrs],
  ];

  for (const [source, addresses] of groups) {
    for (const address of addresses) {
      if (address.length === 0 || seen.has(address)) continue;
      seen.add(address);
      entries.push({
        address,
        protocol: detectMultiaddrProtocol(address),
        source,
      });
    }
  }

  return entries;
}

function tunnelPriorityRank(tunnel: ClientTunnelRecord): number {
  switch (tunnel.state) {
    case "connected":
      if (tunnel.live?.transport === "direct") return 0;
      if (tunnel.live?.transport === "relay") return 1;
      return 2;
    case "connecting":
      return 3;
    case "failed":
      return 4;
    case "closed":
      return 5;
  }
}

function compareTunnelsByPriority(left: ClientTunnelRecord, right: ClientTunnelRecord): number {
  const rankDiff = tunnelPriorityRank(left) - tunnelPriorityRank(right);
  if (rankDiff !== 0) return rankDiff;
  return right.updatedAt.localeCompare(left.updatedAt);
}

function countOpenConnections(tunnels: readonly ClientTunnelRecord[]): number {
  let total = 0;
  for (const tunnel of tunnels) {
    if (!tunnel.live) continue;
    for (const connection of tunnel.live.connections) {
      if (connection.status === "open") total += 1;
    }
  }
  return total;
}

function unifiedPeerSortRank(row: UnifiedP2pPeerRow): number {
  if (row.primaryTunnel?.state === "connected") {
    return row.primaryTunnel.live?.transport === "direct" ? 0 : 1;
  }
  if (
    row.primaryTunnel?.state === "connecting" ||
    row.connectionPhase === "connecting" ||
    row.connectionPhase === "reconnecting"
  ) {
    return 2;
  }
  if (
    row.primaryTunnel?.state === "failed" ||
    row.connectionPhase === "error" ||
    row.pinMatches === false ||
    (row.enabled && row.discoveryAvailability === "error")
  ) {
    return 3;
  }
  if (
    row.source === "route" &&
    row.enabled &&
    row.connectionPhase !== "unadded" &&
    row.primaryTunnel?.state !== "closed"
  ) {
    return 4;
  }
  return 5;
}

/** Merges configured P2P routes with live/recent client tunnels into one deduplicated peer list. */
export function buildUnifiedP2pPeers(
  routes: readonly ConfiguredP2pRouteRow[],
  tunnels: readonly ClientTunnelRecord[],
  environmentLabelById: ReadonlyMap<string, string>,
): ReadonlyArray<UnifiedP2pPeerRow> {
  const tunnelsByEnvironment = new Map<string, ClientTunnelRecord[]>();
  const orphanTunnels: ClientTunnelRecord[] = [];

  for (const tunnel of tunnels) {
    if (tunnel.environmentId !== null) {
      const list = tunnelsByEnvironment.get(tunnel.environmentId);
      if (list) list.push(tunnel);
      else tunnelsByEnvironment.set(tunnel.environmentId, [tunnel]);
    } else {
      orphanTunnels.push(tunnel);
    }
  }

  const matchedEnvironmentIds = new Set<string>();
  const rows: UnifiedP2pPeerRow[] = [];

  for (const route of routes) {
    matchedEnvironmentIds.add(route.environmentId);
    const matchedTunnels = (tunnelsByEnvironment.get(route.environmentId) ?? []).toSorted(
      compareTunnelsByPriority,
    );
    const primaryTunnel = matchedTunnels[0] ?? null;
    const directMultiaddrs = uniqueStrings([
      route.directMultiaddrs,
      ...matchedTunnels.flatMap((tunnel) => [
        tunnel.live?.directMultiaddrs,
        tunnel.directMultiaddrs,
      ]),
    ]);
    const relayMultiaddrs = uniqueStrings([
      route.relayMultiaddrs,
      ...matchedTunnels.flatMap((tunnel) => [tunnel.live?.relayMultiaddrs, tunnel.relayMultiaddrs]),
    ]);
    const discoveredMultiaddrs = uniqueStrings(
      matchedTunnels.map((tunnel) => tunnel.live?.discoveredMultiaddrs),
    );
    const lastError =
      primaryTunnel?.lastError ?? primaryTunnel?.live?.lastError ?? route.discoveryError;

    rows.push({
      key: `route:${route.environmentId}`,
      source: "route",
      environmentId: route.environmentId,
      label: route.label,
      routeKind: route.routeKind,
      enabled: route.enabled,
      connectionPhase: route.connectionPhase,
      discoveryAvailability: route.discoveryAvailability,
      discoveryOfflineReason: route.discoveryOfflineReason,
      discoveryEndpointFailure: route.discoveryEndpointFailure,
      discoveryError: route.discoveryError,
      peerId: route.peerId ?? primaryTunnel?.peerId ?? null,
      pinnedPeerId: route.pinnedPeerId,
      pinMatches: route.pinMatches,
      transportMode: primaryTunnel?.live?.mode ?? route.transportMode,
      directMultiaddrs,
      relayMultiaddrs,
      discoveredMultiaddrs,
      discoveryBaseUrl:
        route.discoveryBaseUrl ?? sanitizeOriginUrl(primaryTunnel?.discoveryBaseUrl),
      primaryTunnel,
      tunnels: matchedTunnels,
      openConnectionCount: countOpenConnections(matchedTunnels),
      lastError,
    });
  }

  const tunnelOnlyGroups: Array<{ key: string; tunnels: ClientTunnelRecord[] }> = [];
  for (const [envId, group] of tunnelsByEnvironment.entries()) {
    if (matchedEnvironmentIds.has(envId)) continue;
    tunnelOnlyGroups.push({
      key: `tunnel-env:${envId}`,
      tunnels: group.toSorted(compareTunnelsByPriority),
    });
  }
  for (const tunnel of orphanTunnels) {
    tunnelOnlyGroups.push({
      key: `tunnel:${tunnel.key}`,
      tunnels: [tunnel],
    });
  }

  for (const group of tunnelOnlyGroups) {
    const primaryTunnel = group.tunnels[0]!;
    const label =
      primaryTunnel.environmentId !== null
        ? (environmentLabelById.get(primaryTunnel.environmentId) ?? primaryTunnel.environmentId)
        : shortenPeerId(primaryTunnel.peerId);
    const hasManaged = group.tunnels.some((tunnel) => tunnel.kind === "managed");
    const hasLan = group.tunnels.some((tunnel) => tunnel.kind === "lan");
    const routeKind: UnifiedP2pPeerRow["routeKind"] =
      hasManaged && hasLan ? "both" : hasManaged ? "managed" : "lan";

    rows.push({
      key: group.key,
      source: "tunnel-only",
      environmentId: primaryTunnel.environmentId,
      label,
      routeKind,
      enabled: primaryTunnel.state === "connected" || primaryTunnel.state === "connecting",
      connectionPhase: primaryTunnel.state,
      discoveryAvailability: null,
      discoveryOfflineReason: null,
      discoveryEndpointFailure: null,
      discoveryError: null,
      peerId: primaryTunnel.peerId,
      pinnedPeerId: null,
      pinMatches: null,
      transportMode: primaryTunnel.live?.mode ?? (primaryTunnel.kind === "lan" ? "lan" : "p2p"),
      directMultiaddrs: uniqueStrings(
        group.tunnels.flatMap((tunnel) => [tunnel.live?.directMultiaddrs, tunnel.directMultiaddrs]),
      ),
      relayMultiaddrs: uniqueStrings(
        group.tunnels.flatMap((tunnel) => [tunnel.live?.relayMultiaddrs, tunnel.relayMultiaddrs]),
      ),
      discoveredMultiaddrs: uniqueStrings(
        group.tunnels.map((tunnel) => tunnel.live?.discoveredMultiaddrs),
      ),
      discoveryBaseUrl: sanitizeOriginUrl(primaryTunnel.discoveryBaseUrl),
      primaryTunnel,
      tunnels: group.tunnels,
      openConnectionCount: countOpenConnections(group.tunnels),
      lastError: primaryTunnel.lastError ?? primaryTunnel.live?.lastError ?? null,
    });
  }

  return rows.toSorted((left, right) => {
    const rankDiff = unifiedPeerSortRank(left) - unifiedPeerSortRank(right);
    if (rankDiff !== 0) return rankDiff;
    const labelDiff = left.label.localeCompare(right.label);
    if (labelDiff !== 0) return labelDiff;
    return left.key.localeCompare(right.key);
  });
}
