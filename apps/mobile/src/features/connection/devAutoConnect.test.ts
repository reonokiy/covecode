import * as NodeModule from "node:module";
import type { NavigationState, PartialState } from "@react-navigation/native";
import { expect, it, vi } from "vite-plus/test";

const requireFromNative = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
const requireFromCore = NodeModule.createRequire(
  requireFromNative.resolve("@react-navigation/core/package.json"),
);
const { getActionFromState, getStateFromPath } = requireFromNative("@react-navigation/core") as {
  readonly getActionFromState: typeof import("@react-navigation/native").getActionFromState;
  readonly getStateFromPath: typeof import("@react-navigation/native").getStateFromPath;
};
const { StackRouter } = requireFromCore("@react-navigation/routers") as {
  readonly StackRouter: typeof import("@react-navigation/native").StackRouter;
};

const harness = vi.hoisted(() => ({
  pair: vi.fn(),
  goBack: vi.fn(),
  dispatch: vi.fn(),
  columns: false,
  // The root stack the form sits on when pairing succeeds.
  rootState: {
    key: "root",
    index: 2,
    routes: [
      { key: "home", name: "Home" },
      { key: "settings", name: "Settings" },
      { key: "new", name: "SettingsEnvironmentNew" },
    ],
  },
  // Navigation that is not ready yet holds callbacks here until the test flushes them.
  deferred: null as Array<() => void> | null,
}));

vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: vi.fn() },
  CommonActions: {
    replaceParams: (params: object) => ({ type: "REPLACE_PARAMS", payload: { params } }),
  },
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  pairEnvironment: harness.pair,
}));
vi.mock("../layout/workspace/workspace-selection-store", () => ({
  workspaceHasColumns: () => harness.columns,
}));
vi.mock("../../lib/rootNavigation", () => ({
  rootNavigationRef: {
    getCurrentRoute: () => harness.rootState.routes[harness.rootState.index],
    getRootState: () => harness.rootState,
    getState: () => harness.rootState,
    getParent: () => undefined,
    canGoBack: () => true,
    goBack: harness.goBack,
    dispatch: harness.dispatch,
  },
  whenRootNavigationReady: (navigate: () => void) => {
    if (harness.deferred) harness.deferred.push(navigate);
    else navigate();
  },
}));

import {
  pairingFormLinkAction,
  startDevAutoConnect,
  withoutPairingTarget,
} from "./devAutoConnect";

const PAIRING_URL = "http://192.168.1.10:3773/pair#token=abc";
const VALID_PEER_ID = "12D3KooW11111111111111111111111111111111111111111111";
const PINNED_PAIRING_URL = `http://192.168.1.10:3773/pair#token=abc&peer=${VALID_PEER_ID}&addr=${encodeURIComponent(`/ip4/192.168.1.10/tcp/4100/p2p/${VALID_PEER_ID}`)}`;

function settingsLink(params: object): PartialState<NavigationState> {
  return {
    routes: [
      { name: "Home" },
      { name: "Settings", state: { routes: [{ name: "SettingsEnvironmentNew", params }] } },
    ],
  };
}

it("only prefills without the flag, and ignores the flag in production builds", () => {
  harness.pair.mockClear();
  vi.stubGlobal("__DEV__", true);
  startDevAutoConnect(settingsLink({ pairingUrl: PAIRING_URL }));
  vi.stubGlobal("__DEV__", false);
  startDevAutoConnect(settingsLink({ pairingUrl: PAIRING_URL, autoConnect: "1" }));
  expect(harness.pair).not.toHaveBeenCalled();
});

it("routes a valid peer-pinned pair app link to the pairing form without auto-connecting", () => {
  harness.pair.mockClear();
  const linking = {
    initialRouteName: "Home",
    screens: {
      Home: "",
      Settings: "settings",
      SettingsEnvironmentNew: "settings/environment-new",
      ConnectionsNew: { path: "connections/new", alias: ["pair"] },
    },
  };
  const router = StackRouter({});
  const options = {
    routeNames: Object.keys(linking.screens),
    routeParamList: {},
    routeGetIdList: {},
  };

  vi.stubGlobal("__DEV__", false);
  const coldStartPath = `pair?pairingUrl=${encodeURIComponent(PINNED_PAIRING_URL)}&autoConnect=1&routeFor=env-1`;
  const coldStartState = startDevAutoConnect(
    withoutPairingTarget(getStateFromPath(coldStartPath, linking), coldStartPath),
  );
  expect(coldStartState?.routes.map((route) => route.name)).toEqual(["Home", "ConnectionsNew"]);
  expect(coldStartState?.routes.at(-1)?.params).toEqual({ pairingUrl: PINNED_PAIRING_URL });
  expect(harness.pair).not.toHaveBeenCalled();

  // Foreground when another screen is active opens ConnectionsNew with the pinned URL.
  const homeOpen = router.getRehydratedState({ index: 0, routes: [{ name: "Home" }] }, options);
  const foregroundAction =
    pairingFormLinkAction(coldStartState!, homeOpen) ??
    getActionFromState(coldStartState!, linking)!;
  const foregroundNext = router.getStateForAction(
    homeOpen,
    { target: homeOpen.key, ...foregroundAction },
    options,
  );
  expect(foregroundNext?.routes.map((route) => route.name)).toEqual(["Home", "ConnectionsNew"]);
  expect(foregroundNext?.routes.at(-1)?.params).toEqual({ pairingUrl: PINNED_PAIRING_URL });

  // Foreground when the pairing form is already open updates it in place.
  const formOpen = router.getRehydratedState(
    { index: 1, routes: [{ name: "Home" }, { name: "ConnectionsNew" }] },
    options,
  );
  const inPlaceAction =
    pairingFormLinkAction(coldStartState!, formOpen) ??
    getActionFromState(coldStartState!, linking)!;
  const inPlaceNext = router.getStateForAction(
    formOpen,
    { target: formOpen.key, ...inPlaceAction },
    options,
  );
  expect(inPlaceNext?.routes.map((route) => route.name)).toEqual(["Home", "ConnectionsNew"]);
  expect(inPlaceNext?.routes.at(-1)).toMatchObject({
    key: formOpen.routes[1]!.key,
    params: { pairingUrl: PINNED_PAIRING_URL },
  });

  // Unpinned or invalid pair links are rejected.
  const unpinnedPath = `pair?pairingUrl=${encodeURIComponent(PAIRING_URL)}`;
  expect(
    withoutPairingTarget(getStateFromPath(unpinnedPath, linking), unpinnedPath),
  ).toBeUndefined();
});
