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
  buildMobileP2pRoutes,
  formatMobileP2pDiagnosticsReport,
  pickMobileDiagnosticHostId,
  sanitizeUrlForReport,
  shortenPeerId,
  summarizeMobileClientTunnels,
} from "./p2p-diagnostics-model";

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
    httpBaseUrl: "http://user:pass@192.168.1.42:3773/?token=secret-query#fragment",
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

describe("p2p-diagnostics-model", () => {
  it("summarizes live and recent client tunnels by state and transport", () => {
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

    expect(
      summarizeMobileClientTunnels([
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
      ]),
    ).toEqual({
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

    const rows = buildMobileP2pRoutes(
      [
        {
          environmentId: envBoth,
          label: "Workstation",
          entry: bothEntry,
          connectionPhase: "connected",
        },
        {
          environmentId: envLanOnly,
          label: "MacBook",
          entry: lanOnlyEntry,
          connectionPhase: "connecting",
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
      discoveryAvailability: "online",
      transportMode: "p2p",
    });
    expect(rows[1]).toMatchObject({
      environmentId: envLanOnly,
      routeKind: "lan",
      pinMatches: false,
      discoveryBaseUrl: "http://192.168.1.42:3773",
    });
    expect(rows[2]).toMatchObject({
      environmentId: envDiscoveryOnly,
      connectionPhase: "unadded",
      discoveryAvailability: "offline",
      discoveryOfflineReason: "tunnel_released",
      discoveryEndpointFailure: "tunnel_down",
      pinMatches: null,
    });
  });

  it("picks preferred or best available diagnostic host environment", () => {
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");
    const envC = EnvironmentId.make("env-c");

    const candidates = [
      {
        environmentId: envA,
        connected: false,
        supportsP2pDiagnostics: true,
        canReadDiagnostics: true,
      },
      {
        environmentId: envB,
        connected: true,
        supportsP2pDiagnostics: false,
        canReadDiagnostics: true,
      },
      {
        environmentId: envC,
        connected: true,
        supportsP2pDiagnostics: true,
        canReadDiagnostics: true,
      },
    ];

    expect(pickMobileDiagnosticHostId(candidates, envA)).toBe(envA);
    expect(pickMobileDiagnosticHostId(candidates, null)).toBe(envC);
    expect(
      pickMobileDiagnosticHostId(
        [
          {
            environmentId: envB,
            connected: true,
            supportsP2pDiagnostics: false,
            canReadDiagnostics: true,
          },
        ],
        null,
      ),
    ).toBe(envB);
    expect(pickMobileDiagnosticHostId([], null)).toBeNull();
  });

  it("sanitizes URLs and strips query/hash/credentials in copied P2P reports", () => {
    expect(sanitizeUrlForReport("https://user:secret@relay.example.test/api?token=abc#hash")).toBe(
      "https://relay.example.test/api",
    );
    expect(sanitizeUrlForReport("not-a-url")).toBeNull();

    const envId = EnvironmentId.make("env-1");
    const json = formatMobileP2pDiagnosticsReport({
      capturedAt: "2026-12-04T00:00:00.000Z",
      app: { version: "1.2.3", build: "42", os: "ios" },
      controlPlane: {
        url: "https://admin:pw@relay.example.test/?token=secret-jwt",
        authStatus: "signed-in",
      },
      discovery: {
        listed: true,
        refreshing: false,
        offline: false,
        error: null,
      },
      selectedEnvironmentId: envId,
      clientTunnels: [
        {
          key: "lan:12D3KooWLan",
          kind: "lan",
          environmentId: envId,
          peerId: "12D3KooWLan",
          discoveryBaseUrl: "http://user:pw@192.168.1.42:3773/?secret=123",
          directMultiaddrs: ["/ip4/192.168.1.42/tcp/4001/p2p/12D3KooWLan"],
          relayMultiaddrs: [],
          state: "connected",
          startedAt: "2026-12-04T00:00:00.000Z",
          connectedAt: "2026-12-04T00:00:01.000Z",
          updatedAt: "2026-12-04T00:00:01.000Z",
          lastError: null,
          live: null,
        },
      ],
      configuredRoutes: [],
      verifiedPeers: [{ environmentId: envId, peerId: "12D3KooWLan" }],
      hostDiagnostics: {
        readAt: DateTime.makeUnsafe("2026-12-04T00:00:02.000Z"),
        managedTunnel: {
          configured: true,
          running: true,
          state: "connected",
          enableP2p: true,
          peerId: "12D3KooWHost",
          readyConnections: 1,
          relayUrl: "https://relay.example.test/?token=host-secret",
          publicHttpBaseUrl: "https://relay.example.test/t/env-1?token=pub",
          localOrigin: "http://127.0.0.1:3773/?localSecret=1",
          configuredRelays: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
          directMultiaddrs: [],
          circuitMultiaddrs: [],
          connections: [],
          lastError: null,
        },
        lanHost: {
          enabled: true,
          peerId: "12D3KooWHLan",
          directMultiaddrs: [],
        },
        reachability: Option.some({
          status: "reachable",
          checkedAt: "2026-12-04T00:00:01.000Z",
          readyConnections: 1,
          protocol: "p2p",
        }),
      },
    });

    expect(json).not.toContain("secret-jwt");
    expect(json).not.toContain("host-secret");
    expect(json).not.toContain("localSecret");
    expect(json).not.toContain(".cove-tunnel/");
    expect(json).not.toContain("user:pw");
    expect(json).not.toContain("admin:pw");

    const parsed = JSON.parse(json) as {
      controlPlane: { url: string | null };
      clientTunnels: Array<{ discoveryBaseUrl: string | null }>;
      hostDiagnostics: {
        managedTunnel: {
          relayUrl: string | null;
          publicHttpBaseUrl: string | null;
          localOrigin: string | null;
        };
        reachability: { status: string } | null;
      } | null;
    };
    expect(parsed.controlPlane.url).toBe("https://relay.example.test");
    expect(parsed.clientTunnels[0]?.discoveryBaseUrl).toBe("http://192.168.1.42:3773");
    expect(parsed.hostDiagnostics?.managedTunnel.relayUrl).toBe("https://relay.example.test");
    expect(parsed.hostDiagnostics?.managedTunnel.publicHttpBaseUrl).toBe(
      "https://relay.example.test/t/env-1",
    );
    expect(parsed.hostDiagnostics?.managedTunnel.localOrigin).toBe("http://127.0.0.1:3773");
    expect(parsed.hostDiagnostics?.reachability?.status).toBe("reachable");
  });
});
