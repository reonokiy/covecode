import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import { afterEach, vi } from "vite-plus/test";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { CLOUD_LINKED_USER_ID, RELAY_URL_SECRET } from "../cloud/config.ts";
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "../serverRuntimeState.ts";
import { upCommand } from "./up.ts";

const events = vi.hoisted((): Array<string> => []);
const linkedCalls = vi.hoisted(
  (): Array<{ readonly headless: boolean; readonly relayUrl: string }> => [],
);
// The CLI link marker, kept in memory instead of the secret store.
const link = vi.hoisted(() => ({
  desired: false,
  mode: "managed" as "managed" | "publish_only",
}));
vi.mock("../cloud/CliState.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../cloud/CliState.ts")>()),
  readCliDesiredCloudLink: Effect.sync(() => link.desired),
  readCliDesiredLinkMode: Effect.sync(() => link.mode),
  setCliDesiredCloudLink: (desired: boolean, mode: "managed" | "publish_only" = "managed") =>
    Effect.sync(() => {
      link.desired = desired;
      link.mode = mode;
    }),
}));
vi.mock("./connect.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./connect.ts")>();
  return {
    ...actual,
    linkEnvironmentForConnect: (options: {
      readonly headless: boolean;
      readonly relayUrl: string;
    }) =>
      Effect.sync(() => {
        events.push("link");
        linkedCalls.push({ headless: options.headless, relayUrl: options.relayUrl });
        link.desired = true;
        link.mode = "managed";
        return { identity: "me@example.com", relayUrl: options.relayUrl } as const;
      }),
    disconnectCloud: () =>
      Effect.sync(() => {
        events.push("unlink");
        link.desired = false;
        return { status: "succeeded" } as const;
      }),
    waitForReachability: () =>
      Effect.sync(() => {
        events.push("waitForReachability");
      }),
  };
});

const asTerminal = Effect.acquireRelease(
  Effect.sync(() =>
    [process.stdin, process.stdout].map((stream) => {
      const descriptor = Object.getOwnPropertyDescriptor(stream, "isTTY");
      Object.defineProperty(stream, "isTTY", { configurable: true, value: true });
      return { stream, descriptor };
    }),
  ),
  (saved) =>
    Effect.sync(() => {
      for (const { stream, descriptor } of saved) {
        if (descriptor === undefined) Reflect.deleteProperty(stream, "isTTY");
        else Object.defineProperty(stream, "isTTY", descriptor);
      }
    }),
);

