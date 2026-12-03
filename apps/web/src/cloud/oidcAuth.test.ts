import { controlPlaneSessionKey } from "@t3tools/client-runtime/relay";
import { afterEach, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

function stubBrowserGlobals(options?: {
  readonly metaContent?: string | null;
  readonly assign?: (url: string) => void;
}) {
  const session = new Map<string, string>();
  const local = new Map<string, string>();
  const location = new URL("https://app.example.test/");
  vi.stubGlobal("window", {
    location: Object.assign(location, {
      assign: options?.assign ?? vi.fn(),
    }),
    localStorage: {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => void local.set(key, value),
      removeItem: (key: string) => void local.delete(key),
    },
    sessionStorage: {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => void session.set(key, value),
      removeItem: (key: string) => void session.delete(key),
    },
  });
  vi.stubGlobal("document", {
    querySelector: (selector: string) =>
      selector === 'meta[name="cove-control-plane"]' &&
      options?.metaContent !== undefined &&
      options.metaContent !== null
        ? { getAttribute: (name: string) => (name === "content" ? options.metaContent : null) }
        : null,
  });
  return { session, local };
}

it("keeps a tab on its chosen panel and restores only that panel's session after navigation", async () => {
  const first = "https://first.example.test";
  const second = "https://second.example.test";
  const oidc = {
    issuer: "https://id.example.test",
    clientId: "shared",
    audience: null,
    scopes: ["openid"],
  };
  const stored = new Map([
    ["cove.control-plane", second],
    [
      controlPlaneSessionKey(first),
      JSON.stringify({
        issuer: oidc.issuer,
        clientId: oidc.clientId,
        user: { id: "user", name: null, email: null, picture: null },
        tokens: {
          accessToken: "first-token",
          expiresAtMillis: null,
          idToken: null,
          refreshToken: null,
        },
      }),
    ],
  ]);
  const tab = new Map([["cove.control-plane", first]]);
  vi.stubGlobal("window", {
    location: new URL("https://app.example.test/"),
    localStorage: { getItem: (key: string) => stored.get(key) ?? null },
    sessionStorage: { getItem: (key: string) => tab.get(key) ?? null },
  });
  const request = vi.fn<typeof fetch>().mockImplementation(async (input) =>
    Response.json({
      controlPlaneUrl: new URL(String(input)).origin,
      oidc,
      libp2p: { enabled: false, peerId: null, relayMultiaddrs: [] },
    }),
  );
  vi.stubGlobal("fetch", request);
  const existingTab = await import("./oidcAuth");
  expect(await existingTab.getCloudToken()).toBe("first-token");
  tab.clear();
  vi.resetModules();
  const newTab = await import("./oidcAuth");
  expect(await newTab.getCloudToken()).toBeNull();
  expect(request.mock.calls.map(([url]) => String(url))).toEqual([
    first + "/.well-known/cove-control-plane",
    second + "/.well-known/cove-control-plane",
  ]);
});

it("opens the control plane dialog without fetching when no default control plane is configured", async () => {
  stubBrowserGlobals({ metaContent: "" });
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);

  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  const { controlPlaneDialogState } = await import("./controlPlanePrompt");
  const { startCloudSignIn } = await import("./oidcAuth");

  await startCloudSignIn();

  expect(request).not.toHaveBeenCalled();
  expect(appAtomRegistry.get(controlPlaneDialogState)).toMatchObject({ open: true });
});

it("starts OIDC sign-in directly when the runtime control plane meta tag is set", async () => {
  const assign = vi.fn<(url: string) => void>();
  const { session, local } = stubBrowserGlobals({
    metaContent: "https://cp.example.test/",
    assign,
  });
  const issuer = "https://id.example.test/realms/cove";
  const request = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    switch (String(input)) {
      case "https://cp.example.test/.well-known/cove-control-plane":
        return Response.json({
          controlPlaneUrl: "https://cp.example.test",
          oidc: { issuer, clientId: "cove-test", audience: null, scopes: ["openid", "email"] },
          libp2p: { enabled: false, peerId: null, relayMultiaddrs: [] },
        });
      case issuer + "/.well-known/openid-configuration":
        return Response.json({
          issuer,
          authorization_endpoint: issuer + "/authorize",
          token_endpoint: issuer + "/token",
          jwks_uri: issuer + "/keys",
        });
      default:
        return new Response(null, { status: 404 });
    }
  });
  vi.stubGlobal("fetch", request);

  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  const { controlPlaneDialogState } = await import("./controlPlanePrompt");
  const { startCloudSignIn } = await import("./oidcAuth");

  await startCloudSignIn();

  expect(appAtomRegistry.get(controlPlaneDialogState).open).toBe(false);
  expect(assign).toHaveBeenCalledOnce();
  expect(new URL(assign.mock.calls[0]![0]).origin).toBe("https://id.example.test");
  expect(session.get("cove.control-plane")).toBe("https://cp.example.test");
  expect(local.has("cove.control-plane")).toBe(false);
});

it("falls back to the control plane dialog with an error when default control plane discovery fails", async () => {
  stubBrowserGlobals({ metaContent: "https://unavailable.example.test" });
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", request);

  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  const { controlPlaneDialogState } = await import("./controlPlanePrompt");
  const { startCloudSignIn } = await import("./oidcAuth");

  await startCloudSignIn();

  expect(appAtomRegistry.get(controlPlaneDialogState)).toMatchObject({
    open: true,
    initialAddress: "https://unavailable.example.test",
    error: true,
  });
});
