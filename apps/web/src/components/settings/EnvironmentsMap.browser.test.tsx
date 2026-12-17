import { EnvironmentId, type PeerLinkSummary } from "@t3tools/contracts";
import {
  type ConnectionTarget,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
} from "@t3tools/client-runtime/connection";
import * as DateTime from "effect/DateTime";
import { Option } from "effect";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { AppRouteModal } from "../AppRouteModal";
import { EnvironmentsMap } from "./EnvironmentsMap";
import { FleetDetails } from "./EnvironmentsMapDetails";
import {
  buildFleetGraph,
  type FleetEnvironmentInput,
  fleetEnvironmentNodeId,
  fleetStacks,
} from "./environmentsMap.logic";

vi.mock("../chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));
const envState = vi.hoisted(() => ({
  environments: null as ReadonlyArray<unknown> | null,
}));

const defaultEnvironments = () => [
  {
    environmentId: EnvironmentId.make("desk"),
    label: "Desk",
    displayUrl: "http://localhost:12345",
    relayManaged: false,
    entry: {
      target: new PrimaryConnectionTarget({
        environmentId: EnvironmentId.make("desk"),
        label: "Desk",
        httpBaseUrl: "http://localhost:12345",
        wsBaseUrl: "ws://localhost:12345/ws",
      }) as ConnectionTarget,
      profile: Option.none(),
      enabled: true,
    },
    connection: { phase: "connected" as const, error: null, traceId: null },
    refusedRouteIds: [] as ReadonlyArray<string>,
    serverConfig: null,
  },
];

function setup(
  environments: ReadonlyArray<
    ReturnType<typeof defaultEnvironments>[number]
  > = defaultEnvironments(),
) {
  envState.environments = environments;
}

// One linked machine on the map, so a search can reach a node that is not this browser.
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: () => ({
    isReady: true,
    networkStatus: "online" as const,
    environments: (envState.environments ?? defaultEnvironments()) as never,
    presentationById: new Map(),
  }),
}));

const linkedAt = DateTime.makeUnsafe("2026-11-19T12:00:00.000Z");
const hubLinks: ReadonlyArray<PeerLinkSummary> = Array.from({ length: 10 }, (_, index) => ({
  environmentId: EnvironmentId.make(`vm-${index + 1}`),
  label: `vm-${index + 1}`,
  urls: [],
  access: "approval-required",
  linkedAt,
  expiresAt: DateTime.makeUnsafe("2027-01-01T00:00:00.000Z"),
  lastReachedAt: null,
  lastError: null,
  status: "reachable",
}));
const hub: FleetEnvironmentInput = {
  environmentId: EnvironmentId.make("hub"),
  label: "hub",
  machine: "server",
  phase: "connected",
  enabled: true,
  routes: [],
  activeRouteId: null,
  refusedRouteIds: [],
  offersLinks: true,
  canWriteAccess: true,
  hasLinkAddress: true,
  outgoing: { state: "loaded", links: hubLinks },
};

const renderSettingsMap = () =>
  render(
    <AppRouteModal label="Settings">
      <EnvironmentsMap
        onAddEnvironment={() => {}}
        renderSavedEnvironment={() => null}
        renderConnectMachine={() => null}
      />
    </AppRouteModal>,
    { router: "/settings/connections" },
  );

describe("EnvironmentsMap", () => {
  it("adds a machine known only through a link as that machine, at its address", async () => {
    const vm = EnvironmentId.make("vm-1");
    const graph = buildFleetGraph({
      clientLabel: "This browser",
      environments: [
        {
          ...hub,
          outgoing: {
            state: "loaded",
            links: [{ ...hubLinks[0]!, urls: ["https://vm.example.ts.net"] }],
          },
        },
      ],
      connectMachines: [],
      now: linkedAt,
    });
    const onAddEnvironment = vi.fn();
    await using _screen = await render(
      <FleetDetails
        graph={graph}
        stacks={fleetStacks(graph, new Set())}
        environments={[]}
        connectProblem={null}
        selection={{ kind: "node", id: fleetEnvironmentNodeId(vm) }}
        found={null}
        onSelect={() => {}}
        onLinkFrom={() => {}}
        onLinkBack={() => {}}
        onToggleStack={() => {}}
        renderSavedEnvironment={() => null}
        renderConnectMachine={() => null}
        onAddEnvironment={onAddEnvironment}
      />,
    );

    await page.getByRole("button", { name: "Add environment" }).click();

    // The pairing code goes only to an address that still answers as this machine.
    expect(onAddEnvironment).toHaveBeenCalledWith({
      environmentId: vm,
      label: "vm-1",
      host: "https://vm.example.ts.net",
    });
  });

  it("renders the Cove Connect route pill without truncation and centers it between cards", async () => {
    setup([
      {
        environmentId: EnvironmentId.make("mine"),
        label: "mine",
        displayUrl: "https://cp.example.test",
        relayManaged: true,
        entry: {
          target: new RelayConnectionTarget({
            environmentId: EnvironmentId.make("mine"),
            label: "mine",
          }),
          profile: Option.none(),
          enabled: true,
        },
        connection: { phase: "connected", error: null, traceId: null },
        refusedRouteIds: [],
        serverConfig: null,
      },
    ]);
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _viewport = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };

    for (const width of [1024, 640] as const) {
      await page.viewport(width, 768);
      await using _screen = await renderSettingsMap();
      const settings = page.getByRole("dialog", { name: "Settings" });
      const browser = page.getByRole("button", { name: "This browser", exact: true });
      const mineCard = page.getByRole("button", { name: /^mine/ });
      await expect.element(browser).toBeVisible();
      await expect.element(mineCard).toBeVisible();

      await vi.waitFor(() => {
        const textEl = Array.from(settings.element().querySelectorAll("span.truncate")).find(
          (element) => element.textContent?.trim() === "Cove Connect",
        );
        expect(textEl).toBeDefined();
        expect(textEl!.scrollWidth).toBeLessThanOrEqual(textEl!.clientWidth);
        const pillRect = textEl!.parentElement!.getBoundingClientRect();
        const browserRect = browser.element().getBoundingClientRect();
        const cardRect = mineCard.element().getBoundingClientRect();
        const leftGap = pillRect.left - browserRect.right;
        const rightGap = cardRect.left - pillRect.right;
        expect(leftGap).toBeGreaterThan(0);
        expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2);
      });
    }
  });
});
