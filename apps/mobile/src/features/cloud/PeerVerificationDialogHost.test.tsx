import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const { Children, tryCopyTextWithHapticMock } = vi.hoisted(() => ({
  Children: ({ children }: { readonly children?: ReactNode }) => <>{children}</>,
  tryCopyTextWithHapticMock: vi.fn(async () => true),
}));

vi.mock("react-native", () => ({
  Modal: ({ visible, children }: { readonly visible?: boolean; readonly children?: ReactNode }) =>
    visible ? <div data-testid="peer-verification-modal">{children}</div> : null,
  Platform: { OS: "ios" },
  Pressable: ({
    children,
    accessibilityLabel,
    onPress,
  }: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly onPress?: () => void;
  }) => (
    <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  ScrollView: Children,
  View: Children,
}));

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: Children,
  SafeAreaView: Children,
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { readonly name: string | { readonly ios: string } }) => (
    <span data-symbol={typeof name === "string" ? name : name.ios} />
  ),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { readonly label: string; readonly onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));

vi.mock("../../lib/copyTextWithHaptic", () => ({
  tryCopyTextWithHaptic: tryCopyTextWithHapticMock,
}));

import { PeerVerificationDialogHost } from "./PeerVerificationDialogHost";
import { requestPeerVerification, resetPeerVerificationForTests } from "./peerVerification";

const roots: Root[] = [];

function mountHost() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetPeerVerificationForTests();
  tryCopyTextWithHapticMock.mockClear();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(<PeerVerificationDialogHost />));
  return { root, container };
}

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) =>
      candidate.textContent === label || candidate.getAttribute("aria-label") === label,
  );
  if (!button) {
    throw new Error(`Expected button with label "${label}"`);
  }
  return button;
}

afterEach(() => {
  resetPeerVerificationForTests();
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
});

it("renders first-time peer verification, copies values, and advances queued prompts", async () => {
  const { container } = mountHost();

  let first!: Promise<boolean>;
  let second!: Promise<boolean>;
  act(() => {
    first = requestPeerVerification({
      environmentId: "env-1",
      peerId: "12D3KooWFirstMobilePeer",
      previousPeerId: null,
      environmentLabel: "Mac Studio",
    });
    second = requestPeerVerification({
      environmentId: "env-2",
      peerId: "12D3KooWSecondMobilePeer",
      previousPeerId: null,
      environmentLabel: "Linux Box",
    });
  });

  expect(container.textContent).toContain("Verify environment identity");
  expect(container.textContent).toContain("Mac Studio");
  expect(container.textContent).toContain("cove connect peer-id");
  expect(container.textContent).toContain("12D3KooWFirstMobilePeer");
  expect(container.textContent).toContain("1 more waiting");

  await act(async () => {
    findButton(container, "Copy peer ID").click();
  });
  expect(tryCopyTextWithHapticMock).toHaveBeenCalledWith("12D3KooWFirstMobilePeer", {
    target: "peer ID",
  });

  act(() => {
    findButton(container, "Confirm and connect").click();
  });
  await expect(first).resolves.toBe(true);

  expect(container.textContent).toContain("Linux Box");
  expect(container.textContent).toContain("12D3KooWSecondMobilePeer");
  expect(container.textContent).not.toContain("1 more waiting");

  act(() => {
    findButton(container, "Cancel").click();
  });
  await expect(second).resolves.toBe(false);
  expect(container.querySelector('[data-testid="peer-verification-modal"]')).toBeNull();
});

it("renders mismatch warning and previous peer ID when peer identity changed", async () => {
  const { container } = mountHost();

  let decision!: Promise<boolean>;
  act(() => {
    decision = requestPeerVerification({
      environmentId: "env-changed",
      peerId: "12D3KooWNewMobilePeer",
      previousPeerId: "12D3KooWOldMobilePeer",
      environmentLabel: "MacBook Pro",
    });
  });

  expect(container.textContent).toContain("Peer ID changed");
  expect(container.textContent).toContain("Identity mismatch");
  expect(container.textContent).toContain("12D3KooWNewMobilePeer");
  expect(container.textContent).toContain("12D3KooWOldMobilePeer");

  act(() => {
    findButton(container, "Trust new peer ID").click();
  });
  await expect(decision).resolves.toBe(true);
});

it("dismisses when the caller AbortSignal aborts", async () => {
  const { container } = mountHost();
  const controller = new AbortController();

  let decision!: Promise<boolean>;
  act(() => {
    decision = requestPeerVerification({
      environmentId: "env-abort",
      peerId: "12D3KooWAbortMobilePeer",
      previousPeerId: null,
      signal: controller.signal,
    });
  });

  expect(container.querySelector('[data-testid="peer-verification-modal"]')).not.toBeNull();

  act(() => {
    controller.abort();
  });
  await expect(decision).resolves.toBe(false);
  expect(container.querySelector('[data-testid="peer-verification-modal"]')).toBeNull();
});
