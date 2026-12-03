import { describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  showBootError: vi.fn().mockName("showBootError"),
  mainMode: "fail" as "fail" | "succeed",
  onMainImported: vi.fn<() => void>(),
}));

vi.mock("./lib/bootError", () => ({ showBootError: mocks.showBootError }));

// Mirrors Vite's build preload helper when main's CSS or JS chunk fails to load.
vi.mock("./main", () => {
  if (mocks.mainMode === "fail") {
    const error = new TypeError("Failed to fetch dynamically imported module: /assets/main.js");
    const event = Object.assign(new Event("vite:preloadError", { cancelable: true }), {
      payload: error,
    });
    window.dispatchEvent(event);
    throw error;
  }
  return {
    get startup() {
      mocks.onMainImported();
      return Promise.resolve();
    },
  };
});

function createStorageStub(initial: Record<string, string> = {}): Storage {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

async function bootWithFailingMainChunk(storage: Storage) {
  vi.resetModules();
  mocks.mainMode = "fail";
  mocks.showBootError.mockClear();
  mocks.onMainImported.mockReset();
  const reload = vi.fn().mockName("location.reload");
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), { sessionStorage: storage, location: { reload } }),
  );
  try {
    const { boot } = await import("./bootstrap");
    await boot;
    return { reload, showBootError: mocks.showBootError };
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("bootstrap", () => {
  it("reloads once instead of showing the boot error when the main chunk fails to load", async () => {
    const { reload, showBootError } = await bootWithFailingMainChunk(createStorageStub());

    expect(reload).toHaveBeenCalledTimes(1);
    expect(showBootError).not.toHaveBeenCalled();
  });

  it("shows the boot error when the main chunk fails again after the reload", async () => {
    const { reload, showBootError } = await bootWithFailingMainChunk(
      createStorageStub({ "t3code:chunk-load-reloaded": import.meta.env.APP_VERSION }),
    );

    expect(reload).not.toHaveBeenCalled();
    expect(showBootError).toHaveBeenCalledTimes(1);
  });

  it("loads /cove-config.json before importing main", async () => {
    vi.resetModules();
    mocks.mainMode = "succeed";
    mocks.showBootError.mockClear();
    let configAtMainImport: unknown;
    const windowStub = Object.assign(new EventTarget(), {
      sessionStorage: createStorageStub(),
      location: new URL("https://web.example.test/settings"),
    }) as unknown as Window;
    mocks.onMainImported.mockReset().mockImplementation(() => {
      configAtMainImport = windowStub.__COVE_RUNTIME_CONFIG__;
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ controlPlaneUrl: "https://cp.example.test/" }));
    vi.stubGlobal("window", windowStub);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { boot } = await import("./bootstrap");
      await boot;

      expect(fetchMock).toHaveBeenCalledOnce();
      const [requestUrl, requestInit] = fetchMock.mock.calls[0]!;
      expect(String(requestUrl)).toBe("https://web.example.test/cove-config.json");
      expect(requestInit?.cache).toBe("no-store");
      expect(configAtMainImport).toEqual({ controlPlaneUrl: "https://cp.example.test/" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("skips fetching /cove-config.json in desktop builds", async () => {
    vi.resetModules();
    mocks.mainMode = "succeed";
    mocks.onMainImported.mockReset();
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal(
      "window",
      Object.assign(new EventTarget(), {
        sessionStorage: createStorageStub(),
        location: new URL("covecode://app/"),
        desktopBridge: {},
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { boot } = await import("./bootstrap");
      await boot;

      expect(fetchMock).not.toHaveBeenCalled();
      expect(mocks.onMainImported).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("still imports main and leaves runtime config unset when /cove-config.json is empty, fails, or returns 404", async () => {
    for (const fetchImpl of [
      () => Promise.resolve(Response.json({ controlPlaneUrl: "" })),
      () => Promise.resolve(new Response(null, { status: 404 })),
      () => Promise.reject(new Error("network error")),
    ]) {
      vi.resetModules();
      mocks.mainMode = "succeed";
      mocks.showBootError.mockClear();
      mocks.onMainImported.mockReset();
      const windowStub = Object.assign(new EventTarget(), {
        sessionStorage: createStorageStub(),
        location: new URL("https://web.example.test/"),
      }) as unknown as Window;
      vi.stubGlobal("window", windowStub);
      vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockImplementation(fetchImpl));
      try {
        const { boot } = await import("./bootstrap");
        await boot;

        expect(mocks.onMainImported).toHaveBeenCalledOnce();
        expect(mocks.showBootError).not.toHaveBeenCalled();
        expect(windowStub.__COVE_RUNTIME_CONFIG__).toBeUndefined();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });
});
