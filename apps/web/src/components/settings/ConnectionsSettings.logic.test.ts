import type { AdvertisedEndpoint } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  isServerNetworkAccessible,
  parsePairingUrlFields,
  parseRemotePairingFields,
  resolveAdvertisedEndpointPairingUrl,
  resolveCurrentOriginPairingUrl,
  selectQrEndpointOption,
  togglePairingScopeSelection,
} from "./ConnectionsSettings.logic";

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "relay:read"],
      scope: "terminal:read",
      checked: false,
      expected: ["relay:read"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["covecode://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
  ])("from %s", (href, expected) => {
    expect(resolveCurrentOriginPairingUrl("abc", href)).toBe(expected);
  });
});

describe("selectQrEndpointOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });
});

describe("isServerNetworkAccessible", () => {
  const served = [{ kind: "tailnet", httpBaseUrl: "https://host.example.ts.net:8443/" }] as const;
  it.each([
    { authPolicy: "remote-reachable", directEndpoints: undefined, expected: true },
    { authPolicy: "loopback-browser", directEndpoints: undefined, expected: false },
    { authPolicy: "loopback-browser", directEndpoints: served, expected: true },
  ] as const)("$authPolicy with $directEndpoints.length endpoints", (row) => {
    expect(isServerNetworkAccessible(row)).toBe(row.expected);
  });
});

describe("LAN pairing URL preservation and endpoint QR resolution", () => {
  const lanUrl =
    "http://192.168.1.44:3773/pair#token=PAIRCODE&peer=12D3KooWPeerId&addr=%2Fip4%2F192.168.1.44%2Ftcp%2F4100%2Fp2p%2F12D3KooWPeerId&addr=%2Fip4%2F192.168.1.44%2Ftcp%2F4101%2Fws%2Fp2p%2F12D3KooWPeerId";

  it("keeps the full LAN pairing URL across paste, app link, and form submission", () => {
    const parsed = parsePairingUrlFields(
      `covecode://pair?pairingUrl=${encodeURIComponent(lanUrl)}`,
    );
    expect(parsed).toEqual({
      pairingUrl: lanUrl,
      host: "http://192.168.1.44:3773",
      pairingCode: "PAIRCODE",
    });

    expect(
      parseRemotePairingFields({
        host: parsed!.host,
        pairingCode: parsed!.pairingCode,
        pairingUrl: parsed!.pairingUrl,
      }),
    ).toEqual({
      pairingUrl: lanUrl,
      host: "http://192.168.1.44:3773",
      pairingCode: "PAIRCODE",
    });

    expect(
      parseRemotePairingFields({
        host: "http://192.168.1.99:3773",
        pairingCode: "PAIRCODE",
        pairingUrl: parsed!.pairingUrl,
      }),
    ).toEqual({
      host: "http://192.168.1.99:3773",
      pairingCode: "PAIRCODE",
    });
  });

  it("embeds peer and repeated addr into the fragment for LAN endpoints only", () => {
    const lanPeer = {
      peerId: "12D3KooWPeerId",
      direct: [
        "/ip4/192.168.1.44/tcp/4100/p2p/12D3KooWPeerId",
        "/ip4/192.168.1.44/tcp/4101/ws/p2p/12D3KooWPeerId",
      ],
    };
    const lanEndpoint: AdvertisedEndpoint = {
      id: "desktop-lan:http://192.168.1.44:3773",
      label: "Local network",
      provider: { id: "desktop-core", label: "Desktop", kind: "core", isAddon: false },
      httpBaseUrl: "http://192.168.1.44:3773",
      wsBaseUrl: "ws://192.168.1.44:3773",
      reachability: "lan",
      compatibility: { hostedHttpsApp: "mixed-content-blocked", desktopApp: "compatible" },
      source: "desktop-core",
      status: "available",
    };
    expect(resolveAdvertisedEndpointPairingUrl(lanEndpoint, "PAIRCODE", lanPeer)).toBe(lanUrl);
    expect(resolveCurrentOriginPairingUrl("PAIRCODE", lanEndpoint.httpBaseUrl, lanPeer)).toBe(
      lanUrl,
    );
    expect(
      resolveAdvertisedEndpointPairingUrl(
        {
          ...lanEndpoint,
          httpBaseUrl: lanEndpoint.httpBaseUrl.replace("http:", "https:"),
          compatibility: { hostedHttpsApp: "compatible", desktopApp: "compatible" },
        },
        "PAIRCODE",
        lanPeer,
      ),
    ).toBe(lanUrl.replace("http:", "https:"));

    const tailscaleIpEndpoint: AdvertisedEndpoint = {
      ...lanEndpoint,
      id: "tailscale-ip:http://100.84.12.7:3773",
      httpBaseUrl: "http://100.84.12.7:3773",
      wsBaseUrl: "ws://100.84.12.7:3773",
      reachability: "private-network",
    };
    expect(resolveAdvertisedEndpointPairingUrl(tailscaleIpEndpoint, "PAIRCODE", lanPeer)).toBe(
      "http://100.84.12.7:3773/pair#token=PAIRCODE",
    );
  });
});
