import { EnvironmentId, type ServerConfig, ThreadId, TurnItemId } from "@t3tools/contracts";
import type { RelayEnvironmentStatusResponse } from "@t3tools/contracts/relay";
import { formatLibp2pPeerUrl } from "@t3tools/shared/peerUrl";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { BearerConnectionProfile } from "./connection/catalog.ts";
import { BearerConnectionTarget, RelayConnectionTarget } from "./connection/model.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import type { RelayDiscoveredEnvironment } from "./relay/discovery.ts";
import {
  ANOTHER_ADDRESS,
  linkableMachines,
  linkPairing,
  linkRequestAnswerInput,
  linkRequestFailureMessage,
  linkRequestTarget,
  linkRequestTargetName,
  staleLinkChoices,
} from "./linkRequest.ts";

const item = {
  id: TurnItemId.make("turn-item:link-request:1"),
  threadId: ThreadId.make("thread-1"),
};

describe("linkRequestAnswerInput", () => {
  const vps = {
    environmentId: EnvironmentId.make("environment-vps"),
    label: "VPS",
    urls: ["https://vps.ts.net", "http://10.0.0.2:3773"],
  };

  it("answers with the machine picked and every address known for it", () => {
    expect(
      linkRequestAnswerInput(item, {
        type: "link",
        target: vps,
        access: "auto",
        pairingCode: "  abc  ",
      }),
    ).toEqual({
      threadId: item.threadId,
      turnItemId: item.id,
      answer: { type: "link", ...vps, access: "auto", pairingCode: "abc" },
    });
    expect(
      linkRequestAnswerInput(item, {
        type: "link",
        target: { url: " https://box.ts.net " },
        access: "auto",
        pairingCode: "abc",
      }),
    ).toMatchObject({ answer: { urls: ["https://box.ts.net"] } });
  });
});

const presentation = (
  id: string,
  label: string,
  options: {
    readonly saved?: ReadonlyArray<string>;
    readonly reported?: ReadonlyArray<string>;
    readonly connected?: boolean;
  } = {},
): EnvironmentPresentation & { readonly environmentId: EnvironmentId } => {
  const environmentId = EnvironmentId.make(id);
  const [first, ...rest] = (options.saved ?? []).map((httpBaseUrl, index) => {
    const connectionId = `${id}-${index}`;
    return {
      target: new BearerConnectionTarget({ environmentId, label, connectionId }),
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId,
          environmentId,
          label,
          httpBaseUrl,
          wsBaseUrl: httpBaseUrl,
        }),
      ),
    };
  });
  return {
    environmentId,
    entry: {
      ...(first ?? {
        target: new RelayConnectionTarget({ environmentId, label }),
        profile: Option.none(),
      }),
      ...(rest.length === 0 ? {} : { alternateRoutes: rest }),
      enabled: true,
    },
    connection: {
      phase: options.connected === false ? "offline" : "connected",
      error: null,
      traceId: null,
    },
    serverConfig:
      options.reported === undefined
        ? null
        : ({
            environment: { platform: { machine: "laptop" } },
            directEndpoints: options.reported.map((httpBaseUrl) => ({
              kind: "tailnet",
              httpBaseUrl,
            })),
          } as unknown as ServerConfig),
    refusedRouteIds: [],
  };
};

const discovered = (
  id: string,
  label: string,
  machine?: "mac-mini",
): RelayDiscoveredEnvironment => ({
  environment: {
    environmentId: EnvironmentId.make(id),
    label,
    endpoint: {
      httpBaseUrl: `https://${id}.t3.example`,
      wsBaseUrl: `wss://${id}.t3.example`,
      providerKind: "manual",
    },
    linkedAt: "2026-10-01T00:00:00.000Z",
  },
  availability: "online",
  status:
    machine === undefined
      ? Option.none()
      : Option.some({
          environmentId: EnvironmentId.make(id),
          endpoint: {
            httpBaseUrl: `https://${id}.t3.example`,
            wsBaseUrl: `wss://${id}.t3.example`,
            providerKind: "manual",
          },
          status: "online",
          checkedAt: "2026-10-01T00:00:00.000Z",
          descriptor: {
            environmentId: EnvironmentId.make(id),
            label,
            platform: { os: "darwin", arch: "arm64", machine },
            serverVersion: "1.0.0",
            capabilities: {},
          },
        } as unknown as RelayEnvironmentStatusResponse),
  error: Option.none(),
});

