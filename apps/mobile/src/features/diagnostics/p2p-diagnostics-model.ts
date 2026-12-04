import {
  connectionRoutes,
  hasRelayRoute,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import type { ClientTunnelRecord, Discovery } from "@t3tools/client-runtime/relay";
import type { EnvironmentId, ServerP2pDiagnosticsResult } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import type { VerifiedPeerPin } from "../cloud/environmentTunnel";

export interface MobileP2pRouteEnvironmentInput {
  readonly environmentId: string;
  readonly label: string;
  readonly entry: ConnectionCatalogEntry;
  readonly connectionPhase: string;
}

export interface MobileP2pRouteSummary {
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

export interface MobileTunnelSummary {
  readonly total: number;
  readonly active: number;
  readonly direct: number;
  readonly relay: number;
  readonly connecting: number;
  readonly failed: number;
  readonly closed: number;
}

export interface MobileDiagnosticHostCandidate {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly supportsP2pDiagnostics: boolean;
  readonly canReadDiagnostics: boolean;
}

export function shortenPeerId(peerId: string): string {
  if (peerId.length <= 22) return peerId;
  return `${peerId.slice(0, 10)}…${peerId.slice(-8)}`;
}

export function sanitizeUrlForReport(raw: string | null | undefined): string | null {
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

export function summarizeMobileClientTunnels(
  tunnels: readonly ClientTunnelRecord[],
): MobileTunnelSummary {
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

export function buildMobileP2pRoutes(
  environments: readonly MobileP2pRouteEnvironmentInput[],
  discovery: Discovery.RelayEnvironmentDiscoveryState,
  verifiedPeers: readonly VerifiedPeerPin[],
): ReadonlyArray<MobileP2pRouteSummary> {
  const pinsByEnv = new Map(verifiedPeers.map((pin) => [pin.environmentId, pin.peerId] as const));
  const seenEnvironmentIds = new Set<string>();
  const rows: MobileP2pRouteSummary[] = [];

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
    const routeKind: MobileP2pRouteSummary["routeKind"] =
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
      connectionPhase: environment.connectionPhase,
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
      discoveryBaseUrl: sanitizeUrlForReport(lanProfile?.httpBaseUrl),
    });
  }

  const discoveryOnly = [...discovery.environments.entries()]
    .filter(([environmentId]) => !seenEnvironmentIds.has(environmentId))
    .sort(([, left], [, right]) => left.environment.label.localeCompare(right.environment.label));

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

export function pickMobileDiagnosticHostId(
  candidates: readonly MobileDiagnosticHostCandidate[],
  preferredId: EnvironmentId | null,
): EnvironmentId | null {
  if (
    preferredId !== null &&
    candidates.some((candidate) => candidate.environmentId === preferredId)
  ) {
    return preferredId;
  }
  const supportedConnected = candidates.find(
    (candidate) =>
      candidate.connected && candidate.supportsP2pDiagnostics && candidate.canReadDiagnostics,
  );
  if (supportedConnected) return supportedConnected.environmentId;
  const anyConnected = candidates.find((candidate) => candidate.connected);
  return anyConnected?.environmentId ?? null;
}

export function formatMobileP2pDiagnosticsReport(input: {
  readonly capturedAt?: string;
  readonly app: { readonly version: string; readonly build: string; readonly os: string };
  readonly controlPlane: {
    readonly url: string | null;
    readonly authStatus: "signed-in" | "signed-out" | "loading";
  };
  readonly discovery: {
    readonly listed: boolean;
    readonly refreshing: boolean;
    readonly offline: boolean;
    readonly error: string | null;
  };
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly clientTunnels: readonly ClientTunnelRecord[];
  readonly configuredRoutes: readonly MobileP2pRouteSummary[];
  readonly verifiedPeers: readonly VerifiedPeerPin[];
  readonly hostDiagnostics: ServerP2pDiagnosticsResult | null;
}): string {
  const report = {
    capturedAt: input.capturedAt ?? DateTime.formatIso(DateTime.nowUnsafe()),
    client: "mobile" as const,
    app: input.app,
    controlPlane: {
      url: sanitizeUrlForReport(input.controlPlane.url),
      authStatus: input.controlPlane.authStatus,
    },
    discovery: input.discovery,
    selectedEnvironmentId: input.selectedEnvironmentId,
    clientTunnels: input.clientTunnels.map((tunnel) => ({
      key: tunnel.key,
      kind: tunnel.kind,
      environmentId: tunnel.environmentId,
      peerId: tunnel.peerId,
      discoveryBaseUrl: sanitizeUrlForReport(tunnel.discoveryBaseUrl),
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
            relayUrl: sanitizeUrlForReport(input.hostDiagnostics.managedTunnel.relayUrl),
            publicHttpBaseUrl: sanitizeUrlForReport(
              input.hostDiagnostics.managedTunnel.publicHttpBaseUrl,
            ),
            localOrigin: sanitizeUrlForReport(input.hostDiagnostics.managedTunnel.localOrigin),
          },
          lanHost: input.hostDiagnostics.lanHost,
          reachability: Option.getOrNull(input.hostDiagnostics.reachability),
        }
      : null,
  };

  return JSON.stringify(report, null, 2);
}
