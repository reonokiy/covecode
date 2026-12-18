import { describe, expect, it } from "vite-plus/test";

import {
  describePeerUrl,
  formatLibp2pPeerUrl,
  parseLibp2pPeerUrl,
  peerUrlIdentity,
} from "./peerUrl.ts";

const PEER_ID = "12D3KooWB4mB9xQ7k2P8nV5rT6yU1wZ3aC4eF7gH9jK2mN5pQ8sT";

describe("formatLibp2pPeerUrl / parseLibp2pPeerUrl", () => {
  it("round-trips Base58btc case sensitivity and normalized fields", () => {
    const formatted = formatLibp2pPeerUrl({
      peerId: PEER_ID,
      relayOrigin: "https://Relay.Example.COM/ignored/path",
      relayMultiaddrs: [
        " /dns4/relay.example.com/tcp/443/wss/p2p/12D3KooWRelay ",
        "/dns4/relay.example.com/tcp/443/wss/p2p/12D3KooWRelay",
        "",
      ],
      directMultiaddrs: [" /ip4/192.168.1.25/tcp/3773 ", "/ip4/192.168.1.25/tcp/3773"],
    });

    const parsed = parseLibp2pPeerUrl(formatted);
    expect(parsed).toEqual({
      peerId: PEER_ID,
      relayOrigin: "https://relay.example.com",
      relayMultiaddrs: ["/dns4/relay.example.com/tcp/443/wss/p2p/12D3KooWRelay"],
      directMultiaddrs: ["/ip4/192.168.1.25/tcp/3773"],
    });
  });

  it("caps relayMultiaddrs at 16 and directMultiaddrs at 8", () => {
    const relayMultiaddrs = Array.from(
      { length: 20 },
      (_, index) => `/ip4/203.0.113.1/tcp/${4000 + index}`,
    );
    const directMultiaddrs = Array.from(
      { length: 12 },
      (_, index) => `/ip4/192.168.1.10/tcp/${5000 + index}`,
    );
    const parsed = parseLibp2pPeerUrl(
      formatLibp2pPeerUrl({
        peerId: PEER_ID,
        relayMultiaddrs,
        directMultiaddrs,
      }),
    );

    expect(parsed?.relayMultiaddrs).toHaveLength(16);
    expect(parsed?.directMultiaddrs).toHaveLength(8);
  });

  it("strips loopback direct multiaddrs when a non-loopback relay is present", () => {
    const withRemoteRelayOrigin = parseLibp2pPeerUrl(
      formatLibp2pPeerUrl({
        peerId: PEER_ID,
        relayOrigin: "https://connect.example.com",
        relayMultiaddrs: [],
        directMultiaddrs: [
          "/ip4/127.0.0.1/tcp/3773",
          "/ip4/127.0.1.1/tcp/3773",
          "/ip6/::1/tcp/3773",
          "/dns4/localhost/tcp/3773",
          "/dns/localhost/tcp/3773",
          "/ip4/192.168.1.20/tcp/3773",
        ],
      }),
    );
    expect(withRemoteRelayOrigin?.directMultiaddrs).toEqual(["/ip4/192.168.1.20/tcp/3773"]);

    const withRemoteRelayMultiaddr = parseLibp2pPeerUrl(
      formatLibp2pPeerUrl({
        peerId: PEER_ID,
        relayOrigin: "http://127.0.0.1:8787",
        relayMultiaddrs: ["/dns4/relay.example.com/tcp/443/wss"],
        directMultiaddrs: ["/ip4/127.0.0.1/tcp/3773", "/ip4/10.0.0.5/tcp/3773"],
      }),
    );
    expect(withRemoteRelayMultiaddr?.directMultiaddrs).toEqual(["/ip4/10.0.0.5/tcp/3773"]);
  });

  it("keeps loopback direct multiaddrs for LAN-only and loopback-relay tests", () => {
    const lanOnly = parseLibp2pPeerUrl(
      formatLibp2pPeerUrl({
        peerId: PEER_ID,
        relayMultiaddrs: [],
        directMultiaddrs: ["/ip4/127.0.0.1/tcp/3773", "/ip6/::1/tcp/3773"],
      }),
    );
    expect(lanOnly?.directMultiaddrs).toEqual(["/ip4/127.0.0.1/tcp/3773", "/ip6/::1/tcp/3773"]);

    const loopbackRelay = parseLibp2pPeerUrl(
      formatLibp2pPeerUrl({
        peerId: PEER_ID,
        relayOrigin: "http://127.0.0.1:8787",
        relayMultiaddrs: ["/ip4/127.0.0.1/tcp/4001/ws"],
        directMultiaddrs: ["/ip4/127.0.0.1/tcp/3773", "/dns4/localhost/tcp/3774"],
      }),
    );
    expect(loopbackRelay?.relayOrigin).toBe("http://127.0.0.1:8787");
    expect(loopbackRelay?.directMultiaddrs).toEqual([
      "/ip4/127.0.0.1/tcp/3773",
      "/dns4/localhost/tcp/3774",
    ]);
  });

  it("rejects invalid peer IDs and invalid relay query parameters", () => {
    expect(() =>
      formatLibp2pPeerUrl({
        peerId: "short",
        relayMultiaddrs: [],
        directMultiaddrs: [],
      }),
    ).toThrow("Invalid libp2p peer ID");
    expect(() =>
      formatLibp2pPeerUrl({
        peerId: "0".repeat(40),
        relayMultiaddrs: [],
        directMultiaddrs: [],
      }),
    ).toThrow("Invalid libp2p peer ID");

    expect(parseLibp2pPeerUrl(`libp2p://${PEER_ID}?relay=http://192.168.1.5:8787`)).toBeNull();
    expect(
      parseLibp2pPeerUrl(`libp2p://${PEER_ID}?relay=https://user:pass@relay.example.com`),
    ).toBeNull();
    expect(parseLibp2pPeerUrl(`libp2p://${PEER_ID}?relay=`)).toBeNull();
    expect(parseLibp2pPeerUrl(`libp2p://${PEER_ID}/extra`)).toBeNull();
    expect(parseLibp2pPeerUrl(`libp2p://${PEER_ID}#frag`)).toBeNull();
    expect(parseLibp2pPeerUrl("libp2p://invalid")).toBeNull();

    const droppedInvalidRelay = parseLibp2pPeerUrl(
      formatLibp2pPeerUrl({
        peerId: PEER_ID,
        relayOrigin: "http://192.168.1.5:8787",
        relayMultiaddrs: [],
        directMultiaddrs: ["/ip4/192.168.1.5/tcp/3773"],
      }),
    );
    expect(droppedInvalidRelay).toEqual({
      peerId: PEER_ID,
      relayMultiaddrs: [],
      directMultiaddrs: ["/ip4/192.168.1.5/tcp/3773"],
    });
  });
});

