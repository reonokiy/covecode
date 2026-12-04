import { useEffect, useState, type ReactNode } from "react";
import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  GlobeIcon,
  MonitorIcon,
  RotateCcwIcon,
  ServerIcon,
  ShieldCheckIcon,
  TerminalIcon,
} from "lucide-react";
import {
  EnvironmentId,
  type EnvironmentConnectReachability,
  type EnvironmentConnectReachabilityCause,
  type ServerP2pDiagnosticsResult,
  type ServerP2pManagedTunnelState,
} from "@t3tools/contracts";
import type { ClientTunnelRecord } from "@t3tools/client-runtime/relay";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { msg, T, useGT, useMessages } from "gt-react";

import { getBrowserTunnelRuntimeInfo } from "../../cloud/browserTunnel";
import {
  clearVerifiedPeer,
  environmentTunnels,
  listVerifiedPeers,
} from "../../cloud/environmentTunnel";
import { useCloudAuth } from "../../cloud/oidcAuth";
import { resolveCloudPublicConfig } from "../../cloud/publicConfig";
import { environmentCatalog } from "../../connection/catalog";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { cn } from "../../lib/utils";
import {
  type EnvironmentPresentation,
  useEnvironments,
  useRelayEnvironmentDiscovery,
} from "../../state/environments";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { formatDiagnosticsDuration } from "./DiagnosticsSettings.logic";
import {
  DiagnosticsLastChecked,
  DiagnosticsRefreshButton,
  EmptyRows,
} from "./DiagnosticsPrimitives";
import {
  buildConfiguredP2pRoutes,
  buildHostMultiaddrEntries,
  buildSanitizedP2pDiagnosticsReport,
  buildUnifiedP2pPeers,
  detectMultiaddrProtocol,
  extractReachabilityCommand,
  formatUrlProtocolBadge,
  shortenPeerId,
  summarizeClientTunnels,
  type UnifiedP2pPeerRow,
} from "./P2pDiagnostics.logic";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsSection } from "./settingsLayout";

type GT = ReturnType<typeof useGT>;
type DotTone = "neutral" | "success" | "warning" | "danger" | "info";
type BadgeVariant = "secondary" | "outline" | "success" | "warning" | "error" | "info";

interface OpenConnectionItem {
  readonly id: string;
  readonly status: string;
  readonly direction: "inbound" | "outbound";
  readonly direct: boolean;
  readonly limited: boolean;
  readonly streams: number;
  readonly remoteAddr: string;
}

interface MultiaddrItem {
  readonly address: string;
  readonly tag: string;
}

function controlPlaneHostLabel(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function StatusDot({ tone = "neutral" }: { readonly tone?: DotTone }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full",
        tone === "neutral" && "bg-muted-foreground/45",
        tone === "success" && "bg-success",
        tone === "warning" && "bg-warning",
        tone === "danger" && "bg-destructive",
        tone === "info" && "bg-info",
      )}
    />
  );
}

function MetricChip({
  label,
  value,
  dotTone,
}: {
  readonly label: string;
  readonly value: number;
  readonly dotTone?: DotTone | undefined;
}) {
  return (
    <span className="inline-flex h-4.5 items-center gap-1 rounded-sm bg-secondary/75 px-1.5 text-3xs leading-none text-muted-foreground">
      {dotTone ? <StatusDot tone={dotTone} /> : null}
      <span>{label}</span>
      <span className="font-mono font-semibold tabular-nums text-foreground">{value}</span>
    </span>
  );
}

function ProtoTag({ children }: { readonly children: ReactNode }) {
  return (
    <span className="inline-flex shrink-0 items-center rounded-xs bg-secondary px-1.5 py-0.5 font-mono text-3xs font-semibold uppercase leading-none text-muted-foreground">
      {children}
    </span>
  );
}

function CopyIconButton({
  value,
  ariaLabel,
  copiedAriaLabel,
  tooltip,
  copiedTooltip,
  targetName,
}: {
  readonly value: string;
  readonly ariaLabel: string;
  readonly copiedAriaLabel: string;
  readonly tooltip: string;
  readonly copiedTooltip: string;
  readonly targetName: string;
}) {
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: targetName,
      unavailableMessage: msg("Clipboard API is unavailable while copying value."),
      failureMessage: msg("Failed to copy value to the clipboard."),
    },
    timeout: 1_200,
  });

  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-tiny"
          variant="ghost-muted"
          aria-label={isCopied ? copiedAriaLabel : ariaLabel}
          onClick={(event) => {
            event.stopPropagation();
            copyToClipboard(value);
          }}
        >
          {isCopied ? (
            <CheckIcon className="size-3 text-success" />
          ) : (
            <CopyIcon className="size-3" />
          )}
        </Button>
      }
      label={isCopied ? copiedTooltip : tooltip}
    />
  );
}

