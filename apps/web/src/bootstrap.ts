import { showBootError } from "./lib/bootError";
import { chunkLoadState, handleChunkLoadErrors } from "./lib/chunkReloadGuard";

handleChunkLoadErrors();

// Safari has no Symbol.dispose, so a lowered `using` finds no disposer there and throws.
for (const name of ["dispose", "asyncDispose"] as const) {
  if (!(name in Symbol)) {
    Object.defineProperty(Symbol, name, { value: Symbol.for(`Symbol.${name}`) });
  }
}

async function loadRuntimeConfig(): Promise<void> {
  if (typeof window === "undefined" || window.desktopBridge) return;
  const origin = window.location?.origin;
  if (!origin || origin === "null" || typeof fetch !== "function") return;
  try {
    const response = await fetch(new URL("/cove-config.json", origin), {
      cache: "no-store",
      headers: { Accept: "application/json" },
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? { signal: AbortSignal.timeout(5_000) }
        : {}),
    });
    if (!response.ok) return;
    const payload: unknown = await response.json();
    if (
      payload !== null &&
      typeof payload === "object" &&
      "controlPlaneUrl" in payload &&
      typeof payload.controlPlaneUrl === "string" &&
      payload.controlPlaneUrl.trim().length > 0
    ) {
      window.__COVE_RUNTIME_CONFIG__ = { controlPlaneUrl: payload.controlPlaneUrl };
    }
  } catch {
    // Missing or unreachable runtime config falls back to build-time config or manual entry.
  }
}

// Shared dev chunks need the React refresh preamble first. Catch failures before React mounts.
export const boot = loadRuntimeConfig()
  .then(() => import("./main"))
  .then(({ startup }) => startup)
  .catch((error: unknown) => {
    if (!chunkLoadState.reloadScheduled) showBootError(error);
  });
