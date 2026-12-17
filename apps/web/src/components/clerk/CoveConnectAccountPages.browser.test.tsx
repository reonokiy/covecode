import { EnvironmentId } from "@t3tools/contracts";
import type {
  RelayClientDeviceRecord,
  RelayClientEnvironmentRecord,
} from "@t3tools/contracts/relay";
import type { OidcUser } from "@t3tools/client-runtime/relay";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  type CoveConnectAccountPageUrl,
  useCoveConnectAccountPage,
} from "./CoveConnectAccountPages";

const state = vi.hoisted(() => ({
  isSignedIn: true,
  user: {
    id: "user-1",
    name: "reonokiy",
    email: "reonokiy@example.com",
    picture: null,
  } as OidcUser | null,
  signOut: vi.fn(async () => {}),
  environments: [] as ReadonlyArray<RelayClientEnvironmentRecord>,
  devices: [] as ReadonlyArray<RelayClientDeviceRecord>,
}));

vi.mock(import("../../cloud/oidcAuth"), () => ({
  useCloudAuth: (() => ({
    isLoaded: true,
    isSignedIn: state.isSignedIn,
    userId: state.user?.id ?? null,
    user: state.user,
    loadFailed: false,
    getToken: async () => "token",
    signIn: () => {},
    signOut: () => state.signOut(),
    retry: () => {},
  })) as never,
}));

vi.mock(import("../../cloud/managedRelayState"), () => ({
  decideManagedRelayHostRequestCommand: {} as never,
  deregisterManagedRelayEnvironmentCommand: {} as never,
  useManagedRelayEnvironments: () => ({
    data: state.environments,
    error: null,
    errorTraceId: null,
    isPending: false,
    accountId: "account-1",
    refresh: () => {},
  }),
  useManagedRelayDevices: () => ({
    data: state.devices,
    error: null,
    errorTraceId: null,
    isPending: false,
    accountId: "account-1",
    refresh: () => {},
  }),
  useManagedRelayHostRequests: () => ({
    data: [],
    error: null,
    errorTraceId: null,
    isPending: false,
    accountId: "account-1",
    refresh: () => {},
  }),
}));

vi.mock(import("../../state/relay"), () => ({
  relayEnvironmentDiscovery: { refreshAfterMutation: {} } as never,
}));

vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: (() => async () => ({ _tag: "Success", value: undefined })) as never,
}));

function makeEnvironment(index: number): RelayClientEnvironmentRecord {
  const id = EnvironmentId.make(`env-${index}`);
  return {
    environmentId: id,
    label: `Workstation ${index}`,
    linkedAt: "2026-11-20T12:00:00.000Z",
    endpoint: {
      httpBaseUrl: `https://env-${index}.example.test`,
      wsBaseUrl: `wss://env-${index}.example.test`,
      providerKind: "libp2p_tunnel",
    },
  };
}

function setup(options?: {
  readonly user?: OidcUser | null;
  readonly environments?: ReadonlyArray<RelayClientEnvironmentRecord>;
  readonly devices?: ReadonlyArray<RelayClientDeviceRecord>;
}) {
  state.isSignedIn = true;
  state.user =
    options && "user" in options
      ? (options.user ?? null)
      : {
          id: "user-1",
          name: "reonokiy",
          email: "reonokiy@example.com",
          picture: null,
        };
  state.signOut = vi.fn(async () => {});
  state.environments = options?.environments ?? [];
  state.devices = options?.devices ?? [];
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function AccountDialogHarness({
  defaultPage,
}: {
  readonly defaultPage?: CoveConnectAccountPageUrl;
}) {
  const accountPage = useCoveConnectAccountPage();
  return (
    <>
      <button type="button" onClick={() => accountPage.open?.(defaultPage)}>
        Open account
      </button>
      {accountPage.portals}
    </>
  );
}

it("renders header identity without overlap, puts Cove Connect first, and aligns Refresh with the divider", async () => {
  setup();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1024, 768);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await using screen = await render(<AccountDialogHarness />);

  await screen.getByRole("button", { name: "Open account" }).click();
  const dialogLocator = page.getByRole("dialog");
  await expect.element(dialogLocator).toBeVisible();

  const dialog = dialogLocator.element();
  await expect
    .element(dialogLocator.getByRole("heading", { name: "reonokiy" }))
    .toBeInTheDocument();
  await expect.element(dialogLocator.getByText("reonokiy@example.com")).toBeVisible();

  const closeLocator = dialogLocator.getByRole("button", { name: "Close" });
  const signOutLocator = dialogLocator.getByRole("button", { name: "Sign out" });
  const visibleTitleElement = dialog.firstElementChild?.querySelector<HTMLElement>("p.truncate");
  expect(visibleTitleElement?.textContent).toBe("reonokiy");
  await expect.element(closeLocator).toBeVisible();
  await expect.element(signOutLocator).toBeVisible();

  const closeRect = closeLocator.element().getBoundingClientRect();
  const signOutRect = signOutLocator.element().getBoundingClientRect();
  const titleRect = visibleTitleElement!.getBoundingClientRect();
  expect(rectsOverlap(closeRect, signOutRect)).toBe(false);
  expect(rectsOverlap(closeRect, titleRect)).toBe(false);

  const nav = dialogLocator.getByRole("navigation", { name: "Account" }).element();
  const navButtons = Array.from(nav.querySelectorAll("button"));
  expect(navButtons.map((button) => button.textContent?.trim())).toEqual([
    "Cove Connect",
    "Mobile clients",
  ]);
  expect(navButtons[0]?.getAttribute("aria-current")).toBe("page");
  expect(navButtons[1]?.getAttribute("aria-current")).toBeNull();

  const refreshRect = dialogLocator
    .getByRole("button", { name: "Refresh" })
    .element()
    .getBoundingClientRect();
  const divider = dialog.querySelector<HTMLElement>(
    '[data-slot="scroll-area-viewport"] header + div > .border-t',
  );
  expect(divider).not.toBeNull();
  const dividerRect = divider!.getBoundingClientRect();
  expect(Math.abs(refreshRect.right - dividerRect.right)).toBeLessThanOrEqual(2);

  await dialogLocator.getByRole("button", { name: "Mobile clients" }).click();
  expect(navButtons[1]?.getAttribute("aria-current")).toBe("page");
  expect(navButtons[0]?.getAttribute("aria-current")).toBeNull();
  await expect.element(dialogLocator.getByText("No mobile clients")).toBeVisible();
});

