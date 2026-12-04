import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../test/render";
import { environmentTunnels } from "./environmentTunnel";
import { PeerVerificationDialog } from "./PeerVerificationDialog";
import { requestPeerVerification, resetPeerVerificationForTests } from "./peerVerification";

const openWebPeerMock = vi.hoisted(() =>
  vi.fn(async () => ({
    httpBaseUrl: "http://127.0.0.1:41234/",
    wsBaseUrl: "ws://127.0.0.1:41234/ws",
    close: () => {},
    updateAddresses: () => {},
  })),
);

vi.mock("./browserTunnel", () => ({
  openWebPeer: openWebPeerMock,
}));

function setup(storageKeys: readonly string[] = []): Disposable {
  resetPeerVerificationForTests();
  openWebPeerMock.mockClear();
  const stack = new DisposableStack();
  for (const key of storageKeys) {
    const previous = localStorage.getItem(key);
    localStorage.removeItem(key);
    stack.defer(() => {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    });
  }
  if (!navigator.serviceWorker) {
    const descriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, "serviceWorker");
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      get: () => ({}),
    });
    stack.defer(() => {
      if (descriptor) Object.defineProperty(navigator, "serviceWorker", descriptor);
      else delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    });
  }
  stack.defer(resetPeerVerificationForTests);
  return stack;
}

