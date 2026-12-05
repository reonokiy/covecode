import { describe, expect, it } from "vite-plus/test";

import { isServiceWorkerTunnelAssetUrl } from "./sandboxedFrameSrc";

describe("isServiceWorkerTunnelAssetUrl", () => {
  const origin = "covecode://app";

  it("matches same-origin /.cove-assets/ URLs with query and hash", () => {
    expect(
      isServiceWorkerTunnelAssetUrl(
        "covecode://app/.cove-assets/owner-1/0123456789abcdef0123456789abcdef.cove.invalid/11111111-1111-1111-1111-111111111111?t3-color-scheme=dark#t3-theme=abc",
        origin,
      ),
    ).toBe(true);
    expect(isServiceWorkerTunnelAssetUrl("/.cove-assets/owner-1/host/key", origin)).toBe(true);
  });

  it("ignores non-tunnel or cross-origin URLs", () => {
    expect(isServiceWorkerTunnelAssetUrl("http://127.0.0.1:3773/api/assets/123", origin)).toBe(
      false,
    );
    expect(
      isServiceWorkerTunnelAssetUrl("https://other.example/.cove-assets/owner/host/key", origin),
    ).toBe(false);
    expect(isServiceWorkerTunnelAssetUrl("blob:covecode://app/1234", origin)).toBe(false);
    expect(isServiceWorkerTunnelAssetUrl("not a url://[", origin)).toBe(false);
  });
});