it("closes the dialog cleanly when signing out", async () => {
  setup({
    user: {
      id: "user-1",
      name: "reonokiy",
      email: null,
      picture: null,
    },
  });
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1024, 768);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await using screen = await render(<AccountDialogHarness />);

  await screen.getByRole("button", { name: "Open account" }).click();
  const dialogLocator = page.getByRole("dialog");
  await expect.element(dialogLocator).toBeVisible();

  await dialogLocator.getByRole("button", { name: "Sign out" }).click();
  expect(state.signOut).toHaveBeenCalledOnce();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("scrolls long environment lists within the desktop viewport", async () => {
  setup({
    environments: Array.from({ length: 15 }, (_, index) => makeEnvironment(index + 1)),
  });
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1024, 768);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await using screen = await render(<AccountDialogHarness />);

  await screen.getByRole("button", { name: "Open account" }).click();
  const dialogLocator = page.getByRole("dialog");
  await expect.element(dialogLocator).toBeVisible();

  const dialogRect = dialogLocator.element().getBoundingClientRect();
  expect(dialogRect.top).toBeGreaterThanOrEqual(0);
  expect(dialogRect.bottom).toBeLessThanOrEqual(768);

  const scrollViewport = dialogLocator
    .element()
    .querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
  expect(scrollViewport).not.toBeNull();
  await vi.waitFor(() => {
    expect(scrollViewport!.scrollHeight).toBeGreaterThan(scrollViewport!.clientHeight);
  });
});

it("keeps content uncollapsed and header controls separated on mobile", async () => {
  setup();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(390, 844);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await using screen = await render(<AccountDialogHarness />);

  await screen.getByRole("button", { name: "Open account" }).click();
  const dialogLocator = page.getByRole("dialog");
  await expect.element(dialogLocator).toBeVisible();

  const closeRect = dialogLocator
    .getByRole("button", { name: "Close" })
    .element()
    .getBoundingClientRect();
  const signOutRect = dialogLocator
    .getByRole("button", { name: "Sign out" })
    .element()
    .getBoundingClientRect();
  const visibleTitleElement = dialogLocator
    .element()
    .firstElementChild?.querySelector<HTMLElement>("p.truncate");
  expect(visibleTitleElement?.textContent).toBe("reonokiy");
  const titleRect = visibleTitleElement!.getBoundingClientRect();

  expect(rectsOverlap(closeRect, signOutRect)).toBe(false);
  expect(rectsOverlap(closeRect, titleRect)).toBe(false);
  expect(rectsOverlap(titleRect, signOutRect)).toBe(false);

  const scrollViewport = dialogLocator
    .element()
    .querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
  expect(scrollViewport).not.toBeNull();
  expect(scrollViewport!.getBoundingClientRect().height).toBeGreaterThan(150);
  await expect.element(dialogLocator.getByText("No Cove Connect environments")).toBeVisible();
});
