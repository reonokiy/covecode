import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, type ServerP2pManagedTunnelDiagnostics } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ConnectReachability from "../cloud/ConnectReachability.ts";
import * as CloudManagedEndpointRuntime from "../cloud/ManagedEndpointRuntime.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as P2pDiagnostics from "./P2pDiagnostics.ts";

describe("P2pDiagnostics", () => {
  it.effect("combines active managed tunnel, LAN peer descriptor, and latest reachability", () =>
    Effect.gen(function* () {
      const managedTunnel: ServerP2pManagedTunnelDiagnostics = {
        configured: true,
        running: true,
        state: "connected",
        enableP2p: true,
        peerId: "12D3KooWEnv",
        readyConnections: 1,
        relayUrl: "https://relay.example.test",
        publicHttpBaseUrl: "https://relay.example.test/t/env-key/",
        localOrigin: "http://127.0.0.1:3773",
        configuredRelays: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
        directMultiaddrs: ["/ip4/10.0.0.2/tcp/4001/p2p/12D3KooWEnv"],
        circuitMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay/p2p-circuit"],
        connections: [
          {
            id: "conn-1",
            remotePeer: "12D3KooWRelay",
            remoteAddr: "/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay",
            status: "open",
            direction: "outbound",
            direct: true,
            limited: false,
            streams: 2,
          },
        ],
        lastError: null,
      };
      const reachability = {
        status: "reachable" as const,
        checkedAt: "2026-12-04T00:00:00.000Z",
        readyConnections: 1,
        protocol: "libp2p",
      };
      const layer = P2pDiagnostics.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(CloudManagedEndpointRuntime.CloudManagedEndpointRuntime)({
              inspectDiagnostics: Effect.succeed(managedTunnel),
              inspectConnector: Effect.succeed(null),
            }),
            Layer.mock(ConnectReachability.ConnectReachability)({
              latest: () => Effect.succeedSome(reachability),
            }),
            Layer.mock(ServerEnvironment.ServerEnvironment)({
              getDescriptor: Effect.succeed({
                environmentId: EnvironmentId.make("env-1"),
                label: "Workstation",
                platform: { os: "linux", arch: "x64" },
                serverVersion: "0.0.0-test",
                capabilities: { repositoryIdentity: true, p2pDiagnostics: true },
                lanPeer: {
                  peerId: "12D3KooWLan",
                  direct: ["/ip4/192.168.1.10/tcp/4500/p2p/12D3KooWLan"],
                },
              }),
            }),
          ),
        ),
      );

      const result = yield* Effect.service(P2pDiagnostics.P2pDiagnostics).pipe(
        Effect.flatMap((service) => service.read),
        Effect.provide(layer),
      );

      expect(result.managedTunnel).toEqual(managedTunnel);
      expect(result.lanHost).toEqual({
        enabled: true,
        peerId: "12D3KooWLan",
        directMultiaddrs: ["/ip4/192.168.1.10/tcp/4500/p2p/12D3KooWLan"],
      });
      expect(result.reachability).toEqual(Option.some(reachability));
    }),
  );

  it.effect("reports disabled tunnel, absent LAN host, and empty reachability cleanly", () =>
    Effect.gen(function* () {
      const disabledTunnel: ServerP2pManagedTunnelDiagnostics = {
        configured: false,
        running: false,
        state: "disabled",
        enableP2p: true,
        peerId: null,
        readyConnections: null,
        relayUrl: null,
        publicHttpBaseUrl: null,
        localOrigin: null,
        configuredRelays: [],
        directMultiaddrs: [],
        circuitMultiaddrs: [],
        connections: [],
        lastError: null,
      };
      const layer = P2pDiagnostics.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(CloudManagedEndpointRuntime.CloudManagedEndpointRuntime)({
              inspectDiagnostics: Effect.succeed(disabledTunnel),
              inspectConnector: Effect.succeed(null),
            }),
            Layer.mock(ConnectReachability.ConnectReachability)({
              latest: () => Effect.succeedNone,
            }),
            Layer.mock(ServerEnvironment.ServerEnvironment)({
              getDescriptor: Effect.succeed({
                environmentId: EnvironmentId.make("env-2"),
                label: "Localhost",
                platform: { os: "linux", arch: "x64" },
                serverVersion: "0.0.0-test",
                capabilities: { repositoryIdentity: false },
              }),
            }),
          ),
        ),
      );

      const result = yield* Effect.service(P2pDiagnostics.P2pDiagnostics).pipe(
        Effect.flatMap((service) => service.read),
        Effect.provide(layer),
      );

      expect(result.managedTunnel).toEqual(disabledTunnel);
      expect(result.lanHost).toEqual({
        enabled: false,
        peerId: null,
        directMultiaddrs: [],
      });
      expect(Option.isNone(result.reachability)).toBe(true);
    }),
  );
});
