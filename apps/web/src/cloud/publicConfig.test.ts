import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  hasCloudPublicConfig,
  relayTelemetryEnabled,
  rememberControlPlane,
  resolveDefaultControlPlaneUrl,
  resolveRelayTracingConfig,
} from "./publicConfig.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stubWindowRuntime(options?: {
  readonly controlPlaneUrl?: string;
  readonly session?: ReadonlyArray<readonly [string, string]>;
  readonly local?: ReadonlyArray<readonly [string, string]>;
}) {
  const session = new Map(options?.session);
  const local = new Map(options?.local);
  const makeStorage = (store: Map<string, string>) => ({
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  vi.stubGlobal("window", {
    location: new URL("http://localhost:3773"),
    sessionStorage: makeStorage(session),
    localStorage: makeStorage(local),
    ...(options?.controlPlaneUrl !== undefined
      ? { __COVE_RUNTIME_CONFIG__: { controlPlaneUrl: options.controlPlaneUrl } }
      : {}),
  });
  return { session, local };
}

describe("hasCloudPublicConfig", () => {
  it("rejects an insecure relay URL", () => {
    vi.stubEnv("VITE_COVECODE_RELAY_URL", "http://relay.example.test");

    expect(hasCloudPublicConfig()).toBe(false);
  });

  it("accepts a secure relay URL on any browser origin", () => {
    vi.stubEnv("VITE_COVECODE_RELAY_URL", "https://relay.example.test");
    vi.stubGlobal("window", { location: new URL("http://localhost:3773") });

    expect(hasCloudPublicConfig()).toBe(true);
  });

  it("falls back to legacy VITE_T3CODE_RELAY_URL when VITE_COVECODE_RELAY_URL is unset", () => {
    vi.stubEnv("VITE_T3CODE_RELAY_URL", "https://legacy.example.test");
    vi.stubGlobal("window", { location: new URL("http://localhost:3773") });

    expect(hasCloudPublicConfig()).toBe(true);
  });

  it("reads the runtime config, normalizes it, and overrides build env", () => {
    vi.stubEnv("VITE_COVECODE_RELAY_URL", "https://build.example.test");
    stubWindowRuntime({ controlPlaneUrl: "https://runtime.example.test///" });

    expect(resolveDefaultControlPlaneUrl()).toBe("https://runtime.example.test");
    expect(hasCloudPublicConfig()).toBe(true);
  });

  it("accepts a loopback HTTP runtime config URL and rejects non-loopback HTTP", () => {
    stubWindowRuntime({ controlPlaneUrl: "http://localhost:8787/" });
    expect(resolveDefaultControlPlaneUrl()).toBe("http://localhost:8787");

    stubWindowRuntime({ controlPlaneUrl: "http://cp.example.test" });
    expect(resolveDefaultControlPlaneUrl()).toBeNull();
    expect(hasCloudPublicConfig()).toBe(false);
  });
});

describe("rememberControlPlane", () => {
  it("keeps the tab session and clears localStorage when matching the default control plane", () => {
    const { session, local } = stubWindowRuntime({
      controlPlaneUrl: "https://cp.example.test",
      local: [["cove.control-plane", "https://old.example.test"]],
    });

    rememberControlPlane("https://cp.example.test");
    expect(session.get("cove.control-plane")).toBe("https://cp.example.test");
    expect(local.has("cove.control-plane")).toBe(false);
  });

  it("persists localStorage when choosing a non-default control plane or when no default is set", () => {
    const override = stubWindowRuntime({ controlPlaneUrl: "https://cp.example.test" });

    rememberControlPlane("https://custom.example.test");
    expect(override.session.get("cove.control-plane")).toBe("https://custom.example.test");
    expect(override.local.get("cove.control-plane")).toBe("https://custom.example.test");

    const manual = stubWindowRuntime();

    rememberControlPlane("https://manual.example.test");
    expect(manual.session.get("cove.control-plane")).toBe("https://manual.example.test");
    expect(manual.local.get("cove.control-plane")).toBe("https://manual.example.test");
  });
});

describe("relayTelemetryEnabled", () => {
  it("defaults off in ordinary browsers and requires explicit opt-in", () => {
    vi.stubGlobal("window", { location: new URL("https://example.com") });
    vi.stubEnv("VITE_RELAY_OTLP_TRACES_URL", "https://telemetry.example.test/v1/traces");
    vi.stubEnv("VITE_RELAY_OTLP_TRACES_DATASET", "relay-test");
    vi.stubEnv("VITE_RELAY_OTLP_TRACES_TOKEN", "test-token");

    expect(relayTelemetryEnabled()).toBe(false);
    expect(resolveRelayTracingConfig()).toBeNull();

    vi.stubEnv("VITE_T3CODE_TELEMETRY_ENABLED", "true");
    expect(relayTelemetryEnabled()).toBe(true);
    expect(resolveRelayTracingConfig()).toEqual({
      tracesUrl: "https://telemetry.example.test/v1/traces",
      tracesDataset: "relay-test",
      tracesToken: "test-token",
    });
  });
});
