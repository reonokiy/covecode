import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  RelayConnectionTarget,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import type { ClientTunnelRecord, Discovery } from "@t3tools/client-runtime/relay";
import { EnvironmentId, type ServerP2pDiagnosticsResult } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import type { VerifiedPeerPin } from "../../cloud/environmentTunnel";
import type { EnvironmentPresentation } from "../../state/environments";
import { render } from "../../../test/render";

const testState = vi.hoisted(() => ({
  relayUrl: "https://console.cove.nokiy.net" as string | null,
  signedIn: true,
  environments: [] as EnvironmentPresentation[],
  discoveryEnvironments: new Map<string, Discovery.RelayDiscoveredEnvironment>(),
  clientTunnels: [] as ClientTunnelRecord[],
  verifiedPeers: [] as VerifiedPeerPin[],
  hostData: null as ServerP2pDiagnosticsResult | null,
  hostError: null as string | null,
  retrySpy: vi.fn(async () => ({ _tag: "Success" as const, value: undefined })),
  refreshDiscoverySpy: vi.fn(async () => ({ _tag: "Success" as const, value: undefined })),
  refreshHostSpy: vi.fn(),
}));

vi.mock(import("../../cloud/publicConfig"), async (original) => ({
  ...(await original()),
  resolveCloudPublicConfig: () => ({
    relayUrl: testState.relayUrl,
    relayTracing: { tracesUrl: null, tracesDataset: null, tracesToken: null },
  }),
  resolveRelayTracingConfig: () => null,
}));

vi.mock(import("../../cloud/oidcAuth"), async (original) => ({
  ...(await original()),
  useCloudAuth: () => ({
    isLoaded: true,
    isSignedIn: testState.signedIn,
    userId: testState.signedIn ? "user-1" : null,
    user: null,
    loadFailed: false,
    getToken: async () => null,
    signIn: () => {},
    signOut: async () => {},
    retry: () => {},
  }),
}));

vi.mock(import("../../cloud/environmentTunnel"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentTunnels: {
      ...actual.environmentTunnels,
      snapshot: async () => testState.clientTunnels,
      subscribe: () => () => {},
    },
    listVerifiedPeers: () => testState.verifiedPeers,
    clearVerifiedPeer: (environmentId: string) => {
      testState.verifiedPeers = testState.verifiedPeers.filter(
        (pin) => pin.environmentId !== environmentId,
      );
    },
  };
});

vi.mock(import("../../state/environments"), async (original) => {
  const actual = await original();
  const OptionModule = await import("effect/Option");
  return {
    ...actual,
    useEnvironments: () => ({
      isReady: true,
      networkStatus: "online" as const,
      environments: testState.environments,
      presentationById: new Map(),
    }),
    useRelayEnvironmentDiscovery: () => ({
      environments: testState.discoveryEnvironments,
      listed: true,
      refreshing: false,
      offline: false,
      error: OptionModule.none(),
    }),
  };
});

vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => testState.retrySpy) as never,
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      p2pDiagnostics: (() => "p2pDiagnosticsAtom") as never,
    },
  };
});

vi.mock(import("../../state/query"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentQuery: ((atom: unknown) =>
      atom === null
        ? {
            data: null,
            dataUpdatedAt: 0,
            error: null,
            failure: null,
            isPending: false,
            isSuccess: false,
            refresh: testState.refreshHostSpy,
          }
        : {
            data: testState.hostData,
            dataUpdatedAt: Date.now(),
            error: testState.hostError,
            failure: null,
            isPending: false,
            isSuccess: testState.hostData !== null,
            refresh: testState.refreshHostSpy,
          }) as never,
  };
});

import { P2pDiagnostics } from "./P2pDiagnostics";

const HOST_ENV_ID = EnvironmentId.make("env-host");
const STUDIO_ENV_ID = EnvironmentId.make("env-studio");
const MINE_ENV_ID = EnvironmentId.make("env-mine");

function makeEnvironmentPresentation(
  environmentId: EnvironmentId,
  label: string,
  entry: ConnectionCatalogEntry,
  phase: EnvironmentPresentation["connection"]["phase"] = "connected",
): EnvironmentPresentation {
  return {
    environmentId,
    label,
    displayUrl: null,
    relayManaged: true,
    entry,
    connection: { phase, error: null, traceId: null },
    serverConfig: {
      environment: {
        environmentId,
        label,
        capabilities: { p2pDiagnostics: true },
      },
    } as EnvironmentPresentation["serverConfig"],
  } as EnvironmentPresentation;
}

