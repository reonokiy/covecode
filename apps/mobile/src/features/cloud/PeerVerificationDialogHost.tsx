import { PEER_ID_COMMAND, type PeerVerificationRequest } from "@t3tools/client-runtime/relay";
import { part, plural, T, useGT, Var } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import {
  readPeerVerificationState,
  respondToPeerVerification,
  subscribePeerVerification,
} from "./peerVerification";

export function PeerVerificationDialogHost() {
  const state = useSyncExternalStore(
    subscribePeerVerification,
    readPeerVerificationState,
    readPeerVerificationState,
  );
  if (!state.open || state.request === null) return null;

  return (
    <PeerVerificationModal
      key={state.request.id}
      request={state.request}
      queuedCount={state.queuedCount}
    />
  );
}

function PeerVerificationModal({
  request,
  queuedCount,
}: {
  readonly request: PeerVerificationRequest;
  readonly queuedCount: number;
}) {
  const gt = useGT();
  const [copiedCommand, setCopiedCommand] = useState(false);
  const [copiedPeerId, setCopiedPeerId] = useState(false);
  const mountedRef = useRef(true);
  const commandCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const peerCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears copy confirmation timers on unmount
  useEffect(() => {
    return () => {
      mountedRef.current = false;
      if (commandCopyTimerRef.current) clearTimeout(commandCopyTimerRef.current);
      if (peerCopyTimerRef.current) clearTimeout(peerCopyTimerRef.current);
    };
  }, []);

  const isChanged = request.previousPeerId !== null;
  const onCancel = () => respondToPeerVerification(request.id, false);
  const onConfirm = () => respondToPeerVerification(request.id, true);

  const copyCommand = () => {
    void tryCopyTextWithHaptic(PEER_ID_COMMAND, { target: "peer ID command" }).then((ok) => {
      if (!ok || !mountedRef.current) return;
      setCopiedCommand(true);
      if (commandCopyTimerRef.current) clearTimeout(commandCopyTimerRef.current);
      commandCopyTimerRef.current = setTimeout(() => {
        if (!mountedRef.current) return;
        setCopiedCommand(false);
        commandCopyTimerRef.current = null;
      }, 1_500);
    });
  };

  const copyPeerId = () => {
    void tryCopyTextWithHaptic(request.peerId, { target: "peer ID" }).then((ok) => {
      if (!ok || !mountedRef.current) return;
      setCopiedPeerId(true);
      if (peerCopyTimerRef.current) clearTimeout(peerCopyTimerRef.current);
      peerCopyTimerRef.current = setTimeout(() => {
        if (!mountedRef.current) return;
        setCopiedPeerId(false);
        peerCopyTimerRef.current = null;
      }, 1_500);
    });
  };

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <SafeAreaProvider>
        <SafeAreaView className="flex-1 items-center justify-center p-5">
          <Pressable
            className="absolute inset-0 bg-backdrop"
            accessibilityLabel={gt`Cancel peer verification`}
            onPress={onCancel}
          />
          <View
            accessibilityViewIsModal
            className="w-full max-w-[440px] overflow-hidden border border-border bg-sheet-solid"
            style={{
              borderRadius:
                Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios,
              maxHeight: "88%",
            }}
          >
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              contentContainerClassName="gap-4 p-5"
            >
              <View className="flex-row items-center gap-3">
                <View
                  className={`size-10 items-center justify-center rounded-full ${
                    isChanged ? "bg-warning" : "bg-subtle"
                  }`}
                >
                  <SymbolView
                    name={
                      isChanged
                        ? "exclamationmark.triangle"
                        : { ios: "lock.shield", android: "lock" }
                    }
                    size={20}
                    tintColorClassName={isChanged ? "accent-warning-foreground" : "accent-icon"}
                    type="monochrome"
                  />
                </View>
                <View className="min-w-0 flex-1 gap-1">
                  <View className="flex-row flex-wrap items-center justify-between gap-2">
                    <AppText
                      textRole="title"
                      className="min-w-0 shrink font-t3-bold text-foreground"
                    >
                      {isChanged ? gt`Peer ID changed` : gt`Verify environment identity`}
                    </AppText>
                    {queuedCount > 0 ? (
                      <View className="rounded-full bg-subtle px-2.5 py-1">
                        <AppText
                          textRole="caption"
                          className="font-t3-medium text-foreground-muted"
                        >
                          {gt`${plural(
                            { count: queuedCount },
                            {
                              one: part`${{ count: queuedCount }} more waiting`,
                              other: part`${{ count: queuedCount }} more waiting`,
                            },
                          )}`}
                        </AppText>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>

              <AppText textRole="footnote" className="leading-relaxed text-foreground-muted">
                {isChanged ? (
                  request.environmentLabel ? (
                    <T>
                      The peer ID for{" "}
                      <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                        <Var>{request.environmentLabel}</Var>
                      </AppText>{" "}
                      does not match the one you previously verified.
                    </T>
                  ) : (
                    <T>
                      This environment&apos;s peer ID does not match the one you previously
                      verified.
                    </T>
                  )
                ) : request.environmentLabel ? (
                  <T>
                    Before connecting to{" "}
                    <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                      <Var>{request.environmentLabel}</Var>
                    </AppText>{" "}
                    over Cove Connect, verify its peer ID on that computer.
                  </T>
                ) : (
                  <T>
                    Before connecting over Cove Connect, verify this environment&apos;s peer ID on
                    that computer.
                  </T>
                )}
              </AppText>

              {isChanged ? (
                <View className="gap-1 rounded-2xl border border-warning-border bg-warning p-3.5">
                  <AppText textRole="footnote" className="font-t3-semibold text-warning-foreground">
                    <T>Identity mismatch</T>
                  </AppText>
                  <AppText textRole="label" className="leading-relaxed text-warning-foreground">
                    <T>
                      Confirm only if you reinstalled or reset Cove Code on this computer.
                      Otherwise, cancel and check the host.
                    </T>
                  </AppText>
                </View>
              ) : null}

              <View className="gap-1.5">
                <AppText textRole="label" className="font-t3-medium text-foreground-muted">
                  <T>Run on that computer</T>
                </AppText>
                <View className="flex-row items-center gap-2 rounded-2xl border border-border bg-grouped-card px-3.5 py-2.5">
                  <View className="min-w-0 flex-1 flex-row items-center gap-2">
                    <AppText className="font-mono text-sm text-foreground-muted">$</AppText>
                    <AppText
                      selectable
                      className="min-w-0 flex-1 font-mono text-sm text-foreground"
                    >
                      {PEER_ID_COMMAND}
                    </AppText>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={copiedCommand ? gt`Copied command` : gt`Copy command`}
                    onPress={copyCommand}
                    className="size-11 items-center justify-center rounded-xl active:opacity-60"
                  >
                    <SymbolView
                      name={copiedCommand ? "checkmark" : "doc.on.doc"}
                      size={16}
                      tintColorClassName={
                        copiedCommand ? "accent-primary-text" : "accent-icon-muted"
                      }
                      type="monochrome"
                    />
                  </Pressable>
                </View>
              </View>

              <View className="gap-1.5">
                <AppText textRole="label" className="font-t3-medium text-foreground-muted">
                  {isChanged ? gt`New peer ID` : gt`Confirm only if it matches this peer ID`}
                </AppText>
                <View className="flex-row items-start gap-2 rounded-2xl border border-border bg-grouped-card px-3.5 py-3">
                  <AppText
                    selectable
                    className="min-w-0 flex-1 font-mono text-xs leading-relaxed text-foreground"
                  >
                    {request.peerId}
                  </AppText>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={copiedPeerId ? gt`Copied peer ID` : gt`Copy peer ID`}
                    onPress={copyPeerId}
                    className="size-11 items-center justify-center rounded-xl active:opacity-60"
                  >
                    <SymbolView
                      name={copiedPeerId ? "checkmark" : "doc.on.doc"}
                      size={16}
                      tintColorClassName={
                        copiedPeerId ? "accent-primary-text" : "accent-icon-muted"
                      }
                      type="monochrome"
                    />
                  </Pressable>
                </View>
              </View>

              {request.previousPeerId !== null ? (
                <View className="gap-1.5">
                  <AppText textRole="label" className="font-t3-medium text-foreground-muted">
                    <T>Previously verified peer ID</T>
                  </AppText>
                  <View className="rounded-2xl border border-border-subtle bg-subtle px-3.5 py-2.5">
                    <AppText
                      selectable
                      className="font-mono text-xs leading-relaxed text-foreground-muted"
                    >
                      {request.previousPeerId}
                    </AppText>
                  </View>
                </View>
              ) : null}
            </ScrollView>

            <View className="gap-2.5 border-t border-border-subtle px-5 py-4">
              <Button
                label={isChanged ? gt`Trust new peer ID` : gt`Confirm and connect`}
                tone="primary"
                fullWidth
                onPress={onConfirm}
              />
              <Button label={gt`Cancel`} tone="secondary" fullWidth onPress={onCancel} />
            </View>
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
