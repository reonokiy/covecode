import { msg } from "gt-react";
import { createEnvironmentTunnels } from "@t3tools/client-runtime/relay";
import { m } from "../i18n/messages";
import { assertBrowserTunnelAvailable } from "./browserTunnelAvailability";

const VERIFIED_PEER_PREFIX = "cove.peer.";

export interface VerifiedPeerPin {
  readonly environmentId: string;
  readonly peerId: string;
}

export function listVerifiedPeers(): ReadonlyArray<VerifiedPeerPin> {
  try {
    const pins: VerifiedPeerPin[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key || !key.startsWith(VERIFIED_PEER_PREFIX)) continue;
      const peerId = localStorage.getItem(key);
      const environmentId = key.slice(VERIFIED_PEER_PREFIX.length);
      if (environmentId && peerId) {
        pins.push({ environmentId, peerId });
      }
    }
    return pins.toSorted((left, right) => left.environmentId.localeCompare(right.environmentId));
  } catch {
    return [];
  }
}

export function clearVerifiedPeer(environmentId: string): void {
  try {
    localStorage.removeItem(VERIFIED_PEER_PREFIX + environmentId);
  } catch {
    // Private browsing or sandboxed contexts can disable localStorage.
  }
}

export const environmentTunnels = createEnvironmentTunnels({
  async verifyPeer(environmentId, peerId) {
    assertBrowserTunnelAvailable(!!navigator.serviceWorker);
    const key = VERIFIED_PEER_PREFIX + environmentId;
    if (localStorage.getItem(key) === peerId) return;
    if (
      !window.confirm(
        m(
          msg("Run cove connect peer-id on your computer. Confirm only if it shows {peerId}.", {
            peerId,
          }),
        ),
      )
    )
      throw new Error("Environment identity was not verified");
    localStorage.setItem(key, peerId);
  },
  async open(input) {
    assertBrowserTunnelAvailable(!!navigator.serviceWorker);
    const { openWebPeer } = await import("./browserTunnel");
    if (window.desktopBridge) {
      const { openDesktopPeer } = await import("./desktopPeer");
      return openWebPeer(input, openDesktopPeer);
    }
    return openWebPeer(input);
  },
});