describe("linkableMachines", () => {
  it("lists the other machines with reported addresses before saved ones, once each", () => {
    const here = presentation("environment-here", "Here", { saved: ["http://localhost:3773"] });
    // A loopback address would name the linking server itself, so it is no address of the VPS.
    const vps = presentation("environment-vps", "VPS", {
      saved: ["https://vps.example.com", "https://vps.ts.net", "http://127.0.0.1:3773"],
      reported: ["https://vps.ts.net", "http://localhost:3773"],
    });
    const mini = presentation("environment-mini", "Mini", { connected: false });
    expect(
      linkableMachines({
        environments: [here, vps, mini],
        threadEnvironmentId: here.environmentId,
        links: [{ environmentId: mini.environmentId, status: "unreachable" }],
        connect: new Map(),
      }),
    ).toEqual([
      {
        environmentId: vps.environmentId,
        label: "VPS",
        machine: "laptop",
        connected: true,
        connectOnly: false,
        linked: false,
        saved: { enabled: vps.entry.enabled, connection: vps.connection },
        urls: ["https://vps.ts.net", "https://vps.example.com"],
      },
      {
        environmentId: mini.environmentId,
        label: "Mini",
        machine: "server",
        connected: false,
        connectOnly: false,
        linked: true,
        saved: { enabled: mini.entry.enabled, connection: mini.connection },
        urls: [],
      },
    ]);
  });

  it("reaches a machine saved only over Cove Connect at its Connect address", () => {
    const here = presentation("environment-here", "Here", { saved: ["http://localhost:3773"] });
    const box = presentation("environment-box", "Box");
    const [listed] = linkableMachines({
      environments: [here, box],
      threadEnvironmentId: here.environmentId,
      links: [],
      connect: new Map([[box.environmentId, discovered(box.environmentId, "Box")]]),
    });
    expect(listed?.urls).toEqual(["https://environment-box.t3.example"]);
    // Until discovery has found it, there is no address to offer.
    expect(
      linkableMachines({
        environments: [here, box],
        threadEnvironmentId: here.environmentId,
        links: [],
        connect: new Map(),
      })[0]?.urls,
    ).toEqual([]);
  });

  it("offers machines only on Cove Connect after the saved ones, at their Connect address", () => {
    const here = presentation("environment-here", "Here", { saved: ["http://localhost:3773"] });
    const vps = presentation("environment-vps", "VPS", { saved: ["https://vps.ts.net"] });
    const listed = linkableMachines({
      environments: [here, vps],
      threadEnvironmentId: here.environmentId,
      links: [{ environmentId: EnvironmentId.make("environment-old"), status: "reachable" }],
      connect: new Map([
        // This environment and saved machines are listed once, as saved.
        [here.environmentId, discovered(here.environmentId, "Here")],
        [vps.environmentId, discovered(vps.environmentId, "VPS")],
        ["environment-mini", discovered("environment-mini", "Mac mini", "mac-mini")],
        ["environment-old", discovered("environment-old", "Old box")],
      ]),
    });
    expect(listed.map((machine) => [machine.label, machine.connectOnly])).toEqual([
      ["VPS", false],
      ["Mac mini", true],
      ["Old box", true],
    ]);
    expect(listed[1]).toEqual({
      environmentId: EnvironmentId.make("environment-mini"),
      label: "Mac mini",
      machine: "mac-mini",
      connected: false,
      connectOnly: true,
      linked: false,
      saved: null,
      urls: ["https://environment-mini.t3.example"],
    });
    expect(listed[2]).toMatchObject({ machine: "server", linked: true });

    // A Connect record that publishes only a loopback address gives the machine none.
    const local = discovered("environment-local", "Local");
    const published = {
      ...local,
      environment: {
        ...local.environment,
        endpoint: { ...local.environment.endpoint, httpBaseUrl: "http://127.0.0.1:3773/" },
      },
    };
    expect(
      linkableMachines({
        environments: [],
        threadEnvironmentId: EnvironmentId.make("environment-here"),
        links: [],
        connect: new Map([["environment-local", published]]),
      })[0]?.urls,
    ).toEqual([]);
  });

  it("uses libp2p peer URLs for online Cove Connect tunnels and skips offline ones without peerId", () => {
    const peerId = "12D3KooWB4mB9xQ7k2P8nV5rT6yU1wZ3aC4eF7gH9jK2mN5pQ8sT";
    const here = presentation("environment-here", "Here", { saved: ["http://localhost:3773"] });
    const onlineBox = presentation("environment-online", "Online Box");
    const offlineBox = presentation("environment-offline", "Offline Box");

    const onlineDiscovered: RelayDiscoveredEnvironment = {
      environment: {
        environmentId: onlineBox.environmentId,
        label: "Online Box",
        endpoint: {
          httpBaseUrl: "https://online-box.cove-cp.example",
          wsBaseUrl: "wss://online-box.cove-cp.example",
          providerKind: "libp2p_tunnel",
          libp2pRelayMultiaddrs: ["/dns4/relay.example/tcp/443/wss"],
          libp2pDirectMultiaddrs: ["/ip4/127.0.0.1/tcp/3773"],
        },
        linkedAt: "2026-10-01T00:00:00.000Z",
      },
      availability: "online",
      status: Option.some({
        environmentId: onlineBox.environmentId,
        endpoint: {
          httpBaseUrl: "https://online-box.cove-cp.example",
          wsBaseUrl: "wss://online-box.cove-cp.example",
          providerKind: "libp2p_tunnel",
          libp2pPeerId: peerId,
          libp2pDirectMultiaddrs: ["/ip4/192.168.1.40/tcp/3773"],
        },
        status: "online",
        checkedAt: "2026-10-01T00:00:00.000Z",
      }),
      error: Option.none(),
      relayUrl: "https://connect.cove.example",
    };

    const offlineDiscovered: RelayDiscoveredEnvironment = {
      environment: {
        environmentId: offlineBox.environmentId,
        label: "Offline Box",
        endpoint: {
          httpBaseUrl: "https://offline-box.cove-cp.example",
          wsBaseUrl: "wss://offline-box.cove-cp.example",
          providerKind: "libp2p_tunnel",
        },
        linkedAt: "2026-10-01T00:00:00.000Z",
      },
      availability: "offline",
      status: Option.none(),
      error: Option.none(),
      relayUrl: "https://connect.cove.example",
    };

    const listed = linkableMachines({
      environments: [here, onlineBox, offlineBox],
      threadEnvironmentId: here.environmentId,
      links: [],
      connect: new Map([
        [onlineBox.environmentId, onlineDiscovered],
        [offlineBox.environmentId, offlineDiscovered],
      ]),
    });

    expect(listed.map((machine) => [machine.label, machine.urls])).toEqual([
      [
        "Online Box",
        [
          formatLibp2pPeerUrl({
            peerId,
            relayOrigin: "https://connect.cove.example",
            relayMultiaddrs: ["/dns4/relay.example/tcp/443/wss"],
            directMultiaddrs: ["/ip4/192.168.1.40/tcp/3773"],
          }),
        ],
      ],
      ["Offline Box", []],
    ]);
  });

  it("emits libp2p peer URLs from saved lanPeer routes, drops plain LAN HTTP reported endpoints, and falls back to serverConfig lanPeer", () => {
    const savedPeerId = "12D3KooWB4mB9xQ7k2P8nV5rT6yU1wZ3aC4eF7gH9jK2mN5pQ8sT";
    const fallbackPeerId = "12D3KooWR9kL2mN5pQ8sT1vW4xY7zA3bC6dE9fG2hJ5kM8nP1qR4";
    const here = presentation("environment-here", "Here", { saved: ["http://localhost:3773"] });
    const lanSavedId = EnvironmentId.make("environment-lan-saved");
    const lanSaved: EnvironmentPresentation & { readonly environmentId: EnvironmentId } = {
      environmentId: lanSavedId,
      entry: {
        target: new BearerConnectionTarget({
          environmentId: lanSavedId,
          label: "LAN Saved",
          connectionId: "lan-conn",
        }),
        profile: Option.some(
          new BearerConnectionProfile({
            connectionId: "lan-conn",
            environmentId: lanSavedId,
            label: "LAN Saved",
            lanPeer: {
              peerId: savedPeerId,
              direct: ["/ip4/192.168.1.15/tcp/3773"],
            },
            httpBaseUrl: "http://192.168.1.15:3773",
            wsBaseUrl: "ws://192.168.1.15:3773",
          }),
        ),
        enabled: true,
      },
      connection: { phase: "connected", error: null, traceId: null },
      serverConfig: {
        environment: { platform: { machine: "laptop" } },
        directEndpoints: [{ kind: "lan", httpBaseUrl: "http://192.168.1.15:3773" }],
      } as unknown as ServerConfig,
      refusedRouteIds: [],
    };
    const lanFallbackId = EnvironmentId.make("environment-lan-fallback");
    const lanFallback: EnvironmentPresentation & { readonly environmentId: EnvironmentId } = {
      environmentId: lanFallbackId,
      entry: {
        target: new RelayConnectionTarget({ environmentId: lanFallbackId, label: "LAN Fallback" }),
        profile: Option.none(),
        enabled: true,
      },
      connection: { phase: "connected", error: null, traceId: null },
      serverConfig: {
        environment: {
          platform: { machine: "server" },
          lanPeer: {
            peerId: fallbackPeerId,
            direct: ["/ip4/192.168.1.25/tcp/3773"],
          },
        },
        directEndpoints: [{ kind: "lan", httpBaseUrl: "http://192.168.1.25:3773" }],
      } as unknown as ServerConfig,
      refusedRouteIds: [],
    };

    const listed = linkableMachines({
      environments: [here, lanSaved, lanFallback],
      threadEnvironmentId: here.environmentId,
      links: [],
      connect: new Map(),
    });

    expect(listed.map((machine) => [machine.label, machine.urls])).toEqual([
      [
        "LAN Saved",
        [
          formatLibp2pPeerUrl({
            peerId: savedPeerId,
            relayMultiaddrs: [],
            directMultiaddrs: ["/ip4/192.168.1.15/tcp/3773"],
          }),
        ],
      ],
      [
        "LAN Fallback",
        [
          formatLibp2pPeerUrl({
            peerId: fallbackPeerId,
            relayMultiaddrs: [],
            directMultiaddrs: ["/ip4/192.168.1.25/tcp/3773"],
          }),
        ],
      ],
    ]);
  });
});

