// oxlint-disable effecttsgo/node-builtin-import -- libp2p-tunnel is a standalone transport package with no Effect dependency.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { noise } from "@chainsafe/libp2p-noise";
import { yamux } from "@chainsafe/libp2p-yamux";
import {
  circuitRelayTransport,
  type CircuitRelayTransportComponents,
} from "@libp2p/circuit-relay-v2";
import { generateKeyPair } from "@libp2p/crypto/keys";
import { identify, identifyPush } from "@libp2p/identify";
import type { Listener } from "@libp2p/interface";
import { tcp } from "@libp2p/tcp";
import { webSockets } from "@libp2p/websockets";
import { multiaddr, type Multiaddr } from "@multiformats/multiaddr";
import { createLibp2p } from "libp2p";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { WebSocketServer } from "ws";
import { openDesktopStream, openEnvironmentPeer } from "./desktopStream.ts";
import { browserWire, peerHttpClient } from "./peerHttpClient.ts";
import { serveBrowserStream } from "./browserBridge.ts";
import { COVE_TUNNEL_PROTOCOL, framedStream } from "./browserProtocol.ts";
import { PeerWebSocket } from "./browserSocket.ts";

import {
  COVE_TUNNEL_REGISTER_PROTOCOL,
  createEnvironmentLibp2pHost,
  createEnvironmentLibp2pTunnel,
  createRelayLibp2pNode,
  isAllowedLoopbackHost,
  readBoundedJsonLine,
  TunnelRegistrationUnauthorizedError,
  writeJsonLine,
} from "./index.ts";

interface OriginFixture {
  readonly server: NodeHttp.Server;
  readonly port: number;
  readonly nextWsClose: () => Promise<void>;
  readonly close: () => Promise<void>;
}