const interactiveControlPlaneTerminal = (controlPlaneUrl: string, rendered: Array<string>) => {
  let promptIndex = 0;
  return Terminal.make({
    columns: Effect.succeed(80),
    rows: Effect.succeed(24),
    size: Queue.unbounded<Terminal.Size, Cause.Done>(),
    readInput: Effect.gen(function* () {
      const input = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
      const currentPrompt = promptIndex++;
      if (currentPrompt === 0) {
        yield* Queue.offer(input, {
          input: Option.none(),
          key: { name: "return", ctrl: false, meta: false, shift: false },
        });
      } else {
        yield* Queue.offer(input, {
          input: Option.some(controlPlaneUrl),
          key: { name: "a", ctrl: false, meta: false, shift: false },
        });
        yield* Queue.offer(input, {
          input: Option.none(),
          key: { name: "return", ctrl: false, meta: false, shift: false },
        });
      }
      return input;
    }),
    readLine: Effect.succeed(controlPlaneUrl),
    display: (text) =>
      Effect.sync(() => {
        rendered.push(text);
      }),
  });
};

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer))(
  "t3 up with Cove Connect",
  (it) => {
    afterEach(() => {
      events.length = 0;
      linkedCalls.length = 0;
      vi.restoreAllMocks();
    });

    it.effect.each([
      { label: "no link", prior: null, events: ["link", "restart", "unlink", "restart"] },
      // The publish-only link comes back, with its activity publishing.
      {
        label: "a publish-only link",
        prior: "publish_only" as const,
        events: ["link", "restart", "restart"],
      },
    ])("a failed restart after --connect undoes it, then restarts: $label before", (input) =>
      Effect.gen(function* () {
        events.length = 0;
        link.desired = input.prior !== null;
        link.mode = input.prior ?? "managed";
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-up-connect-test-" });
        yield* fs.writeFileString(`${baseDir}/service.env`, "T3CODE_LAN=false\n");
        const status = {
          supported: true,
          installed: true,
          current: true,
          unitPath: "/home/me/.config/systemd/user/cove.service",
          logPath: "/home/me/.t3/userdata/logs/boot-service.log",
        };
        vi.spyOn(BootService, "layer").mockReturnValue(
          Layer.succeed(
            BootService.BootService,
            BootService.BootService.of({
              status: Effect.succeed(status),
              withStopped: (operation) => operation,
              restart: Effect.sync(() => events.push("restart")).pipe(
                Effect.andThen(
                  Effect.fail(new BootService.BootServiceCommandError({ step: "restart" })),
                ),
              ),
              install: () => Effect.die("an installed, current service is not reinstalled"),
              uninstall: Effect.succeed(false),
            }),
          ),
        );

        const exit = yield* Command.runWith(upCommand, { version: packageJson.version })([
          "--base-dir",
          baseDir,
          "--connect",
        ]).pipe(
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provide(
            Layer.mergeAll(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { COVECODE_RELAY_URL: "https://relay.example.test" },
                }),
              ),
              Layer.fresh(TestConsole.layer),
            ),
          ),
          Effect.exit,
        );

        expect(exit._tag).toBe("Failure");
        // Any unlink comes before the restart on the old settings.
        expect(events).toEqual(input.events);
        expect(link).toEqual(
          input.prior === null
            ? { desired: false, mode: "managed" }
            : { desired: true, mode: input.prior },
        );
        expect(yield* fs.readFileString(`${baseDir}/service.env`)).toBe("T3CODE_LAN=false\n");
      }),
    );

    it.effect("--connect signs in to nothing for another home's service", () =>
      Effect.gen(function* () {
        events.length = 0;
        link.desired = false;
        link.mode = "managed";
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-up-connect-test-" });
        vi.spyOn(BootService, "layer").mockReturnValue(
          Layer.succeed(
            BootService.BootService,
            BootService.BootService.of({
              status: Effect.succeed({
                supported: true,
                installed: true,
                current: false,
                otherBaseDir: "/srv/t3",
                unitPath: "/home/me/.config/systemd/user/cove.service",
                logPath: "/home/me/.t3/userdata/logs/boot-service.log",
              }),
              withStopped: (operation) => operation,
              restart: Effect.sync(() => events.push("restart")).pipe(
                Effect.as("skipped" as const),
              ),
              install: () => Effect.die("another home's service is not reinstalled"),
              uninstall: Effect.succeed(false),
            }),
          ),
        );

        const error = yield* Command.runWith(upCommand, { version: packageJson.version })([
          "--base-dir",
          baseDir,
          "--connect",
        ]).pipe(
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provide(
            Layer.mergeAll(
              ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
              Layer.fresh(TestConsole.layer),
            ),
          ),
          Effect.flip,
        );

        expect(error).toMatchObject({ _tag: "BootServiceOtherBaseDirError" });
        expect(events).toEqual([]);
        expect(link).toEqual({ desired: false, mode: "managed" });
      }),
    );

    it.effect(
      "interactive `cove up` offers Cove Connect without COVECODE_RELAY_URL and prompts for control panel address",
      () =>
        Effect.gen(function* () {
          link.desired = false;
          link.mode = "managed";
          const fs = yield* FileSystem.FileSystem;
          const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-up-connect-test-" });
          let installs = 0;
          const rendered: Array<string> = [];
          vi.spyOn(BootService, "layer").mockReturnValue(
            Layer.succeed(
              BootService.BootService,
              BootService.BootService.of({
                status: Effect.succeed({
                  supported: true,
                  installed: false,
                  current: false,
                  unitPath: "/home/me/.config/systemd/user/cove.service",
                  logPath: "/home/me/.t3/userdata/logs/boot-service.log",
                }),
                withStopped: (operation) => operation,
                restart: Effect.succeed("restarted" as const),
                install: () =>
                  Effect.sync(() => {
                    installs++;
                    return {
                      program: ["cove"],
                      baseDir,
                      unitPath: "/home/me/.config/systemd/user/cove.service",
                      logPath: "/home/me/.t3/userdata/logs/boot-service.log",
                    };
                  }),
                uninstall: Effect.succeed(false),
              }),
            ),
          );

          yield* asTerminal;
          yield* Command.runWith(upCommand, { version: packageJson.version })([
            "--base-dir",
            baseDir,
          ]).pipe(
            Effect.provideService(HostProcess.Environment, {}),
            Effect.provideService(
              Terminal.Terminal,
              interactiveControlPlaneTerminal("https://cp.example.test/", rendered),
            ),
            Effect.provide(
              Layer.mergeAll(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
                Layer.fresh(TestConsole.layer),
              ),
            ),
          );

          expect(rendered.join("\n")).toContain("Cove Connect");
          expect(rendered.join("\n")).toContain("Control panel address");
          expect(linkedCalls).toEqual([{ headless: false, relayUrl: "https://cp.example.test" }]);
          expect(installs).toBe(1);
        }),
    );

    it.effect("--control-plane configures Cove Connect without prompting", () =>
      Effect.gen(function* () {
        link.desired = false;
        link.mode = "managed";
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-up-connect-test-" });
        let installs = 0;
        vi.spyOn(BootService, "layer").mockReturnValue(
          Layer.succeed(
            BootService.BootService,
            BootService.BootService.of({
              status: Effect.succeed({
                supported: true,
                installed: false,
                current: false,
                unitPath: "/home/me/.config/systemd/user/cove.service",
                logPath: "/home/me/.t3/userdata/logs/boot-service.log",
              }),
              withStopped: (operation) => operation,
              restart: Effect.succeed("restarted" as const),
              install: () =>
                Effect.sync(() => {
                  installs++;
                  return {
                    program: ["cove"],
                    baseDir,
                    unitPath: "/home/me/.config/systemd/user/cove.service",
                    logPath: "/home/me/.t3/userdata/logs/boot-service.log",
                  };
                }),
              uninstall: Effect.succeed(false),
            }),
          ),
        );

        yield* Command.runWith(upCommand, { version: packageJson.version })([
          "--base-dir",
          baseDir,
          "--connect",
          "--control-plane",
          "https://cp.example.test/",
        ]).pipe(
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provide(
            Layer.mergeAll(
              ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
              Layer.fresh(TestConsole.layer),
            ),
          ),
        );

        expect(linkedCalls).toEqual([{ headless: false, relayUrl: "https://cp.example.test" }]);
        expect(installs).toBe(1);
      }),
    );

    it.effect(
      "non-interactive --connect without a control panel fails cleanly before modifying service.env",
      () =>
        Effect.gen(function* () {
          link.desired = false;
          link.mode = "managed";
          const fs = yield* FileSystem.FileSystem;
          const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-up-connect-test-" });
          yield* fs.writeFileString(`${baseDir}/service.env`, "T3CODE_LAN=false\n");
          let installs = 0;
          let restarts = 0;
          vi.spyOn(BootService, "layer").mockReturnValue(
            Layer.succeed(
              BootService.BootService,
              BootService.BootService.of({
                status: Effect.succeed({
                  supported: true,
                  installed: true,
                  current: true,
                  unitPath: "/home/me/.config/systemd/user/cove.service",
                  logPath: "/home/me/.t3/userdata/logs/boot-service.log",
                }),
                withStopped: (operation) => operation,
                restart: Effect.sync(() => restarts++).pipe(Effect.as("restarted" as const)),
                install: () =>
                  Effect.sync(() => {
                    installs++;
                    return {
                      program: ["cove"],
                      baseDir,
                      unitPath: "/home/me/.config/systemd/user/cove.service",
                      logPath: "/home/me/.t3/userdata/logs/boot-service.log",
                    };
                  }),
                uninstall: Effect.succeed(false),
              }),
            ),
          );

          const error = yield* Command.runWith(upCommand, { version: packageJson.version })([
            "--base-dir",
            baseDir,
            "--connect",
          ]).pipe(
            Effect.provideService(HostProcess.Environment, {}),
            Effect.provide(
              Layer.mergeAll(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
                Layer.fresh(TestConsole.layer),
              ),
            ),
            Effect.flip,
          );

          expect(error).toMatchObject({ _tag: "UserError" });
          expect(linkedCalls).toEqual([]);
          expect({ installs, restarts }).toEqual({ installs: 0, restarts: 0 });
          expect(yield* fs.readFileString(`${baseDir}/service.env`)).toBe("T3CODE_LAN=false\n");
        }),
    );

    it.effect(
      "refuses switching --control-plane while already linked to another control panel",
      () =>
        Effect.gen(function* () {
          link.desired = true;
          link.mode = "managed";
          const fs = yield* FileSystem.FileSystem;
          const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-up-connect-test-" });
          yield* fs.makeDirectory(`${baseDir}/userdata/secrets`, { recursive: true });
          yield* fs.writeFileString(
            `${baseDir}/userdata/secrets/${CLOUD_LINKED_USER_ID}.bin`,
            "user-1",
          );
          yield* fs.writeFileString(
            `${baseDir}/userdata/secrets/${RELAY_URL_SECRET}.bin`,
            "https://cp1.example.test",
          );
          yield* fs.writeFileString(`${baseDir}/service.env`, "T3CODE_LAN=false\n");
          let restarts = 0;
          vi.spyOn(BootService, "layer").mockReturnValue(
            Layer.succeed(
              BootService.BootService,
              BootService.BootService.of({
                status: Effect.succeed({
                  supported: true,
                  installed: true,
                  current: true,
                  unitPath: "/home/me/.config/systemd/user/cove.service",
                  logPath: "/home/me/.t3/userdata/logs/boot-service.log",
                }),
                withStopped: (operation) => operation,
                restart: Effect.sync(() => restarts++).pipe(Effect.as("restarted" as const)),
                install: () => Effect.die("unused"),
                uninstall: Effect.succeed(false),
              }),
            ),
          );

          const error = yield* Command.runWith(upCommand, { version: packageJson.version })([
            "--base-dir",
            baseDir,
            "--connect",
            "--control-plane",
            "https://cp2.example.test",
          ]).pipe(
            Effect.provideService(HostProcess.Environment, {}),
            Effect.provide(
              Layer.mergeAll(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
                Layer.fresh(TestConsole.layer),
              ),
            ),
            Effect.flip,
          );

          expect(error).toMatchObject({ _tag: "UserError" });
          expect(linkedCalls).toEqual([]);
          expect(restarts).toBe(0);
          expect(yield* fs.readFileString(`${baseDir}/service.env`)).toBe("T3CODE_LAN=false\n");
        }),
    );

    it.effect.each([
      { label: "first-run --connect", installed: false },
      { label: "rerun --connect before tunnel is provisioned", installed: true },
    ])(
      "$label reports a blocking unmanaged server and skips waitForReachability",
      ({ installed }) =>
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            Effect.sync(() => process.exitCode),
            (previous) =>
              Effect.sync(() => {
                process.exitCode = previous;
              }),
          );
          process.exitCode = undefined;

          link.desired = installed;
          link.mode = "managed";
          const fs = yield* FileSystem.FileSystem;
          const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-up-connect-blocker-" });
          const state = yield* makePersistedServerRuntimeState({
            config: { host: "127.0.0.1", devUrl: undefined },
            port: 3777,
          });
          yield* persistServerRuntimeState({
            path: `${baseDir}/userdata/server-runtime.json`,
            state: { ...state, pid: process.pid },
          });
          let serviceInstalled = installed;
          vi.spyOn(BootService, "layer").mockReturnValue(
            Layer.succeed(
              BootService.BootService,
              BootService.BootService.of({
                status: Effect.sync(() => ({
                  supported: true,
                  installed: serviceInstalled,
                  current: serviceInstalled,
                  unitPath: "/home/me/.config/systemd/user/cove.service",
                  logPath: "/home/me/.t3/userdata/logs/boot-service.log",
                })),
                withStopped: (operation) => operation,
                restart: Effect.succeed("restarted" as const),
                install: () =>
                  Effect.sync(() => {
                    serviceInstalled = true;
                    return {
                      program: ["cove"],
                      baseDir,
                      unitPath: "/home/me/.config/systemd/user/cove.service",
                      logPath: "/home/me/.t3/userdata/logs/boot-service.log",
                    };
                  }),
                uninstall: Effect.succeed(false),
              }),
            ),
          );

          const [errorLines, logLines] = yield* Command.runWith(upCommand, {
            version: packageJson.version,
          })([
            "--base-dir",
            baseDir,
            "--connect",
            "--control-plane",
            "https://cp.example.test",
          ]).pipe(
            Effect.andThen(Effect.all([TestConsole.errorLines, TestConsole.logLines])),
            Effect.provideService(HostProcess.Environment, {}),
            Effect.provide(
              Layer.mergeAll(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
                Layer.fresh(TestConsole.layer),
              ),
            ),
          );

          expect(events).not.toContain("waitForReachability");
          expect(process.exitCode).toBe(1);
          const errors = errorLines.join("\n");
          const logs = logLines.join("\n");
          expect(errors).toContain("Cove Connect is waiting for another Cove Code server to stop");
          expect(errors).toContain(`http://127.0.0.1:3777 (pid ${process.pid}`);
          expect(logs).toContain(`waiting for pid ${process.pid} to stop`);
        }).pipe(Effect.scoped),
    );
  },
);