describe("linkPairing", () => {
  const saved = (
    connection: Partial<EnvironmentPresentation["connection"]> = {},
    enabled = true,
  ) => ({
    saved: {
      enabled,
      connection: { phase: "connected" as const, error: null, traceId: null, ...connection },
    },
  });
  const ready = {
    machine: saved(),
    needsAddress: false,
    prepared: true,
    access: "granted" as const,
    mintFailed: false,
    pasted: false,
    pasteChosen: false,
  };

  it("creates codes only on a saved machine at its own addresses, once it is ready", () => {
    expect(linkPairing(ready)).toEqual({ kind: "mint" });
    // Anything can answer at a typed address, or as a machine this app has no session with.
    expect(linkPairing({ ...ready, needsAddress: true })).toEqual({
      kind: "manual",
      denied: false,
    });
    expect(linkPairing({ ...ready, machine: { saved: null } })).toEqual({
      kind: "manual",
      denied: false,
    });
    expect(linkPairing({ ...ready, machine: undefined }).kind).toBe("manual");
    expect(linkPairing({ ...ready, mintFailed: true }).kind).toBe("manual");
    expect(linkPairing({ ...ready, access: "denied" })).toEqual({ kind: "manual", denied: true });
    // Still asking the machine is not a reason to ask the user for a code.
    expect(linkPairing({ ...ready, access: "pending" })).toEqual({ kind: "checking" });
    expect(linkPairing({ ...ready, prepared: false })).toEqual({ kind: "checking" });
  });

  it("says why a saved machine cannot create a code yet", () => {
    const reason = (machine: ReturnType<typeof saved>) =>
      linkPairing({ ...ready, machine, access: "pending", prepared: false });
    expect(reason(saved({ phase: "reconnecting", error: "refused" }))).toEqual({
      kind: "unavailable",
      reason: "offline",
    });
    expect(reason(saved({}, false))).toEqual({ kind: "unavailable", reason: "disabled" });
    expect(reason(saved({ phase: "reconnecting", awaitingApproval: true }))).toMatchObject({
      reason: "approval",
    });
    expect(reason(saved({ phase: "error" }))).toMatchObject({ reason: "failed" });
    expect(reason(saved({ phase: "connecting" }))).toMatchObject({ reason: "connecting" });
    // A failed attempt is not a reason to ask for a code while the machine is away.
    expect(
      linkPairing({ ...ready, machine: saved({ phase: "reconnecting" }), mintFailed: true }),
    ).toMatchObject({ kind: "unavailable" });
    // A saved machine with no address yet still says it is away, so Reconnect can find one.
    expect(
      linkPairing({ ...ready, machine: saved({ phase: "reconnecting" }), needsAddress: true }),
    ).toMatchObject({ kind: "unavailable", reason: "offline" });
  });

  it("uses a typed code across connection changes, and asking to paste only while it must", () => {
    const offline = { ...ready, machine: saved({ phase: "reconnecting" }) };
    expect(linkPairing({ ...offline, pasted: true })).toEqual({ kind: "manual", denied: false });
    expect(linkPairing({ ...ready, pasted: true })).toEqual({ kind: "manual", denied: false });
    expect(linkPairing({ ...ready, access: "denied", pasted: true })).toEqual({
      kind: "manual",
      denied: true,
    });
    expect(linkPairing({ ...offline, pasteChosen: true }).kind).toBe("manual");
    expect(linkPairing({ ...ready, pasteChosen: true })).toEqual({ kind: "mint" });
    // Once codes can be created again the choice is dropped, so a later outage offers Reconnect.
    expect(staleLinkChoices({ ...ready, pasteChosen: true }).pasteChosen).toBe(true);
    expect(staleLinkChoices({ ...offline, pasteChosen: true }).pasteChosen).toBe(false);
    // A failed code is dropped while the machine is away, even with a code typed meanwhile.
    expect(staleLinkChoices({ ...offline, mintFailed: true, pasted: true }).mintFailed).toBe(true);
    expect(staleLinkChoices({ ...ready, mintFailed: true }).mintFailed).toBe(false);
  });
});

