import {
  createPeerVerificationQueue,
  type PeerVerificationRequestInput,
  type PeerVerificationState,
} from "@t3tools/client-runtime/relay";

const peerVerificationQueue = createPeerVerificationQueue({
  deferNextUntilCloseComplete: true,
});

export function readPeerVerificationState(): PeerVerificationState {
  return peerVerificationQueue.getState();
}

export function subscribePeerVerification(listener: () => void): () => void {
  return peerVerificationQueue.subscribe(listener);
}

export function requestPeerVerification(input: PeerVerificationRequestInput): Promise<boolean> {
  return peerVerificationQueue.request(input);
}

export function respondToPeerVerification(requestId: number, confirmed: boolean): void {
  peerVerificationQueue.respond(requestId, confirmed);
}

export function completePeerVerificationClose(): void {
  peerVerificationQueue.completeClose();
}

export function resetPeerVerificationForTests(): void {
  peerVerificationQueue.reset();
}
