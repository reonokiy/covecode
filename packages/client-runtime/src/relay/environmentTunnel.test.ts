import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import {
  type ClientTunnelLiveInspection,
  createEnvironmentTunnels,
  type OpenEnvironmentTunnel,
} from "./environmentTunnel.ts";

type LiveTunnelFixture = OpenEnvironmentTunnel & {
  updateAddresses: (input: {
    discoveryBaseUrl?: string;
    peerId: string;
    direct: readonly string[];
    relays: readonly string[];
  }) => void | Promise<void>;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

it("refreshes dial hints without closing the paired session, and releases it on identity change", async () => {
  const tunnel = { httpBaseUrl: "", wsBaseUrl: "", close: vi.fn(), updateAddresses: vi.fn() };
  const open = vi.fn(async () => tunnel);
  const verifyPeer = vi.fn(async (_id: string, peer: string) => {
    if (peer !== "paired") throw new Error("Unverified");
  });
  const tunnels = createEnvironmentTunnels({ open, verifyPeer });
  const endpoint = {
    providerKind: "libp2p_tunnel" as const,
    httpBaseUrl: "",
    wsBaseUrl: "",
    libp2pPeerId: "paired",
    libp2pDirectMultiaddrs: ["a", "b"],
  };
  const first = await tunnels.prepare("env", endpoint);
  expect(await tunnels.prepare("env", { ...endpoint, libp2pDirectMultiaddrs: ["b", "c"] })).toBe(
    first,
  );
  expect(open).toHaveBeenCalledTimes(1);
  expect(tunnel.close).not.toHaveBeenCalled();
  expect(tunnel.updateAddresses).toHaveBeenCalledWith(
    expect.objectContaining({ direct: ["b", "c"] }),
  );
  const updatedSnapshot = await tunnels.snapshot();
  expect(updatedSnapshot[0]).toMatchObject({
    key: "managed:env",
    state: "connected",
    directMultiaddrs: ["b", "c"],
  });
  await expect(tunnels.prepare("env", { ...endpoint, libp2pPeerId: "unknown" })).rejects.toThrow(
    "Unverified",
  );
  expect(tunnel.close).toHaveBeenCalledTimes(1);
});

it("uses the latest hints when addresses change during the first dial", async () => {
  const started = Promise.withResolvers<void>();
  const dialing = Promise.withResolvers<never>();
  const ready = { httpBaseUrl: "", wsBaseUrl: "", close: vi.fn(), updateAddresses: vi.fn() };
  const tried: string[] = [];
  const tunnels = createEnvironmentTunnels({
    verifyPeer: async () => {},
    open: async ({ direct }) => {
      tried.push(...direct);
      if (direct.includes("old")) {
        started.resolve();
        return dialing.promise;
      }
      return ready;
    },
  });
  const peer = { peerId: "paired", direct: ["old"], discoveryBaseUrl: "https://example.test" };
  const first = tunnels.lan.prepare(peer);
  await started.promise;
  const refreshed = tunnels.lan.prepare({ ...peer, direct: ["new"] });
  dialing.reject(new Error("Old address unreachable"));
  expect(await Promise.all([first, refreshed])).toEqual([ready, ready]);
  expect(tried).toEqual(["old", "new"]);
  tunnels.lan.release(peer.peerId);
});

it("uses discovered routes for cached credentials only when they match the credential's peer", async () => {
  const tunnel = { httpBaseUrl: "", wsBaseUrl: "", close: vi.fn(), updateAddresses: vi.fn() };
  const open = vi.fn(async () => tunnel);
  const tunnels = createEnvironmentTunnels({ open, verifyPeer: async () => {} });
  const endpoint = {
    providerKind: "libp2p_tunnel" as const,
    httpBaseUrl: "",
    wsBaseUrl: "",
    libp2pPeerId: "paired",
    libp2pRelayMultiaddrs: ["old"],
  };
  const listed = (peerId: string) => ({
    environmentId: EnvironmentId.make("env"),
    endpoint: { ...endpoint, libp2pPeerId: peerId, libp2pRelayMultiaddrs: ["new"] },
  });

  tunnels.observeEndpoints([listed("paired")]);
  await tunnels.prepare("env", endpoint, { cached: true });
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ peerId: "paired", relays: ["new"] }));

  tunnels.observeEndpoints([listed("other")]);
  await tunnels.prepare("env", endpoint, { cached: true });
  expect(tunnel.updateAddresses).toHaveBeenLastCalledWith(
    expect.objectContaining({ peerId: "paired", relays: ["old"] }),
  );

  tunnels.observeEndpoints([listed("paired")]);
  const fresh = { ...endpoint, libp2pRelayMultiaddrs: ["fresh"] };
  await tunnels.prepare("env", fresh);
  await tunnels.prepare("env", fresh, { cached: true });
  expect(tunnel.updateAddresses).toHaveBeenLastCalledWith(
    expect.objectContaining({ relays: ["fresh"] }),
  );
  expect(tunnel.close).not.toHaveBeenCalled();
});

