import { isLocalLoopbackHost, normalizeHostname } from "./hostClassification.ts";
import { parseUrl } from "./url.ts";

export interface Libp2pPeerAddress {
  readonly peerId: string;
  readonly relayOrigin?: string;
  readonly relayMultiaddrs: ReadonlyArray<string>;
  readonly directMultiaddrs: ReadonlyArray<string>;
}

const LIBP2P_PEER_ID_RE = /^[1-9A-HJ-NP-Za-km-z]{32,128}$/u;
// Avoid `new URL("libp2p://...")`: WHATWG URL lowercases hostnames and corrupts Base58btc peer IDs.
const LIBP2P_PEER_URL_RE = /^libp2p:\/\/([1-9A-HJ-NP-Za-km-z]{32,128})\/?(?:\?([^#]*))?$/u;
const MAX_RELAY_MULTIADDRS = 16;
const MAX_DIRECT_MULTIADDRS = 8;

function normalizeRelayOrigin(raw: string): string | null {
  const parsed = parseUrl(raw.trim());
  if (!parsed || parsed.username.length > 0 || parsed.password.length > 0) {
    return null;
  }
  const isAllowedProtocol =
    parsed.protocol === "https:" ||
    (parsed.protocol === "http:" && isLocalLoopbackHost(parsed.hostname));
  return isAllowedProtocol ? parsed.origin : null;
}

function isLoopbackOrigin(origin: string): boolean {
  const parsed = parseUrl(origin);
  return parsed !== null && isLocalLoopbackHost(parsed.hostname);
}

function isLoopbackMultiaddr(addr: string): boolean {
  const parts = addr.trim().toLowerCase().split("/");
  const protocol = parts[1];
  const host = parts[2];
  if (protocol === undefined || host === undefined || host.length === 0) {
    return false;
  }
  if (protocol === "ip4" || protocol === "ip6") {
    return isLocalLoopbackHost(host);
  }
  if (protocol === "dns" || protocol === "dns4" || protocol === "dns6" || protocol === "dnsaddr") {
    const normalized = normalizeHostname(host);
    return normalized === "localhost" || normalized.endsWith(".localhost");
  }
  return false;
}

function normalizeMultiaddrs(addrs: ReadonlyArray<string>, limit: number): ReadonlyArray<string> {
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const raw of addrs) {
    const addr = raw.trim();
    if (addr.length === 0 || seen.has(addr)) continue;
    seen.add(addr);
    result.push(addr);
    if (result.length >= limit) break;
  }
  return result;
}

export function formatLibp2pPeerUrl(address: Libp2pPeerAddress): string {
  if (!LIBP2P_PEER_ID_RE.test(address.peerId)) {
    throw new Error("Invalid libp2p peer ID");
  }
  const relayOrigin =
    address.relayOrigin !== undefined
      ? (normalizeRelayOrigin(address.relayOrigin) ?? undefined)
      : undefined;
  const relayMultiaddrs = normalizeMultiaddrs(address.relayMultiaddrs, MAX_RELAY_MULTIADDRS);
  const hasNonLoopbackRelay =
    (relayOrigin !== undefined && !isLoopbackOrigin(relayOrigin)) ||
    relayMultiaddrs.some((addr) => !isLoopbackMultiaddr(addr));
  const candidateDirect = hasNonLoopbackRelay
    ? address.directMultiaddrs.filter((addr) => !isLoopbackMultiaddr(addr))
    : address.directMultiaddrs;
  const directMultiaddrs = normalizeMultiaddrs(candidateDirect, MAX_DIRECT_MULTIADDRS);

  const params = new URLSearchParams();
  if (relayOrigin !== undefined) {
    params.set("relay", relayOrigin);
  }
  for (const addr of relayMultiaddrs) {
    params.append("relayAddr", addr);
  }
  for (const addr of directMultiaddrs) {
    params.append("addr", addr);
  }
  const query = params.toString();
  return query.length > 0 ? `libp2p://${address.peerId}?${query}` : `libp2p://${address.peerId}`;
}

export function parseLibp2pPeerUrl(value: string): Libp2pPeerAddress | null {
  const match = LIBP2P_PEER_URL_RE.exec(value.trim());
  if (!match) return null;
  const peerId = match[1]!;
  const query = match[2];
  if (query === undefined || query.length === 0) {
    return { peerId, relayMultiaddrs: [], directMultiaddrs: [] };
  }
  const params = new URLSearchParams(query);
  let relayOrigin: string | undefined;
  if (params.has("relay")) {
    const normalized = normalizeRelayOrigin(params.get("relay") ?? "");
    if (normalized === null) return null;
    relayOrigin = normalized;
  }
  return {
    peerId,
    ...(relayOrigin !== undefined ? { relayOrigin } : {}),
    relayMultiaddrs: normalizeMultiaddrs(params.getAll("relayAddr"), MAX_RELAY_MULTIADDRS),
    directMultiaddrs: normalizeMultiaddrs(params.getAll("addr"), MAX_DIRECT_MULTIADDRS),
  };
}

export function peerUrlIdentity(value: string): string | undefined {
  const p2p = parseLibp2pPeerUrl(value);
  if (p2p !== null) {
    return `libp2p://${p2p.peerId}`;
  }
  const parsed = parseUrl(value.trim());
  return parsed?.protocol === "http:" || parsed?.protocol === "https:" ? parsed.origin : undefined;
}

export function describePeerUrl(value: string): string {
  const p2p = parseLibp2pPeerUrl(value);
  if (p2p !== null) {
    const shortId =
      p2p.peerId.length > 16 ? `${p2p.peerId.slice(0, 8)}…${p2p.peerId.slice(-4)}` : p2p.peerId;
    return p2p.relayOrigin ? `${p2p.relayOrigin} (${shortId})` : `libp2p://${shortId}`;
  }
  const trimmed = value.trim();
  const parsed = parseUrl(trimmed);
  return parsed?.protocol === "http:" || parsed?.protocol === "https:" ? parsed.origin : trimmed;
}