describe("peerUrlIdentity", () => {
  it("normalizes libp2p identities by peerId and http(s) identities by origin", () => {
    expect(
      peerUrlIdentity(
        `libp2p://${PEER_ID}/?relay=https%3A%2F%2Fconnect.example.com&addr=%2Fip4%2F10.0.0.2%2Ftcp%2F3773`,
      ),
    ).toBe(`libp2p://${PEER_ID}`);
    expect(peerUrlIdentity(" https://BOX.example.ts.net:443/mcp ")).toBe(
      "https://box.example.ts.net",
    );
    expect(peerUrlIdentity(`libp2p://${PEER_ID}?relay=http://insecure.example`)).toBeUndefined();
    expect(peerUrlIdentity("blob:https://box.example.ts.net/1")).toBeUndefined();
    expect(peerUrlIdentity("not a url")).toBeUndefined();
  });
});

describe("describePeerUrl", () => {
  it("formats libp2p relay, direct libp2p, http origins, and plain values", () => {
    expect(describePeerUrl(`libp2p://${PEER_ID}?relay=https%3A%2F%2Fconnect.example.com`)).toBe(
      "https://connect.example.com (12D3KooW…Q8sT)",
    );
    expect(describePeerUrl(`libp2p://${PEER_ID}?addr=%2Fip4%2F192.168.1.20%2Ftcp%2F3773`)).toBe(
      "libp2p://12D3KooW…Q8sT",
    );
    expect(describePeerUrl("https://user@other.example/path")).toBe("https://other.example");
    expect(describePeerUrl("  not a url  ")).toBe("not a url");
  });
});
