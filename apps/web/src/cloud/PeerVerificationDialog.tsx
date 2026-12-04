import { PEER_ID_COMMAND, type PeerVerificationRequest } from "@t3tools/client-runtime/relay";
import { msg, T, useGT, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CheckIcon,
  CopyIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useRef, useSyncExternalStore } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { CommandBlock } from "../components/CommandBlock";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  completePeerVerificationClose,
  readPeerVerificationState,
  respondToPeerVerification,
  subscribePeerVerification,
} from "./peerVerification";

export function PeerVerificationDialog() {
  const gt = useGT();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const state = useSyncExternalStore(
    subscribePeerVerification,
    readPeerVerificationState,
    readPeerVerificationState,
  );
  const request = state.request;
  const isChanged = request !== null && request.previousPeerId !== null;

  return (
    <AlertDialog
      open={state.open}
      onOpenChange={(open) => {
        if (!open && request !== null) {
          respondToPeerVerification(request.id, false);
        }
      }}
      onOpenChangeComplete={(open) => {
        if (!open) completePeerVerificationClose();
      }}
    >
      <AlertDialogPopup className="max-w-lg" initialFocus={cancelRef}>
        <AlertDialogHeader>
          <div className="flex items-center justify-between gap-2 text-left">
            <div className="flex min-w-0 items-center gap-2">
              {isChanged ? (
                <ShieldAlertIcon className="size-5 shrink-0 text-warning-foreground" />
              ) : (
                <ShieldCheckIcon className="size-5 shrink-0 text-muted-foreground" />
              )}
              <AlertDialogTitle>
                {isChanged ? <T>Peer ID changed</T> : <T>Verify environment identity</T>}
              </AlertDialogTitle>
            </div>
            {state.queuedCount > 0 ? (
              <Badge variant="secondary" size="sm">
                {gt("{count, plural, one {{count} more waiting} other {{count} more waiting}}", {
                  count: state.queuedCount,
                })}
              </Badge>
            ) : null}
          </div>

          <AlertDialogDescription className="text-left">
            {isChanged ? (
              request?.environmentLabel ? (
                <T>
                  The peer ID for{" "}
                  <strong className="font-medium text-foreground">
                    <Var>{request.environmentLabel}</Var>
                  </strong>{" "}
                  does not match the one you previously verified.
                </T>
              ) : (
                <T>
                  This environment&apos;s peer ID does not match the one you previously verified.
                </T>
              )
            ) : request?.environmentLabel ? (
              <T>
                Before connecting to{" "}
                <strong className="font-medium text-foreground">
                  <Var>{request.environmentLabel}</Var>
                </strong>{" "}
                over Cove Connect, verify its peer ID on that computer.
              </T>
            ) : (
              <T>
                Before connecting over Cove Connect, verify this environment&apos;s peer ID on that
                computer.
              </T>
            )}
          </AlertDialogDescription>

          {request ? <PeerVerificationBody key={request.id} request={request} /> : null}
        </AlertDialogHeader>

        {/* Keyed by request ID so a click started on an earlier prompt cannot answer the next. */}
        <AlertDialogFooter key={request?.id}>
          <AlertDialogClose ref={cancelRef} render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            onClick={() => {
              if (request !== null) respondToPeerVerification(request.id, true);
            }}
          >
            {isChanged ? <T>Trust new peer ID</T> : <T>Confirm and connect</T>}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function PeerVerificationBody({ request }: { readonly request: PeerVerificationRequest }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1_500,
    target: {
      target: "peer ID",
      unavailableMessage: msg("Clipboard API is unavailable while copying peer ID."),
      failureMessage: msg("Failed to copy peer ID to the clipboard."),
    },
  });
  const isChanged = request.previousPeerId !== null;

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pt-2 text-left">
      {isChanged ? (
        <Alert variant="warning" controlAlignment="first-line">
          <AlertTriangleIcon />
          <AlertTitle>
            <T>Identity mismatch</T>
          </AlertTitle>
          <AlertDescription>
            <T>
              Confirm only if you reinstalled or reset Cove Code on this computer. Otherwise, cancel
              and check the host.
            </T>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          <T>Run on that computer</T>
        </span>
        <CommandBlock command={PEER_ID_COMMAND} />
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {isChanged ? <T>New peer ID</T> : <T>Confirm only if it matches this peer ID</T>}
        </span>
        <div className="flex items-start justify-between gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2.5">
          <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed text-foreground select-all">
            {request.peerId}
          </code>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={isCopied ? gt("Copied peer ID") : gt("Copy peer ID")}
            onClick={() => copyToClipboard(request.peerId, undefined)}
          >
            {isCopied ? (
              <CheckIcon className="size-3.5 text-success" />
            ) : (
              <CopyIcon className="size-3.5" />
            )}
          </Button>
        </div>
      </div>

      {request.previousPeerId !== null ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">
            <T>Previously verified peer ID</T>
          </span>
          <code className="block break-all rounded-md border border-border/60 bg-muted/30 px-3 py-2 font-mono text-xs text-muted-foreground select-all">
            {request.previousPeerId}
          </code>
        </div>
      ) : null}
    </div>
  );
}