it("renders first-time verification with label, command, peer ID, and keeps initial focus on Cancel", async () => {
  using _setup = setup();
  await using _screen = await render(<PeerVerificationDialog />);

  let firstResult: Promise<boolean> | undefined;
  await act(() => {
    firstResult = requestPeerVerification({
      environmentId: "env-studio",
      peerId: "12D3KooWStudioPeer1111111111111111111111111111111111",
      previousPeerId: null,
      environmentLabel: "Mac Studio",
    });
  });

  await expect.element(page.getByText("Verify environment identity")).toBeVisible();
  await expect.element(page.getByText("Mac Studio")).toBeVisible();
  await expect.element(page.getByText(/cove connect peer-id/)).toBeVisible();
  await expect
    .element(page.getByText("12D3KooWStudioPeer1111111111111111111111111111111111"))
    .toBeVisible();

  await expect.element(page.getByRole("button", { name: "Cancel" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect(firstResult).resolves.toBe(false);
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();

  let secondResult: Promise<boolean> | undefined;
  await act(() => {
    secondResult = requestPeerVerification({
      environmentId: "env-studio",
      peerId: "12D3KooWStudioPeer1111111111111111111111111111111111",
      previousPeerId: null,
      environmentLabel: "Mac Studio",
    });
  });

  await page.getByRole("button", { name: "Confirm and connect" }).click();
  await expect(secondResult).resolves.toBe(true);
});

it("queues multiple peer verifications and transitions cleanly after close", async () => {
  using _setup = setup();
  await using _screen = await render(<PeerVerificationDialog />);

  let first: Promise<boolean> | undefined;
  let second: Promise<boolean> | undefined;
  await act(() => {
    first = requestPeerVerification({
      environmentId: "env-1",
      peerId: "12D3KooWFirstPeer",
      previousPeerId: null,
      environmentLabel: "Mac Mini",
    });
    second = requestPeerVerification({
      environmentId: "env-2",
      peerId: "12D3KooWSecondPeer",
      previousPeerId: null,
      environmentLabel: "Linux Workstation",
    });
  });

  await expect.element(page.getByText("1 more waiting")).toBeVisible();
  await expect.element(page.getByText("Mac Mini")).toBeVisible();

  await page.getByRole("button", { name: "Confirm and connect" }).click();
  await expect(first).resolves.toBe(true);

  await expect.element(page.getByText("Linux Workstation")).toBeVisible();
  await expect.element(page.getByText("12D3KooWSecondPeer")).toBeVisible();
  await expect.element(page.getByText("1 more waiting")).not.toBeInTheDocument();

  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(second).resolves.toBe(false);
});

it("shows mismatch warning and previously verified peer ID when peer identity changed", async () => {
  using _setup = setup();
  await using _screen = await render(<PeerVerificationDialog />);

  let decision: Promise<boolean> | undefined;
  await act(() => {
    decision = requestPeerVerification({
      environmentId: "env-changed",
      peerId: "12D3KooWNewPeer",
      previousPeerId: "12D3KooWPreviousPeer",
      environmentLabel: "Build Box",
    });
  });

  await expect.element(page.getByText("Peer ID changed")).toBeVisible();
  await expect.element(page.getByText("Identity mismatch")).toBeVisible();
  await expect.element(page.getByText("12D3KooWNewPeer")).toBeVisible();
  await expect.element(page.getByText("12D3KooWPreviousPeer")).toBeVisible();

  await page.getByRole("button", { name: "Trust new peer ID" }).click();
  await expect(decision).resolves.toBe(true);
});

it("dismisses the dialog and resolves false when the caller signal aborts", async () => {
  using _setup = setup();
  await using _screen = await render(<PeerVerificationDialog />);

  const controller = new AbortController();
  let decision: Promise<boolean> | undefined;
  await act(() => {
    decision = requestPeerVerification({
      environmentId: "env-abort",
      peerId: "12D3KooWAbortPeer",
      previousPeerId: null,
      signal: controller.signal,
    });
  });

  await expect.element(page.getByRole("alertdialog")).toBeVisible();
  await act(() => {
    controller.abort();
  });

  await expect(decision).resolves.toBe(false);
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
});

it("integrates with environmentTunnels.prepare without calling window.confirm", async () => {
  const storageKey = "cove.peer.env-tunnel-test";
  using _setup = setup([storageKey]);
  await using _screen = await render(<PeerVerificationDialog />);
  using confirmSpy = vi.spyOn(window, "confirm");

  const endpoint = {
    providerKind: "libp2p_tunnel" as const,
    httpBaseUrl: "https://relay.example.test/t/env-tunnel-test/",
    wsBaseUrl: "wss://relay.example.test/t/env-tunnel-test/ws",
    libp2pPeerId: "12D3KooWTunnelPeer",
    libp2pRelayMultiaddrs: ["/dns4/relay.example.test/tcp/443/wss/p2p/12D3KooWRelay"],
  };

  let cancelledAttempt: Promise<unknown> | undefined;
  await act(() => {
    cancelledAttempt = environmentTunnels.prepare("env-tunnel-test", endpoint, {
      cached: false,
      environmentLabel: "Office Mac",
    });
  });

  await expect.element(page.getByText("Office Mac")).toBeVisible();
  const rejectionCheck = expect(cancelledAttempt).rejects.toMatchObject({
    _tag: "ConnectionBlockedError",
    reason: "permission",
    hop: "device",
    failureCause: "peer_unverified",
  });
  await page.getByRole("button", { name: "Cancel" }).click();

  await rejectionCheck;
  expect(localStorage.getItem(storageKey)).toBeNull();
  expect(confirmSpy).not.toHaveBeenCalled();

  let approvedAttempt: Promise<unknown> | undefined;
  await act(() => {
    approvedAttempt = environmentTunnels.prepare("env-tunnel-test", endpoint, {
      cached: false,
      environmentLabel: "Office Mac",
    });
  });

  await expect.element(page.getByText("12D3KooWTunnelPeer")).toBeVisible();
  await page.getByRole("button", { name: "Confirm and connect" }).click();
  await expect(approvedAttempt).resolves.toMatchObject({
    httpBaseUrl: "http://127.0.0.1:41234/",
  });
  expect(localStorage.getItem(storageKey)).toBe("12D3KooWTunnelPeer");
  expect(confirmSpy).not.toHaveBeenCalled();
  environmentTunnels.clear();
});
