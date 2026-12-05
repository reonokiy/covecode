import { useEffect, useState } from "react";

export type SandboxedFrameSrcState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly src: string }
  | { readonly status: "error" };

const TUNNEL_ASSET_PREFIX = "/.cove-assets/";

export function isServiceWorkerTunnelAssetUrl(
  src: string,
  origin: string | undefined = typeof window !== "undefined" ? window.location.origin : undefined,
): boolean {
  if (!origin || origin === "null") return false;
  const pathPart = src.split(/[?#]/, 1)[0] ?? "";
  return (
    pathPart.startsWith(`${origin}${TUNNEL_ASSET_PREFIX}`) ||
    pathPart.startsWith(TUNNEL_ASSET_PREFIX)
  );
}

/**
 * Sandboxed iframes without `allow-same-origin` have an opaque origin, so Chromium
 * skips Service Worker interception for their navigations. Fetch same-origin
 * `/.cove-assets/` tunnel documents from the controlled parent window and hand the
 * iframe a revocable `blob:` URL (preserving any `#hash` fragment) instead.
 */
export function useSandboxedFrameSrc(src: string | null): SandboxedFrameSrcState {
  const needsBlob = src !== null && isServiceWorkerTunnelAssetUrl(src);
  const [resolved, setResolved] = useState<{
    readonly source: string;
    readonly state: SandboxedFrameSrcState;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches Service Worker tunnel assets from the controlled parent window into a revocable blob URL
  useEffect(() => {
    if (!needsBlob || src === null) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const hashIndex = src.indexOf("#");
    const fetchUrl = hashIndex === -1 ? src : src.slice(0, hashIndex);
    const hash = hashIndex === -1 ? "" : src.slice(hashIndex);

    void (async () => {
      try {
        const response = await fetch(fetchUrl, {
          signal: controller.signal,
          credentials: "omit",
        });
        if (!response.ok) {
          if (!controller.signal.aborted) {
            setResolved({ source: src, state: { status: "error" } });
          }
          return;
        }
        const bytes = await response.arrayBuffer();
        if (controller.signal.aborted) return;
        const type = response.headers.get("content-type") || "text/html; charset=utf-8";
        objectUrl = URL.createObjectURL(new Blob([bytes], { type }));
        setResolved({ source: src, state: { status: "ready", src: `${objectUrl}${hash}` } });
      } catch {
        if (!controller.signal.aborted) {
          setResolved({ source: src, state: { status: "error" } });
        }
      }
    })();

    return () => {
      controller.abort();
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [needsBlob, src]);

  if (src === null) return { status: "idle" };
  if (!needsBlob) return { status: "ready", src };
  if (resolved?.source === src) return resolved.state;
  return { status: "loading" };
}