function PeerIdChip({
  peerId,
  variant = "chip",
}: {
  readonly peerId: string;
  readonly variant?: "chip" | "inline";
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "peer ID",
      unavailableMessage: msg("Clipboard API is unavailable while copying peer ID."),
      failureMessage: msg("Failed to copy peer ID to the clipboard."),
    },
    timeout: 1_200,
  });

  if (variant === "inline") {
    return (
      <div className="inline-flex min-w-0 items-center gap-1">
        <SharedTooltipTrigger
          variant="code"
          label={peerId}
          render={
            <span className="min-w-0 truncate font-mono text-2xs text-foreground">
              {shortenPeerId(peerId)}
            </span>
          }
        />
        <SharedTooltipTrigger
          label={isCopied ? gt("Copied") : gt("Copy peer ID")}
          render={
            <Button
              size="icon-tiny"
              variant="ghost-muted"
              aria-label={isCopied ? gt("Copied peer ID") : gt("Copy peer ID")}
              onClick={(event) => {
                event.stopPropagation();
                copyToClipboard(peerId);
              }}
            >
              {isCopied ? (
                <CheckIcon className="size-2.5 text-success" />
              ) : (
                <CopyIcon className="size-2.5" />
              )}
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <SharedTooltipTrigger
      variant="code"
      label={isCopied ? gt("Copied peer ID") : peerId}
      render={
        <button
          type="button"
          className="inline-flex h-4.5 cursor-pointer items-center gap-1 rounded-sm bg-secondary/75 px-1.5 font-mono text-3xs leading-none text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label={isCopied ? gt("Copied peer ID") : gt("Copy peer ID")}
          onClick={(event) => {
            event.stopPropagation();
            copyToClipboard(peerId);
          }}
        >
          <span>{shortenPeerId(peerId)}</span>
          {isCopied ? (
            <CheckIcon className="size-2.5 text-success" />
          ) : (
            <CopyIcon className="size-2.5 opacity-75" />
          )}
        </button>
      }
    />
  );
}

function CommandCopyChip({ command }: { readonly command: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "command",
      unavailableMessage: msg("Clipboard API is unavailable while copying command."),
      failureMessage: msg("Failed to copy command to the clipboard."),
    },
    timeout: 1_200,
  });

  return (
    <SharedTooltipTrigger
      label={isCopied ? gt("Copied") : gt("Copy command")}
      render={
        <button
          type="button"
          className="inline-flex h-5.5 cursor-pointer items-center gap-1.5 rounded-sm border border-border/70 bg-background/70 px-2 font-mono text-2xs text-foreground transition-colors hover:bg-secondary/70"
          aria-label={isCopied ? gt("Copied command") : gt("Copy command")}
          onClick={() => copyToClipboard(command)}
        >
          <TerminalIcon className="size-3 text-muted-foreground" />
          <span>{command}</span>
          {isCopied ? (
            <CheckIcon className="size-2.5 text-success" />
          ) : (
            <CopyIcon className="size-2.5 text-muted-foreground" />
          )}
        </button>
      }
    />
  );
}

