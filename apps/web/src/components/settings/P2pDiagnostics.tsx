import { Fragment, useEffect, useState } from "react";
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { EnvironmentId, type ServerP2pManagedTunnelState } from "@t3tools/contracts";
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
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { formatDiagnosticsDuration } from "./DiagnosticsSettings.logic";
import {
  DiagnosticsRefreshButton,
  DiagnosticsTable,
  EmptyRows,
  StatBlock,
  StatsGrid,
} from "./DiagnosticsPrimitives";
import {
  buildConfiguredP2pRoutes,
  buildSanitizedP2pDiagnosticsReport,
  shortenPeerId,
  summarizeClientTunnels,
  type ConfiguredP2pRouteRow,
} from "./P2pDiagnostics.logic";
import { SettingsSection } from "./settingsLayout";

function controlPlaneHostLabel(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function PeerIdValue({ peerId }: { readonly peerId: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "peer ID",
      unavailableMessage: msg("Clipboard API is unavailable while copying peer ID."),
      failureMessage: msg("Failed to copy peer ID to the clipboard."),
    },
    timeout: 1_200,
  });

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Tooltip>
        <TooltipTrigger
          render={
            <span className="min-w-0 truncate font-mono text-2xs text-foreground">
              {shortenPeerId(peerId)}
            </span>
          }
        />
        <TooltipPopup side="top" variant="code">
          {peerId}
        </TooltipPopup>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={isCopied ? gt("Copied peer ID") : gt("Copy peer ID")}
              onClick={() => copyToClipboard(peerId)}
            >
              <CopyIcon className="size-3" />
            </Button>
          }
        />
        <TooltipPopup side="top">{isCopied ? gt("Copied") : gt("Copy peer ID")}</TooltipPopup>
      </Tooltip>
    </div>
  );
}

