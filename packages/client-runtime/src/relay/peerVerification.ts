import { msg } from "gt-i18n";

import { ConnectionBlockedError } from "../connection/model.ts";
import { translatableDetail } from "../errors/translatable.ts";

export const PEER_ID_COMMAND = "cove connect peer-id";

export function peerIdentityNotVerifiedError(): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "permission",
    hop: "device",
    failureCause: "peer_unverified",
    ...translatableDetail(msg("Environment identity was not verified.")),
  });
}

export interface PeerVerificationRequest {
  readonly id: number;
  readonly environmentId: string;
  readonly peerId: string;
  /** Non-null when a different peer ID was previously pinned for this environment. */
  readonly previousPeerId: string | null;
  readonly environmentLabel?: string | undefined;
}

export interface PeerVerificationState {
  /** Retained while `open` is false during close animation when `deferNextUntilCloseComplete` is enabled. */
  readonly request: PeerVerificationRequest | null;
  readonly open: boolean;
  /** Number of additional distinct requests queued behind the current one. */
  readonly queuedCount: number;
}

export interface PeerVerificationRequestInput {
  readonly environmentId: string;
  readonly peerId: string;
  readonly previousPeerId: string | null;
  readonly environmentLabel?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

interface PendingCaller {
  readonly resolve: (confirmed: boolean) => void;
  readonly cleanup: () => void;
}

interface PendingEntry {
  request: PeerVerificationRequest;
  readonly callers: Set<PendingCaller>;
}

const IDLE_STATE: PeerVerificationState = {
  request: null,
  open: false,
  queuedCount: 0,
};

export function createPeerVerificationQueue(options?: {
  readonly deferNextUntilCloseComplete?: boolean;
}) {
  const deferNextUntilCloseComplete = options?.deferNextUntilCloseComplete ?? false;
  let nextRequestId = 0;
  let active: PendingEntry | null = null;
  let queue: PendingEntry[] = [];
  let closing = false;
  let state: PeerVerificationState = IDLE_STATE;
  const listeners = new Set<() => void>();

  const publish = (next: PeerVerificationState) => {
    state = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const settleEntry = (entry: PendingEntry, confirmed: boolean) => {
    const callers = [...entry.callers];
    entry.callers.clear();
    for (const caller of callers) {
      caller.cleanup();
      caller.resolve(confirmed);
    }
  };

  const promoteNext = () => {
    const next = queue.shift() ?? null;
    if (!next) {
      active = null;
      publish(IDLE_STATE);
      return;
    }
    active = next;
    publish({
      request: next.request,
      open: true,
      queuedCount: queue.length,
    });
  };

  const finishActive = (entry: PendingEntry, confirmed: boolean) => {
    active = null;
    settleEntry(entry, confirmed);
    if (deferNextUntilCloseComplete && listeners.size > 0) {
      closing = true;
      publish({
        request: entry.request,
        open: false,
        queuedCount: queue.length,
      });
      return;
    }
    promoteNext();
  };

  const attachCaller = (
    entry: PendingEntry,
    resolve: (confirmed: boolean) => void,
    signal?: AbortSignal,
  ) => {
    if (!signal) {
      entry.callers.add({ resolve, cleanup: () => {} });
      return;
    }
    const onAbort = () => {
      if (!entry.callers.delete(caller)) return;
      caller.cleanup();
      caller.resolve(false);
      if (entry.callers.size > 0) return;

      if (entry === active) {
        finishActive(entry, false);
        return;
      }

      const index = queue.indexOf(entry);
      if (index === -1) return;
      queue.splice(index, 1);
      if (active) {
        publish({
          request: active.request,
          open: true,
          queuedCount: queue.length,
        });
      } else if (closing) {
        publish({
          request: state.request,
          open: false,
          queuedCount: queue.length,
        });
      }
    };
    const caller: PendingCaller = {
      resolve,
      cleanup: () => signal.removeEventListener("abort", onAbort),
    };
    entry.callers.add(caller);
    signal.addEventListener("abort", onAbort, { once: true });
  };

  const supersedeQueuedEnvironment = (environmentId: string) => {
    const remaining: PendingEntry[] = [];
    for (const entry of queue) {
      if (entry.request.environmentId === environmentId) {
        settleEntry(entry, false);
      } else {
        remaining.push(entry);
      }
    }
    queue = remaining;
  };

  return {
    getState(): PeerVerificationState {
      return state;
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        if (!listeners.delete(listener) || listeners.size > 0) return;
        if (closing) {
          closing = false;
          promoteNext();
        }
      };
    },

    request(input: PeerVerificationRequestInput): Promise<boolean> {
      if (input.signal?.aborted) {
        return Promise.resolve(false);
      }

      return new Promise<boolean>((resolve) => {
        const existing =
          active?.request.environmentId === input.environmentId &&
          active.request.peerId === input.peerId
            ? active
            : queue.find(
                (entry) =>
                  entry.request.environmentId === input.environmentId &&
                  entry.request.peerId === input.peerId,
              );

        if (existing) {
          if (!existing.request.environmentLabel && input.environmentLabel) {
            existing.request = {
              ...existing.request,
              environmentLabel: input.environmentLabel,
            };
            if (existing === active) {
              publish({
                request: existing.request,
                open: true,
                queuedCount: queue.length,
              });
            }
          }
          attachCaller(existing, resolve, input.signal);
          return;
        }

        const entry: PendingEntry = {
          request: {
            id: ++nextRequestId,
            environmentId: input.environmentId,
            peerId: input.peerId,
            previousPeerId: input.previousPeerId,
            ...(input.environmentLabel ? { environmentLabel: input.environmentLabel } : {}),
          },
          callers: new Set(),
        };
        attachCaller(entry, resolve, input.signal);

        if (active?.request.environmentId === input.environmentId) {
          const superseded = active;
          active = entry;
          closing = false;
          settleEntry(superseded, false);
          supersedeQueuedEnvironment(input.environmentId);
          publish({
            request: entry.request,
            open: true,
            queuedCount: queue.length,
          });
          return;
        }

        supersedeQueuedEnvironment(input.environmentId);

        if (!active && !closing) {
          active = entry;
          publish({
            request: entry.request,
            open: true,
            queuedCount: queue.length,
          });
          return;
        }

        queue.push(entry);
        if (active) {
          publish({
            request: active.request,
            open: true,
            queuedCount: queue.length,
          });
        } else if (closing) {
          publish({
            request: state.request,
            open: false,
            queuedCount: queue.length,
          });
        }
      });
    },

    respond(requestId: number, confirmed: boolean): void {
      if (!active || active.request.id !== requestId) return;
      finishActive(active, confirmed);
    },

    completeClose(): void {
      if (!closing) return;
      closing = false;
      promoteNext();
    },

    cancelEnvironment(environmentId: string): void {
      const hadQueued = queue.some((entry) => entry.request.environmentId === environmentId);
      if (hadQueued) {
        supersedeQueuedEnvironment(environmentId);
      }

      if (active?.request.environmentId === environmentId) {
        finishActive(active, false);
        return;
      }

      if (hadQueued) {
        if (active) {
          publish({
            request: active.request,
            open: true,
            queuedCount: queue.length,
          });
        } else if (closing) {
          publish({
            request: state.request,
            open: false,
            queuedCount: queue.length,
          });
        }
      }
    },

    reset(): void {
      closing = false;
      const currentActive = active;
      const currentQueue = queue;
      active = null;
      queue = [];
      if (currentActive) settleEntry(currentActive, false);
      for (const entry of currentQueue) {
        settleEntry(entry, false);
      }
      publish(IDLE_STATE);
    },
  };
}
