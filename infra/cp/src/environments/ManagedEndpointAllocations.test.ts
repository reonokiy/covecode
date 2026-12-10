import * as NodeServices from "@effect/platform-node/NodeServices";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "@effect/vitest";
import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as RelayDb from "../db.ts";
import { relayEnvironmentLinks, relayManagedEndpointAllocations } from "../persistence/schema.ts";
import * as ManagedEndpointAllocations from "./ManagedEndpointAllocations.ts";

const layerWithDb = (db: RelayDb.RelayDb["Service"]) =>
  ManagedEndpointAllocations.layer.pipe(Layer.provide(Layer.succeed(RelayDb.RelayDb, db)));

describe("ManagedEndpointAllocations", () => {
  it.effect("returns recovery support with tunnel allocation lookups", () => {
    const base = {
      userId: "user-1",
      hostname: "environment.example.test",
      tunnelName: "managed-tunnel",
      readyAt: "2026-08-25T12:00:00.000Z",
      updatedAt: "2026-08-25T12:00:00.000Z",
      generation: 1,
    };
    const fakeDb = {
      select: () => ({
        from: (table: unknown) => {
          expect(table).toBe(relayManagedEndpointAllocations);
          return {
            leftJoin: () => ({
              where: () =>
                Effect.succeed([
                  {
                    ...base,
                    environmentId: "environment-1",
                    tunnelId: "tunnel-1",
                    recoveryEnabledAt: "2026-08-25T12:00:00.000Z",
                    recoveryEnvironmentPublicKey: "current-key",
                    linkedEnvironmentPublicKey: "current-key",
                  },
                  {
                    ...base,
                    environmentId: "environment-2",
                    tunnelId: "tunnel-2",
                    recoveryEnabledAt: null,
                    recoveryEnvironmentPublicKey: null,
                    linkedEnvironmentPublicKey: "current-key",
                  },
                  {
                    ...base,
                    environmentId: "environment-3",
                    tunnelId: "tunnel-3",
                    recoveryEnabledAt: "2026-08-25T12:00:00.000Z",
                    recoveryEnvironmentPublicKey: "old-key",
                    linkedEnvironmentPublicKey: "new-key",
                  },
                ]),
            }),
          };
        },
      }),
    } as unknown as RelayDb.RelayDb["Service"];

    return Effect.gen(function* () {
      const allocations = yield* ManagedEndpointAllocations.ManagedEndpointAllocations;
      const result = yield* allocations.listByTunnelNames([
        "first-tunnel",
        "second-tunnel",
        "third-tunnel",
      ]);

      expect(result.map((entry) => [entry.tunnelId, entry.recoveryEnabled])).toEqual([
        ["tunnel-1", true],
        ["tunnel-2", false],
        ["tunnel-3", false],
      ]);
    }).pipe(Effect.provide(layerWithDb(fakeDb)));
  });

  it.effect("teardown claims leave updatedAt to provisioning writes", () => {
    // The tunnel limit compares link and allocation updatedAt; a claim that bumps it makes a
    // failed revoke cleanup look like a reprovision and keeps holding the user's slot.
    const writes: Array<Record<string, unknown>> = [];
    const fakeDb = {
      update: () => ({
        set: (values: Record<string, unknown>) => {
          writes.push(values);
          return {
            where: () => ({ returning: () => Effect.succeed([{ generation: 2 }]) }),
          };
        },
      }),
    } as unknown as RelayDb.RelayDb["Service"];

    return Effect.gen(function* () {
      const allocations = yield* ManagedEndpointAllocations.ManagedEndpointAllocations;
      const key = { userId: "user-1", environmentId: "environment-1", generation: 1 };
      yield* allocations.claimDeprovision(key);
      yield* allocations.claimRelease({ ...key, tunnelId: "tunnel-1" });
      yield* allocations.claimRelease({ ...key, tunnelId: "tunnel-1", markReleased: true });

      expect(writes.map((values) => "updatedAt" in values)).toEqual([false, false, true]);
      expect(writes[2]?.["updatedAt"]).toBe(writes[2]?.["tunnelReleasedAt"]);
    }).pipe(Effect.provide(layerWithDb(fakeDb)));
  });

  it.effect("enables recovery and updates origin only for active, ready, unreleased tunnels", () =>
    Effect.gen(function* () {
      const pg = yield* Effect.acquireRelease(
        Effect.promise(() => PGlite.create()),
        (client) => Effect.promise(() => client.close()),
      );
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const migrationsDir = yield* path.fromFileUrl(
        new URL("../../migrations/postgres/", import.meta.url),
      );
      for (const name of (yield* fs.readDirectory(migrationsDir)).toSorted()) {
        const migration = yield* fs.readFileString(`${migrationsDir}${name}/migration.sql`);
        yield* Effect.promise(() => pg.exec(migration));
      }

      const db = drizzle({ client: pg });
      const initialTimestamp = "2026-01-01T00:00:00.000Z";
      const oldOrigin = { localHttpHost: "127.0.0.1", localHttpPort: 36967 };
      const newOrigin = { localHttpHost: "127.0.0.1", localHttpPort: 45185 };

      const environments = [
        { environmentId: "env-active", endpointProviderKind: "libp2p_tunnel", revokedAt: null },
        { environmentId: "env-unready", endpointProviderKind: "libp2p_tunnel", revokedAt: null },
        { environmentId: "env-released", endpointProviderKind: "libp2p_tunnel", revokedAt: null },
        {
          environmentId: "env-revoked",
          endpointProviderKind: "libp2p_tunnel",
          revokedAt: initialTimestamp,
        },
        { environmentId: "env-direct", endpointProviderKind: "direct", revokedAt: null },
      ] as const;

      yield* Effect.promise(() =>
        db.insert(relayEnvironmentLinks).values(
          environments.map((entry) => ({
            userId: "user-1",
            environmentId: entry.environmentId,
            environmentPublicKey: "key-1",
            endpointHttpBaseUrl: `https://${entry.environmentId}.example.test`,
            endpointWsBaseUrl: `wss://${entry.environmentId}.example.test`,
            endpointProviderKind: entry.endpointProviderKind,
            managedTunnelsEnabled: entry.endpointProviderKind === "libp2p_tunnel",
            revokedAt: entry.revokedAt,
            createdAt: initialTimestamp,
            updatedAt: initialTimestamp,
          })),
        ),
      );

      yield* Effect.promise(() =>
        db.insert(relayManagedEndpointAllocations).values(
          environments.map((entry) => ({
            userId: "user-1",
            environmentId: entry.environmentId,
            hostname: `${entry.environmentId}.example.test`,
            tunnelId: `tunnel-${entry.environmentId}`,
            tunnelName: `name-${entry.environmentId}`,
            readyAt: entry.environmentId === "env-unready" ? null : initialTimestamp,
            tunnelReleasedAt: entry.environmentId === "env-released" ? initialTimestamp : null,
            origin: oldOrigin,
            generation: 1,
            createdAt: initialTimestamp,
            updatedAt: initialTimestamp,
          })),
        ),
      );

      // PGlite returns promises where the production Drizzle driver returns Effects.
      const effectDb = {
        update: (table: typeof relayManagedEndpointAllocations) => ({
          set: (values: Partial<typeof relayManagedEndpointAllocations.$inferInsert>) => ({
            where: (condition: SQL | undefined) => ({
              returning: (fields: {
                environmentId: typeof relayManagedEndpointAllocations.environmentId;
              }) =>
                Effect.promise(() =>
                  db.update(table).set(values).where(condition).returning(fields),
                ),
            }),
          }),
        }),
      } as unknown as RelayDb.RelayDb["Service"];

      const allocations = yield* Effect.service(
        ManagedEndpointAllocations.ManagedEndpointAllocations,
      ).pipe(Effect.provide(layerWithDb(effectDb)));

      // Port changed after restart: must succeed and persist the new origin.
      expect(
        yield* allocations.enableRecovery({
          userId: "user-1",
          environmentId: "env-active",
          tunnelId: "tunnel-env-active",
          environmentPublicKey: "key-1",
          origin: newOrigin,
        }),
      ).toBe(true);

      // Mismatched tunnel id, wrong public key, unready, released, revoked, or direct links fail.
      for (const rejected of [
        {
          environmentId: "env-active",
          tunnelId: "wrong-tunnel",
          environmentPublicKey: "key-1",
        },
        {
          environmentId: "env-active",
          tunnelId: "tunnel-env-active",
          environmentPublicKey: "wrong-key",
        },
        {
          environmentId: "env-unready",
          tunnelId: "tunnel-env-unready",
          environmentPublicKey: "key-1",
        },
        {
          environmentId: "env-released",
          tunnelId: "tunnel-env-released",
          environmentPublicKey: "key-1",
        },
        {
          environmentId: "env-revoked",
          tunnelId: "tunnel-env-revoked",
          environmentPublicKey: "key-1",
        },
        {
          environmentId: "env-direct",
          tunnelId: "tunnel-env-direct",
          environmentPublicKey: "key-1",
        },
      ]) {
        expect(
          yield* allocations.enableRecovery({
            userId: "user-1",
            ...rejected,
            origin: newOrigin,
          }),
        ).toBe(false);
      }

      const rows = yield* Effect.promise(() => db.select().from(relayManagedEndpointAllocations));
      const byEnv = new Map(rows.map((row) => [row.environmentId, row]));

      const active = byEnv.get("env-active");
      expect(active?.origin).toEqual(newOrigin);
      expect(active?.recoveryEnabledAt).not.toBeNull();
      expect(active?.recoveryEnvironmentPublicKey).toBe("key-1");
      expect(active?.generation).toBe(2);

      for (const untouchedId of ["env-unready", "env-released", "env-revoked", "env-direct"]) {
        const row = byEnv.get(untouchedId);
        expect(row?.origin).toEqual(oldOrigin);
        expect(row?.recoveryEnabledAt).toBeNull();
        expect(row?.recoveryEnvironmentPublicKey).toBeNull();
        expect(row?.updatedAt).toBe(initialTimestamp);
        expect(row?.generation).toBe(1);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
