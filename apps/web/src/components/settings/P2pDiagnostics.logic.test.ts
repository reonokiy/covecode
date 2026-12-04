import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  ConnectionBlockedError,
  RelayConnectionTarget,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import { type ClientTunnelRecord, Discovery } from "@t3tools/client-runtime/relay";
import { EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import {
  buildConfiguredP2pRoutes,
  buildSanitizedP2pDiagnosticsReport,
  shortenPeerId,
  summarizeClientTunnels,
} from "./P2pDiagnostics.logic";

function makeRelayEntry(environmentId: EnvironmentId, label: string): ConnectionCatalogEntry {
  return {
    target: new RelayConnectionTarget({ environmentId, label }),
    profile: Option.none(),
    enabled: true,
  };
}

function makeLanEntry(
  environmentId: EnvironmentId,
  label: string,
  peerId: string,
): ConnectionCatalogEntry {
  const target = new BearerConnectionTarget({
    environmentId,
    label,
    connectionId: `lan-${environmentId}`,
  });
  const profile = new BearerConnectionProfile({
    connectionId: `lan-${environmentId}`,
    environmentId,
    label,
    httpBaseUrl: "http://192.168.1.42:3773/?token=secret-query",
    wsBaseUrl: "ws://192.168.1.42:3773/ws",
    lanPeer: {
      peerId,
      direct: [`/ip4/192.168.1.42/tcp/4001/p2p/${peerId}`],
    },
  });
  return {
    target,
    profile: Option.some(profile),
    enabled: true,
  };
}

describe("P2pDiagnostics.logic", () => {
  it("summarizes live and historical client tunnels by state and transport", () => {
    const base: Omit<ClientTunnelRecord, "key" | "state" | "live"> = {
      kind: "managed",
      environmentId: "env-1",
      peerId: "12D3KooWPeer1",
      discoveryBaseUrl: null,
      directMultiaddrs: [],
      relayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
      startedAt: "2026-12-04T00:00:00.000Z",
      connectedAt: "2026-12-04T00:00:01.000Z",
      updatedAt: "2026-12-04T00:00:01.000Z",
      lastError: null,
    };

    const summary = summarizeClientTunnels([
      {
        ...base,
        key: "managed:env-1",
        state: "connected",
        live: {
          localPeerId: "12D3KooWLocal",
          targetPeerId: "12D3KooWPeer1",
          transport: "direct",
          mode: "p2p",
          connections: [],
          directMultiaddrs: [],
          relayMultiaddrs: [],
          attempts: [],
        },
      },
      {
        ...base,
        key: "managed:env-2",
        state: "connected",
        live: {
          localPeerId: "12D3KooWLocal",
          targetPeerId: "12D3KooWPeer2",
          transport: "relay",
          mode: "p2p",
          connections: [],
          directMultiaddrs: [],
          relayMultiaddrs: [],
          attempts: [],
        },
      },
      { ...base, key: "managed:env-3", state: "connecting", live: null },
      { ...base, key: "managed:env-4", state: "failed", live: null, lastError: "dial failed" },
      { ...base, key: "lan:12D3KooWLan", state: "closed", live: null },
    ]);

    expect(summary).toEqual({
      total: 5,
      active: 2,
      direct: 1,
      relay: 1,
      connecting: 1,
      failed: 1,
      closed: 1,
    });
    expect(shortenPeerId("12D3KooWShort")).toBe("12D3KooWShort");
    expect(shortenPeerId("12D3KooWVeryLongPeerIdentifierForTestingPurposes")).toBe(
      "12D3KooWVe…Purposes",
    );
  });

  it("merges catalog routes, relay discovery, LAN peers, and verified peer pins", () => {
    const envBoth = EnvironmentId.make("env-both");
    const envLanOnly = EnvironmentId.make("env-lan");
    const envDiscoveryOnly = EnvironmentId.make("env-cloud-only");

    const lanOnlyEntry = makeLanEntry(envLanOnly, "MacBook", "12D3KooWLanOnly");
    const bothEntry: ConnectionCatalogEntry = {
      ...makeRelayEntry(envBoth, "Workstation"),
      alternateRoutes: [
        {
          target: makeLanEntry(envBoth, "Workstation", "12D3KooWBoth").target,
          profile: makeLanEntry(envBoth, "Workstation", "12D3KooWBoth").profile,
        },
      ],
    };

    const discovery: Discovery.RelayEnvironmentDiscoveryState = {
      listed: true,
      refreshing: false,
      offline: false,
      error: Option.none(),
      environments: new Map([
        [
          envBoth,
          {
            availability: "online",
            error: Option.none(),
            status: Option.some({
              environmentId: envBoth,
              status: "online",
              checkedAt: "2026-12-01T00:00:05.000Z",
              endpoint: {
                providerKind: "libp2p_tunnel",
                httpBaseUrl: "https://relay.example.test/t/env-both/",
                wsBaseUrl: "wss://relay.example.test/t/env-both/ws",
                libp2pPeerId: "12D3KooWBoth",
                libp2pDirectMultiaddrs: ["/ip4/10.0.0.5/tcp/4001/p2p/12D3KooWBoth"],
                libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
                transportMode: "p2p",
              },
            }),
            environment: {
              environmentId: envBoth,
              label: "Workstation",
              linkedAt: "2026-12-01T00:00:00.000Z",
              endpoint: {
                providerKind: "libp2p_tunnel",
                httpBaseUrl: "https://relay.example.test/t/env-both/",
                wsBaseUrl: "wss://relay.example.test/t/env-both/ws",
                libp2pPeerId: "12D3KooWBoth",
                libp2pDirectMultiaddrs: ["/ip4/10.0.0.5/tcp/4001/p2p/12D3KooWBoth"],
                libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
                transportMode: "p2p",
              },
            },
          },
        ],
        [
          envDiscoveryOnly,
          {
            availability: "offline",
            error: Option.some(
              new ConnectionBlockedError({ reason: "configuration", detail: "tunnel released" }),
            ),
            status: Option.some({
              environmentId: envDiscoveryOnly,
              status: "offline",
              checkedAt: "2026-12-01T00:00:05.000Z",
              offlineReason: "tunnel_released",
              endpointFailure: "tunnel_down",
              endpoint: {
                providerKind: "libp2p_tunnel",
                httpBaseUrl: "https://relay.example.test/t/env-cloud-only/",
                wsBaseUrl: "wss://relay.example.test/t/env-cloud-only/ws",
                libp2pPeerId: "12D3KooWCloudOnly",
                libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
              },
            }),
            environment: {
              environmentId: envDiscoveryOnly,
              label: "Server B",
              linkedAt: "2026-12-01T00:00:00.000Z",
              endpoint: {
                providerKind: "libp2p_tunnel",
                httpBaseUrl: "https://relay.example.test/t/env-cloud-only/",
                wsBaseUrl: "wss://relay.example.test/t/env-cloud-only/ws",
                libp2pPeerId: "12D3KooWCloudOnly",
                libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
              },
            },
          },
        ],
      ]),
    };

    const rows = buildConfiguredP2pRoutes(
      [
        {
          environmentId: envBoth,
          label: "Workstation",
          entry: bothEntry,
          connection: { phase: "connected" },
        },
        {
          environmentId: envLanOnly,
          label: "MacBook",
          entry: lanOnlyEntry,
          connection: { phase: "connecting" },
        },
      ],
      discovery,
      [
        { environmentId: envBoth, peerId: "12D3KooWBoth" },
        { environmentId: envLanOnly, peerId: "12D3KooWStalePin" },
      ],
    );

    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      environmentId: envBoth,
      routeKind: "both",
      pinMatches: true,
      transportMode: "p2p",
      directMultiaddrs: [
        "/ip4/10.0.0.5/tcp/4001/p2p/12D3KooWBoth",
        "/ip4/192.168.1.42/tcp/4001/p2p/12D3KooWBoth",
      ],
    });
    expect(rows[1]).toMatchObject({
      environmentId: envLanOnly,
      routeKind: "lan",
      pinMatches: false,
      discoveryBaseUrl: "http://192.168.1.42:3773",
    });
    expect(rows[2]).toMatchObject({
      environmentId: envDiscoveryOnly,
      routeKind: "managed",
      connectionPhase: "unadded",
      discoveryAvailability: "offline",
      discoveryOfflineReason: "tunnel_released",
      discoveryEndpointFailure: "tunnel_down",
      discoveryError: "tunnel released",
    });
  });

  it("strips query tokens and omits credentials in sanitized P2P reports", () => {
    const json = buildSanitizedP2pDiagnosticsReport({
      capturedAt: "2026-12-04T03:00:00.000Z",
      runtime: { kind: "desktop" },
      controlPlane: {
        url: "https://cp.example.test/?token=oidc-secret",
        authStatus: "signed-in",
      },
      clientTunnels: [
        {
          key: "lan:12D3KooWLan",
          kind: "lan",
          environmentId: null,
          peerId: "12D3KooWLan",
          discoveryBaseUrl: "http://192.168.1.42:3773/?code=pair-secret",
          directMultiaddrs: ["/ip4/192.168.1.42/tcp/4001/p2p/12D3KooWLan"],
          relayMultiaddrs: [],
          state: "connected",
          startedAt: "2026-12-04T03:00:00.000Z",
          connectedAt: "2026-12-04T03:00:01.000Z",
          updatedAt: "2026-12-04T03:00:01.000Z",
          lastError: null,
          live: null,
        },
      ],
      configuredRoutes: [],
      verifiedPeers: [],
      selectedEnvironmentId: "env-1",
      hostDiagnostics: {
        readAt: DateTime.makeUnsafe("2026-12-04T03:00:00.000Z"),
        managedTunnel: {
          configured: true,
          running: true,
          state: "connected",
          enableP2p: true,
          peerId: "12D3KooWEnv",
          readyConnections: 1,
          relayUrl: "https://cp.example.test/?secret=1",
          publicHttpBaseUrl: "https://cp.example.test/t/key/?auth=secret",
          localOrigin: "http://127.0.0.1:3773/?token=secret",
          configuredRelays: [],
          directMultiaddrs: [],
          circuitMultiaddrs: [],
          connections: [],
          lastError: null,
        },
        lanHost: { enabled: false, peerId: null, directMultiaddrs: [] },
        reachability: Option.none(),
      },
    });

    expect(json).not.toContain("oidc-secret");
    expect(json).not.toContain("pair-secret");
    expect(json).not.toContain("auth=secret");
    expect(json).not.toContain("token=secret");
    expect(JSON.parse(json)).toMatchObject({
      controlPlane: { url: "https://cp.example.test", authStatus: "signed-in" },
      clientTunnels: [{ discoveryBaseUrl: "http://192.168.1.42:3773" }],
      hostDiagnostics: {
        managedTunnel: {
          relayUrl: "https://cp.example.test",
          publicHttpBaseUrl: "https://cp.example.test/t/key/",
          localOrigin: "http://127.0.0.1:3773",
        },
      },
    });
  });
});