it("tracks connecting -> connected -> closed transitions, live inspection, and subscriptions", async () => {
  const pendingOpen = deferred<LiveTunnelFixture>();
  const closeSpy = vi.fn();
  const liveInspection: ClientTunnelLiveInspection = {
    localPeerId: "12D3KooWClient",
    targetPeerId: "12D3KooWEnv1",
    transport: "direct",
    mode: "p2p",
    connections: [
      {
        id: "conn-1",
        remotePeer: "12D3KooWEnv1",
        remoteAddr: "/ip4/10.0.0.5/tcp/4001/p2p/12D3KooWEnv1",
        status: "open",
        direction: "outbound",
        direct: true,
        limited: false,
        streams: 2,
      },
    ],
    directMultiaddrs: ["/ip4/10.0.0.5/tcp/4001/p2p/12D3KooWEnv1"],
    relayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
    attempts: [
      {
        at: "2026-12-04T00:00:00.000Z",
        phase: "direct",
        outcome: "ok",
        durationMs: 12,
        addresses: ["/ip4/10.0.0.5/tcp/4001/p2p/12D3KooWEnv1"],
        remoteAddr: "/ip4/10.0.0.5/tcp/4001/p2p/12D3KooWEnv1",
      },
    ],
  };

  const tunnels = createEnvironmentTunnels({
    verifyPeer: async () => {},
    open: () => pendingOpen.promise,
  });

  const listener = vi.fn();
  const unsubscribe = tunnels.subscribe(listener);

  const preparePromise = tunnels.prepare("env-1", {
    providerKind: "libp2p_tunnel",
    httpBaseUrl: "https://relay.example.test/t/env-1/",
    wsBaseUrl: "wss://relay.example.test/t/env-1/ws",
    libp2pPeerId: "12D3KooWEnv1",
    libp2pDirectMultiaddrs: ["/ip4/10.0.0.5/tcp/4001/p2p/12D3KooWEnv1"],
    libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
  });

  expect(listener).toHaveBeenCalledTimes(1);
  const connecting = await tunnels.snapshot();
  expect(connecting).toHaveLength(1);
  expect(connecting[0]).toMatchObject({
    key: "managed:env-1",
    kind: "managed",
    environmentId: "env-1",
    peerId: "12D3KooWEnv1",
    state: "connecting",
    connectedAt: null,
    lastError: null,
    live: null,
  });
  expect("httpBaseUrl" in connecting[0]!).toBe(false);
  expect("wsBaseUrl" in connecting[0]!).toBe(false);

  pendingOpen.resolve({
    httpBaseUrl: "http://127.0.0.1:41234/.cove-tunnel/secret-cap",
    wsBaseUrl: "ws://127.0.0.1:41234/.cove-tunnel/secret-cap/ws",
    close: closeSpy,
    updateAddresses: () => {},
    inspect: async () => liveInspection,
  });
  await preparePromise;

  expect(listener).toHaveBeenCalledTimes(2);
  const connected = await tunnels.snapshot();
  expect(connected[0]).toMatchObject({
    key: "managed:env-1",
    state: "connected",
    live: liveInspection,
  });
  expect(connected[0]?.connectedAt).not.toBeNull();
  expect(JSON.stringify(connected)).not.toContain("secret-cap");

  tunnels.clear();
  expect(listener).toHaveBeenCalledTimes(3);
  const closed = await tunnels.snapshot();
  expect(closed[0]).toMatchObject({
    key: "managed:env-1",
    state: "closed",
    live: null,
  });
  await Promise.resolve();
  expect(closeSpy).toHaveBeenCalledTimes(1);

  unsubscribe();
  tunnels.lan.release("12D3KooWEnv1");
  expect(listener).toHaveBeenCalledTimes(3);
});