describe("linkRequestTarget", () => {
  const box = {
    environmentId: EnvironmentId.make("environment-box"),
    label: "Box",
    machine: "server",
    connected: true,
    connectOnly: false,
    linked: false,
    saved: null,
    urls: ["http://10.0.0.2:3773", "https://box.t3connect.example/"],
  } as const;

  it("takes a machine from an address the agent gave only where this app already reaches it", () => {
    // Anything can answer at an address as the box, so an id beside one is not trusted.
    const unfamiliar = {
      url: "https://other.example",
      environmentId: box.environmentId,
      label: "Box",
    };
    expect(linkRequestTarget(unfamiliar, [box], null)).toEqual({ kind: "address" });
    expect(linkRequestTarget(unfamiliar, [box], box.environmentId)).toEqual({ kind: "address" });
    expect(linkRequestTargetName(unfamiliar)).toBe("https://other.example");
    // A username in the address must not pass for the host the code goes to.
    expect(linkRequestTargetName({ url: "https://box.t3connect.example@other.example/x" })).toBe(
      "https://other.example",
    );
    // A known address in another spelling is the box, linked at its own addresses only.
    expect(
      linkRequestTarget({ url: "https://BOX.t3connect.example:443/mcp" }, [box], null),
    ).toEqual({
      kind: "machine",
      environmentId: box.environmentId,
      label: "Box",
      urls: box.urls,
      linked: false,
    });
    expect(linkRequestTarget({ url: "http://box.t3connect.example" }, [box], null)).toEqual({
      kind: "address",
    });
    expect(linkRequestTarget({ url: "not a url" }, [box], null)).toEqual({ kind: "address" });
    expect(linkRequestTarget({ url: "blob:https://box.t3connect.example/1" }, [box], null)).toEqual(
      { kind: "address" },
    );
    // A private address two machines share names neither.
    const mini = { ...box, environmentId: EnvironmentId.make("environment-mini") };
    expect(linkRequestTarget({ url: "http://10.0.0.2:3773" }, [box, mini], null)).toEqual({
      kind: "address",
    });
  });

  it("links the machine the agent named or the user picked, at the addresses this app has", () => {
    expect(linkRequestTarget({ environmentId: box.environmentId }, [box], null)).toMatchObject({
      kind: "machine",
      label: "Box",
      urls: box.urls,
    });
    expect(linkRequestTarget({}, [box], box.environmentId)).toMatchObject({ kind: "machine" });
    expect(linkRequestTarget({}, [box], ANOTHER_ADDRESS)).toEqual({ kind: "address" });
    expect(linkRequestTarget({}, [box], null)).toEqual({ kind: "none" });
  });

  it("matches libp2p peer URLs by peerId regardless of query params and formats their target name", () => {
    const peerId = "12D3KooWB4mB9xQ7k2P8nV5rT6yU1wZ3aC4eF7gH9jK2mN5pQ8sT";
    const peerMachine = {
      environmentId: EnvironmentId.make("environment-peer"),
      label: "Peer Box",
      machine: "server" as const,
      connected: true,
      connectOnly: false,
      linked: false,
      saved: null,
      urls: [
        formatLibp2pPeerUrl({
          peerId,
          relayOrigin: "https://connect.cove.example",
          relayMultiaddrs: [],
          directMultiaddrs: ["/ip4/192.168.1.50/tcp/3773"],
        }),
      ],
    };
    const askedUrl = formatLibp2pPeerUrl({
      peerId,
      relayMultiaddrs: [],
      directMultiaddrs: ["/ip4/192.168.1.50/tcp/3773"],
    });
    expect(linkRequestTarget({ url: askedUrl }, [peerMachine], null)).toEqual({
      kind: "machine",
      environmentId: peerMachine.environmentId,
      label: "Peer Box",
      urls: peerMachine.urls,
      linked: false,
    });
    expect(
      linkRequestTarget({ url: `libp2p://${peerId.toLowerCase()}` }, [peerMachine], null),
    ).toEqual({ kind: "address" });
    expect(linkRequestTargetName({ url: peerMachine.urls[0]! })).toBe(
      "https://connect.cove.example (12D3KooW…Q8sT)",
    );
  });
});

describe("linkRequestFailureMessage", () => {
  it("passes through only known user-facing errors", () => {
    expect(
      linkRequestFailureMessage({ _tag: "PeerLinkRequestError", message: "Already answered." }),
    ).toBe("Already answered.");
    expect(linkRequestFailureMessage({ _tag: "SchemaError", message: "code=abc" })).toBe(
      "Could not answer the request. Try again.",
    );
  });
});