function MultiaddrBox({
  title,
  items,
}: {
  readonly title: string;
  readonly items: readonly MultiaddrItem[];
}) {
  const gt = useGT();
  if (items.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <div className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
        {title}
      </div>
      <div className="divide-y divide-border/45 overflow-hidden rounded-lg border border-border/60 bg-card/50">
        {items.map((item) => (
          <div
            key={`${item.tag}:${item.address}`}
            className="flex min-w-0 items-center justify-between gap-2 px-2.5 py-1.5"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <ProtoTag>{item.tag}</ProtoTag>
              <SharedTooltipTrigger
                variant="code"
                label={item.address}
                render={
                  <span className="min-w-0 flex-1 truncate font-mono text-2xs text-foreground">
                    {item.address}
                  </span>
                }
              />
            </div>
            <CopyIconButton
              value={item.address}
              ariaLabel={gt("Copy multiaddr")}
              copiedAriaLabel={gt("Copied multiaddr")}
              tooltip={gt("Copy multiaddr")}
              copiedTooltip={gt("Copied")}
              targetName="multiaddr"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function OpenConnectionsBox({
  title,
  connections,
}: {
  readonly title: string;
  readonly connections: readonly OpenConnectionItem[];
}) {
  const gt = useGT();
  if (connections.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <div className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
        {title}
      </div>
      <div className="divide-y divide-border/45 overflow-hidden rounded-lg border border-border/60 bg-card/50">
        {connections.map((conn) => {
          const isDirect = conn.direct && !conn.limited;
          return (
            <div
              key={conn.id}
              className="flex min-w-0 items-center justify-between gap-2 px-2.5 py-1.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <Badge size="sm" variant={isDirect ? "success" : "warning"}>
                  {isDirect
                    ? gt("Direct", { $context: "P2P direct connection transport" })
                    : gt("Relayed")}
                </Badge>
                <ProtoTag>{conn.direction}</ProtoTag>
                <SharedTooltipTrigger
                  variant="code"
                  label={conn.remoteAddr}
                  render={
                    <span className="min-w-0 flex-1 truncate font-mono text-2xs text-foreground">
                      {conn.remoteAddr}
                    </span>
                  }
                />
              </div>
              <MetricChip label={gt("Streams")} value={conn.streams} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DialTimelineBox({ peer }: { readonly peer: UnifiedP2pPeerRow }) {
  const gt = useGT();
  const attempts = peer.primaryTunnel?.live?.attempts ?? [];
  if (attempts.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <div className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
        {gt("Recent Dial Attempts ({count})", { count: attempts.length })}
      </div>
      <div className="divide-y divide-border/45 overflow-hidden rounded-lg border border-border/60 bg-card/50">
        {attempts.map((attempt) => {
          const detail =
            attempt.error ??
            attempt.remoteAddr ??
            (attempt.addresses.length > 0 ? attempt.addresses.join(", ") : attempt.outcome);
          const isError = attempt.outcome === "error";
          return (
            <div
              key={`${attempt.at}:${attempt.phase}:${attempt.outcome}:${attempt.durationMs}:${attempt.remoteAddr ?? ""}:${attempt.error ?? ""}:${attempt.addresses.join(",")}`}
              className="grid min-w-0 grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2 px-2.5 py-1.5 text-2xs"
            >
              <StatusDot tone={isError ? "danger" : "success"} />
              <ProtoTag>{attempt.phase}</ProtoTag>
              <SharedTooltipTrigger
                variant="code"
                label={detail}
                render={
                  <span
                    className={cn(
                      "min-w-0 truncate font-mono text-2xs",
                      isError ? "text-destructive-foreground" : "text-muted-foreground",
                    )}
                  >
                    {detail}
                  </span>
                }
              />
              <span className="whitespace-nowrap font-mono text-2xs tabular-nums text-muted-foreground">
                {formatDiagnosticsDuration(attempt.durationMs)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function KeyValueRow({
  label,
  value,
  muted = false,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly muted?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span
        className={cn(
          "flex min-w-0 items-center justify-end gap-1.5 font-mono text-2xs tabular-nums",
          muted ? "text-muted-foreground/60" : "text-foreground",
        )}
      >
        {value}
      </span>
    </div>
  );
}

function managedTunnelStateLabel(state: ServerP2pManagedTunnelState, gt: GT): string {
  switch (state) {
    case "disabled":
      return gt("Disabled");
    case "connecting":
      return gt("Connecting");
    case "connected":
      return gt("Connected");
    case "reconnecting":
      return gt("Reconnecting");
    case "stopped":
      return gt("Stopped");
    case "failed":
      return gt("Failed");
  }
}

function managedTunnelBadgeVariant(state: ServerP2pManagedTunnelState): BadgeVariant {
  switch (state) {
    case "connected":
      return "success";
    case "connecting":
    case "reconnecting":
      return "warning";
    case "failed":
    case "stopped":
      return "error";
    case "disabled":
      return "secondary";
  }
}

function authStatusPresentation(
  status: "loading" | "unavailable" | "signed-in" | "signed-out",
  gt: GT,
): { readonly label: string; readonly variant: BadgeVariant } {
  switch (status) {
    case "loading":
      return { label: gt("Loading"), variant: "secondary" };
    case "unavailable":
      return { label: gt("Unavailable"), variant: "warning" };
    case "signed-in":
      return { label: gt("Signed in"), variant: "success" };
    case "signed-out":
      return { label: gt("Signed out"), variant: "secondary" };
  }
}

function routeKindLabel(routeKind: UnifiedP2pPeerRow["routeKind"], gt: GT): string {
  switch (routeKind) {
    case "both":
      return gt("Connect + LAN");
    case "managed":
      return gt("Cove Connect");
    case "lan":
      return gt("LAN P2P");
  }
}

function peerStatusPresentation(
  peer: UnifiedP2pPeerRow,
  gt: GT,
): { readonly label: string; readonly variant: BadgeVariant; readonly dot: DotTone } {
  if (peer.primaryTunnel?.state === "connected") {
    switch (peer.primaryTunnel.live?.transport) {
      case "direct":
        return {
          label: gt("Direct", { $context: "P2P direct connection transport" }),
          variant: "success",
          dot: "success",
        };
      case "relay":
        return { label: gt("Relay"), variant: "warning", dot: "warning" };
      case "disconnected":
        return { label: gt("Disconnected"), variant: "error", dot: "danger" };
      default:
        return { label: gt("Connected"), variant: "success", dot: "success" };
    }
  }
  if (
    peer.primaryTunnel?.state === "connecting" ||
    peer.connectionPhase === "connecting" ||
    peer.connectionPhase === "reconnecting"
  ) {
    return { label: gt("Connecting"), variant: "info", dot: "info" };
  }
  if (
    peer.primaryTunnel?.state === "failed" ||
    peer.connectionPhase === "error" ||
    peer.discoveryAvailability === "error"
  ) {
    return { label: gt("Failed"), variant: "error", dot: "danger" };
  }
  if (peer.connectionPhase === "connected") {
    return { label: gt("Connected"), variant: "success", dot: "success" };
  }
  if (peer.discoveryAvailability === "online") {
    return { label: gt("Available"), variant: "info", dot: "info" };
  }
  if (peer.discoveryAvailability === "checking") {
    return { label: gt("Checking"), variant: "info", dot: "info" };
  }
  if (peer.discoveryAvailability === "offline" || peer.connectionPhase === "offline") {
    return { label: gt("Offline"), variant: "secondary", dot: "neutral" };
  }
  if (peer.primaryTunnel?.state === "closed") {
    return { label: gt("Closed"), variant: "secondary", dot: "neutral" };
  }
  return { label: gt("Idle"), variant: "secondary", dot: "neutral" };
}

function reachabilityCauseLabel(cause: EnvironmentConnectReachabilityCause, gt: GT): string {
  switch (cause) {
    case "not_linked":
      return gt("Not linked");
    case "connector_not_running":
      return gt("Connector stopped");
    case "connector_not_ready":
      return gt("Relay connecting");
    case "edge_unreachable":
      return gt("Relay unreachable");
    case "no_connector":
      return gt("No relay tunnel");
    case "origin_unreachable":
      return gt("Server unreachable");
    case "dns_failed":
      return gt("DNS failed");
    case "timeout":
      return gt("Timed out");
    case "unexpected_response":
      return gt("Relay error");
  }
}

function PeerInspector({
  peer,
  onForgetPeer,
}: {
  readonly peer: UnifiedP2pPeerRow;
  readonly onForgetPeer: (environmentId: string) => void;
}) {
  const gt = useGT();
  const seenConnections = new Set<string>();
  const connections: OpenConnectionItem[] = [];
  for (const tunnel of peer.tunnels) {
    for (const conn of tunnel.live?.connections ?? []) {
      if (seenConnections.has(conn.id)) continue;
      seenConnections.add(conn.id);
      connections.push(conn);
    }
  }

  const seenAddrs = new Set<string>();
  const multiaddrs: MultiaddrItem[] = [];
  for (const addr of peer.directMultiaddrs) {
    if (seenAddrs.has(addr)) continue;
    seenAddrs.add(addr);
    multiaddrs.push({ address: addr, tag: detectMultiaddrProtocol(addr) });
  }
  for (const addr of peer.relayMultiaddrs) {
    if (seenAddrs.has(addr)) continue;
    seenAddrs.add(addr);
    multiaddrs.push({ address: addr, tag: detectMultiaddrProtocol(addr) });
  }
  for (const addr of peer.discoveredMultiaddrs) {
    if (seenAddrs.has(addr)) continue;
    seenAddrs.add(addr);
    multiaddrs.push({ address: addr, tag: "MDNS" });
  }

  const localPeerId = peer.primaryTunnel?.live?.localPeerId ?? null;
  const discoveryDetail = peer.discoveryEndpointFailure ?? peer.discoveryOfflineReason;

  return (
    <div className="space-y-3 border-t border-border/50 bg-muted/15 px-4 py-3 sm:pr-5 sm:pl-9">
      {peer.lastError ? (
        <div className="flex items-start gap-2 rounded-md border border-border/60 bg-background/40 px-2.5 py-2 text-xs text-destructive-foreground">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <span className="min-w-0 break-all font-mono text-2xs">{peer.lastError}</span>
        </div>
      ) : null}

      <dl className="grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-3">
        <div className="min-w-0">
          <dt className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
            <T>Target Peer ID</T>
          </dt>
          <dd className="mt-1">
            {peer.peerId ? (
              <PeerIdChip peerId={peer.peerId} variant="inline" />
            ) : (
              <span className="font-mono text-2xs text-muted-foreground/60">-</span>
            )}
          </dd>
        </div>

        <div className="min-w-0">
          <dt className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
            {localPeerId ? <T>Local Peer ID</T> : <T>Transport Mode</T>}
          </dt>
          <dd className="mt-1">
            {localPeerId ? (
              <PeerIdChip peerId={localPeerId} variant="inline" />
            ) : (
              <span className="font-mono text-2xs text-foreground">
                {peer.transportMode ?? "-"}
              </span>
            )}
          </dd>
        </div>

        <div className="min-w-0">
          <dt className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
            <T>Peer Pin</T>
          </dt>
          <dd className="mt-1 flex flex-wrap items-center gap-2 font-mono text-2xs">
            {peer.pinnedPeerId !== null && peer.environmentId !== null ? (
              <>
                <span
                  className={
                    peer.pinMatches === false ? "text-warning-foreground" : "text-foreground"
                  }
                >
                  {peer.pinMatches === false ? gt("Mismatch") : gt("Verified")}
                </span>
                <Button
                  size="micro"
                  variant="outline"
                  onClick={() => onForgetPeer(peer.environmentId!)}
                >
                  {peer.pinMatches === false ? gt("Reset pin") : gt("Forget")}
                </Button>
              </>
            ) : (
              <span className="text-muted-foreground/60">-</span>
            )}
          </dd>
        </div>

        {localPeerId && peer.transportMode ? (
          <div className="min-w-0">
            <dt className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
              <T>Transport Mode</T>
            </dt>
            <dd className="mt-1 font-mono text-2xs text-foreground">{peer.transportMode}</dd>
          </div>
        ) : null}

        {peer.discoveryBaseUrl ? (
          <div className="min-w-0">
            <dt className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
              <T>Discovery URL</T>
            </dt>
            <dd className="mt-1 truncate font-mono text-2xs text-foreground">
              {peer.discoveryBaseUrl}
            </dd>
          </div>
        ) : null}

        {discoveryDetail ? (
          <div className="min-w-0">
            <dt className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
              <T>Discovery Detail</T>
            </dt>
            <dd className="mt-1 truncate font-mono text-2xs text-muted-foreground">
              {discoveryDetail}
            </dd>
          </div>
        ) : null}
      </dl>

      <OpenConnectionsBox
        title={gt("Open Connections ({count})", { count: connections.length })}
        connections={connections}
      />

      <MultiaddrBox
        title={gt("Multiaddrs ({count})", { count: multiaddrs.length })}
        items={multiaddrs}
      />

      <DialTimelineBox peer={peer} />
    </div>
  );
}

function UnifiedPeerRow({
  peer,
  expanded,
  onToggle,
  onRetry,
  onForgetPeer,
}: {
  readonly peer: UnifiedP2pPeerRow;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onRetry: (environmentId: string) => void;
  readonly onForgetPeer: (environmentId: string) => void;
}) {
  const gt = useGT();
  const status = peerStatusPresentation(peer, gt);
  const directLabel = gt("Direct", { $context: "P2P direct connection transport" });

  return (
    <div>
      <div
        className="flex cursor-pointer flex-col gap-2 px-4 py-3 transition-colors hover:bg-muted/15 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("button,a")) return;
          onToggle();
        }}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <div className="flex h-5 shrink-0 items-center">
            <StatusDot tone={status.dot} />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-medium text-foreground">{peer.label}</span>
              <Badge size="sm" variant="outline">
                {routeKindLabel(peer.routeKind, gt)}
              </Badge>
              {peer.connectionPhase === "unadded" ? (
                <Badge size="sm" variant="secondary">
                  <T>Not added</T>
                </Badge>
              ) : !peer.enabled ? (
                <Badge size="sm" variant="secondary">
                  <T>Off</T>
                </Badge>
              ) : null}
              {peer.pinMatches === true ? (
                <Badge size="sm" variant="success">
                  <ShieldCheckIcon className="size-2.5" />
                  <T>Pinned</T>
                </Badge>
              ) : peer.pinMatches === false ? (
                <Badge size="sm" variant="warning">
                  <AlertTriangleIcon className="size-2.5" />
                  <T>Pin mismatch</T>
                </Badge>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {peer.peerId ? <PeerIdChip peerId={peer.peerId} /> : null}
              <MetricChip label={directLabel} value={peer.directMultiaddrs.length} />
              <MetricChip label={gt("Relay")} value={peer.relayMultiaddrs.length} />
              {peer.openConnectionCount > 0 ? (
                <MetricChip label={gt("Conns")} value={peer.openConnectionCount} />
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-1.5 pl-4 sm:justify-end sm:pl-0">
          <Badge size="sm" variant={status.variant}>
            {status.label}
          </Badge>
          <div className="flex items-center gap-1">
            {peer.enabled && peer.environmentId !== null ? (
              <SharedTooltipTrigger
                label={gt("Retry connection")}
                render={
                  <Button
                    size="icon-micro"
                    variant="ghost-muted"
                    aria-label={gt("Retry connection")}
                    onClick={() => onRetry(peer.environmentId!)}
                  >
                    <RotateCcwIcon className="size-3" />
                  </Button>
                }
              />
            ) : null}
            <SharedTooltipTrigger
              label={expanded ? gt("Hide details") : gt("Show details")}
              render={
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={
                    expanded
                      ? gt("Hide details for {label}", { label: peer.label })
                      : gt("Show details for {label}", { label: peer.label })
                  }
                  aria-expanded={expanded}
                  onClick={onToggle}
                >
                  {expanded ? (
                    <ChevronDownIcon className="size-3.5" />
                  ) : (
                    <ChevronRightIcon className="size-3.5" />
                  )}
                </Button>
              }
            />
          </div>
        </div>
      </div>

      {expanded ? <PeerInspector peer={peer} onForgetPeer={onForgetPeer} /> : null}
    </div>
  );
}

function HostDiagnosticStrip({
  reachability,
  lastError,
}: {
  readonly reachability: EnvironmentConnectReachability | null;
  readonly lastError: string | null;
}) {
  const gt = useGT();
  const unreachable = reachability?.status === "unreachable" ? reachability : null;
  const fixCommand = unreachable ? extractReachabilityCommand(unreachable.fix) : null;

  if (!unreachable && !lastError) return null;

  return (
    <div className="space-y-2">
      {unreachable ? (
        unreachable.cause === "not_linked" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge size="sm" variant="secondary">
                <T>Setup</T>
              </Badge>
              {fixCommand ? (
                <>
                  <span className="text-xs text-muted-foreground">
                    <T>Link command</T>
                  </span>
                  <CommandCopyChip command={fixCommand} />
                </>
              ) : (
                <span className="text-xs text-muted-foreground">{unreachable.reason}</span>
              )}
            </div>
            <Badge size="sm" variant="outline">
              <T>Restart required</T>
            </Badge>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge size="sm" variant="error">
                <AlertTriangleIcon className="size-2.5" />
                {reachabilityCauseLabel(unreachable.cause, gt)}
              </Badge>
              <span className="min-w-0 text-xs text-destructive-foreground">
                {unreachable.hint ?? unreachable.reason}
              </span>
              {fixCommand ? <CommandCopyChip command={fixCommand} /> : null}
            </div>
          </div>
        )
      ) : null}

      {lastError ? (
        <div className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs">
          <Badge size="sm" variant="error">
            <AlertTriangleIcon className="size-2.5" />
            <T>Tunnel error</T>
          </Badge>
          <span className="min-w-0 break-all font-mono text-2xs text-destructive-foreground">
            {lastError}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function HostStatusCard({
  environment,
  canReadServerDiagnostics,
  supportsHostP2pDiagnostics,
  hostData,
  hostError,
}: {
  readonly environment: EnvironmentPresentation;
  readonly canReadServerDiagnostics: boolean;
  readonly supportsHostP2pDiagnostics: boolean;
  readonly hostData: ServerP2pDiagnosticsResult | null;
  readonly hostError: string | null;
}) {
  const gt = useGT();
  const hostReachability = hostData ? Option.getOrNull(hostData.reachability) : null;
  const hostMultiaddrs = hostData ? buildHostMultiaddrEntries(hostData) : [];
  const controlPlaneHost = hostData ? controlPlaneHostLabel(hostData.managedTunnel.relayUrl) : null;

  const headerStatusBadge = (() => {
    if (!hostReachability) return null;
    if (hostReachability.status === "reachable") {
      return { label: gt("Reachable"), variant: "success" as const };
    }
    if (hostReachability.cause === "not_linked") {
      return { label: gt("Not linked"), variant: "secondary" as const };
    }
    return { label: gt("Unreachable"), variant: "error" as const };
  })();

  return (
    <SettingsGroup divided={false}>
      <div className="flex items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-4 py-2 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/80">
            <T>Host P2P Status</T>
          </h3>
          <Badge size="sm" variant="outline">
            <span className="font-mono">{environment.label}</span>
          </Badge>
          {headerStatusBadge ? (
            <Badge size="sm" variant={headerStatusBadge.variant}>
              {headerStatusBadge.label}
            </Badge>
          ) : null}
        </div>
        <Badge size="sm" variant="outline">
          <T>Inbound</T>
        </Badge>
      </div>

      {hostError ? (
        <div className="flex items-start gap-2 px-4 py-3 text-xs text-destructive-foreground sm:px-5">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <span>{hostError}</span>
        </div>
      ) : !canReadServerDiagnostics ? (
        <EmptyRows
          label={gt("Connect this environment with diagnostics access to inspect host P2P state.")}
        />
      ) : !supportsHostP2pDiagnostics ? (
        <EmptyRows
          label={gt(
            "This environment does not support host P2P diagnostics. Update the host server to inspect its tunnel state.",
          )}
        />
      ) : hostData ? (
        <div className="space-y-3 p-4 text-xs sm:px-5">
          <HostDiagnosticStrip
            reachability={hostReachability}
            lastError={hostData.managedTunnel.lastError}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-border/60 bg-muted/15 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  <T>Managed Tunnel</T>
                </span>
                <Badge size="sm" variant={managedTunnelBadgeVariant(hostData.managedTunnel.state)}>
                  {managedTunnelStateLabel(hostData.managedTunnel.state, gt)}
                </Badge>
              </div>
              <div className="divide-y divide-border/45">
                <KeyValueRow
                  label={gt("Mode")}
                  value={hostData.managedTunnel.enableP2p ? gt("P2P") : gt("Relay only")}
                />
                <KeyValueRow
                  label={gt("Host Peer ID")}
                  muted={!hostData.managedTunnel.peerId}
                  value={
                    hostData.managedTunnel.peerId ? (
                      <PeerIdChip peerId={hostData.managedTunnel.peerId} variant="inline" />
                    ) : (
                      "-"
                    )
                  }
                />
                <KeyValueRow
                  label={gt("Ready Relays")}
                  muted={hostData.managedTunnel.readyConnections === null}
                  value={
                    hostData.managedTunnel.readyConnections !== null
                      ? hostData.managedTunnel.readyConnections
                      : "-"
                  }
                />
                <KeyValueRow
                  label={gt("Open Conns")}
                  muted={hostData.managedTunnel.connections.length === 0}
                  value={hostData.managedTunnel.connections.length}
                />
                {controlPlaneHost && hostData.managedTunnel.relayUrl ? (
                  <KeyValueRow
                    label={gt("Control Plane")}
                    value={
                      <SharedTooltipTrigger
                        variant="code"
                        label={hostData.managedTunnel.relayUrl}
                        render={<span className="truncate">{controlPlaneHost}</span>}
                      />
                    }
                  />
                ) : null}
                <KeyValueRow
                  label={gt("Local Origin")}
                  muted={!hostData.managedTunnel.localOrigin}
                  value={
                    hostData.managedTunnel.localOrigin ? (
                      <span className="truncate">{hostData.managedTunnel.localOrigin}</span>
                    ) : (
                      "-"
                    )
                  }
                />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-border/60 bg-muted/15 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  <T>LAN P2P Host</T>
                </span>
                <Badge size="sm" variant={hostData.lanHost.enabled ? "success" : "secondary"}>
                  {hostData.lanHost.enabled ? gt("Enabled") : gt("Disabled")}
                </Badge>
              </div>
              <div className="divide-y divide-border/45">
                <KeyValueRow
                  label={gt("LAN Peer ID")}
                  muted={!hostData.lanHost.peerId}
                  value={
                    hostData.lanHost.peerId ? (
                      <PeerIdChip peerId={hostData.lanHost.peerId} variant="inline" />
                    ) : (
                      "-"
                    )
                  }
                />
                <KeyValueRow
                  label={gt("Direct Addrs")}
                  muted={hostData.lanHost.directMultiaddrs.length === 0}
                  value={hostData.lanHost.directMultiaddrs.length}
                />
              </div>
            </div>
          </div>

          <MultiaddrBox
            title={gt("Host Multiaddrs ({count})", { count: hostMultiaddrs.length })}
            items={hostMultiaddrs.map((entry) => ({
              address: entry.address,
              tag: entry.protocol,
            }))}
          />

          <OpenConnectionsBox
            title={gt("Host Open Connections ({count})", {
              count: hostData.managedTunnel.connections.length,
            })}
            connections={hostData.managedTunnel.connections}
          />
        </div>
      ) : (
        <EmptyRows label={gt("Loading host P2P diagnostics...")} />
      )}
    </SettingsGroup>
  );
}

export function P2pDiagnostics({
  environmentId,
  environment,
  canReadServerDiagnostics,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly environment: EnvironmentPresentation | null;
  readonly canReadServerDiagnostics: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const isDesktop = typeof window !== "undefined" && Boolean(window.desktopBridge);
  const cloudConfig = resolveCloudPublicConfig();
  const { isLoaded: isAuthLoaded, isSignedIn, loadFailed: authLoadFailed } = useCloudAuth();
  const { environments } = useEnvironments();
  const discovery = useRelayEnvironmentDiscovery();

  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const refreshRelayDiscovery = useAtomCommand(relayEnvironmentDiscovery.refresh, {
    reportFailure: false,
  });

  const supportsHostP2pDiagnostics =
    environment?.serverConfig?.environment.capabilities.p2pDiagnostics === true;

  const {
    data: hostData,
    error: hostError,
    isPending: isHostPending,
    refresh: refreshHostDiagnostics,
  } = useEnvironmentQuery(
    environmentId === null || !canReadServerDiagnostics || !supportsHostP2pDiagnostics
      ? null
      : serverEnvironment.p2pDiagnostics({ environmentId, input: {} }),
    m,
  );

  const [clientTunnels, setClientTunnels] = useState<readonly ClientTunnelRecord[]>([]);
  const [verifiedPeers, setVerifiedPeers] = useState(() => listVerifiedPeers());
  const [browserRuntime, setBrowserRuntime] = useState(() =>
    isDesktop ? null : getBrowserTunnelRuntimeInfo(),
  );
  const [clientCheckedAt, setClientCheckedAt] = useState<DateTime.Utc | null>(null);
  const [isRefreshingClient, setIsRefreshingClient] = useState(false);
  const [expandedPeerKeys, setExpandedPeerKeys] = useState<ReadonlySet<string>>(() => new Set());

  const { copyToClipboard, isCopied: isReportCopied } = useCopyToClipboard({
    target: {
      target: "P2P diagnostics report",
      unavailableMessage: msg("Clipboard API is unavailable while copying P2P diagnostics."),
      failureMessage: msg("Failed to copy P2P diagnostics to the clipboard."),
    },
    timeout: 1_500,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external libp2p tunnel lifecycle updates and refreshes live snapshots
  useEffect(() => {
    let cancelled = false;
    const syncSnapshot = () => {
      void environmentTunnels.snapshot().then(
        (next) => {
          if (!cancelled) {
            setClientTunnels(next);
            setVerifiedPeers(listVerifiedPeers());
            setClientCheckedAt(DateTime.nowUnsafe());
            if (!isDesktop) {
              setBrowserRuntime(getBrowserTunnelRuntimeInfo());
            }
          }
        },
        () => {},
      );
    };
    syncSnapshot();
    const unsubscribe = environmentTunnels.subscribe(syncSnapshot);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isDesktop]);

  const refreshAll = () => {
    setIsRefreshingClient(true);
    setVerifiedPeers(listVerifiedPeers());
    if (!isDesktop) {
      setBrowserRuntime(getBrowserTunnelRuntimeInfo());
    }
    void environmentTunnels.snapshot().then(
      (next) => {
        setClientTunnels(next);
        setClientCheckedAt(DateTime.nowUnsafe());
        setIsRefreshingClient(false);
      },
      () => {
        setIsRefreshingClient(false);
      },
    );
    if (cloudConfig.relayUrl !== null) {
      void refreshRelayDiscovery();
    }
    if (environmentId !== null && canReadServerDiagnostics && supportsHostP2pDiagnostics) {
      refreshHostDiagnostics();
    }
  };

  const forgetVerifiedPeer = (targetEnvironmentId: string) => {
    clearVerifiedPeer(targetEnvironmentId);
    setVerifiedPeers(listVerifiedPeers());
    toastManager.add({
      type: "info",
      title: gt("Cleared verified peer pin"),
      description: gt("The next tunnel connection will ask to verify this environment's peer ID."),
    });
  };

  const togglePeerExpanded = (key: string) => {
    setExpandedPeerKeys((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const authStatus = !isAuthLoaded
    ? ("loading" as const)
    : authLoadFailed
      ? ("unavailable" as const)
      : isSignedIn
        ? ("signed-in" as const)
        : ("signed-out" as const);

  const summary = summarizeClientTunnels(clientTunnels);
  const configuredRoutes = buildConfiguredP2pRoutes(environments, discovery, verifiedPeers);
  const environmentLabelById = new Map(
    environments.map((env) => [env.environmentId as string, env.label] as const),
  );
  const unifiedPeers = buildUnifiedP2pPeers(configuredRoutes, clientTunnels, environmentLabelById);

  const controlPlaneHost = controlPlaneHostLabel(cloudConfig.relayUrl);
  const controlPlaneProtocol = formatUrlProtocolBadge(cloudConfig.relayUrl);
  const authBadge = authStatusPresentation(authStatus, gt);
  const hostReachability = hostData ? Option.getOrNull(hostData.reachability) : null;

  const runtimeDot: DotTone =
    isDesktop || browserRuntime?.serviceWorkerControlled ? "success" : "warning";

  const tunnelsStatusBadge: { readonly label: string; readonly variant: BadgeVariant } =
    summary.failed > 0
      ? { label: gt("{count} failed", { count: summary.failed }), variant: "error" }
      : summary.connecting > 0
        ? { label: gt("Connecting"), variant: "info" }
        : summary.active > 0
          ? { label: gt("Active"), variant: "success" }
          : { label: gt("Idle"), variant: "secondary" };

  const hostStat: { readonly value: string; readonly dot: DotTone } = (() => {
    if (hostData) {
      if (hostReachability?.status === "unreachable" && hostReachability.cause !== "not_linked") {
        return { value: gt("Unreachable"), dot: "danger" };
      }
      if (hostData.managedTunnel.running) {
        if (hostData.managedTunnel.state === "connected") {
          return { value: gt("Connected"), dot: "success" };
        }
        return {
          value: managedTunnelStateLabel(hostData.managedTunnel.state, gt),
          dot: hostData.managedTunnel.state === "stopped" ? "danger" : "warning",
        };
      }
      if (hostData.managedTunnel.state === "failed") {
        return { value: gt("Failed"), dot: "danger" };
      }
      if (hostData.lanHost.enabled) {
        return { value: gt("LAN only"), dot: "success" };
      }
      return { value: gt("Not linked"), dot: "neutral" };
    }
    if (environment === null) {
      return { value: gt("No selection"), dot: "neutral" };
    }
    if (environment.connection.phase !== "connected") {
      return { value: gt("Offline"), dot: "warning" };
    }
    if (!canReadServerDiagnostics) {
      return { value: gt("Restricted"), dot: "neutral" };
    }
    if (!supportsHostP2pDiagnostics) {
      return { value: gt("Unsupported"), dot: "neutral" };
    }
    return { value: "...", dot: "neutral" };
  })();

  const copyReport = () => {
    const report = buildSanitizedP2pDiagnosticsReport({
      capturedAt: DateTime.formatIso(DateTime.nowUnsafe()),
      runtime: isDesktop
        ? { kind: "desktop" }
        : {
            kind: "browser",
            ...(browserRuntime ? { browser: browserRuntime } : {}),
          },
      controlPlane: {
        url: cloudConfig.relayUrl,
        authStatus,
      },
      clientTunnels,
      configuredRoutes,
      verifiedPeers,
      selectedEnvironmentId: environmentId,
      hostDiagnostics: hostData ?? null,
    });
    copyToClipboard(report, undefined);
  };

  const directLabel = gt("Direct", { $context: "P2P direct connection transport" });

  return (
    <SettingsSection
      id="p2p-diagnostics"
      title={gt("P2P Connections")}
      variant="plain"
      className="space-y-3"
      headerAction={
        <div className="flex items-center gap-1.5">
          <DiagnosticsLastChecked checkedAt={hostData?.readAt ?? clientCheckedAt} />
          <Button size="xs" variant="outline" onClick={copyReport}>
            <CopyIcon className="size-3" />
            <span>{isReportCopied ? gt("Copied") : gt("Copy report")}</span>
          </Button>
          <DiagnosticsRefreshButton
            isPending={isRefreshingClient || isHostPending || discovery.refreshing}
            label={gt("Refresh P2P diagnostics")}
            onClick={refreshAll}
          />
        </div>
      }
    >
      <div className="space-y-3">
        <SettingsGroup divided={false}>
          <div className="grid grid-cols-2 border-b border-border/60 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,0.95fr)_minmax(0,0.95fr)]">
            <div className="min-w-0 space-y-1.5 border-r border-b border-border/50 px-4 py-3 lg:border-b-0">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
                  <MonitorIcon className="size-3 shrink-0" />
                  <span>
                    <T>Runtime</T>
                  </span>
                </span>
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <StatusDot tone={runtimeDot} />
                <span className="truncate text-sm font-semibold text-foreground">
                  {isDesktop ? gt("Desktop proxy") : gt("Browser")}
                </span>
              </div>
              <div className="flex min-h-4.5 flex-wrap items-center gap-1">
                {isDesktop ? (
                  <Badge size="sm" variant="secondary">
                    <T>TCP / WS</T>
                  </Badge>
                ) : browserRuntime ? (
                  <>
                    <Badge
                      size="sm"
                      variant={browserRuntime.serviceWorkerControlled ? "success" : "warning"}
                    >
                      {browserRuntime.serviceWorkerControlled
                        ? gt("SW active")
                        : browserRuntime.serviceWorkerSupported
                          ? gt("SW inactive")
                          : gt("SW unavailable")}
                    </Badge>
                    <MetricChip label={gt("Hosts")} value={browserRuntime.activePeerHostCount} />
                    <MetricChip label={gt("Assets")} value={browserRuntime.cachedAssetCount} />
                  </>
                ) : null}
              </div>
            </div>

            <div className="min-w-0 space-y-1.5 border-b border-border/50 px-4 py-3 lg:border-r lg:border-b-0">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
                  <GlobeIcon className="size-3 shrink-0" />
                  <span>
                    <T>Control Plane</T>
                  </span>
                </span>
                <Badge size="sm" variant={authBadge.variant}>
                  {authBadge.label}
                </Badge>
              </div>
              <div className="flex min-w-0 items-center">
                {controlPlaneHost && cloudConfig.relayUrl ? (
                  <SharedTooltipTrigger
                    variant="code"
                    label={cloudConfig.relayUrl}
                    render={
                      <span className="min-w-0 truncate font-mono text-xs font-semibold text-foreground">
                        {controlPlaneHost}
                      </span>
                    }
                  />
                ) : (
                  <span className="truncate text-sm font-semibold text-muted-foreground">
                    <T>Not configured</T>
                  </span>
                )}
              </div>
              <div className="flex min-h-4.5 flex-wrap items-center gap-1">
                {controlPlaneProtocol ? (
                  <Badge size="sm" variant="outline">
                    {controlPlaneProtocol}
                  </Badge>
                ) : null}
              </div>
            </div>

            <div className="min-w-0 space-y-1.5 border-r border-border/50 px-4 py-3">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
                  <ActivityIcon className="size-3 shrink-0" />
                  <span>
                    <T>Tunnels</T>
                  </span>
                </span>
                <Badge size="sm" variant={tunnelsStatusBadge.variant}>
                  {tunnelsStatusBadge.label}
                </Badge>
              </div>
              <div className="font-mono text-sm font-semibold tabular-nums text-foreground">
                {summary.active}
              </div>
              <div className="flex min-h-4.5 flex-wrap items-center gap-1">
                <MetricChip
                  label={directLabel}
                  value={summary.direct}
                  dotTone={summary.direct > 0 ? "success" : undefined}
                />
                <MetricChip
                  label={gt("Relay")}
                  value={summary.relay}
                  dotTone={summary.relay > 0 ? "warning" : undefined}
                />
              </div>
            </div>

            <div className="min-w-0 space-y-1.5 px-4 py-3">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-widest text-muted-foreground/75">
                  <ServerIcon className="size-3 shrink-0" />
                  <span>
                    <T>Host</T>
                  </span>
                </span>
                {environment ? (
                  <Badge size="sm" variant="outline">
                    <span className="max-w-24 truncate font-mono">{environment.label}</span>
                  </Badge>
                ) : null}
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <StatusDot tone={hostStat.dot} />
                <span className="truncate text-sm font-semibold text-foreground">
                  {hostStat.value}
                </span>
              </div>
              <div className="flex min-h-4.5 flex-wrap items-center gap-1">
                {hostData ? (
                  <>
                    <Badge size="sm" variant={hostData.lanHost.enabled ? "success" : "secondary"}>
                      {hostData.lanHost.enabled ? gt("LAN on") : gt("LAN off")}
                    </Badge>
                    {hostData.managedTunnel.readyConnections !== null ? (
                      <MetricChip
                        label={gt("Relays")}
                        value={hostData.managedTunnel.readyConnections}
                      />
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-4 py-2 sm:px-5">
            <div className="flex items-center gap-2">
              <h3 className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/80">
                <T>Peer Routes</T>
              </h3>
              <span className="rounded-full bg-secondary px-1.5 py-0.5 font-mono text-2xs tabular-nums leading-none text-muted-foreground">
                {unifiedPeers.length}
              </span>
            </div>
            <Badge size="sm" variant="outline">
              <T>Outbound</T>
            </Badge>
          </div>

          {unifiedPeers.length > 0 ? (
            <div className="divide-y divide-border/50">
              {unifiedPeers.map((peer) => (
                <UnifiedPeerRow
                  key={peer.key}
                  peer={peer}
                  expanded={expandedPeerKeys.has(peer.key)}
                  onToggle={() => togglePeerExpanded(peer.key)}
                  onRetry={(targetId) => void retryEnvironment(EnvironmentId.make(targetId))}
                  onForgetPeer={forgetVerifiedPeer}
                />
              ))}
            </div>
          ) : (
            <EmptyRows label={gt("No Cove Connect or LAN P2P routes or tunnels.")} />
          )}
        </SettingsGroup>

        {environment !== null ? (
          <HostStatusCard
            environment={environment}
            canReadServerDiagnostics={canReadServerDiagnostics}
            supportsHostP2pDiagnostics={supportsHostP2pDiagnostics}
            hostData={hostData ?? null}
            hostError={hostError}
          />
        ) : null}
      </div>
    </SettingsSection>
  );
}
