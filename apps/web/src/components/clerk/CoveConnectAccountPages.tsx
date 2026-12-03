import { LogOutIcon, ServerIcon, SmartphoneIcon, UserIcon, XIcon } from "lucide-react";
import { msg, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { useCloudAuth } from "../../cloud/oidcAuth";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import { CoveConnectUserProfilePage } from "./CoveConnectUserProfilePage";
import { MobileClientsUserProfilePage } from "./MobileClientsUserProfilePage";

const COVE_CONNECT_ACCOUNT_PAGES = [
  {
    label: "Cove Connect",
    url: "cove-connect",
    icon: <ServerIcon className="size-4" />,
    content: <CoveConnectUserProfilePage />,
  },
  {
    label: msg("Mobile clients"),
    url: "mobile-clients",
    icon: <SmartphoneIcon className="size-4" />,
    content: <MobileClientsUserProfilePage />,
  },
] as const;

export type CoveConnectAccountPageUrl = (typeof COVE_CONNECT_ACCOUNT_PAGES)[number]["url"];

function AccountSignOutButton({
  className,
  disabled,
  label,
  onSignOut,
}: {
  readonly className?: string;
  readonly disabled: boolean;
  readonly label: string;
  readonly onSignOut: () => void;
}) {
  return (
    <Button
      size="sm"
      variant="ghost-destructive"
      disabled={disabled}
      onClick={onSignOut}
      className={cn("w-full justify-start", className)}
    >
      <LogOutIcon aria-hidden="true" />
      <span>{label}</span>
    </Button>
  );
}

/**
 * Opens the account dialog. `portals` stays in the return value so callers that
 * rendered Clerk's custom-page portals keep working unchanged.
 */
export function useCoveConnectAccountPage(): {
  readonly open: ((page?: CoveConnectAccountPageUrl) => void) | null;
  readonly portals: ReactNode;
} {
  const { isSignedIn, signOut, user } = useCloudAuth();
  const gt = useGT();
  const m = useMessages();
  const [page, setPage] = useState<CoveConnectAccountPageUrl | null>(null);
  const [failedPictureUrl, setFailedPictureUrl] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const current = COVE_CONNECT_ACCOUNT_PAGES.find((candidate) => candidate.url === page);

  const trimmedName = user?.name?.trim() || null;
  const trimmedEmail = user?.email?.trim() || null;
  const primaryLabel = trimmedName ?? trimmedEmail ?? m(msg("Account"));
  const secondaryLabel =
    trimmedName && trimmedEmail && trimmedName !== trimmedEmail ? trimmedEmail : null;
  const pictureUrl = user?.picture?.trim() || null;
  const showPicture = pictureUrl !== null && failedPictureUrl !== pictureUrl;

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      setPage(null);
    } catch (error) {
      setSigningOut(false);
      throw error;
    }
    setSigningOut(false);
  };

  const signOutLabel = m(msg("Sign out"));

  return {
    open: isSignedIn ? (next: CoveConnectAccountPageUrl = "cove-connect") => setPage(next) : null,
    portals: (
      <Dialog
        open={Boolean(isSignedIn) && page !== null}
        onOpenChange={(open) => {
          if (!open) setPage(null);
        }}
      >
        <DialogPopup className="max-w-3xl overflow-hidden" showCloseButton={false}>
          <div className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              {showPicture ? (
                <img
                  alt=""
                  src={pictureUrl}
                  referrerPolicy="no-referrer"
                  onError={() => setFailedPictureUrl(pictureUrl)}
                  className="size-8 shrink-0 rounded-full border object-cover"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full border bg-muted/40 text-muted-foreground"
                >
                  <UserIcon className="size-4" />
                </div>
              )}
              <div className="min-w-0">
                <DialogTitle className="sr-only">{primaryLabel}</DialogTitle>
                <p
                  aria-hidden="true"
                  className="truncate text-sm leading-5 font-semibold text-foreground"
                >
                  {primaryLabel}
                </p>
                {secondaryLabel ? (
                  <p className="truncate text-xs leading-4 text-muted-foreground">
                    {secondaryLabel}
                  </p>
                ) : null}
              </div>
            </div>
            <DialogClose
              aria-label={gt("Close", { $context: "button, closes the dialog" })}
              render={<Button className="shrink-0" size="icon-sm" variant="ghost" />}
            >
              <XIcon />
            </DialogClose>
          </div>
          <div className="flex min-h-0 flex-auto flex-col sm:h-[min(28rem,calc(100dvh-8rem))] sm:flex-row">
            <aside className="flex shrink-0 flex-col border-b bg-muted/24 sm:w-48 sm:border-r sm:border-b-0">
              <nav
                aria-label={m(msg("Account"))}
                className="flex flex-row gap-1 overflow-x-auto px-3 py-2 sm:flex-col sm:overflow-visible sm:p-2.5"
              >
                {COVE_CONNECT_ACCOUNT_PAGES.map((candidate) => (
                  <button
                    key={candidate.url}
                    type="button"
                    aria-current={candidate.url === page ? "page" : undefined}
                    onClick={() => setPage(candidate.url)}
                    className={cn(
                      "flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-(--control-radius) px-2.5 py-1.5 text-left text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:w-full [&_svg]:shrink-0",
                      candidate.url === page
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                    )}
                  >
                    {candidate.icon}
                    <span>{m(candidate.label)}</span>
                  </button>
                ))}
              </nav>
              <div className="mt-auto hidden border-t p-2.5 sm:block">
                <AccountSignOutButton
                  disabled={signingOut}
                  label={signOutLabel}
                  onSignOut={() => void handleSignOut()}
                />
              </div>
            </aside>
            <div className="flex min-h-0 min-w-0 flex-auto flex-col sm:flex-1">
              <ScrollArea scrollFade radius="none" className="min-h-0 flex-auto sm:flex-1">
                <div className="p-5 sm:p-6">{current?.content}</div>
              </ScrollArea>
            </div>
          </div>
          <div className="shrink-0 border-t bg-muted/24 px-3 py-2 sm:hidden">
            <AccountSignOutButton
              disabled={signingOut}
              label={signOutLabel}
              onSignOut={() => void handleSignOut()}
            />
          </div>
        </DialogPopup>
      </Dialog>
    ),
  };
}