async function startOriginFixture(): Promise<OriginFixture> {
  const wss = new WebSocketServer({ noServer: true });
  const wsCloseWaiters: Array<() => void> = [];
  wss.on("connection", (ws, req) => {
    ws.send(JSON.stringify({ type: "welcome", url: req.url ?? "/" }));
    ws.on("message", (data, isBinary) => {
      if (isBinary) ws.send(data, { binary: true });
      else ws.send(`echo:${String(data)}`);
    });
    ws.once("close", () => {
      const resolve = wsCloseWaiters.shift();
      resolve?.();
    });
  });

  const server = NodeHttp.createServer(async (req, res) => {
    if (req.url === "/reject") {
      res.writeHead(413).end("Too large");
      return;
    }
    if (req.url === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: ready\n\n");
      return;
    }
    if (req.url === "/healthz") {
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.setHeader("x-origin-header", "from-origin");
      res.end(JSON.stringify({ ok: true, method: req.method, path: req.url }));
      return;
    }

    if (req.method === "POST" && req.url?.startsWith("/echo")) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const bodyText = Buffer.concat(chunks).toString("utf8");
      res.statusCode = 201;
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          url: req.url,
          customHeader: req.headers["x-cove-test"] ?? null,
          body: JSON.parse(bodyText) as unknown,
        }),
      );
      return;
    }

    res.statusCode = 404;
    res.end("not found");
  });

  server.on("upgrade", (req, socket, head) => {
    if (!req.url?.startsWith("/ws")) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const address = server.address() as NodeNet.AddressInfo;
  return {
    server,
    port: address.port,
    nextWsClose: () =>
      new Promise<void>((resolve) => {
        wsCloseWaiters.push(resolve);
      }),
    close: async () => {
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function desktopHttpClient(peer: Awaited<ReturnType<typeof openEnvironmentPeer>>) {
  return peerHttpClient(async (signal) => {
    const stream = openDesktopStream(peer);
    return browserWire({
      signal,
      async read() {
        const message = await stream.read();
        if (!message) throw new Error("Desktop stream closed");
        return message;
      },
      write: (type, data = new Uint8Array()) => stream.write({ type, data }),
      close: async () => stream.dispose(),
      abort: stream.dispose,
    });
  });
}

describe("libp2p-tunnel", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) {
        await fn();
      }
    }
  });

  it("validates loopback origin hosts", () => {
    expect(isAllowedLoopbackHost("127.0.0.1")).toBe(true);
    expect(isAllowedLoopbackHost("localhost")).toBe(true);
    expect(isAllowedLoopbackHost("::1")).toBe(true);
    expect(isAllowedLoopbackHost("10.0.0.5")).toBe(false);
    expect(isAllowedLoopbackHost("example.com")).toBe(false);
  });

  it("keeps a directly dialable LAN identity across host restarts without a relay", async () => {
    const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "cove-lan-test-"));
    cleanups.push(() => NodeFSP.rm(home, { recursive: true, force: true }));
    const origin = await startOriginFixture();
    cleanups.push(origin.close);
    const config = {
      lan: { bindHost: "127.0.0.1" },
      server: origin.server,
      keyPath: NodePath.join(home, "lan.key"),
    };
    await new Promise<void>((resolve) => origin.server.close(() => resolve()));
    const first = await createEnvironmentLibp2pHost(config);
    const paired = first.getLanPeer()!;
    await first.stop();
    const host = await createEnvironmentLibp2pHost(config);
    cleanups.push(host.stop);
    expect(host.getLanPeer()!.peerId).toBe(paired.peerId);
    const peer = await openEnvironmentPeer({
      targetPeerId: paired.peerId,
      directMultiaddrs: host.getLanPeer()!.direct,
      relayMultiaddrs: [],
    });
    cleanups.push(peer.stop);
    expect(await peer.connect()).toBe("direct");
    const http = desktopHttpClient(peer);
    expect(
      await (await http.fetch(new Request("https://cove.invalid/healthz"))).json(),
    ).toMatchObject({ ok: true });
  });

  it("shares one PeerId across LAN and dynamic relay attach, detach, and reattach", async () => {
    const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "cove-unified-host-"));
    cleanups.push(() => NodeFSP.rm(home, { recursive: true, force: true }));
    const origin = await startOriginFixture();
    cleanups.push(origin.close);
    const relay = await createRelayLibp2pNode({
      listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
      validateRegistration: () => true,
    });
    cleanups.push(relay.stop);

    const host = await createEnvironmentLibp2pHost({
      server: origin.server,
      keyPath: NodePath.join(home, "libp2p-environment.key"),
      lan: { bindHost: "127.0.0.1" },
    });
    cleanups.push(host.stop);
    await new Promise<void>((resolve) => origin.server.close(() => resolve()));

    const lanPeer = host.getLanPeer()!;
    const lanClient = await openEnvironmentPeer({
      targetPeerId: lanPeer.peerId,
      directMultiaddrs: lanPeer.direct,
      relayMultiaddrs: [],
    });
    cleanups.push(lanClient.stop);
    expect(await lanClient.connect()).toBe("direct");

    const session = await host.connectRelay({
      relayMultiaddrs: relay.getMultiaddrs(),
      endpointId: "env-unified",
      endpointKey: "unified-key",
      connectorToken: "token",
      enableP2p: true,
    });
    expect(session.peerId).toBe(lanPeer.peerId);
    expect(
      await (
        await relay.fetchEndpoint("unified-key", new Request("http://cove-tunnel.invalid/healthz"))
      ).json(),
    ).toMatchObject({ ok: true, path: "/healthz" });

    const relayClient = await openEnvironmentPeer({
      targetPeerId: session.peerId,
      relayMultiaddrs: relay.getMultiaddrs(),
      mode: "relay",
    });
    cleanups.push(relayClient.stop);
    expect(await relayClient.connect()).toBe("relay");
    expect(
      await (
        await desktopHttpClient(relayClient).fetch(new Request("https://cove.invalid/healthz"))
      ).json(),
    ).toMatchObject({ ok: true });

    await session.stop();
    await expect.poll(() => relay.isEndpointConnected("unified-key")).toBe(false);
    const unavailable = await relay.fetchEndpoint(
      "unified-key",
      new Request("http://cove-tunnel.invalid/healthz"),
    );
    expect(unavailable.status).toBe(502);
    expect(await unavailable.json()).toMatchObject({ error: "tunnel_unavailable" });

    // Stopping the relay session keeps LAN direct access alive under the same PeerId.
    expect(host.getLanPeer()!.peerId).toBe(lanPeer.peerId);
    expect(
      await (
        await desktopHttpClient(lanClient).fetch(new Request("https://cove.invalid/healthz"))
      ).json(),
    ).toMatchObject({ ok: true });

    const reattached = await host.connectRelay({
      relayMultiaddrs: relay.getMultiaddrs(),
      endpointId: "env-unified",
      endpointKey: "unified-key",
      connectorToken: "token",
      enableP2p: true,
    });
    expect(reattached.peerId).toBe(lanPeer.peerId);
    expect(
      await (
        await relay.fetchEndpoint("unified-key", new Request("http://cove-tunnel.invalid/healthz"))
      ).json(),
    ).toMatchObject({ ok: true, path: "/healthz" });
  });

  it("rejects non-loopback localHost in createEnvironmentLibp2pTunnel", async () => {
    await expect(
      createEnvironmentLibp2pTunnel({
        relayMultiaddrs: ["/ip4/127.0.0.1/tcp/12345/ws"],
        endpointId: "env-1",
        endpointKey: "key-1",
        connectorToken: "secret",
        localHost: "192.168.1.50",
        localPort: 3773,
      }),
    ).rejects.toThrow(/non-loopback/u);
  });

  it("rejects unauthorized tunnel registrations", async () => {
    const relay = await createRelayLibp2pNode({
      listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
      validateRegistration: () => false,
    });
    cleanups.push(() => relay.stop());

    await expect(
      createEnvironmentLibp2pTunnel({
        relayMultiaddrs: relay.getMultiaddrs(),
        endpointId: "env-unauth",
        endpointKey: "unauth-key",
        connectorToken: "wrong-token",
        localHost: "127.0.0.1",
        localPort: 39999,
        enableP2p: false,
      }),
    ).rejects.toBeInstanceOf(TunnelRegistrationUnauthorizedError);

    expect(relay.isEndpointConnected("unauth-key")).toBe(false);
  });

  it("hides unconfirmed registrations and aborts them after registrationConfirmTimeoutMs", async () => {
    const relay = await createRelayLibp2pNode({
      listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
      validateRegistration: () => true,
      registrationConfirmTimeoutMs: 100,
    });
    cleanups.push(() => relay.stop());

    const client = await createLibp2p({
      transports: [webSockets()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      services: { identify: identify() },
    });
    cleanups.push(async () => {
      await client.stop();
    });

    const closed = Promise.withResolvers<void>();
    client.addEventListener("connection:close", () => closed.resolve(), { once: true });

    const conn = await client.dial(multiaddr(relay.getMultiaddrs()[0]!));
    const regStream = await conn.newStream(COVE_TUNNEL_REGISTER_PROTOCOL, {
      runOnLimitedConnection: true,
    });
    await writeJsonLine(regStream, {
      endpointId: "env-half",
      endpointKey: "half-key",
      connectorToken: "token",
      directMultiaddrs: [],
    });
    const ack = await readBoundedJsonLine<{ ok?: boolean; confirmReservation?: boolean }>(
      regStream,
    );
    expect(ack).toEqual({ ok: true, confirmReservation: true });

    expect(relay.isEndpointConnected("half-key")).toBe(false);
    expect(relay.getEndpointRegistration("half-key")).toBeNull();
    const unavailable = await relay.fetchEndpoint(
      "half-key",
      new Request("http://cove-tunnel.invalid/healthz"),
    );
    expect(unavailable.status).toBe(502);
    expect(await unavailable.json()).toMatchObject({ error: "tunnel_unavailable" });

    await closed.promise;
  });

  it("closes timed-out relay reservations without deadlocking healthy replicas", async () => {
    const origin = await startOriginFixture();
    cleanups.push(origin.close);

    const firstHopReceived = Promise.withResolvers<void>();
    const firstClosed = Promise.withResolvers<void>();
    const first = await createLibp2p({
      addresses: { listen: ["/ip4/127.0.0.1/tcp/0/ws"] },
      transports: [webSockets()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      services: { identify: identify() },
    });
    cleanups.push(async () => {
      await first.stop();
    });
    first.addEventListener("connection:close", () => firstClosed.resolve(), { once: true });
    await first.handle(
      COVE_TUNNEL_REGISTER_PROTOCOL,
      async (stream) => {
        await readBoundedJsonLine(stream);
        await writeJsonLine(stream, { ok: true, confirmReservation: true });
      },
      { runOnLimitedConnection: true },
    );
    await first.handle(
      "/libp2p/circuit/relay/0.2.0/hop",
      async (stream) => {
        firstHopReceived.resolve();
        // Hold the reservation stream open without replying so the reservation times out.
        await new Promise<void>((resolve) => {
          stream.addEventListener("close", () => resolve(), { once: true });
        });
      },
      { runOnLimitedConnection: true },
    );

    const secondReady = Promise.withResolvers<void>();
    const second = await createRelayLibp2pNode({
      validateRegistration: () => true,
      onEndpointReady: () => secondReady.resolve(),
    });
    cleanups.push(() => second.stop());

    const tunnel = await createEnvironmentLibp2pTunnel({
      relayMultiaddrs: [...first.getMultiaddrs().map(String), ...second.getMultiaddrs()],
      endpointId: "env-stalled-replica",
      endpointKey: "stalled-replica-key",
      connectorToken: "token",
      localHost: "127.0.0.1",
      localPort: origin.port,
      enableP2p: false,
      reservationTimeoutMs: 150,
      reconnectBaseDelayMs: 60_000,
    });
    cleanups.push(tunnel.stop);

    await Promise.all([secondReady.promise, firstHopReceived.promise, firstClosed.promise]);
    expect(tunnel.isConnected()).toBe(true);
    expect(second.isEndpointConnected("stalled-replica-key")).toBe(true);

    const peer = await openEnvironmentPeer({
      relayMultiaddrs: second.getMultiaddrs(),
      targetPeerId: tunnel.peerId,
      mode: "relay",
    });
    cleanups.push(peer.stop);
    const res = await desktopHttpClient(peer).fetch(new Request("https://cove.invalid/healthz"));
    expect(res.status).toBe(200);
  });

  it("reserves both replicas and keeps serving when one stops", async () => {
    const origin = await startOriginFixture();
    cleanups.push(origin.close);
    const firstReady = Promise.withResolvers<void>();
    const secondReady = Promise.withResolvers<void>();
    const first = await createRelayLibp2pNode({
      validateRegistration: () => true,
      onEndpointReady: () => firstReady.resolve(),
    });
    const second = await createRelayLibp2pNode({
      validateRegistration: () => true,
      onEndpointReady: () => secondReady.resolve(),
    });
    cleanups.push(first.stop, second.stop);
    const tunnel = await createEnvironmentLibp2pTunnel({
      relayMultiaddrs: [...first.getMultiaddrs(), ...second.getMultiaddrs()],
      endpointId: "env-ha",
      endpointKey: "ha",
      connectorToken: "token",
      localHost: "127.0.0.1",
      localPort: origin.port,
      enableP2p: false,
    });
    cleanups.push(tunnel.stop);
    await Promise.all([firstReady.promise, secondReady.promise]);
    await first.stop();
    expect(tunnel.isConnected()).toBe(true);
    // The first relay accepts TCP but never finishes the WebSocket handshake.
    const stalledClosed = Promise.withResolvers<void>();
    const sockets = new Set<NodeNet.Socket>();
    const stalled = NodeNet.createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => stalledClosed.resolve());
      socket.resume();
    });
    await new Promise<void>((resolve) => stalled.listen(0, "127.0.0.1", resolve));
    cleanups.push(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => stalled.close(() => resolve()));
    });
    const address = stalled.address();
    if (!address || typeof address === "string") throw new Error("Missing relay address");
    const slow = `/ip4/127.0.0.1/tcp/${address.port}/ws/p2p/${first.peerId}`;
    const peer = await openEnvironmentPeer({
      relayMultiaddrs: [slow, ...second.getMultiaddrs()],
      targetPeerId: tunnel.peerId,
      mode: "relay",
    });
    cleanups.push(peer.stop);
    expect(await Promise.race([peer.connect(), stalledClosed.promise])).toBe("relay");
    const res = await desktopHttpClient(peer).fetch(new Request("https://cove.invalid/healthz"));
    expect(res.status).toBe(200);
  });

  it("re-registers and restores its reservation when a control plane restarts", async () => {
    const privateKey = await generateKeyPair("Ed25519");
    const relayOptions = { privateKey, validateRegistration: () => true };
    let relay = await createRelayLibp2pNode(relayOptions);
    cleanups.push(() => relay.stop());
    const relayAddress = relay.getMultiaddrs()[0]!;
    const restored = Promise.withResolvers<readonly string[]>();
    let waitingForReconnect = false;
    const tunnel = await createEnvironmentLibp2pTunnel({
      relayMultiaddrs: [relayAddress],
      endpointId: "env-reconnect",
      endpointKey: "reconnect-key",
      connectorToken: "token",
      localHost: "127.0.0.1",
      localPort: 39999,
      enableP2p: false,
      onStatusChange: ({ state, circuitMultiaddrs }) => {
        if (waitingForReconnect && state === "connected") restored.resolve(circuitMultiaddrs);
      },
    });
    cleanups.push(tunnel.stop);
    waitingForReconnect = true;
    await relay.stop();
    relay = await createRelayLibp2pNode({
      ...relayOptions,
      listenMultiaddrs: [relayAddress.replace(/\/p2p\/[^/]+$/u, "")],
    });
    expect(await restored.promise).toEqual([expect.stringContaining("/p2p-circuit/")]);
    expect(relay.getEndpointRegistration("reconnect-key")?.peerId).toBe(tunnel.peerId);
  });

  it("fetches HTTP requests, headers, and POST bodies through relay.fetchEndpoint with pathOverride", async () => {
    const origin = await startOriginFixture();
    cleanups.push(() => origin.close());

    const relay = await createRelayLibp2pNode({
      listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws", "/ip4/127.0.0.1/tcp/0"],
      validateRegistration: (input) =>
        input.endpointId === "env-1" &&
        input.endpointKey === "abc123" &&
        input.connectorToken === "good-token",
    });
    cleanups.push(() => relay.stop());

    const tunnel = await createEnvironmentLibp2pTunnel({
      relayMultiaddrs: relay.getMultiaddrs(),
      endpointId: "env-1",
      endpointKey: "abc123",
      connectorToken: "good-token",
      localHost: "127.0.0.1",
      localPort: origin.port,
    });
    cleanups.push(() => tunnel.stop());

    expect(relay.isEndpointConnected("abc123")).toBe(true);
    expect(relay.getEndpointRegistration("abc123")?.peerId).toBe(tunnel.peerId);
    expect(relay.getEndpointRegistration("abc123")?.directMultiaddrs).toEqual(
      expect.arrayContaining([expect.stringContaining(`/p2p/${tunnel.peerId}`)]),
    );

    const getResponse = await relay.fetchEndpoint(
      "abc123",
      new Request("http://cove-tunnel.invalid/t/abc123/healthz"),
      "/healthz",
    );
    expect(getResponse.status).toBe(200);
    expect(getResponse.headers.get("x-origin-header")).toBe("from-origin");
    expect(await getResponse.json()).toEqual({ ok: true, method: "GET", path: "/healthz" });

    const postResponse = await relay.fetchEndpoint(
      "abc123",
      new Request("http://cove-tunnel.invalid/t/abc123/echo?foo=bar", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-cove-test": "hello-p2p",
        },
        body: JSON.stringify({ payload: 42 }),
      }),
      "/echo?foo=bar",
    );
    expect(postResponse.status).toBe(201);
    expect(await postResponse.json()).toEqual({
      url: "/echo?foo=bar",
      customHeader: "hello-p2p",
      body: { payload: 42 },
    });
  });

  it.each([
    ["browser", false],
    ["browser", true],
    ["desktop", false],
    ["desktop", true],
  ] as const)(
    "streams %s HTTP and WebSocket with direct connectivity %s",
    async (client, direct) => {
      const origin = await startOriginFixture();
      cleanups.push(origin.close);
      const relay = await createRelayLibp2pNode({
        listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
        validateRegistration: () => true,
      });
      cleanups.push(relay.stop);
      const tunnel = await createEnvironmentLibp2pTunnel({
        endpointId: "browser-test",
        endpointKey: "browser",
        connectorToken: "test",
        relayMultiaddrs: relay.getMultiaddrs(),
        server: origin.server,
        enableP2p: direct,
      });
      cleanups.push(tunnel.stop);
      await tunnel.waitForRelayReservation(10_000);
      const relayAddresses = relay.getMultiaddrs();
      const directAddresses = relay.getEndpointRegistration("browser")!.directMultiaddrs;
      const expectedTransport = direct ? "direct" : "relay";
      const openClient = async () => {
        if (client === "browser") {
          const { openBrowserTunnel } = await import("./browser.ts");
          const peer = await openBrowserTunnel({
            peerId: tunnel.peerId,
            direct: [],
            relays: relayAddresses,
          });
          cleanups.push(peer.close);
          expect(peer.getActiveTransport()).toBe(expectedTransport);
          return peer;
        }
        const peer = await openEnvironmentPeer({
          targetPeerId: tunnel.peerId,
          directMultiaddrs: directAddresses,
          relayMultiaddrs: relayAddresses,
          mode: direct ? "p2p" : "relay",
        });
        cleanups.push(peer.stop);
        expect(await peer.connect()).toBe(expectedTransport);
        return desktopHttpClient(peer);
      };
      const http = await openClient();
      await new Promise<void>((resolve) => origin.server.close(() => resolve()));
      let sent = 0;
      const payload = JSON.stringify({ text: "hello".repeat(32_768) });
      const res = await http.fetch(
        new Request("https://client.invalid/echo?q=1", {
          method: "POST",
          headers: { "x-cove-test": "encrypted" },
          body: payload,
        }),
        (bytes) => {
          sent = bytes;
        },
      );
      expect(sent).toBe(Buffer.byteLength(payload));
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({
        url: "/echo?q=1",
        customHeader: "encrypted",
        body: JSON.parse(payload),
      });
      const uploadCancelled = Promise.withResolvers<void>();
      const options = {
        method: "POST",
        duplex: "half",
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(Uint8Array.of(1));
          },
          cancel: uploadCancelled.resolve,
        }),
      };
      const rejected = await http.fetch(new Request("https://client.invalid/reject", options));
      expect(rejected.status).toBe(413);
      expect(await rejected.text()).toBe("Too large");
      await uploadCancelled.promise;
      const cancelled = Promise.withResolvers<void>();
      origin.server.once("request", (_req, res) => res.once("close", cancelled.resolve));
      const events = await http.fetch(new Request("https://client.invalid/events"));
      const reader = events.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: ready\n\n");
      await reader.cancel();
      await cancelled.promise;
      const socket = http.socket(new URL("wss://client.invalid/ws?test=browser"), ["cove-test"]);
      const reply = await new Promise<string>((resolve, reject) => {
        socket.onerror = () => reject(new Error("Browser socket failed"));
        socket.onmessage = ({ data }) => {
          if (typeof data === "string" && data.startsWith("echo:")) resolve(data);
          else socket.send("ping");
        };
      });
      expect(socket.transport).toBe(expectedTransport);
      expect(socket.protocol).toBe("cove-test");
      expect(reply).toBe("echo:ping");
      socket.binaryType = "arraybuffer";
      const echoed = Promise.withResolvers<ArrayBuffer>();
      socket.onmessage = ({ data }) => echoed.resolve(data);
      const binary = Uint8Array.of(0, 255, 16, 128);
      socket.send(binary);
      expect(new Uint8Array(await echoed.promise)).toEqual(binary);
      const closed = new Promise<CloseEvent>((resolve) => {
        socket.onclose = resolve;
      });
      socket.close(4001, "finished");
      expect(await closed).toMatchObject({ code: 4001, reason: "finished", wasClean: true });
      expect(socket.transport).toBe("disconnected");
    },
  );

  it("connects the browser directly when the relay has no WebSocket address", async () => {
    const origin = await startOriginFixture();
    cleanups.push(origin.close);
    const environment = await createLibp2p({
      addresses: { listen: ["/ip4/127.0.0.1/tcp/0/ws"] },
      transports: [webSockets()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
    });
    cleanups.push(async () => environment.stop());
    await environment.handle(COVE_TUNNEL_PROTOCOL, (stream) =>
      serveBrowserStream(stream, () => NodeNet.connect(origin.port, "127.0.0.1")),
    );

    const { openBrowserTunnel } = await import("./browser.ts");
    const browser = await openBrowserTunnel({
      peerId: environment.peerId.toString(),
      direct: environment.getMultiaddrs().map(String),
      relays: [`/ip4/127.0.0.1/tcp/4001/p2p/${environment.peerId}`],
    });
    cleanups.push(() => browser.close());
    expect(browser.getActiveTransport()).toBe("direct");
    const browserDiag = browser.getDiagnostics();
    expect(browserDiag.transport).toBe("direct");
    expect(browserDiag.mode).toBe("p2p");
    expect(browserDiag.connections.length).toBeGreaterThan(0);
    expect(
      browserDiag.attempts.some(
        (attempt) => attempt.phase === "direct" && attempt.outcome === "ok",
      ),
    ).toBe(true);
    const response = await browser.fetch(new Request("https://client.invalid/healthz"));
    const bodyText = await response.text();
    expect(response.headers.get("content-length")).toBe(String(Buffer.byteLength(bodyText)));
    expect(JSON.parse(bodyText)).toMatchObject({ ok: true, path: "/healthz" });
  });

  it("lets one waiter cancel while another connects to the same peer using refreshed LAN hints", async () => {
    const host = await createLibp2p({
      addresses: { listen: ["/ip4/127.0.0.1/tcp/0/ws"] },
      transports: [webSockets()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
    });
    cleanups.push(async () => host.stop());
    await host.handle(COVE_TUNNEL_PROTOCOL, async (stream) => {
      await stream.close();
    });
    const peer = await openEnvironmentPeer({
      targetPeerId: host.peerId.toString(),
      relayMultiaddrs: [],
    });
    cleanups.push(peer.stop);
    const abort = new AbortController();
    const abandoned = peer.openFrameStream(abort.signal);
    const remaining = peer.openFrameStream();
    abort.abort(new Error("Stop waiting"));
    await expect(abandoned).rejects.toThrow("Stop waiting");
    peer.updateAddresses({ direct: host.getMultiaddrs().map(String), relays: [] });
    await (await remaining).close();
  });

  it("streams HTTP and WebSockets via openEnvironmentPeer in both relay and p2p modes with connection limits", async () => {
    const origin = await startOriginFixture();
    cleanups.push(() => origin.close());

    const relay = await createRelayLibp2pNode({
      listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws", "/ip4/127.0.0.1/tcp/0"],
      connectionLimits: { durationMs: 120_000, bytes: 1_048_576 },
      validateRegistration: () => true,
    });
    cleanups.push(() => relay.stop());

    const tunnel = await createEnvironmentLibp2pTunnel({
      relayMultiaddrs: relay.getMultiaddrs(),
      endpointId: "env-p2p",
      endpointKey: "p2p-key",
      connectorToken: "token",
      localHost: "127.0.0.1",
      localPort: origin.port,
      enableP2p: true,
    });
    cleanups.push(() => tunnel.stop());

    const circuitAddrs = await tunnel.waitForRelayReservation(10_000);
    const circuit = circuitAddrs.find(
      (addr) => addr.includes("/ws/p2p/") && addr.endsWith(`/p2p-circuit/p2p/${tunnel.peerId}`),
    );
    expect(circuit).toBeDefined();
    const client = await createLibp2p({
      transports: [webSockets(), circuitRelayTransport()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      services: { identify: identify() },
    });
    cleanups.push(async () => client.stop());
    const connection = await client.dial(multiaddr(circuit!));
    expect(connection.limits?.bytes).toBeGreaterThan(0n);
    expect(connection.limits?.bytes).toBeLessThanOrEqual(1_048_576n);

    const relayPeer = await openEnvironmentPeer({
      relayMultiaddrs: relay.getMultiaddrs(),
      targetPeerId: tunnel.peerId,
      mode: "relay",
    });
    cleanups.push(relayPeer.stop);

    expect(await relayPeer.connect()).toBe("relay");
    expect(tunnel.getDiagnostics()).toMatchObject({
      peerId: tunnel.peerId,
      state: "connected",
      enableP2p: true,
    });
    expect(relayPeer.getDiagnostics()).toMatchObject({
      targetPeerId: tunnel.peerId,
      transport: "relay",
      mode: "relay",
    });
    const relayRes = await desktopHttpClient(relayPeer).fetch(
      new Request("https://cove.invalid/healthz"),
    );
    expect(relayRes.status).toBe(200);
    expect(await relayRes.json()).toEqual({ ok: true, method: "GET", path: "/healthz" });

    const p2pPeer = await openEnvironmentPeer({
      relayMultiaddrs: relay.getMultiaddrs(),
      targetPeerId: tunnel.peerId,
      directMultiaddrs: relay.getEndpointRegistration("p2p-key")!.directMultiaddrs,
      mode: "p2p",
    });
    cleanups.push(p2pPeer.stop);

    expect(await p2pPeer.connect()).toBe("direct");
    const p2pHttp = desktopHttpClient(p2pPeer);
    expect((await p2pHttp.fetch(new Request("https://cove.invalid/missing"))).status).toBe(404);

    const p2pWsReply = await new Promise<string>((resolve, reject) => {
      const ws = p2pHttp.socket(new URL("wss://cove.invalid/ws?mode=p2p"));
      let count = 0;
      ws.onerror = () => reject(new Error("p2p socket failed"));
      ws.onmessage = ({ data }) => {
        count += 1;
        if (count === 1) {
          ws.send("hello-dcutr");
        } else {
          ws.close();
          resolve(String(data));
        }
      };
    });
    expect(p2pWsReply).toBe("echo:hello-dcutr");
  });

  it("records direct dial failures before falling back to relay diagnostics", async () => {
    const origin = await startOriginFixture();
    cleanups.push(() => origin.close());

    const relay = await createRelayLibp2pNode({
      listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws", "/ip4/127.0.0.1/tcp/0"],
      validateRegistration: () => true,
    });
    cleanups.push(() => relay.stop());

    const tunnel = await createEnvironmentLibp2pTunnel({
      relayMultiaddrs: relay.getMultiaddrs(),
      endpointId: "env-fallback",
      endpointKey: "fallback-key",
      connectorToken: "token",
      localHost: "127.0.0.1",
      localPort: origin.port,
      enableP2p: true,
    });
    cleanups.push(() => tunnel.stop());
    await tunnel.waitForRelayReservation(10_000);

    const peer = await openEnvironmentPeer({
      relayMultiaddrs: relay.getMultiaddrs(),
      targetPeerId: tunnel.peerId,
      directMultiaddrs: [`/ip4/127.0.0.1/tcp/1/p2p/${tunnel.peerId}`],
      mode: "p2p",
    });
    cleanups.push(peer.stop);

    expect(await peer.connect()).toBe("relay");
    const diag = peer.getDiagnostics();
    expect(diag.transport).toBe("relay");
    expect(diag.attempts.some((a) => a.phase === "direct" && a.outcome === "error")).toBe(true);
    expect(diag.attempts.some((a) => a.phase === "relay" && a.outcome === "ok")).toBe(true);
  });

  async function openPeerSocket(socket: PeerWebSocket) {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("WebSocket failed to open")), {
        once: true,
      });
    });
  }

  function echoPeerSocket(socket: PeerWebSocket, payload: string) {
    return new Promise<string>((resolve, reject) => {
      const onError = () => {
        socket.removeEventListener("message", onMessage);
        reject(new Error("WebSocket closed unexpectedly"));
      };
      const onMessage = (event: Event) => {
        const { data } = event as MessageEvent;
        if (data === `echo:${payload}`) {
          socket.removeEventListener("error", onError);
          socket.removeEventListener("message", onMessage);
          resolve(data);
        }
      };
      socket.addEventListener("error", onError, { once: true });
      socket.addEventListener("message", onMessage);
      socket.send(payload);
    });
  }

  async function startRelayedEnvironmentPeer(options: {
    readonly relayAddr: string;
    readonly originPort: number;
    readonly endpointKey: string;
    readonly connectionMonitorEnabled: boolean;
    readonly abortPing?: () => void;
  }) {
    const node = await createLibp2p({
      transports: [
        webSockets(),
        tcp(),
        circuitRelayTransport({ reservationCompletionTimeout: 10_000 }),
      ],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      ...(options.connectionMonitorEnabled ? {} : { connectionMonitor: { enabled: false } }),
      services: {
        identify: identify(),
        identifyPush: identifyPush(),
        relayReservation: ({
          transportManager,
        }: Pick<CircuitRelayTransportComponents, "transportManager">) => {
          const listeners = new Map<string, Listener>();
          return {
            async listen(peer: string, address: Multiaddr) {
              const existing = listeners.get(peer);
              if (existing) return existing.listen(address);
              const before = new Set(transportManager.getListeners());
              const opening = transportManager.listen([address]);
              const added = transportManager.getListeners().find((entry) => !before.has(entry));
              if (added) listeners.set(peer, added);
              await opening;
            },
          };
        },
      },
    });
    await node.handle(
      COVE_TUNNEL_PROTOCOL,
      (stream) =>
        serveBrowserStream(stream, () => NodeNet.connect(options.originPort, "127.0.0.1")),
      { runOnLimitedConnection: true },
    );
    if (options.abortPing) {
      await node.handle(
        "/ipfs/ping/1.0.0",
        (stream) => {
          options.abortPing?.();
          stream.abort(new Error("simulated ping stall"));
        },
        { runOnLimitedConnection: true },
      );
    }

    const relayMultiaddr = multiaddr(options.relayAddr);
    const relayConn = await node.dial(relayMultiaddr);
    const regStream = await relayConn.newStream(COVE_TUNNEL_REGISTER_PROTOCOL, {
      runOnLimitedConnection: true,
    });
    await writeJsonLine(regStream, {
      endpointId: `env-${options.endpointKey}`,
      endpointKey: options.endpointKey,
      connectorToken: "test",
      directMultiaddrs: [],
    });
    const ack = await readBoundedJsonLine<{ ok?: unknown }>(regStream);
    expect(ack.ok).toBe(true);
    await node.services.relayReservation.listen(
      relayConn.remotePeer.toString(),
      relayMultiaddr.encapsulate("/p2p-circuit"),
    );

    const ready = await relayConn.newStream(COVE_TUNNEL_REGISTER_PROTOCOL);
    await writeJsonLine(ready, { ready: true, endpointKey: options.endpointKey });
    expect(await readBoundedJsonLine(ready)).toEqual({ ok: true });

    const peerId = node.peerId.toString();
    const circuitAddr = node
      .getMultiaddrs()
      .map(String)
      .find((addr) => addr.endsWith(`/p2p-circuit/p2p/${peerId}`));
    expect(circuitAddr).toBeDefined();
    return {
      node,
      peerId,
      circuitAddr: circuitAddr!,
      stop: async () => {
        await node.stop();
      },
    };
  }

  it.each(["environment", "client"] as const)(
    "aborts an active relayed PeerWebSocket on the 10s tick when %s ConnectionMonitor is enabled (before-fix reproduction)",
    async (monitorSide) => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      cleanups.push(async () => {
        vi.useRealTimers();
      });

      const origin = await startOriginFixture();
      cleanups.push(origin.close);
      const relay = await createRelayLibp2pNode({
        listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
        validateRegistration: () => true,
      });
      cleanups.push(relay.stop);

      let pingAttempts = 0;
      const envPeer = await startRelayedEnvironmentPeer({
        relayAddr: relay.getMultiaddrs()[0]!,
        originPort: origin.port,
        endpointKey: `unfixed-${monitorSide}`,
        connectionMonitorEnabled: monitorSide === "environment",
        ...(monitorSide === "client"
          ? {
              abortPing: () => {
                pingAttempts += 1;
              },
            }
          : {}),
      });
      cleanups.push(envPeer.stop);

      const client = await createLibp2p({
        transports: [webSockets(), circuitRelayTransport()],
        connectionEncrypters: [noise()],
        streamMuxers: [yamux()],
        services: { identify: identify() },
        ...(monitorSide === "client" ? {} : { connectionMonitor: { enabled: false } }),
      });
      cleanups.push(async () => client.stop());
      if (monitorSide === "environment") {
        await client.handle(
          "/ipfs/ping/1.0.0",
          (stream) => {
            pingAttempts += 1;
            stream.abort(new Error("simulated ping stall"));
          },
          { runOnLimitedConnection: true },
        );
      }

      const firstConn = await client.dial(multiaddr(envPeer.circuitAddr));
      const firstSocket = new PeerWebSocket(
        new URL("wss://client.invalid/ws?test=unfixed-before"),
        async (signal) =>
          framedStream(
            await firstConn.newStream(COVE_TUNNEL_PROTOCOL, {
              runOnLimitedConnection: true,
              signal,
            }),
          ),
      );
      await openPeerSocket(firstSocket);
      expect(await echoPeerSocket(firstSocket, "before-tick")).toBe("echo:before-tick");

      let errorFired = false;
      firstSocket.addEventListener("error", () => {
        errorFired = true;
      });
      const socketClosed = new Promise<CloseEvent>((resolve) => {
        firstSocket.addEventListener("close", (event) => resolve(event as CloseEvent), {
          once: true,
        });
      });
      const originWsClosed = origin.nextWsClose();

      // Advance to libp2p v3's default 10s ConnectionMonitor tick while traffic is active.
      await vi.advanceTimersByTimeAsync(10_000);

      const closeEvent = await socketClosed;
      await originWsClosed;
      expect(pingAttempts).toBeGreaterThanOrEqual(1);
      expect(errorFired).toBe(true);
      expect(closeEvent).toMatchObject({ code: 1006, wasClean: false });
      expect(["aborted", "closed", "reset"]).toContain(firstConn.status);
      // The environment's own relay reservation stayed healthy (relay returns UnsupportedProtocolError),
      // matching the live mine incident where redialing recovers intermittently.
      expect(relay.isEndpointConnected(`unfixed-${monitorSide}`)).toBe(true);

      const recoveredConn = await client.dial(multiaddr(envPeer.circuitAddr));
      const recoveredSocket = new PeerWebSocket(
        new URL("wss://client.invalid/ws?test=unfixed-recovered"),
        async (signal) =>
          framedStream(
            await recoveredConn.newStream(COVE_TUNNEL_PROTOCOL, {
              runOnLimitedConnection: true,
              signal,
            }),
          ),
      );
      await openPeerSocket(recoveredSocket);
      expect(await echoPeerSocket(recoveredSocket, "after-reconnect")).toBe("echo:after-reconnect");
      recoveredSocket.close(1000, "done");
    },
  );

  it("does not abort an active tunnel WebSocket across multiple 10s ticks once ConnectionMonitor is disabled", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    cleanups.push(async () => {
      vi.useRealTimers();
    });

    const origin = await startOriginFixture();
    cleanups.push(origin.close);
    const relay = await createRelayLibp2pNode({
      listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
      validateRegistration: () => true,
    });
    cleanups.push(relay.stop);
    const tunnel = await createEnvironmentLibp2pTunnel({
      endpointId: "monitor-test",
      endpointKey: "monitor",
      connectorToken: "test",
      relayMultiaddrs: relay.getMultiaddrs(),
      localHost: "127.0.0.1",
      localPort: origin.port,
      enableP2p: false,
    });
    cleanups.push(tunnel.stop);
    const circuitAddrs = await tunnel.waitForRelayReservation(10_000);
    const circuit = circuitAddrs.find((addr) => addr.endsWith(`/p2p-circuit/p2p/${tunnel.peerId}`));
    expect(circuit).toBeDefined();

    const client = await createLibp2p({
      transports: [webSockets(), circuitRelayTransport()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      services: { identify: identify() },
      connectionMonitor: { enabled: false },
    });
    cleanups.push(async () => client.stop());
    let pingAttempts = 0;
    await client.handle(
      "/ipfs/ping/1.0.0",
      (stream) => {
        pingAttempts += 1;
        stream.abort(new Error("simulated ping stall"));
      },
      { runOnLimitedConnection: true },
    );

    const conn = await client.dial(multiaddr(circuit!));
    const socket = new PeerWebSocket(
      new URL("wss://client.invalid/ws?test=monitor"),
      async (signal) =>
        framedStream(
          await conn.newStream(COVE_TUNNEL_PROTOCOL, { runOnLimitedConnection: true, signal }),
        ),
    );
    let closed = false;
    socket.addEventListener("close", () => {
      closed = true;
    });

    await openPeerSocket(socket);
    expect(await echoPeerSocket(socket, "before-tick")).toBe("echo:before-tick");

    for (const tick of [1, 2, 3]) {
      await vi.advanceTimersByTimeAsync(10_000);
      expect(closed).toBe(false);
      expect(conn.status).toBe("open");
      expect(await echoPeerSocket(socket, `after-tick-${tick}`)).toBe(`echo:after-tick-${tick}`);
    }
    expect(pingAttempts).toBe(0);
    socket.close(1000, "done");
  });

  it("keeps openBrowserTunnel, openEnvironmentPeer, and createEnvironmentLibp2pHost free of ConnectionMonitor pings", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    cleanups.push(async () => {
      vi.useRealTimers();
    });

    const origin = await startOriginFixture();
    cleanups.push(origin.close);
    const relay = await createRelayLibp2pNode({
      listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
      validateRegistration: () => true,
    });
    cleanups.push(relay.stop);

    let envPingAttempts = 0;
    const envPeer = await startRelayedEnvironmentPeer({
      relayAddr: relay.getMultiaddrs()[0]!,
      originPort: origin.port,
      endpointKey: "fixed-clients",
      connectionMonitorEnabled: false,
      abortPing: () => {
        envPingAttempts += 1;
      },
    });
    cleanups.push(envPeer.stop);

    // 1. openBrowserTunnel (browser.ts)
    const { openBrowserTunnel } = await import("./browser.ts");
    const browser = await openBrowserTunnel({
      peerId: envPeer.peerId,
      direct: [],
      relays: relay.getMultiaddrs(),
    });
    cleanups.push(() => browser.close());
    const browserSocket = browser.socket(new URL("wss://client.invalid/ws?test=browser-monitor"));
    let browserClosed = false;
    browserSocket.addEventListener("close", () => {
      browserClosed = true;
    });
    await openPeerSocket(browserSocket);
    expect(await echoPeerSocket(browserSocket, "browser-before")).toBe("echo:browser-before");

    // 2. openEnvironmentPeer (environmentPeer.ts)
    const peer = await openEnvironmentPeer({
      relayMultiaddrs: relay.getMultiaddrs(),
      targetPeerId: envPeer.peerId,
      mode: "relay",
    });
    cleanups.push(peer.stop);
    expect(await peer.connect()).toBe("relay");
    const peerHttp = desktopHttpClient(peer);
    const peerSocket = peerHttp.socket(new URL("wss://client.invalid/ws?test=peer-monitor"));
    let peerClosed = false;
    peerSocket.addEventListener("close", () => {
      peerClosed = true;
    });
    await openPeerSocket(peerSocket);
    expect(await echoPeerSocket(peerSocket, "peer-before")).toBe("echo:peer-before");

    // 3. createEnvironmentLibp2pHost (LAN mode in environmentTunnel.ts)
    const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "cove-lan-monitor-"));
    cleanups.push(() => NodeFSP.rm(home, { recursive: true, force: true }));
    const lanHost = await createEnvironmentLibp2pHost({
      localHost: "127.0.0.1",
      localPort: origin.port,
      keyPath: NodePath.join(home, "lan.key"),
      lan: { bindHost: "127.0.0.1" },
    });
    cleanups.push(lanHost.stop);
    const lanClient = await createLibp2p({
      transports: [tcp()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      services: { identify: identify() },
      connectionMonitor: { enabled: false },
    });
    cleanups.push(async () => lanClient.stop());
    let lanPingAttempts = 0;
    await lanClient.handle(
      "/ipfs/ping/1.0.0",
      (stream) => {
        lanPingAttempts += 1;
        stream.abort(new Error("simulated lan ping stall"));
      },
      { runOnLimitedConnection: true },
    );
    const tcpAddr = lanHost.getLanPeer()?.direct.find((addr) => addr.includes("/tcp/"));
    expect(tcpAddr).toBeDefined();
    const lanConn = await lanClient.dial(multiaddr(tcpAddr!));
    const lanSocket = new PeerWebSocket(
      new URL("wss://client.invalid/ws?test=lan"),
      async (signal) => framedStream(await lanConn.newStream(COVE_TUNNEL_PROTOCOL, { signal })),
    );
    let lanClosed = false;
    lanSocket.addEventListener("close", () => {
      lanClosed = true;
    });
    await openPeerSocket(lanSocket);
    expect(await echoPeerSocket(lanSocket, "lan-before")).toBe("echo:lan-before");

    for (const tick of [1, 2, 3]) {
      await vi.advanceTimersByTimeAsync(10_000);
      expect(browserClosed).toBe(false);
      expect(await echoPeerSocket(browserSocket, `browser-${tick}`)).toBe(`echo:browser-${tick}`);
      expect((await browser.fetch(new Request("https://client.invalid/healthz"))).status).toBe(200);

      expect(peerClosed).toBe(false);
      expect(await echoPeerSocket(peerSocket, `peer-${tick}`)).toBe(`echo:peer-${tick}`);

      expect(lanClosed).toBe(false);
      expect(lanConn.status).toBe("open");
      expect(await echoPeerSocket(lanSocket, `lan-${tick}`)).toBe(`echo:lan-${tick}`);
    }

    expect(envPingAttempts).toBe(0);
    expect(lanPingAttempts).toBe(0);
    browserSocket.close(1000, "done");
    peerSocket.close(1000, "done");
    lanSocket.close(1000, "done");
  });

  it("aborts a superseded endpoint connection when the same endpointKey re-registers", async () => {
    const origin = await startOriginFixture();
    cleanups.push(origin.close);
    const relay = await createRelayLibp2pNode({
      listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
      validateRegistration: () => true,
    });
    cleanups.push(relay.stop);

    const first = await startRelayedEnvironmentPeer({
      relayAddr: relay.getMultiaddrs()[0]!,
      originPort: origin.port,
      endpointKey: "supersede-key",
      connectionMonitorEnabled: false,
    });
    cleanups.push(first.stop);

    const firstRelayConn = first.node.getConnections()[0];
    expect(firstRelayConn?.status).toBe("open");
    const firstClosed = new Promise<void>((resolve) => {
      first.node.addEventListener(
        "connection:close",
        ({ detail }) => {
          if (detail.id === firstRelayConn!.id) resolve();
        },
        { once: true },
      );
    });

    const second = await startRelayedEnvironmentPeer({
      relayAddr: relay.getMultiaddrs()[0]!,
      originPort: origin.port,
      endpointKey: "supersede-key",
      connectionMonitorEnabled: false,
    });
    cleanups.push(second.stop);

    await firstClosed;
    expect(["aborted", "closed", "reset"]).toContain(firstRelayConn?.status);
    expect(relay.getEndpointRegistration("supersede-key")?.peerId).toBe(second.peerId);
    expect(relay.isEndpointConnected("supersede-key")).toBe(true);
  });

  it("closes PeerWebSocket abnormally after the close handshake timeout on a half-open stream", async () => {
    const server = await createLibp2p({
      addresses: { listen: ["/ip4/127.0.0.1/tcp/0/ws"] },
      transports: [webSockets()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      connectionMonitor: { enabled: false },
    });
    cleanups.push(async () => {
      await server.stop();
    });
    let releaseStalledStream: (() => void) | undefined;
    const stalledStreamHold = new Promise<void>((resolve) => {
      releaseStalledStream = resolve;
    });
    cleanups.push(async () => {
      releaseStalledStream?.();
    });
    await server.handle(COVE_TUNNEL_PROTOCOL, async (stream) => {
      const wire = framedStream(stream);
      await wire.readJson();
      await wire.json({ status: 101, protocol: "" });
      // Never send frame.close back, simulating a half-open link after client close().
      await stalledStreamHold;
    });

    const client = await createLibp2p({
      transports: [webSockets()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      connectionMonitor: { enabled: false },
    });
    cleanups.push(async () => {
      await client.stop();
    });
    const conn = await client.dial(server.getMultiaddrs()[0]!);
    const socket = new PeerWebSocket(
      new URL("wss://client.invalid/ws?test=half-open"),
      async (signal) => framedStream(await conn.newStream(COVE_TUNNEL_PROTOCOL, { signal })),
    );
    await openPeerSocket(socket);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    cleanups.push(async () => {
      vi.useRealTimers();
    });

    let errorFired = false;
    socket.addEventListener("error", () => {
      errorFired = true;
    });
    const closed = new Promise<CloseEvent>((resolve) => {
      socket.addEventListener("close", (event) => resolve(event as CloseEvent), { once: true });
    });

    socket.close(1000, "client-close");
    expect(socket.readyState).toBe(socket.CLOSING);

    await vi.advanceTimersByTimeAsync(5_000);
    const closeEvent = await closed;
    expect(errorFired).toBe(true);
    expect(closeEvent).toMatchObject({ code: 1006, wasClean: false });
    expect(socket.readyState).toBe(socket.CLOSED);
  });
});
