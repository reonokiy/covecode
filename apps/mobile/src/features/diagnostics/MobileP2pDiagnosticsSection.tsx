import { useAtomValue } from "@effect/atom-react";
import type { ClientTunnelRecord } from "@t3tools/client-runtime/relay";
import {
  AuthDiagnosticsReadScope,
  type EnvironmentId,
  type ServerP2pManagedTunnelState,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";

import { StatusPill, type StatusTone } from "../../components/StatusPill";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { environmentCatalog } from "../../connection/catalog";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  clearVerifiedPeer,
  environmentTunnels,
  listVerifiedPeers,
  type VerifiedPeerPin,
} from "../cloud/environmentTunnel";
import { resolveCloudPublicConfig } from "../cloud/publicConfig";
import { useMobileCloudAuth } from "../cloud/useMobileCloudAuth";
import { SettingsSection } from "../settings/components/SettingsSection";
import {
  buildMobileP2pRoutes,
  formatMobileP2pDiagnosticsReport,
  pickMobileDiagnosticHostId,
  shortenPeerId,
  summarizeMobileClientTunnels,
  type MobileP2pRouteSummary,
} from "./p2p-diagnostics-model";

const catalogEnvironmentsAtom = Atom.make((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  return [...catalog.entries.entries()].map(([environmentId, entry]) => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    const connectionPhase =
      presentation?.connection.phase ?? (entry.enabled ? "offline" : "disabled");
    return {
      environmentId,
      label: presentation?.entry.target.label ?? entry.target.label,
      entry,
      connectionPhase,
      connected: connectionPhase === "connected",
      supportsP2pDiagnostics:
        presentation?.serverConfig?.environment.capabilities.p2pDiagnostics === true,
    };
  });
}).pipe(Atom.withLabel("mobile:p2p-diagnostics:catalog-environments"));

