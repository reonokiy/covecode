import type { ServerP2pDiagnosticsResult } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ConnectReachability from "../cloud/ConnectReachability.ts";
import * as CloudManagedEndpointRuntime from "../cloud/ManagedEndpointRuntime.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";

export class P2pDiagnostics extends Context.Service<
  P2pDiagnostics,
  {
    readonly read: Effect.Effect<ServerP2pDiagnosticsResult>;
  }
>()("t3/diagnostics/P2pDiagnostics") {}

/** @public */
export const make = Effect.fn("makeP2pDiagnostics")(function* () {
  const endpointRuntime = yield* CloudManagedEndpointRuntime.CloudManagedEndpointRuntime;
  const reachabilityService = yield* ConnectReachability.ConnectReachability;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;

  const read: P2pDiagnostics["Service"]["read"] = Effect.gen(function* () {
    const [readAt, managedTunnel, descriptor, connector] = yield* Effect.all([
      DateTime.now,
      endpointRuntime.inspectDiagnostics,
      serverEnvironment.getDescriptor,
      endpointRuntime.inspectConnector,
    ]);
    const reachability = yield* reachabilityService.latest({
      configured: managedTunnel.configured,
      connectorPid: connector?.pid ?? null,
    });
    return {
      readAt,
      managedTunnel,
      lanHost: {
        enabled: descriptor.lanPeer !== undefined,
        peerId: descriptor.lanPeer?.peerId ?? null,
        directMultiaddrs: descriptor.lanPeer?.direct ?? [],
      },
      reachability,
    } satisfies ServerP2pDiagnosticsResult;
  });

  return P2pDiagnostics.of({ read });
});

export const layer = Layer.effect(P2pDiagnostics, make());