function MultiaddrList({
  label,
  addresses,
  emptyLabel,
}: {
  readonly label: string;
  readonly addresses: readonly string[];
  readonly emptyLabel: string;
}) {
  return (
    <div className="space-y-1">
      <div className="text-2xs font-medium uppercase tracking-widest text-muted-foreground/70">
        {label}
      </div>
      {addresses.length === 0 ? (
        <div className="text-xs text-muted-foreground">{emptyLabel}</div>
      ) : (
        <ul className="space-y-1 font-mono text-2xs text-foreground">
          {addresses.map((address) => (
            <li key={address} className="break-all">
              {address}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function tunnelStateBadgeVariant(state: ClientTunnelRecord["state"]) {
  switch (state) {
    case "connected":
      return "success" as const;
    case "connecting":
      return "info" as const;
    case "failed":
      return "error" as const;
    case "closed":
      return "secondary" as const;
  }
}

function transportBadgeVariant(transport: "direct" | "relay" | "disconnected") {
  switch (transport) {
    case "direct":
      return "success" as const;
    case "relay":
      return "warning" as const;
    case "disconnected":
      return "error" as const;
  }
}

function SubsectionHeader({ title, count }: { readonly title: string; readonly count?: number }) {
  return (
    <div className="flex items-center justify-between border-t border-border/60 bg-muted/15 px-4 py-2 sm:px-5">
      <h3 className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/80">
        {title}
      </h3>
      {count !== undefined ? (
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">{count}</span>
      ) : null}
    </div>
  );
}

interface OpenConnectionItem {
  readonly id: string;
  readonly status: string;
  readonly direction: "inbound" | "outbound";
  readonly direct: boolean;
  readonly limited: boolean;
  readonly streams: number;
  readonly remoteAddr: string;
}

function OpenConnectionsList({
  title,
  connections,
}: {
  readonly title: string;
  readonly connections: readonly OpenConnectionItem[];
}) {
  const gt = useGT();
  if (connections.length === 0) return null;

  return (
    <div className="space-y-1">
      <div className="text-2xs font-medium uppercase tracking-widest text-muted-foreground/70">
        {title}
      </div>
      <ul className="space-y-1 font-mono text-2xs text-foreground">
        {connections.map((conn) => (
          <li key={conn.id} className="break-all">
            {gt("[{status} · {direction} · {path} · {streams} streams]", {
              status: conn.status,
              direction: conn.direction,
              path: conn.direct && !conn.limited ? gt("direct") : gt("relayed"),
              streams: conn.streams,
            })}{" "}
            {conn.remoteAddr}
          </li>
        ))}
      </ul>
    </div>
  );
}

function tunnelStateLabel(
  state: ClientTunnelRecord["state"],
  gt: ReturnType<typeof useGT>,
): string {
  switch (state) {
    case "connected":
      return gt("Connected");
    case "connecting":
      return gt("Connecting");
    case "failed":
      return gt("Failed");
    case "closed":
      return gt("Closed");
  }
}

function transportLabel(
  transport: "direct" | "relay" | "disconnected",
  gt: ReturnType<typeof useGT>,
): string {
  switch (transport) {
    case "direct":
      return gt("Direct", { $context: "P2P direct connection transport" });
    case "relay":
      return gt("Relay");
    case "disconnected":
      return gt("Disconnected");
  }
}

function managedTunnelStateLabel(
  state: ServerP2pManagedTunnelState,
  gt: ReturnType<typeof useGT>,
): string {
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

function authStatusLabel(
  status: "loading" | "unavailable" | "signed-in" | "signed-out",
  gt: ReturnType<typeof useGT>,
): string {
  switch (status) {
    case "loading":
      return gt("Loading");
    case "unavailable":
      return gt("Unavailable");
    case "signed-in":
      return gt("Signed in");
    case "signed-out":
      return gt("Signed out");
  }
}

function reachabilityStatusLabel(
  status: "reachable" | "unreachable",
  gt: ReturnType<typeof useGT>,
): string {
  return status === "reachable" ? gt("Reachable") : gt("Unreachable");
}

function routeKindLabel(
  routeKind: ConfiguredP2pRouteRow["routeKind"],
  gt: ReturnType<typeof useGT>,
): string {
  switch (routeKind) {
    case "both":
      return gt("Cove Connect + LAN");
    case "managed":
      return gt("Cove Connect");
    case "lan":
      return gt("LAN P2P");
  }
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
  const [isRefreshingClient, setIsRefreshingClient] = useState(false);
  const [expandedTunnelKeys, setExpandedTunnelKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [expandedRouteIds, setExpandedRouteIds] = useState<ReadonlySet<string>>(() => new Set());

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

  const toggleTunnelExpanded = (key: string) => {
    setExpandedTunnelKeys((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleRouteExpanded = (id: string) => {
    setExpandedRouteIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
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
  const pinnedByEnvironment = new Map(
    verifiedPeers.map((pin) => [pin.environmentId, pin.peerId] as const),
  );
  const environmentLabelById = new Map(
    environments.map((env) => [env.environmentId as string, env.label] as const),
  );

  const controlPlaneHost = controlPlaneHostLabel(cloudConfig.relayUrl);
  const hostStat = (() => {
    if (hostData) {
      if (hostData.managedTunnel.running) {
        if (hostData.managedTunnel.state === "connected") {
          return {
            value: gt("Connected ({count})", {
              count: hostData.managedTunnel.readyConnections ?? 0,
            }),
            tone: "default" as const,
          };
        }
        return {
          value: managedTunnelStateLabel(hostData.managedTunnel.state, gt),
          tone:
            hostData.managedTunnel.state === "stopped" ? ("danger" as const) : ("warning" as const),
        };
      }
      if (hostData.managedTunnel.state === "failed") {
        return { value: gt("Failed"), tone: "danger" as const };
      }
      if (hostData.lanHost.enabled) {
        return { value: gt("LAN only"), tone: "default" as const };
      }
      return { value: gt("Not linked"), tone: "default" as const };
    }
    if (environment === null) {
      return { value: gt("No selection"), tone: "default" as const };
    }
    if (environment.connection.phase !== "connected") {
      return { value: gt("Offline"), tone: "warning" as const };
    }
    if (!canReadServerDiagnostics) {
      return { value: gt("Restricted"), tone: "default" as const };
    }
    if (!supportsHostP2pDiagnostics) {
      return { value: gt("Unsupported"), tone: "default" as const };
    }
    return { value: "...", tone: "default" as const };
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

  const hostReachability = hostData ? Option.getOrNull(hostData.reachability) : null;

  return (
    <SettingsSection
      id="p2p-diagnostics"
      title={gt("P2P Connections")}
      headerAction={
        <div className="flex items-center gap-1.5">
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
      <StatsGrid>
        <StatBlock
          label={gt("Client Runtime")}
          value={isDesktop ? gt("Desktop proxy") : gt("Browser (libp2p)")}
          tooltip={
            isDesktop
              ? gt("Connections use the local Desktop libp2p TCP/WebSocket proxy.")
              : browserRuntime
                ? gt("Service Worker: {sw}. Active hosts: {hosts}. Cached assets: {assets}.", {
                    sw: browserRuntime.serviceWorkerControlled
                      ? gt("Active")
                      : browserRuntime.serviceWorkerSupported
                        ? gt("Not controlling page")
                        : gt("Unavailable"),
                    hosts: browserRuntime.activePeerHostCount,
                    assets: browserRuntime.cachedAssetCount,
                  })
                : undefined
          }
          tone={
            !isDesktop && browserRuntime && !browserRuntime.serviceWorkerControlled
              ? "warning"
              : "default"
          }
        />
        <StatBlock
          label={gt("Control Plane")}
          value={controlPlaneHost ?? gt("Not configured")}
          tooltip={
            cloudConfig.relayUrl
              ? gt("{url} · Auth: {status}", {
                  url: cloudConfig.relayUrl,
                  status: authStatusLabel(authStatus, gt),
                })
              : gt("No Cove Connect control plane configured on this client.")
          }
          tone={authStatus === "unavailable" ? "warning" : "default"}
        />
        <StatBlock
          label={gt("Client Tunnels")}
          value={gt("{active} active", { active: summary.active })}
          tooltip={gt(
            "{direct} direct · {relay} relay · {connecting} connecting · {failed} failed",
            {
              direct: summary.direct,
              relay: summary.relay,
              connecting: summary.connecting,
              failed: summary.failed,
            },
          )}
          tone={summary.failed > 0 ? "warning" : "default"}
        />
        <StatBlock label={gt("Host Tunnel")} value={hostStat.value} tone={hostStat.tone} />
      </StatsGrid>

      <SubsectionHeader title={gt("Client Tunnels")} count={clientTunnels.length} />
      {clientTunnels.length > 0 ? (
        <DiagnosticsTable
          headers={[
            gt("Target"),
            gt("State"),
            gt("Transport"),
            gt("Peer ID"),
            gt("Connections"),
            gt("Actions"),
          ]}
          minTableWidth="min-w-[820px]"
        >
          {clientTunnels.map((tunnel) => {
            const expanded = expandedTunnelKeys.has(tunnel.key);
            const envLabel =
              tunnel.environmentId !== null
                ? (environmentLabelById.get(tunnel.environmentId) ?? tunnel.environmentId)
                : shortenPeerId(tunnel.peerId);
            const openConnectionsCount =
              tunnel.live?.connections.filter((connection) => connection.status === "open")
                .length ?? null;
            const hasPin =
              tunnel.environmentId !== null && pinnedByEnvironment.has(tunnel.environmentId);

            return (
              <Fragment key={tunnel.key}>
                <tr className="hover:bg-muted/15">
                  <td className="px-4 py-3 align-middle first:sm:pl-5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-foreground">{envLabel}</span>
                      <Badge size="sm" variant="outline">
                        {tunnel.kind === "managed" ? gt("Cove Connect") : gt("LAN")}
                      </Badge>
                    </div>
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <Badge size="sm" variant={tunnelStateBadgeVariant(tunnel.state)}>
                      {tunnelStateLabel(tunnel.state, gt)}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 align-middle">
                    {tunnel.live ? (
                      <Badge size="sm" variant={transportBadgeVariant(tunnel.live.transport)}>
                        {transportLabel(tunnel.live.transport, gt)}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <PeerIdValue peerId={tunnel.peerId} />
                  </td>
                  <td className="px-4 py-3 align-middle font-mono tabular-nums text-foreground">
                    {openConnectionsCount !== null ? openConnectionsCount : "-"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-middle last:sm:pr-5">
                    <div className="flex items-center justify-end gap-1">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon-micro"
                              variant="ghost-muted"
                              aria-label={expanded ? gt("Hide details") : gt("Show details")}
                              aria-expanded={expanded}
                              onClick={() => toggleTunnelExpanded(tunnel.key)}
                            >
                              {expanded ? (
                                <ChevronDownIcon className="size-3.5" />
                              ) : (
                                <ChevronRightIcon className="size-3.5" />
                              )}
                            </Button>
                          }
                        />
                        <TooltipPopup side="top">
                          {expanded ? gt("Hide details") : gt("Show details")}
                        </TooltipPopup>
                      </Tooltip>
                      {tunnel.environmentId !== null ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon-micro"
                                variant="ghost-muted"
                                aria-label={gt("Retry connection")}
                                onClick={() => {
                                  const targetId = tunnel.environmentId;
                                  if (targetId !== null) {
                                    void retryEnvironment(EnvironmentId.make(targetId));
                                  }
                                }}
                              >
                                <RotateCcwIcon className="size-3" />
                              </Button>
                            }
                          />
                          <TooltipPopup side="top">{gt("Retry connection")}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                      {hasPin && tunnel.environmentId !== null ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon-micro"
                                variant="ghost-muted"
                                aria-label={gt("Forget verified peer")}
                                onClick={() => {
                                  const targetId = tunnel.environmentId;
                                  if (targetId !== null) {
                                    forgetVerifiedPeer(targetId);
                                  }
                                }}
                              >
                                <Trash2Icon className="size-3" />
                              </Button>
                            }
                          />
                          <TooltipPopup side="top">{gt("Forget verified peer")}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                    </div>
                  </td>
                </tr>
                {expanded ? (
                  <tr className="bg-muted/10">
                    <td colSpan={6} className="space-y-4 px-4 py-3 sm:px-5">
                      {tunnel.lastError || tunnel.live?.lastError ? (
                        <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                          <span className="break-all">
                            {tunnel.lastError ?? tunnel.live?.lastError}
                          </span>
                        </div>
                      ) : null}

                      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-xs sm:grid-cols-3">
                        <div>
                          <dt className="text-2xs uppercase tracking-widest text-muted-foreground/70">
                            <T>Local Peer ID</T>
                          </dt>
                          <dd className="mt-0.5 break-all font-mono text-2xs text-foreground">
                            {tunnel.live?.localPeerId ?? "-"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-2xs uppercase tracking-widest text-muted-foreground/70">
                            <T>Mode</T>
                          </dt>
                          <dd className="mt-0.5 font-mono text-2xs text-foreground">
                            {tunnel.live?.mode ?? tunnel.kind}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-2xs uppercase tracking-widest text-muted-foreground/70">
                            <T>Discovery URL</T>
                          </dt>
                          <dd className="mt-0.5 break-all font-mono text-2xs text-foreground">
                            {tunnel.discoveryBaseUrl ?? "-"}
                          </dd>
                        </div>
                      </dl>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <MultiaddrList
                          label={gt("Direct Multiaddrs")}
                          addresses={tunnel.live?.directMultiaddrs ?? tunnel.directMultiaddrs}
                          emptyLabel={gt("None")}
                        />
                        <MultiaddrList
                          label={gt("Relay Multiaddrs")}
                          addresses={tunnel.live?.relayMultiaddrs ?? tunnel.relayMultiaddrs}
                          emptyLabel={gt("None")}
                        />
                      </div>

                      {tunnel.live?.discoveredMultiaddrs &&
                      tunnel.live.discoveredMultiaddrs.length > 0 ? (
                        <MultiaddrList
                          label={gt("Discovered mDNS Multiaddrs")}
                          addresses={tunnel.live.discoveredMultiaddrs}
                          emptyLabel={gt("None")}
                        />
                      ) : null}

                      {tunnel.live ? (
                        <OpenConnectionsList
                          title={gt("Open libp2p Connections")}
                          connections={tunnel.live.connections}
                        />
                      ) : null}

                      {tunnel.live && tunnel.live.attempts.length > 0 ? (
                        <div className="space-y-1">
                          <div className="text-2xs font-medium uppercase tracking-widest text-muted-foreground/70">
                            <T>Recent Dial Attempts</T>
                          </div>
                          <ul className="space-y-1 font-mono text-2xs">
                            {tunnel.live.attempts.map((attempt) => (
                              <li
                                key={`${attempt.at}:${attempt.phase}:${attempt.outcome}:${attempt.durationMs}:${attempt.remoteAddr ?? ""}:${attempt.error ?? ""}:${attempt.addresses.join(",")}`}
                                className={
                                  attempt.outcome === "error"
                                    ? "break-all text-destructive"
                                    : "break-all text-muted-foreground"
                                }
                              >
                                {attempt.phase} · {attempt.outcome} ·{" "}
                                {formatDiagnosticsDuration(attempt.durationMs)}
                                {attempt.remoteAddr ? ` · ${attempt.remoteAddr}` : ""}
                                {attempt.error ? `: ${attempt.error}` : ""}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </DiagnosticsTable>
      ) : (
        <EmptyRows label={gt("No active or recent P2P client tunnels.")} />
      )}

      <SubsectionHeader title={gt("Configured P2P Routes")} count={configuredRoutes.length} />
      {configuredRoutes.length > 0 ? (
        <DiagnosticsTable
          headers={[
            gt("Environment"),
            gt("Route"),
            gt("Status"),
            gt("Peer ID"),
            gt("Multiaddrs"),
            gt("Actions"),
          ]}
          minTableWidth="min-w-[820px]"
        >
          {configuredRoutes.map((route) => {
            const expanded = expandedRouteIds.has(route.environmentId);
            const statusSummary = [
              route.connectionPhase,
              route.discoveryAvailability ? `discovery:${route.discoveryAvailability}` : null,
              route.discoveryEndpointFailure ?? route.discoveryOfflineReason,
            ]
              .filter(Boolean)
              .join(" · ");

            return (
              <Fragment key={route.environmentId}>
                <tr className="hover:bg-muted/15">
                  <td className="px-4 py-3 align-middle first:sm:pl-5">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium text-foreground">{route.label}</span>
                      {!route.enabled ? (
                        <Badge size="sm" variant="secondary">
                          <T>Off</T>
                        </Badge>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-3 align-middle text-muted-foreground">
                    <span>{routeKindLabel(route.routeKind, gt)}</span>
                    {route.transportMode ? (
                      <span className="ml-1.5 font-mono text-2xs">({route.transportMode})</span>
                    ) : null}
                  </td>
                  <td className="max-w-[260px] px-4 py-3 align-middle text-xs">
                    <div className="truncate font-mono text-2xs text-foreground">
                      {statusSummary}
                    </div>
                    {route.discoveryError ? (
                      <div className="truncate text-2xs text-destructive">
                        {route.discoveryError}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <div className="flex items-center gap-1.5">
                      {route.peerId ? (
                        <PeerIdValue peerId={route.peerId} />
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                      {route.pinMatches === true ? (
                        <Badge size="sm" variant="success">
                          <T>Pinned</T>
                        </Badge>
                      ) : route.pinMatches === false ? (
                        <Badge size="sm" variant="warning">
                          <T>Pin mismatch</T>
                        </Badge>
                      ) : null}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-middle font-mono text-2xs tabular-nums text-muted-foreground">
                    {gt("{direct} direct · {relay} relay", {
                      direct: route.directMultiaddrs.length,
                      relay: route.relayMultiaddrs.length,
                    })}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-middle last:sm:pr-5">
                    <div className="flex items-center justify-end gap-1">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon-micro"
                              variant="ghost-muted"
                              aria-label={expanded ? gt("Hide addresses") : gt("Show addresses")}
                              aria-expanded={expanded}
                              onClick={() => toggleRouteExpanded(route.environmentId)}
                            >
                              {expanded ? (
                                <ChevronDownIcon className="size-3.5" />
                              ) : (
                                <ChevronRightIcon className="size-3.5" />
                              )}
                            </Button>
                          }
                        />
                        <TooltipPopup side="top">
                          {expanded ? gt("Hide addresses") : gt("Show addresses")}
                        </TooltipPopup>
                      </Tooltip>
                      {route.enabled ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon-micro"
                                variant="ghost-muted"
                                aria-label={gt("Retry connection")}
                                onClick={() =>
                                  void retryEnvironment(EnvironmentId.make(route.environmentId))
                                }
                              >
                                <RotateCcwIcon className="size-3" />
                              </Button>
                            }
                          />
                          <TooltipPopup side="top">{gt("Retry connection")}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                      {route.pinnedPeerId !== null ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon-micro"
                                variant="ghost-muted"
                                aria-label={gt("Forget verified peer")}
                                onClick={() => forgetVerifiedPeer(route.environmentId)}
                              >
                                <Trash2Icon className="size-3" />
                              </Button>
                            }
                          />
                          <TooltipPopup side="top">{gt("Forget verified peer")}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                    </div>
                  </td>
                </tr>
                {expanded ? (
                  <tr className="bg-muted/10">
                    <td colSpan={6} className="space-y-3 px-4 py-3 sm:px-5">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <MultiaddrList
                          label={gt("Direct Multiaddrs")}
                          addresses={route.directMultiaddrs}
                          emptyLabel={gt("None")}
                        />
                        <MultiaddrList
                          label={gt("Relay Multiaddrs")}
                          addresses={route.relayMultiaddrs}
                          emptyLabel={gt("None")}
                        />
                      </div>
                      {route.discoveryBaseUrl ? (
                        <div className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">
                            <T>LAN discovery origin:</T>
                          </span>{" "}
                          <span className="font-mono text-2xs">{route.discoveryBaseUrl}</span>
                        </div>
                      ) : null}
                      {route.pinnedPeerId ? (
                        <div className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">
                            <T>Pinned peer ID:</T>
                          </span>{" "}
                          <span className="break-all font-mono text-2xs">{route.pinnedPeerId}</span>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </DiagnosticsTable>
      ) : (
        <EmptyRows label={gt("No Cove Connect or LAN P2P routes configured.")} />
      )}

      {environmentId !== null ? (
        <>
          <SubsectionHeader title={gt("Host P2P Status")} />
          {hostError ? (
            <div className="flex items-start gap-2 border-t border-border/60 px-4 py-3 text-xs text-destructive sm:px-5">
              <AlertTriangleIcon className="size-3.5 h-lh shrink-0" />
              <span>{hostError}</span>
            </div>
          ) : !canReadServerDiagnostics ? (
            <EmptyRows
              label={gt(
                "Connect this environment with diagnostics access to inspect host P2P state.",
              )}
            />
          ) : !supportsHostP2pDiagnostics ? (
            <EmptyRows
              label={gt(
                "This environment does not support host P2P diagnostics. Update the host server to inspect its tunnel state.",
              )}
            />
          ) : hostData ? (
            <div className="space-y-4 border-t border-border/60 px-4 py-4 text-xs sm:px-5">
              {hostData.managedTunnel.lastError ? (
                <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                  <span className="break-all">{hostData.managedTunnel.lastError}</span>
                </div>
              ) : null}

              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
                <div>
                  <dt className="text-2xs uppercase tracking-widest text-muted-foreground/70">
                    <T>Managed Tunnel</T>
                  </dt>
                  <dd className="mt-1 flex items-center gap-2 font-mono text-2xs text-foreground">
                    <span>{managedTunnelStateLabel(hostData.managedTunnel.state, gt)}</span>
                    <span>·</span>
                    <span>{hostData.managedTunnel.enableP2p ? "p2p" : "relay-only"}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-2xs uppercase tracking-widest text-muted-foreground/70">
                    <T>Host Peer ID</T>
                  </dt>
                  <dd className="mt-1">
                    {hostData.managedTunnel.peerId ? (
                      <PeerIdValue peerId={hostData.managedTunnel.peerId} />
                    ) : (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-2xs uppercase tracking-widest text-muted-foreground/70">
                    <T>Ready Relay Connections</T>
                  </dt>
                  <dd className="mt-1 font-mono text-2xs text-foreground">
                    {hostData.managedTunnel.readyConnections ?? "-"}
                  </dd>
                </div>
                <div>
                  <dt className="text-2xs uppercase tracking-widest text-muted-foreground/70">
                    <T>Control Plane URL</T>
                  </dt>
                  <dd className="mt-1 break-all font-mono text-2xs text-foreground">
                    {hostData.managedTunnel.relayUrl ?? "-"}
                  </dd>
                </div>
                <div>
                  <dt className="text-2xs uppercase tracking-widest text-muted-foreground/70">
                    <T>Local Origin</T>
                  </dt>
                  <dd className="mt-1 break-all font-mono text-2xs text-foreground">
                    {hostData.managedTunnel.localOrigin ?? "-"}
                  </dd>
                </div>
                <div>
                  <dt className="text-2xs uppercase tracking-widest text-muted-foreground/70">
                    <T>LAN P2P Host</T>
                  </dt>
                  <dd className="mt-1 flex items-center gap-2">
                    <Badge size="sm" variant={hostData.lanHost.enabled ? "success" : "secondary"}>
                      {hostData.lanHost.enabled ? gt("Enabled") : gt("Disabled")}
                    </Badge>
                    {hostData.lanHost.peerId ? (
                      <PeerIdValue peerId={hostData.lanHost.peerId} />
                    ) : null}
                  </dd>
                </div>
              </dl>

              {hostReachability ? (
                <div className="rounded-md border border-border/60 bg-muted/15 px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground/80">
                      <T>Latest Reachability Probe</T>
                    </span>
                    <Badge
                      size="sm"
                      variant={hostReachability.status === "reachable" ? "success" : "error"}
                    >
                      {reachabilityStatusLabel(hostReachability.status, gt)}
                    </Badge>
                    {hostReachability.status === "unreachable" ? (
                      <span className="font-mono text-2xs text-muted-foreground">
                        {hostReachability.cause}
                      </span>
                    ) : null}
                  </div>
                  {hostReachability.status === "unreachable" ? (
                    <div className="mt-1.5 space-y-1 text-xs text-muted-foreground">
                      <p className="text-foreground">{hostReachability.reason}</p>
                      {hostReachability.hint ? <p>{hostReachability.hint}</p> : null}
                      <p className="font-mono text-2xs">{hostReachability.fix}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <MultiaddrList
                  label={gt("Circuit Relay Multiaddrs")}
                  addresses={hostData.managedTunnel.circuitMultiaddrs}
                  emptyLabel={gt("None")}
                />
                <MultiaddrList
                  label={gt("Host Direct Multiaddrs")}
                  addresses={hostData.managedTunnel.directMultiaddrs}
                  emptyLabel={gt("None")}
                />
                <MultiaddrList
                  label={gt("LAN Host Multiaddrs")}
                  addresses={hostData.lanHost.directMultiaddrs}
                  emptyLabel={gt("None")}
                />
              </div>

              <OpenConnectionsList
                title={gt("Host Open libp2p Connections")}
                connections={hostData.managedTunnel.connections}
              />
            </div>
          ) : (
            <EmptyRows label={gt("Loading host P2P diagnostics...")} />
          )}
        </>
      ) : null}
    </SettingsSection>
  );
}
