import {
  createEnvironmentTunnels,
  peerIdentityNotVerifiedError,
} from "@t3tools/client-runtime/relay";
import { assertBrowserTunnelAvailable } from "./browserTunnelAvailability";
import { requestPeerVerification } from "./peerVerification";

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
  async verifyPeer(environmentId, peerId, context) {
    assertBrowserTunnelAvailable(!!navigator.serviceWorker);
    const key = VERIFIED_PEER_PREFIX + environmentId;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(key);
    } catch {
      saved = null;
    }
    if (saved === peerId) return;
    const confirmed = await requestPeerVerification({
      environmentId,
      peerId,
      previousPeerId: saved,
      environmentLabel: context?.environmentLabel,
      signal: context?.signal,
    });
    if (!confirmed || context?.signal?.aborted) {
      throw peerIdentityNotVerifiedError();
    }
    try {
      localStorage.setItem(key, peerId);
    } catch {
      // Private browsing or sandboxed contexts can disable localStorage.
    }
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