it("falls back to null live inspection when inspect throws and records dial failures", async () => {
  const tunnels = createEnvironmentTunnels({
    verifyPeer: async () => {},
    open: async (input) => {
      if (input.peerId === "12D3KooWFail") {
        throw new Error("All relays unreachable");
      }
      return {
        httpBaseUrl: "http://127.0.0.1:45678/",
        wsBaseUrl: "ws://127.0.0.1:45678/ws",
        close: () => {},
        updateAddresses: () => {},
        inspect: async () => {
          throw new Error("IPC window gone");
        },
      };
    },
  });

  const pairing = await tunnels.lan.openPairing({
    peerId: "12D3KooWLan",
    direct: ["/ip4/192.168.1.20/tcp/4001/p2p/12D3KooWLan"],
    discoveryBaseUrl: "http://192.168.1.20:3773",
  });

  await expect(
    tunnels.prepare("env-fail", {
      providerKind: "libp2p_tunnel",
      httpBaseUrl: "https://relay.example.test/t/env-fail/",
      wsBaseUrl: "wss://relay.example.test/t/env-fail/ws",
      libp2pPeerId: "12D3KooWFail",
      libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
    }),
  ).rejects.toThrow("All relays unreachable");

  const records = await tunnels.snapshot();
  expect(records).toEqual([
    expect.objectContaining({
      key: "managed:env-fail",
      kind: "managed",
      state: "failed",
      lastError: "All relays unreachable",
      live: null,
    }),
    expect.objectContaining({
      key: "lan-pairing:12D3KooWLan",
      kind: "lan",
      state: "connected",
      discoveryBaseUrl: "http://192.168.1.20:3773",
      live: null,
    }),
  ]);

  pairing.close();
  const afterClose = await tunnels.snapshot();
  expect(afterClose.find((entry) => entry.key === "lan-pairing:12D3KooWLan")).toMatchObject({
    state: "closed",
  });
});

it("caps retained inactive tunnel records at 20 while preserving active tunnels", async () => {
  const tunnels = createEnvironmentTunnels({
    verifyPeer: async () => {},
    open: async (input) => {
      if (input.peerId.startsWith("12D3KooWFail")) {
        throw new Error("dial error");
      }
      return {
        httpBaseUrl: "http://127.0.0.1:45679/",
        wsBaseUrl: "ws://127.0.0.1:45679/ws",
        close: () => {},
        updateAddresses: () => {},
      };
    },
  });

  await tunnels.lan.prepare({
    peerId: "12D3KooWActiveLan",
    direct: ["/ip4/192.168.1.50/tcp/4001/p2p/12D3KooWActiveLan"],
    discoveryBaseUrl: "http://192.168.1.50:3773",
  });

  for (let index = 0; index < 25; index += 1) {
    await expect(
      tunnels.prepare(`env-${index}`, {
        providerKind: "libp2p_tunnel",
        httpBaseUrl: `https://relay.example.test/t/env-${index}/`,
        wsBaseUrl: `wss://relay.example.test/t/env-${index}/ws`,
        libp2pPeerId: `12D3KooWFail${index}`,
        libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
      }),
    ).rejects.toThrow("dial error");
  }

  const records = await tunnels.snapshot();
  expect(records).toHaveLength(21);
  expect(records.some((entry) => entry.key === "lan:12D3KooWActiveLan")).toBe(true);
  expect(records.some((entry) => entry.key === "managed:env-0")).toBe(false);
  expect(records.some((entry) => entry.key === "managed:env-24")).toBe(true);
});

