import { expect, it, vi } from "vite-plus/test";
import { createPeerVerificationQueue, peerIdentityNotVerifiedError } from "./peerVerification.ts";

it("serializes concurrent requests for distinct environments and tracks queuedCount", async () => {
  const queue = createPeerVerificationQueue({ deferNextUntilCloseComplete: true });
  const listener = vi.fn();
  const unsubscribe = queue.subscribe(listener);

  const first = queue.request({
    environmentId: "env-1",
    peerId: "12D3KooWOne",
    previousPeerId: null,
    environmentLabel: "Mac Studio",
  });
  expect(queue.getState()).toMatchObject({
    open: true,
    queuedCount: 0,
    request: {
      environmentId: "env-1",
      peerId: "12D3KooWOne",
      previousPeerId: null,
      environmentLabel: "Mac Studio",
    },
  });

  const second = queue.request({
    environmentId: "env-2",
    peerId: "12D3KooWTwo",
    previousPeerId: "12D3KooWOld",
    environmentLabel: "Linux Box",
  });
  expect(queue.getState()).toMatchObject({
    open: true,
    queuedCount: 1,
    request: { environmentId: "env-1" },
  });

  const firstId = queue.getState().request!.id;
  queue.respond(firstId + 99, true);
  expect(queue.getState().open).toBe(true);

  queue.respond(firstId, true);
  await expect(first).resolves.toBe(true);
  expect(queue.getState()).toMatchObject({
    open: false,
    queuedCount: 1,
    request: { id: firstId, environmentId: "env-1" },
  });

  queue.completeClose();
  expect(queue.getState()).toMatchObject({
    open: true,
    queuedCount: 0,
    request: {
      environmentId: "env-2",
      peerId: "12D3KooWTwo",
      previousPeerId: "12D3KooWOld",
      environmentLabel: "Linux Box",
    },
  });

  queue.respond(queue.getState().request!.id, false);
  await expect(second).resolves.toBe(false);
  queue.completeClose();
  expect(queue.getState()).toEqual({ request: null, open: false, queuedCount: 0 });
  expect(listener).toHaveBeenCalled();
  unsubscribe();
});

it("advances directly without deferNextUntilCloseComplete", async () => {
  const queue = createPeerVerificationQueue({ deferNextUntilCloseComplete: false });
  const unsubscribe = queue.subscribe(() => {});

  const first = queue.request({
    environmentId: "env-1",
    peerId: "12D3KooWOne",
    previousPeerId: null,
  });
  const second = queue.request({
    environmentId: "env-2",
    peerId: "12D3KooWTwo",
    previousPeerId: null,
  });

  const firstId = queue.getState().request!.id;
  queue.respond(firstId, true);
  await expect(first).resolves.toBe(true);
  expect(queue.getState()).toMatchObject({
    open: true,
    queuedCount: 0,
    request: { environmentId: "env-2" },
  });

  queue.respond(queue.getState().request!.id, false);
  await expect(second).resolves.toBe(false);
  expect(queue.getState()).toEqual({ request: null, open: false, queuedCount: 0 });
  unsubscribe();
});

it("deduplicates concurrent requests for the same environment and peer ID, and handles partial abort", async () => {
  const queue = createPeerVerificationQueue();
  const controllerA = new AbortController();
  const controllerB = new AbortController();

  const reqA = queue.request({
    environmentId: "env-1",
    peerId: "12D3KooWSame",
    previousPeerId: null,
    signal: controllerA.signal,
  });
  const firstId = queue.getState().request!.id;

  const reqB = queue.request({
    environmentId: "env-1",
    peerId: "12D3KooWSame",
    previousPeerId: null,
    environmentLabel: "Workstation",
    signal: controllerB.signal,
  });

  expect(queue.getState()).toMatchObject({
    open: true,
    queuedCount: 0,
    request: {
      id: firstId,
      environmentLabel: "Workstation",
    },
  });

  controllerA.abort();
  await expect(reqA).resolves.toBe(false);
  expect(queue.getState().open).toBe(true);

  queue.respond(firstId, true);
  await expect(reqB).resolves.toBe(true);
  expect(queue.getState()).toEqual({ request: null, open: false, queuedCount: 0 });

  controllerB.abort();
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  await expect(
    queue.request({
      environmentId: "env-1",
      peerId: "12D3KooWSame",
      previousPeerId: null,
      signal: alreadyAborted.signal,
    }),
  ).resolves.toBe(false);
  expect(queue.getState()).toEqual({ request: null, open: false, queuedCount: 0 });
});

it("supersedes stale active and queued requests when an environment's peer ID changes", async () => {
  const queue = createPeerVerificationQueue();
  const staleActive = queue.request({
    environmentId: "env-1",
    peerId: "12D3KooWOld",
    previousPeerId: null,
  });
  const staleId = queue.getState().request!.id;

  const replacement = queue.request({
    environmentId: "env-1",
    peerId: "12D3KooWNew",
    previousPeerId: "12D3KooWOld",
  });
  await expect(staleActive).resolves.toBe(false);
  const newId = queue.getState().request!.id;
  expect(newId).not.toBe(staleId);
  expect(queue.getState().request?.peerId).toBe("12D3KooWNew");

  const otherEnv = queue.request({
    environmentId: "env-2",
    peerId: "12D3KooWTwo",
    previousPeerId: null,
  });
  const queuedEnv3Old = queue.request({
    environmentId: "env-3",
    peerId: "12D3KooWThreeOld",
    previousPeerId: null,
  });
  const queuedEnv3New = queue.request({
    environmentId: "env-3",
    peerId: "12D3KooWThreeNew",
    previousPeerId: null,
  });
  await expect(queuedEnv3Old).resolves.toBe(false);
  expect(queue.getState().queuedCount).toBe(2);

  queue.respond(newId, true);
  await expect(replacement).resolves.toBe(true);
  queue.respond(queue.getState().request!.id, true);
  await expect(otherEnv).resolves.toBe(true);
  queue.respond(queue.getState().request!.id, true);
  await expect(queuedEnv3New).resolves.toBe(true);
});

it("cancels pending requests when an environment is cancelled or reset", async () => {
  const queue = createPeerVerificationQueue();
  const env1 = queue.request({
    environmentId: "env-1",
    peerId: "12D3KooWOne",
    previousPeerId: null,
  });
  const env2 = queue.request({
    environmentId: "env-2",
    peerId: "12D3KooWTwo",
    previousPeerId: null,
  });

  queue.cancelEnvironment("env-2");
  await expect(env2).resolves.toBe(false);
  expect(queue.getState()).toMatchObject({
    open: true,
    queuedCount: 0,
    request: { environmentId: "env-1" },
  });

  queue.reset();
  await expect(env1).resolves.toBe(false);
  expect(queue.getState()).toEqual({ request: null, open: false, queuedCount: 0 });
});

it("builds a ConnectionBlockedError with peer_unverified cause", () => {
  const error = peerIdentityNotVerifiedError();
  expect(error).toMatchObject({
    _tag: "ConnectionBlockedError",
    reason: "permission",
    hop: "device",
    failureCause: "peer_unverified",
  });
});
