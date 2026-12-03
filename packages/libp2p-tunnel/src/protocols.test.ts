import { peerIdFromPrivateKey } from "@libp2p/peer-id";
import type { Stream } from "@libp2p/interface";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  decodeLibp2pPrivateKey,
  encodeLibp2pPrivateKey,
  loadOrCreateLibp2pPrivateKey,
  readBoundedJsonLine,
} from "./protocols.ts";

function controlStream() {
  const events = new EventTarget();
  const abort = vi.fn();
  const stream = Object.assign(events, {
    abort,
    resume: vi.fn(),
    readStatus: "readable",
    readableEnded: false,
  }) as unknown as Stream;
  const send = (text: string) =>
    events.dispatchEvent(
      Object.assign(new Event("message"), { data: new TextEncoder().encode(text) }),
    );
  return { stream, abort, send };
}

describe("readBoundedJsonLine", () => {
  it("aborts a timed-out control stream", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { stream, abort } = controlStream();
      const result = readBoundedJsonLine(stream, 16_384, 100);
      const rejected = expect(result).rejects.toThrow("Timed out reading tunnel control message");
      await vi.advanceTimersByTimeAsync(100);
      await rejected;
      expect(abort).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["invalid\n", "Invalid tunnel control JSON"],
    ["\n", "Empty tunnel control message"],
    ["x".repeat(33), "Tunnel control message exceeded 32 bytes"],
  ])("aborts rejected control payload %j", async (payload, error) => {
    const { stream, abort, send } = controlStream();
    const result = readBoundedJsonLine(stream, 32);
    const rejected = expect(result).rejects.toThrow(error);
    send(payload);
    await rejected;
    send("invalid\n");
    expect(abort).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
  });

  it("leaves a successfully decoded stream available for reuse", async () => {
    const { stream, abort, send } = controlStream();
    const result = readBoundedJsonLine<{ ready: boolean }>(stream);
    send('{"ready":');
    send("true}\n");
    await expect(result).resolves.toEqual({ ready: true });
    send("invalid\n");
    expect(abort).not.toHaveBeenCalled();
  });
});

describe("libp2p private key encoding", () => {
  it("round-trips standard base64, whitespace-wrapped base64, and unpadded base64url", async () => {
    const original = await loadOrCreateLibp2pPrivateKey();
    const expectedPeerId = peerIdFromPrivateKey(original).toString();
    const standard = encodeLibp2pPrivateKey(original);
    const wrapped = `${standard.slice(0, 12)}\n  ${standard.slice(12)}  `;
    const base64url = standard.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");

    for (const candidate of [standard, wrapped, base64url]) {
      const decoded = decodeLibp2pPrivateKey(candidate);
      expect(peerIdFromPrivateKey(decoded).toString()).toBe(expectedPeerId);
    }
  });

  it.each([
    "",
    "   ",
    "not!valid*base64",
    "abcde",
    "ab=",
    Buffer.from("not-a-key").toString("base64"),
  ])("rejects invalid libp2p private key %j", (candidate) => {
    expect(() => decodeLibp2pPrivateKey(candidate)).toThrow("Invalid libp2p private key");
  });
});
