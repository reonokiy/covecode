import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { LogInIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { useCloudAuth } from "../../cloud/oidcAuth";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { useCloudAuthPrompt } from "../../cloud/useCloudAuthPrompt";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings, useClientSettingsHydrationStatus } from "../../hooks/useSettings";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { Button, InlineButton } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

const SKIPPED_STORAGE_KEY = "t3code:desktop-welcome-sign-in-skipped:v1";

/**
 * The first step of desktop setup: an optional Cove Connect sign-in before agent setup. It shows
 * only while a fresh desktop install is signed out of a configured, allowed Connect. In every
 * other case, and after Skip or a sign-in, it renders `children` (agent setup).
 */
export function DesktopSignInStep({
  enabled,
  children,
}: {
  // False for routes that ask for a specific part of setup, such as importing projects.
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  const hydrated = useClientSettingsHydrationStatus() === "ready";
  const onboardingDone = useClientSettings((settings) => settings.onboardingCompletedAt) !== null;
  const connectDenied = managedCapabilityDenial(usePrimaryManagedPolicy(), "connect") !== undefined;
  const [skipped, setSkipped] = useLocalStorage(SKIPPED_STORAGE_KEY, false, Schema.Boolean);
  // Skip works even when storage refuses the write; storing it only spares the next launch.
  const [skippedNow, setSkippedNow] = useState(false);
  if (
    !enabled ||
    !isElectron ||
    !hasCloudPublicConfig() ||
    !hydrated ||
    onboardingDone ||
    connectDenied ||
    skipped ||
    skippedNow
  ) {
    return children;
  }
  return (
    <SignedOutGate
      onSkip={() => {
        setSkippedNow(true);
        setSkipped(true);
      }}
    >
      {children}
    </SignedOutGate>
  );
}

function SignedOutGate({
  onSkip,
  children,
}: {
  readonly onSkip: () => void;
  readonly children: ReactNode;
}) {
  const { isLoaded, isSignedIn, loadFailed } = useCloudAuth();
  // A failed auth load leaves nothing to sign in with; local setup goes on.
  if (loadFailed || (isLoaded && isSignedIn)) return children;
  return <SignInPage isLoaded={isLoaded} onSkip={onSkip} />;
}

function SignInPage({
  isLoaded,
  onSkip,
}: {
  readonly isLoaded: boolean;
  readonly onSkip: () => void;
}) {
  const { openAuthPrompt } = useCloudAuthPrompt();
  const gt = useGT();
  const attemptRef = useRef(0);
  const [busy, setBusy] = useState(false);

  const handleSignIn = async () => {
    const current = ++attemptRef.current;
    const isCurrent = () => current === attemptRef.current;
    setBusy(true);
    try {
      await openAuthPrompt();
    } catch {
      if (isCurrent()) {
        toastManager.add({
          type: "error",
          title: gt`Could not sign in`,
          description: gt`Try again, or skip for now.`,
        });
      }
    }
    if (isCurrent()) setBusy(false);
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Welcome`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {/* The desktop window only moves where CSS opts in, so keep a titlebar strip. */}
        <WorkspacePageHeader electron />
        {/* Short windows tighten spacing so Skip stays in view at the minimum window size. */}
        <div className="flex min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-5 pt-3 pb-10 [@media(max-height:30rem)]:pt-1 [@media(max-height:30rem)]:pb-3">
          <div className="m-auto w-full max-w-98">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">
              <T>Welcome to Cove Code</T>
            </h1>
            <p className="mt-2.5 text-sm text-muted-foreground [@media(max-height:30rem)]:mt-1.5">
              <T>Sign in to Cove Connect for the best experience</T>
            </p>
            <div
              className="mt-6 grid gap-2 [@media(max-height:30rem)]:mt-3 [@media(max-height:30rem)]:gap-1.5"
              aria-busy={!isLoaded || busy}
            >
              <Button
                variant="outline"
                size="lg"
                disabled={!isLoaded || busy}
                onClick={() => void handleSignIn()}
              >
                <LogInIcon aria-hidden className="mr-1" />
                <span className="flex-1 text-start">{gt`Sign in to Cove Connect`}</span>
              </Button>
            </div>
            <div className="mt-2 flex justify-center text-sm [@media(max-height:30rem)]:mt-0.5">
              <InlineButton
                tone="muted"
                onClick={() => {
                  attemptRef.current += 1;
                  onSkip();
                }}
              >
                {/* Always underlined; the span also gives Skip its 44px target. */}
                <span className="flex min-h-11 items-center px-3 underline decoration-current/50 underline-offset-2 [@media(max-height:30rem)]:min-h-9">
                  {gt`Skip for now`}
                </span>
              </InlineButton>
            </div>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