it("passes environmentLabel and aborts verifyPeer signal on clear or identity change", async () => {
  const observedContexts: Array<{
    readonly environmentId: string;
    readonly peerId: string;
    readonly environmentLabel?: string | undefined;
    readonly signal?: AbortSignal | undefined;
  }> = [];
  let pendingVerification = deferred<void>();
  const tunnels = createEnvironmentTunnels({
    verifyPeer: async (environmentId, peerId, context) => {
      observedContexts.push({
        environmentId,
        peerId,
        environmentLabel: context?.environmentLabel,
        signal: context?.signal,
      });
      await pendingVerification.promise;
    },
    open: async () => ({
      httpBaseUrl: "http://127.0.0.1:45680/",
      wsBaseUrl: "ws://127.0.0.1:45680/ws",
      close: () => {},
      updateAddresses: () => {},
    }),
  });

  const endpoint = {
    providerKind: "libp2p_tunnel" as const,
    httpBaseUrl: "https://relay.example.test/t/env-1/",
    wsBaseUrl: "wss://relay.example.test/t/env-1/ws",
    libp2pPeerId: "12D3KooWFirst",
    libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
  };

  tunnels.observeEndpoints([
    {
      environmentId: EnvironmentId.make("env-1"),
      label: "Mac Studio",
      endpoint,
    },
  ]);

  const firstAttempt = tunnels.prepare("env-1", endpoint);
  await vi.waitFor(() => expect(observedContexts).toHaveLength(1));
  expect(observedContexts[0]?.environmentLabel).toBe("Mac Studio");
  expect(observedContexts[0]?.signal?.aborted).toBe(false);

  tunnels.clear();
  expect(observedContexts[0]?.signal?.aborted).toBe(true);
  pendingVerification.reject(new Error("aborted"));
  await expect(firstAttempt).rejects.toThrow("aborted");

  pendingVerification = deferred<void>();
  const secondAttempt = tunnels.prepare("env-1", endpoint, {
    cached: false,
    environmentLabel: "MacBook Pro",
  });
  await vi.waitFor(() => expect(observedContexts).toHaveLength(2));
  expect(observedContexts[1]?.environmentLabel).toBe("MacBook Pro");
  expect(observedContexts[1]?.signal?.aborted).toBe(false);

  const thirdPending = deferred<void>();
  const firstSignal = observedContexts[1]!.signal!;
  const secondRejection = pendingVerification;
  pendingVerification = thirdPending;

  const thirdAttempt = tunnels.prepare("env-1", {
    ...endpoint,
    libp2pPeerId: "12D3KooWSecond",
  });
  await vi.waitFor(() => expect(observedContexts).toHaveLength(3));
  expect(firstSignal.aborted).toBe(true);
  secondRejection.reject(new Error("superseded"));
  await expect(secondAttempt).rejects.toThrow("superseded");

  thirdPending.resolve();
  await expect(thirdAttempt).resolves.toMatchObject({
    httpBaseUrl: "http://127.0.0.1:45680/",
  });
});

it("closes a managed tunnel on release so the next prepare opens a fresh one", async () => {
  const closed: string[] = [];
  let openedCount = 0;
  const tunnels = createEnvironmentTunnels({
    verifyPeer: async () => {},
    open: async () => {
      const id = ++openedCount;
      return {
        httpBaseUrl: `http://127.0.0.1:${45680 + id}/`,
        wsBaseUrl: `ws://127.0.0.1:${45680 + id}/ws`,
        close: () => closed.push(`closed-${id}`),
        updateAddresses: () => {},
      };
    },
  });

  const endpoint = {
    providerKind: "libp2p_tunnel" as const,
    httpBaseUrl: "https://relay.example.test/t/env-1/",
    wsBaseUrl: "wss://relay.example.test/t/env-1/ws",
    libp2pPeerId: "12D3KooWEnv1",
    libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
  };

  const first = await tunnels.prepare("env", endpoint);
  expect(first.httpBaseUrl).toBe("http://127.0.0.1:45681/");
  tunnels.release("env");
  await vi.waitFor(() => expect(closed).toEqual(["closed-1"]));

  const second = await tunnels.prepare("env", endpoint);
  expect(second.httpBaseUrl).toBe("http://127.0.0.1:45682/");
  expect(openedCount).toBe(2);
});
