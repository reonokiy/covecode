import { Atom } from "effect/reactivity";
import { appAtomRegistry } from "../rpc/atomRegistry";

export interface ControlPlaneDialogPrompt {
  readonly open: boolean;
  readonly initialAddress?: string;
  readonly error?: boolean;
  readonly requestId: number;
}

export const controlPlaneDialogState = Atom.make<ControlPlaneDialogPrompt>({
  open: false,
  requestId: 0,
});

export function openControlPlaneDialog(options?: {
  readonly initialAddress?: string;
  readonly error?: boolean;
}) {
  const current = appAtomRegistry.get(controlPlaneDialogState);
  appAtomRegistry.set(controlPlaneDialogState, {
    open: true,
    ...(options?.initialAddress !== undefined ? { initialAddress: options.initialAddress } : {}),
    ...(options?.error !== undefined ? { error: options.error } : {}),
    requestId: current.requestId + 1,
  });
}

export function closeControlPlaneDialog() {
  const current = appAtomRegistry.get(controlPlaneDialogState);
  appAtomRegistry.set(controlPlaneDialogState, {
    open: false,
    requestId: current.requestId,
  });
}