function controlPlaneHostLabel(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function tunnelStateTone(
  state: ClientTunnelRecord["state"],
  gt: ReturnType<typeof useGT>,
): StatusTone {
  switch (state) {
    case "connected":
      return {
        label: gt("Connected", { $context: "p2p tunnel state" }),
        pillClassName: "bg-adaptive-emerald-500-a12-a16",
        textClassName: "text-adaptive-emerald-700-300",
      };
    case "connecting":
      return {
        label: gt("Connecting", { $context: "p2p tunnel state" }),
        pillClassName: "bg-update",
        textClassName: "text-update-foreground",
      };
    case "failed":
      return {
        label: gt("Failed", { $context: "p2p tunnel state" }),
        pillClassName: "bg-danger",
        textClassName: "text-danger-foreground",
      };
    case "closed":
      return {
        label: gt("Closed", { $context: "p2p tunnel state" }),
        pillClassName: "bg-subtle",
        textClassName: "text-foreground-secondary",
      };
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
  status: "signed-in" | "signed-out" | "loading",
  gt: ReturnType<typeof useGT>,
): string {
  switch (status) {
    case "loading":
      return gt("Loading");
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
  routeKind: MobileP2pRouteSummary["routeKind"],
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

export function MobileP2pDiagnosticsSection({
  app,
}: {
  readonly app: { readonly version: string; readonly build: string };
}) {
  const gt = useGT();
  const cloudConfig = resolveCloudPublicConfig();
  const cloudAuth = useMobileCloudAuth();
  const catalogEnvironments = useAtomValue(catalogEnvironmentsAtom);
  const discovery = useAtomValue(relayEnvironmentDiscovery.stateValueAtom);
  const refreshRelayDiscovery = useAtomCommand(relayEnvironmentDiscovery.refresh, {
    reportFailure: false,
  });
  const readableEnvironmentIds = useEnvironmentsWithScope(
    catalogEnvironments,
    AuthDiagnosticsReadScope,
  );

  const [clientTunnels, setClientTunnels] = useState<readonly ClientTunnelRecord[]>([]);
  const [verifiedPeers, setVerifiedPeers] = useState<readonly VerifiedPeerPin[]>([]);
  const [refreshingClient, setRefreshingClient] = useState(false);
  const [preferredHostId, setPreferredHostId] = useState<EnvironmentId | null>(null);
  const [copied, setCopied] = useState(false);

  const authStatus: "signed-in" | "signed-out" | "loading" = !cloudAuth.isLoaded
    ? "loading"
    : cloudAuth.isSignedIn
      ? "signed-in"
      : "signed-out";

  const knownEnvironmentIds = [
    ...new Set([
      ...catalogEnvironments.map((environment) => environment.environmentId as string),
      ...discovery.environments.keys(),
      ...clientTunnels.flatMap((tunnel) =>
        tunnel.environmentId === null ? [] : [tunnel.environmentId],
      ),
    ]),
  ];
  const knownIdsKey = knownEnvironmentIds.sort().join("\u0000");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external libp2p tunnel lifecycle updates and refreshes live snapshots
  useEffect(() => {
    let cancelled = false;
    const ids = knownIdsKey.length > 0 ? knownIdsKey.split("\u0000") : [];

    const syncSnapshot = () => {
      void Promise.all([environmentTunnels.snapshot(), listVerifiedPeers(ids)]).then(
        ([tunnels, pins]) => {
          if (cancelled) return;
          setClientTunnels(tunnels);
          setVerifiedPeers(pins);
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
  }, [knownIdsKey]);

  const hostCandidates = catalogEnvironments.map((environment) => ({
    environmentId: environment.environmentId,
    label: environment.label,
    connected: environment.connected,
    supportsP2pDiagnostics: environment.supportsP2pDiagnostics,
    canReadDiagnostics: readableEnvironmentIds.has(environment.environmentId),
  }));

  const selectedHostId = pickMobileDiagnosticHostId(hostCandidates, preferredHostId);
  const selectedHost =
    hostCandidates.find((candidate) => candidate.environmentId === selectedHostId) ?? null;

  const hostQuery = useEnvironmentQuery(
    selectedHost &&
      selectedHost.connected &&
      selectedHost.canReadDiagnostics &&
      selectedHost.supportsP2pDiagnostics
      ? serverEnvironment.p2pDiagnostics({ environmentId: selectedHost.environmentId, input: {} })
      : null,
  );

  const summary = summarizeMobileClientTunnels(clientTunnels);
  const configuredRoutes = buildMobileP2pRoutes(catalogEnvironments, discovery, verifiedPeers);
  const environmentLabelById = new Map(
    catalogEnvironments.map((environment) => [
      environment.environmentId as string,
      environment.label,
    ]),
  );

  const refreshAll = () => {
    setCopied(false);
    setRefreshingClient(true);
    const ids = knownIdsKey.length > 0 ? knownIdsKey.split("\u0000") : [];
    void Promise.all([environmentTunnels.snapshot(), listVerifiedPeers(ids)]).then(
      ([tunnels, pins]) => {
        setClientTunnels(tunnels);
        setVerifiedPeers(pins);
        setRefreshingClient(false);
      },
      () => {
        setRefreshingClient(false);
      },
    );
    if (cloudConfig.relay.url !== null) {
      void refreshRelayDiscovery();
    }
    if (
      selectedHost &&
      selectedHost.connected &&
      selectedHost.canReadDiagnostics &&
      selectedHost.supportsP2pDiagnostics
    ) {
      hostQuery.refresh();
    }
  };

  const confirmForgetVerifiedPeer = (route: MobileP2pRouteSummary) => {
    Dialog.confirm({
      title: gt("Forget verified peer"),
      message: gt(
        "Remove the saved peer ID pin for {label}? The next tunnel connection will ask to verify it again.",
        { label: route.label },
      ),
      confirmText: gt("Forget pin"),
      destructive: true,
      onConfirm: () => {
        const ids = knownIdsKey.length > 0 ? knownIdsKey.split("\u0000") : [];
        void clearVerifiedPeer(route.environmentId)
          .then(() => listVerifiedPeers(ids))
          .then((pins) => {
            setVerifiedPeers(pins);
          });
      },
    });
  };

  const copyReport = () => {
    const report = formatMobileP2pDiagnosticsReport({
      app: { ...app, os: Platform.OS },
      controlPlane: {
        url: cloudConfig.relay.url,
        authStatus,
      },
      discovery: {
        listed: discovery.listed,
        refreshing: discovery.refreshing,
        offline: discovery.offline,
        error: Option.match(discovery.error, {
          onNone: () => null,
          onSome: (err) => err.message,
        }),
      },
      selectedEnvironmentId: selectedHostId,
      clientTunnels,
      configuredRoutes,
      verifiedPeers,
      hostDiagnostics: hostQuery.data,
    });
    void tryCopyTextWithHaptic(report, { target: "P2P diagnostics report" }).then((ok) => {
      if (ok) setCopied(true);
    });
  };

  const controlPlaneHost = controlPlaneHostLabel(cloudConfig.relay.url);
  const discoveryError = Option.match(discovery.error, {
    onNone: () => null,
    onSome: (err) => err.message,
  });
  const connectedHosts = hostCandidates.filter((candidate) => candidate.connected);
  const hostData = hostQuery.data;
  const hostReachability = hostData ? Option.getOrNull(hostData.reachability) : null;
  const pinnedRoutes = configuredRoutes.filter((route) => route.pinnedPeerId !== null);

  const hostStatusValue = (() => {
    if (hostData) {
      if (hostData.managedTunnel.running) {
        return hostData.managedTunnel.state === "connected"
          ? gt("Connected ({count} relay)", { count: hostData.managedTunnel.readyConnections ?? 0 })
          : managedTunnelStateLabel(hostData.managedTunnel.state, gt);
      }
      if (hostData.managedTunnel.state === "failed") return gt("Failed");
      if (hostData.lanHost.enabled) return gt("LAN only");
      return gt("Not linked");
    }
    if (!selectedHost) return gt("None connected");
    if (!selectedHost.connected) return gt("Offline");
    if (!selectedHost.canReadDiagnostics) return gt("Restricted");
    if (!selectedHost.supportsP2pDiagnostics) return gt("Unsupported");
    if (hostQuery.error) return gt("Failed");
    return gt("Loading...");
  })();

  return (
    <>
      <SettingsSection title={gt("P2P connections")}>
        <ListRowLayout
          icon="cloud"
          label={gt("Control plane")}
          description={authStatusLabel(authStatus, gt)}
          detail={controlPlaneHost ?? gt("Not configured")}
        />
        <View className="border-t border-border-subtle">
          <ListRowLayout
            icon="wifi"
            label={gt("Discovery")}
            description={
              discoveryError ??
              (discovery.refreshing
                ? gt("Refreshing Cove Connect endpoints...")
                : discovery.offline
                  ? gt("Offline")
                  : discovery.listed
                    ? gt("Listed")
                    : gt("Not listed"))
            }
            detail={gt("{count} endpoints", { count: discovery.environments.size })}
          />
        </View>
        <View className="border-t border-border-subtle">
          <ListRowLayout
            icon="server.rack"
            label={gt("Client tunnels")}
            description={gt(
              "{direct} direct · {relay} relay · {connecting} connecting · {failed} failed",
              {
                direct: summary.direct,
                relay: summary.relay,
                connecting: summary.connecting,
                failed: summary.failed,
              },
            )}
            detail={gt("{active} active", { active: summary.active })}
          />
        </View>
        <View className="border-t border-border-subtle">
          <ListRowLayout
            icon="server.rack"
            label={gt("Host tunnel")}
            description={selectedHost ? selectedHost.label : gt("No connected environment")}
            detail={hostStatusValue}
          />
        </View>
      </SettingsSection>

      <SettingsSection
        title={gt("Active & recent tunnels")}
        trailing={
          clientTunnels.length > 0 ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {String(clientTunnels.length)}
            </Text>
          ) : null
        }
      >
        {clientTunnels.length === 0 ? (
          <View className="px-4 py-4">
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("No active or recent P2P client tunnels.")}
            </Text>
          </View>
        ) : (
          clientTunnels.map((tunnel, index) => {
            const label =
              tunnel.environmentId !== null
                ? (environmentLabelById.get(tunnel.environmentId) ?? tunnel.environmentId)
                : shortenPeerId(tunnel.peerId);
            const openConnectionsCount =
              tunnel.live?.connections.filter((connection) => connection.status === "open")
                .length ?? 0;
            const details: string[] = [
              tunnel.kind === "managed" ? gt("Cove Connect") : gt("LAN"),
              shortenPeerId(tunnel.peerId),
              gt("{direct} direct · {relay} relay", {
                direct: tunnel.directMultiaddrs.length,
                relay: tunnel.relayMultiaddrs.length,
              }),
            ];
            if (tunnel.live) {
              details.push(
                gt("{transport} · {open} open", {
                  transport: transportLabel(tunnel.live.transport, gt),
                  open: openConnectionsCount,
                }),
              );
            }
            const errorLine = tunnel.lastError ?? tunnel.live?.lastError;
            if (errorLine) details.push(errorLine);

            return (
              <View
                key={tunnel.key}
                className={index > 0 ? "border-t border-border-subtle" : undefined}
              >
                <ListRowLayout
                  label={label}
                  description={details.join(" · ")}
                  accessory={<StatusPill {...tunnelStateTone(tunnel.state, gt)} size="compact" />}
                />
              </View>
            );
          })
        )}
      </SettingsSection>

      <SettingsSection
        title={gt("Configured P2P routes")}
        trailing={
          configuredRoutes.length > 0 ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {String(configuredRoutes.length)}
            </Text>
          ) : null
        }
      >
        {configuredRoutes.length === 0 ? (
          <View className="px-4 py-4">
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("No Cove Connect or LAN P2P routes configured.")}
            </Text>
          </View>
        ) : (
          configuredRoutes.map((route, index) => {
            const metaParts: string[] = [
              routeKindLabel(route.routeKind, gt),
              route.connectionPhase,
              gt("{direct} direct · {relay} relay", {
                direct: route.directMultiaddrs.length,
                relay: route.relayMultiaddrs.length,
              }),
            ];
            if (route.discoveryAvailability) {
              metaParts.push(gt("discovery: {status}", { status: route.discoveryAvailability }));
            }
            if (route.peerId) {
              metaParts.push(shortenPeerId(route.peerId));
            }
            if (route.pinMatches === true) {
              metaParts.push(gt("Pinned", { $context: "verified peer ID pin" }));
            } else if (route.pinMatches === false) {
              metaParts.push(gt("Pin mismatch"));
            }
            if (route.discoveryEndpointFailure ?? route.discoveryOfflineReason) {
              metaParts.push(route.discoveryEndpointFailure ?? route.discoveryOfflineReason ?? "");
            }
            if (route.discoveryError) {
              metaParts.push(route.discoveryError);
            }

            return (
              <View
                key={route.environmentId}
                className={index > 0 ? "border-t border-border-subtle" : undefined}
              >
                <ListRowLayout
                  label={route.label}
                  description={metaParts.filter(Boolean).join(" · ")}
                  detail={!route.enabled ? gt("Off") : undefined}
                />
              </View>
            );
          })
        )}
      </SettingsSection>

      {pinnedRoutes.length > 0 ? (
        <SettingsSection title={gt("Verified peer pins")}>
          {pinnedRoutes.map((route, index) => (
            <View
              key={route.environmentId}
              className={index > 0 ? "border-t border-border-subtle" : undefined}
            >
              <SettingsActionRow
                icon="trash"
                tone="danger"
                label={gt("Forget peer pin: {label}", { label: route.label })}
                description={route.pinnedPeerId ? shortenPeerId(route.pinnedPeerId) : undefined}
                onPress={() => confirmForgetVerifiedPeer(route)}
              />
            </View>
          ))}
        </SettingsSection>
      ) : null}

      <SettingsSection title={gt("Host P2P status")}>
        {connectedHosts.length > 1
          ? connectedHosts.map((candidate, index) => (
              <ListChoiceRow
                key={candidate.environmentId}
                label={candidate.label}
                selected={candidate.environmentId === selectedHostId}
                separated={index > 0}
                onPress={() => setPreferredHostId(candidate.environmentId)}
              />
            ))
          : null}

        {selectedHost === null ? (
          <View className="px-4 py-4">
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("Connect an environment to inspect host P2P diagnostics.")}
            </Text>
          </View>
        ) : !selectedHost.connected ? (
          <View className="px-4 py-4">
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("Connect this environment to inspect host P2P diagnostics.")}
            </Text>
          </View>
        ) : !selectedHost.canReadDiagnostics ? (
          <View className="px-4 py-4">
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("Diagnostics access is required to inspect host P2P state.")}
            </Text>
          </View>
        ) : !selectedHost.supportsP2pDiagnostics ? (
          <View className="px-4 py-4">
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("Update the host server to inspect host P2P diagnostics.")}
            </Text>
          </View>
        ) : hostQuery.error ? (
          <View className="px-4 py-4">
            <Text textRole="footnote" className="text-danger-foreground">
              {hostQuery.error}
            </Text>
          </View>
        ) : hostData ? (
          <>
            <View
              className={connectedHosts.length > 1 ? "border-t border-border-subtle" : undefined}
            >
              <ListRowLayout
                label={gt("Managed tunnel")}
                description={
                  hostData.managedTunnel.lastError ??
                  (hostData.managedTunnel.peerId
                    ? shortenPeerId(hostData.managedTunnel.peerId)
                    : gt("No host peer ID"))
                }
                detail={gt("{state} · {mode}", {
                  state: managedTunnelStateLabel(hostData.managedTunnel.state, gt),
                  mode: hostData.managedTunnel.enableP2p ? "p2p" : "relay-only",
                })}
              />
            </View>
            <View className="border-t border-border-subtle">
              <ListRowLayout
                label={gt("LAN P2P host")}
                description={
                  hostData.lanHost.peerId
                    ? shortenPeerId(hostData.lanHost.peerId)
                    : gt("No LAN peer active")
                }
                detail={hostData.lanHost.enabled ? gt("Enabled") : gt("Disabled")}
              />
            </View>
            <View className="border-t border-border-subtle">
              <ListRowLayout
                label={gt("Host addresses & connections")}
                description={gt(
                  "{circuit} circuit · {direct} direct · {lan} LAN · {open} open connections",
                  {
                    circuit: hostData.managedTunnel.circuitMultiaddrs.length,
                    direct: hostData.managedTunnel.directMultiaddrs.length,
                    lan: hostData.lanHost.directMultiaddrs.length,
                    open: hostData.managedTunnel.connections.length,
                  },
                )}
                detail={gt("{count} relay", {
                  count: hostData.managedTunnel.readyConnections ?? 0,
                })}
              />
            </View>
            {hostReachability ? (
              <View className="border-t border-border-subtle">
                <ListRowLayout
                  label={gt("Reachability probe")}
                  description={
                    hostReachability.status === "unreachable"
                      ? [hostReachability.reason, hostReachability.hint, hostReachability.fix]
                          .filter(Boolean)
                          .join(" · ")
                      : gt("Relay reachability verified")
                  }
                  detail={reachabilityStatusLabel(hostReachability.status, gt)}
                />
              </View>
            ) : null}
          </>
        ) : (
          <View className="px-4 py-4">
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("Loading host P2P diagnostics...")}
            </Text>
          </View>
        )}
      </SettingsSection>

      <SettingsSection title={gt("P2P actions")}>
        <SettingsActionRow
          icon="arrow.clockwise"
          label={gt("Refresh P2P diagnostics")}
          loading={refreshingClient || hostQuery.isPending || discovery.refreshing}
          onPress={refreshAll}
        />
        <View className="border-t border-border-subtle">
          <SettingsActionRow
            icon={copied ? "checkmark" : "doc.on.doc"}
            label={copied ? gt("Copied") : gt("Copy P2P report")}
            onPress={copyReport}
          />
        </View>
      </SettingsSection>
    </>
  );
}