function setup() {
  testState.relayUrl = "https://console.cove.nokiy.net";
  testState.signedIn = true;
  testState.environments = [];
  testState.discoveryEnvironments = new Map();
  testState.clientTunnels = [];
  testState.verifiedPeers = [];
  testState.hostData = null;
  testState.hostError = null;
  testState.retrySpy.mockClear();
  testState.refreshDiscoverySpy.mockClear();
  testState.refreshHostSpy.mockClear();
}

describe("P2pDiagnostics", () => {
  it("deduplicates matching route and tunnel into one row and expands inspector details", async () => {
    setup();
    const peerId = "12D3KooWR8mT4vL9nK2pQ9x7Az1c";
    const directAddr = `/ip4/192.168.1.20/tcp/4100/p2p/${peerId}`;
    const relayAddr = `/dns4/relay.cove.nokiy.net/tcp/443/wss/p2p/12D3KooWRelay/p2p-circuit/p2p/${peerId}`;

    const lanTarget = new BearerConnectionTarget({
      environmentId: STUDIO_ENV_ID,
      label: "mac-studio",
      connectionId: "lan-studio",
    });
    const studioEntry: ConnectionCatalogEntry = {
      target: new RelayConnectionTarget({ environmentId: STUDIO_ENV_ID, label: "mac-studio" }),
      profile: Option.none(),
      enabled: true,
      alternateRoutes: [
        {
          target: lanTarget,
          profile: Option.some(
            new BearerConnectionProfile({
              connectionId: "lan-studio",
              environmentId: STUDIO_ENV_ID,
              label: "mac-studio",
              httpBaseUrl: "http://192.168.1.20:3773",
              wsBaseUrl: "ws://192.168.1.20:3773/ws",
              lanPeer: { peerId, direct: [directAddr] },
            }),
          ),
        },
      ],
    };

    const studioEnv = makeEnvironmentPresentation(STUDIO_ENV_ID, "mac-studio", studioEntry);
    testState.environments = [studioEnv];
    testState.discoveryEnvironments = new Map([
      [
        STUDIO_ENV_ID,
        {
          availability: "online",
          status: Option.some({
            environmentId: STUDIO_ENV_ID,
            status: "online",
            checkedAt: "2026-12-04T00:00:00.000Z",
            endpoint: {
              providerKind: "libp2p_tunnel",
              httpBaseUrl: "https://console.cove.nokiy.net/t/studio/",
              wsBaseUrl: "wss://console.cove.nokiy.net/t/studio/ws",
              libp2pPeerId: peerId,
              libp2pDirectMultiaddrs: [directAddr],
              libp2pRelayMultiaddrs: [relayAddr],
              transportMode: "p2p",
            },
          }),
          error: Option.none(),
          environment: {
            environmentId: STUDIO_ENV_ID,
            label: "mac-studio",
            linkedAt: "2026-12-04T00:00:00.000Z",
            endpoint: {
              providerKind: "libp2p_tunnel",
              httpBaseUrl: "https://console.cove.nokiy.net/t/studio/",
              wsBaseUrl: "wss://console.cove.nokiy.net/t/studio/ws",
              libp2pPeerId: peerId,
              libp2pDirectMultiaddrs: [directAddr],
              libp2pRelayMultiaddrs: [relayAddr],
              transportMode: "p2p",
            },
          },
        },
      ],
    ]);
    testState.verifiedPeers = [{ environmentId: STUDIO_ENV_ID, peerId }];
    testState.clientTunnels = [
      {
        key: `managed:${STUDIO_ENV_ID}`,
        kind: "managed",
        environmentId: STUDIO_ENV_ID,
        peerId,
        discoveryBaseUrl: null,
        directMultiaddrs: [directAddr],
        relayMultiaddrs: [relayAddr],
        state: "connected",
        startedAt: "2026-12-04T00:00:00.000Z",
        connectedAt: "2026-12-04T00:00:01.000Z",
        updatedAt: "2026-12-04T00:00:01.000Z",
        lastError: null,
        live: {
          localPeerId: "12D3KooWLocalClientPeer",
          targetPeerId: peerId,
          transport: "direct",
          mode: "p2p",
          connections: [
            {
              id: "conn-1",
              remotePeer: peerId,
              remoteAddr: directAddr,
              status: "open",
              direction: "outbound",
              direct: true,
              limited: false,
              streams: 4,
            },
          ],
          directMultiaddrs: [directAddr],
          relayMultiaddrs: [relayAddr],
          attempts: [
            {
              at: "2026-12-04T00:00:00.500Z",
              phase: "direct",
              outcome: "ok",
              durationMs: 18,
              addresses: [directAddr],
              remoteAddr: directAddr,
            },
            {
              at: "2026-12-04T00:00:00.200Z",
              phase: "relay",
              outcome: "error",
              durationMs: 75,
              addresses: [relayAddr],
              error: "dial aborted",
            },
          ],
        },
      },
    ];

    await using screen = await render(
      <P2pDiagnostics environmentId={null} environment={null} canReadServerDiagnostics={false} />,
    );

    await expect.element(screen.getByText("console.cove.nokiy.net")).toBeVisible();
    expect(screen.getByText("mac-studio").elements()).toHaveLength(1);
    await expect.element(screen.getByText("Pinned")).toBeVisible();
    await expect.element(screen.getByText("Direct", { exact: true }).first()).toBeVisible();
    expect(screen.getByText(/discovery:online/).query()).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Show details for mac-studio" }));

    await expect.element(screen.getByText("Open Connections (1)")).toBeVisible();
    await expect.element(screen.getByText("Multiaddrs (2)")).toBeVisible();
    await expect.element(screen.getByText("Recent Dial Attempts (2)")).toBeVisible();
    await expect.element(screen.getByText("18 ms")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Forget" }));
    expect(testState.verifiedPeers).toEqual([]);
    expect(screen.getByText("Pinned").query()).toBeNull();
  });

  it("renders not_linked host with copyable command chip and omits empty multiaddr boxes", async () => {
    setup();
    const minePeerId = "12D3KooWEMx9a2k8Lm4pQBG9shdf";
    testState.discoveryEnvironments = new Map([
      [
        MINE_ENV_ID,
        {
          availability: "online",
          status: Option.some({
            environmentId: MINE_ENV_ID,
            status: "online",
            checkedAt: "2026-12-04T00:00:00.000Z",
            endpoint: {
              providerKind: "libp2p_tunnel",
              httpBaseUrl: "https://console.cove.nokiy.net/t/mine/",
              wsBaseUrl: "wss://console.cove.nokiy.net/t/mine/ws",
              libp2pPeerId: minePeerId,
              libp2pDirectMultiaddrs: [
                `/ip4/192.168.1.44/tcp/4100/p2p/${minePeerId}`,
                `/ip4/192.168.1.44/tcp/4101/ws/p2p/${minePeerId}`,
              ],
              libp2pRelayMultiaddrs: [],
              transportMode: "p2p",
            },
          }),
          error: Option.none(),
          environment: {
            environmentId: MINE_ENV_ID,
            label: "mine",
            linkedAt: "2026-12-04T00:00:00.000Z",
            endpoint: {
              providerKind: "libp2p_tunnel",
              httpBaseUrl: "https://console.cove.nokiy.net/t/mine/",
              wsBaseUrl: "wss://console.cove.nokiy.net/t/mine/ws",
              libp2pPeerId: minePeerId,
              libp2pDirectMultiaddrs: [
                `/ip4/192.168.1.44/tcp/4100/p2p/${minePeerId}`,
                `/ip4/192.168.1.44/tcp/4101/ws/p2p/${minePeerId}`,
              ],
              libp2pRelayMultiaddrs: [],
              transportMode: "p2p",
            },
          },
        },
      ],
    ]);

    const localHostEnv = makeEnvironmentPresentation(HOST_ENV_ID, "local", {
      target: new BearerConnectionTarget({
        environmentId: HOST_ENV_ID,
        label: "local",
        connectionId: "local",
      }),
      profile: Option.none(),
      enabled: true,
    });
    testState.environments = [localHostEnv];
    testState.hostData = {
      readAt: DateTime.makeUnsafe("2026-12-04T15:00:00.000Z"),
      managedTunnel: {
        configured: false,
        running: false,
        state: "disabled",
        enableP2p: true,
        peerId: null,
        readyConnections: null,
        relayUrl: null,
        publicHttpBaseUrl: null,
        localOrigin: "http://127.0.0.1:3774",
        configuredRelays: [],
        directMultiaddrs: [],
        circuitMultiaddrs: [],
        connections: [],
        lastError: null,
      },
      lanHost: {
        enabled: false,
        peerId: null,
        directMultiaddrs: [],
      },
      reachability: Option.some({
        status: "unreachable",
        checkedAt: "2026-12-04T15:00:00.000Z",
        cause: "not_linked",
        reason: "The server has not set up a Cove Connect tunnel.",
        hint: null,
        fix: "Run `t3 connect`, then restart Cove Code so it applies the link.",
      }),
    };

    await using screen = await render(
      <P2pDiagnostics
        environmentId={HOST_ENV_ID}
        environment={localHostEnv}
        canReadServerDiagnostics={true}
      />,
    );

    await expect.element(screen.getByText("mine")).toBeVisible();
    await expect.element(screen.getByText("Available")).toBeVisible();
    await expect.element(screen.getByText("Not added")).toBeVisible();
    expect(screen.getByText(/unadded · discovery:online/).query()).toBeNull();

    await expect.element(screen.getByText("Setup")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy command" })).toBeVisible();
    await expect.element(screen.getByText("t3 connect")).toBeVisible();
    expect(screen.getByText(/Run `t3 connect`/).query()).toBeNull();
    expect(screen.getByText(/Latest Reachability Probe/i).query()).toBeNull();
    expect(screen.getByText(/Host Multiaddrs/i).query()).toBeNull();
  });

  it("renders reachable host cleanly without a setup strip and lists host multiaddrs", async () => {
    setup();
    const hostPeerId = "12D3KooWHo9xK2mQ4pTestHost";
    const lanPeerId = "12D3KooWLa7bN3vW1zTestLan";
    const relayCircuit = `/dns4/relay.cove.nokiy.net/tcp/443/wss/p2p/12D3KooWRelay/p2p-circuit/p2p/${hostPeerId}`;
    const lanDirect = `/ip4/192.168.1.12/tcp/4100/p2p/${lanPeerId}`;

    const workstationEnv = makeEnvironmentPresentation(HOST_ENV_ID, "workstation", {
      target: new RelayConnectionTarget({ environmentId: HOST_ENV_ID, label: "workstation" }),
      profile: Option.none(),
      enabled: true,
    });
    testState.environments = [workstationEnv];
    testState.hostData = {
      readAt: DateTime.makeUnsafe("2026-12-04T15:00:00.000Z"),
      managedTunnel: {
        configured: true,
        running: true,
        state: "connected",
        enableP2p: true,
        peerId: hostPeerId,
        readyConnections: 2,
        relayUrl: "https://console.cove.nokiy.net",
        publicHttpBaseUrl: "https://console.cove.nokiy.net/t/workstation/",
        localOrigin: "http://127.0.0.1:3774",
        configuredRelays: [],
        directMultiaddrs: [],
        circuitMultiaddrs: [relayCircuit],
        connections: [
          {
            id: "host-conn-1",
            remotePeer: "12D3KooWClientPeer",
            remoteAddr: relayCircuit,
            status: "open",
            direction: "inbound",
            direct: false,
            limited: true,
            streams: 2,
          },
        ],
        lastError: null,
      },
      lanHost: {
        enabled: true,
        peerId: lanPeerId,
        directMultiaddrs: [lanDirect],
      },
      reachability: Option.some({
        status: "reachable",
        checkedAt: "2026-12-04T15:00:00.000Z",
        readyConnections: 2,
        protocol: "quic",
      }),
    };

    await using screen = await render(
      <P2pDiagnostics
        environmentId={HOST_ENV_ID}
        environment={workstationEnv}
        canReadServerDiagnostics={true}
      />,
    );

    await expect.element(screen.getByText("Reachable")).toBeVisible();
    await expect.element(screen.getByText("Host Multiaddrs (2)")).toBeVisible();
    await expect.element(screen.getByText("Host Open Connections (1)")).toBeVisible();
    expect(screen.getByText("Setup").query()).toBeNull();
    expect(screen.getByText("Tunnel error").query()).toBeNull();
  });
});
