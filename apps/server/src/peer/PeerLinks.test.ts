// oxlint-disable-next-line effecttsgo/node-builtin-import -- Mocked libp2p tunnel forwards requests with Host: cove.invalid.
import * as NodeHttp from "node:http";
import { createEnvironmentLibp2pTunnel, createRelayLibp2pNode } from "@covecode/libp2p-tunnel";
import { NodeHttpServer } from "@effect/platform-node";
import { type ExecutionEnvironmentDescriptor, OrchestratorMcpFailure } from "@t3tools/contracts";
import { formatLibp2pPeerUrl } from "@t3tools/shared/peerUrl";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Tool, Toolkit } from "effect/ai";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientResponse,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as PeerLinks from "./PeerLinks.ts";
import * as PeerTransport from "./PeerTransport.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  servePeer,
  type ServedPeer,
} from "./PeerLinks.testkit.ts";
import * as PeerMcpClient from "./PeerMcpClient.ts";
import * as PeerNameLookup from "./PeerNameLookup.ts";

/** What B's probe saw: the calling client and the modes it may start work with. */
const Probe = Schema.Struct({ caller: Schema.String, modes: Schema.String });

const ProbeToolkit = Toolkit.make(
  Tool.make("probe", {
    description: "Reports the calling client and the modes it may start work with.",
    success: Probe,
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [McpInvocationContext.McpInvocationContext],
  }),
  Tool.make("refuse", {
    description: "Always refuses.",
    success: Probe,
    failure: OrchestratorMcpFailure,
    failureMode: "return",
  }),
);

const probeHandlers = McpToolAccess.toLayer(ProbeToolkit, {
  probe: McpToolAccess.reads(() =>
    McpInvocationContext.McpInvocationContext.pipe(
      Effect.map((scope) => {
        const modes = McpInvocationContext.clientModeCeiling(scope.client);
        return {
          caller: scope.client?.label ?? "none",
          modes: `${modes.runtimeMode}/${modes.interactionMode}`,
        };
      }),
    ),
  ),
  refuse: McpToolAccess.reads(() =>
    Effect.fail(
      new OrchestratorMcpFailure({ code: "thread_not_found", message: "No such thread." }),
    ),
  ),
});

const serveB = (descriptor: ExecutionEnvironmentDescriptor) =>
  servePeer(descriptor, McpHttpServer.toolkitRegistration(ProbeToolkit, probeHandlers));

/** Environment A, which links to B. */
const makeA = (
  descriptor: ExecutionEnvironmentDescriptor,
  secrets?: typeof ServerSecretStore.layer,
) =>
  layerLinkingEnvironment(descriptor, secrets).pipe(
    Layer.build,
    Effect.map((context) => ({
      links: Context.get(context, PeerLinks.PeerLinks),
      peer: Context.get(context, PeerMcpClient.PeerMcpClient),
      sql: Context.get(context, SqlClient.SqlClient),
      settings: Context.get(context, ServerSettings.ServerSettingsService),
    })),
  );

const laptop = descriptorOf("environment-laptop", "Laptop");
const box = descriptorOf("environment-box", "Box");
const probe = (
  a: Effect.Success<ReturnType<typeof makeA>>,
  limits: PeerMcpClient.PeerCallLimits = { runtimeMode: "full-access", interactionMode: "default" },
  tool = "probe",
) =>
  a.peer.call({
    environmentId: box.environmentId,
    tool,
    arguments: {},
    limits,
    success: Probe,
  });

const linkedSessions = (b: ServedPeer) => b.linkedSessions;

/** Another environment on a socket of its own, answering as `descriptor`. */
const serveApart = (descriptor: ExecutionEnvironmentDescriptor) =>
  Layer.build(Layer.fresh(NodeHttpServer.layerTest)).pipe(
    Effect.flatMap((server) => serveB(descriptor).pipe(Effect.provideContext(server))),
  );

it.effect("links with a pairing code, and the peer holds its agents to the limits they carry", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      const a = yield* makeA(laptop);

      const refused = yield* a.links
        .link({ url: b.url, pairingCode: "not-a-code", access: "auto" })
        .pipe(Effect.flip);
      expect(refused.reason).toBe("pairing_rejected");
      expect(yield* linkedSessions(b)).toEqual([]);

      const pairing = yield* b.auth.issuePairingCredential({
        access: "auto",
        purpose: "peer-link",
      });
      const linked = yield* a.links.link({
        url: b.url,
        pairingCode: pairing.credential,
        access: "auto",
      });
      expect(linked).toMatchObject({
        environmentId: box.environmentId,
        label: "Box",
        urls: [b.url],
        access: "auto",
      });
      // B lists the link under A's name, where it can be revoked.
      expect((yield* linkedSessions(b)).map((session) => session.client.label)).toEqual([
        "Cove Code · Laptop",
      ]);
      expect(
        (yield* a.links.list).map(({ environmentId, status }) => [environmentId, status]),
      ).toEqual([[box.environmentId, "reachable"]]);

      // The caller's limits narrow the link's access; they never widen it.
      expect(
        yield* probe(a, { runtimeMode: "approval-required", interactionMode: "plan" }),
      ).toEqual({ caller: "Cove Code · Laptop", modes: "approval-required/plan" });
      expect(yield* probe(a)).toEqual({ caller: "Cove Code · Laptop", modes: "auto/default" });

      // A refusal keeps the peer's reason.
      const notFound = yield* probe(a, undefined, "refuse").pipe(Effect.flip);
      expect(notFound).toMatchObject({ code: "thread_not_found", message: "No such thread." });

      // Unlinking ends the session on B too, instead of leaving a live credential behind.
      expect(yield* a.links.unlink(box.environmentId)).toEqual({ removed: true, endedThere: true });
      expect(yield* linkedSessions(b)).toEqual([]);

      // An address that now answers as another environment never receives the token.
      const other = yield* serveApart(descriptorOf("environment-other", "Other"));
      const relink = yield* b.auth.issuePairingCredential({ access: "auto", purpose: "peer-link" });
      yield* a.links.link({ url: b.url, pairingCode: relink.credential, access: "auto" });
      yield* a.sql`UPDATE peer_environment_links SET urls_json = ${JSON.stringify([other.url])}`;
      expect(yield* a.links.unlink(box.environmentId)).toEqual({
        removed: true,
        endedThere: false,
      });
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("the peer names a linked environment by its current name after it is renamed", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      const renamable: { -readonly [K in keyof typeof laptop]: (typeof laptop)[K] } = { ...laptop };
      const a = yield* makeA(renamable);
      yield* a.links.link({
        url: b.url,
        pairingCode: (yield* b.auth.issuePairingCredential({
          access: "auto",
          purpose: "peer-link",
        })).credential,
        access: "auto",
      });
      expect((yield* probe(a)).caller).toBe("Cove Code · Laptop");

      renamable.label = "Desk";
      expect((yield* probe(a)).caller).toBe("Cove Code · Desk");
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

/** A bare HTTP server on a socket of its own, answering with `handle`. */
const serveRaw = <E, R>(
  handle: (
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Layer.build(Layer.fresh(NodeHttpServer.layerTest)).pipe(
    Effect.flatMap((server) =>
      Effect.gen(function* () {
        yield* HttpServer.serve(Effect.flatMap(HttpServerRequest.HttpServerRequest, handle)).pipe(
          Layer.build,
        );
        const address = (yield* HttpServer.HttpServer).address;
        if (address._tag === "UnixPathAddress") return yield* Effect.die("expected a TCP address");
        return `http://127.0.0.1:${address.port}`;
      }).pipe(Effect.provideContext(server)),
    ),
  );

it.effect("never follows a peer's redirect with the pairing code", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      const received = yield* Ref.make<ReadonlyArray<string>>([]);
      const elsewhere = yield* serveRaw((request) =>
        Ref.update(received, (seen) => [...seen, `${request.method} ${request.url}`]).pipe(
          Effect.as(HttpServerResponse.empty({ status: 404 })),
        ),
      );
      // Answers as B, then sends every linking request on to another address.
      const front = yield* serveRaw((request) =>
        request.url.startsWith("/.well-known/t3/environment")
          ? HttpClient.get(`${b.url}${request.url}`).pipe(
              Effect.flatMap((response) => response.text),
              Effect.map((body) =>
                HttpServerResponse.text(body, { contentType: "application/json" }),
              ),
              Effect.provide(FetchHttpClient.layer),
              Effect.orDie,
            )
          : Effect.succeed(
              HttpServerResponse.empty({
                status: 307,
                headers: { location: `${elsewhere}${request.url}` },
              }),
            ),
      );
      const a = yield* makeA(laptop);
      const pairing = yield* b.auth.issuePairingCredential();
      yield* a.links
        .link({ url: front, pairingCode: pairing.credential, access: "auto" })
        .pipe(Effect.flip);
      expect(yield* Ref.get(received)).toEqual([]);
      expect(yield* a.links.list).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("never sends a link's token to an address that stops answering as that peer", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      const a = yield* makeA(laptop);
      const pairing = yield* b.auth.issuePairingCredential();
      yield* a.links.link({ url: b.url, pairingCode: pairing.credential, access: "auto" });
      yield* probe(a);
      expect((yield* Ref.get(b.bearers)).length).toBeGreaterThan(0);

      // The address now answers as another environment, as a reused LAN address would.
      yield* Ref.set(b.descriptor, descriptorOf("environment-impostor", "Impostor"));
      yield* Ref.set(b.bearers, []);
      const failed = yield* probe(a).pipe(Effect.flip);
      expect(failed.message).toContain("Box did not answer");
      expect(yield* Ref.get(b.bearers)).toEqual([]);
      expect((yield* a.links.list).map((link) => link.status)).toEqual(["unreachable"]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("lists a peer asleep at every address as unreachable within one probe budget", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      // Another address of the same machine, asleep too.
      const wake = yield* Deferred.make<void>();
      const elsewhere = yield* serveRaw(() =>
        Deferred.await(wake).pipe(Effect.as(HttpServerResponse.empty({ status: 503 }))),
      );
      yield* Effect.addFinalizer(() => Deferred.succeed(wake, undefined));
      const a = yield* makeA(laptop);
      const pairing = yield* b.auth.issuePairingCredential();
      yield* a.links.link({
        url: b.url,
        alternateUrls: [elsewhere],
        pairingCode: pairing.credential,
        access: "auto",
      });

      yield* Ref.set(b.asleep, true);
      const listing = yield* a.links.list.pipe(Effect.forkScoped);
      yield* Queue.take(b.unanswered);
      yield* TestClock.adjust(Duration.seconds(3));
      const listed = yield* Fiber.join(listing);
      expect(listed.map((link) => link.status)).toEqual(["unreachable"]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

/** The served peer's address under a host name that is not this machine's own `localhost`. */
const byHostName = (peer: ServedPeer) => peer.url.replace("127.0.0.1", "localhost.");

const LOOPBACK = [{ address: "127.0.0.1", family: 4 }];

/** The served peer's address under another host name, which the test's resolver decides. */
const underName = (peer: ServedPeer, host: string) => peer.url.replace("127.0.0.1", host);

/** One more link, listed under `label`, to an environment whose only address is `url`. */
const linkAlso = (a: Effect.Success<ReturnType<typeof makeA>>, url: string, label: string) => a.sql`
  INSERT INTO peer_environment_links (
    environment_id, secret_name, label, urls_json, access, linked_at, expires_at,
    last_reached_at, last_error, fenced
  )
  SELECT ${`environment-${label}`}, secret_name, ${label}, ${JSON.stringify([url])}, access,
    linked_at, expires_at, last_reached_at, last_error, fenced
  FROM peer_environment_links WHERE environment_id = ${box.environmentId}
`;

it.effect("reaches a peer saved under a host name while other peers' names do not resolve", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      const slow = Array.from({ length: 8 }, (_, index) => `asleep-${index}.tailnet.ts.net`);
      const stalled = new Map<string, (addresses: typeof LOOPBACK) => void>();
      const allStalled = yield* Deferred.make<void>();
      const a = yield* makeA(laptop).pipe(
        Effect.provideService(PeerNameLookup.Resolver, {
          concurrent: 32,
          lookup: (host) =>
            slow.includes(host)
              ? new Promise((resolve) => {
                  stalled.set(host, resolve);
                  if (stalled.size === slow.length) Deferred.doneUnsafe(allStalled, Effect.void);
                })
              : Promise.resolve(LOOPBACK),
        }),
      );
      const pairing = yield* b.auth.issuePairingCredential();
      yield* a.links.link({ url: b.url, pairingCode: pairing.credential, access: "auto" });
      yield* a.sql`
        UPDATE peer_environment_links SET urls_json = ${JSON.stringify([byHostName(b)])}
      `;
      // Eight more links, listed before Box, whose names the resolver does not answer.
      for (const [index, host] of slow.entries()) {
        yield* linkAlso(a, underName(b, host), `A sleeper ${index}`);
      }

      const listing = yield* a.links.list.pipe(Effect.forkScoped);
      yield* Deferred.await(allStalled);
      // A call goes through while all eight lookups are still held.
      expect((yield* probe(a)).caller).toContain("Laptop");
      // The resolver answers at last, with an address where another environment lives.
      for (const resolve of stalled.values()) resolve(LOOPBACK);
      const listed = yield* Fiber.join(listing);
      expect(listed.map((link) => link.status)).toEqual([
        ...slow.map(() => "unreachable"),
        "reachable",
      ]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("reaches a peer by host name while unseen slow names are held and more names queue", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      const aliases = Array.from({ length: 8 }, (_, index) => `box-${index}.tailnet.ts.net`);
      const lookedUp: Array<string> = [];
      const sleepers = ["asleep-a.tailnet.ts.net", "asleep-b.tailnet.ts.net"];
      const release: Array<(addresses: typeof LOOPBACK) => void> = [];
      const stalled = yield* Deferred.make<void>();
      const a = yield* makeA(laptop).pipe(
        Effect.provideService(PeerNameLookup.Resolver, {
          concurrent: 3,
          lookup: (host) => {
            lookedUp.push(host);
            if (!sleepers.includes(host)) return Promise.resolve(LOOPBACK);
            return new Promise((resolve) => {
              release.push(resolve);
              if (release.length === sleepers.length) Deferred.doneUnsafe(stalled, Effect.void);
            });
          },
        }),
      );
      const pairing = yield* b.auth.issuePairingCredential();
      yield* a.links.link({ url: b.url, pairingCode: pairing.credential, access: "auto" });
      // More names than may be looked up at once, all of them Box's. Its session uses the first.
      yield* a.sql`
        UPDATE peer_environment_links
        SET urls_json = ${JSON.stringify([byHostName(b), ...aliases.map((host) => underName(b, host))])}
      `;
      for (const [index, host] of sleepers.entries()) {
        yield* linkAlso(a, underName(b, host), `A sleeper ${index}`);
      }

      const listing = yield* a.links.list.pipe(Effect.forkScoped);
      yield* Deferred.await(stalled);
      // The sleepers hold two of the three slots; the calls to Box queue for the third.
      expect((yield* probe(a)).caller).toContain("Laptop");
      expect(lookedUp).toEqual(expect.arrayContaining([...aliases, "localhost."]));
      for (const resolve of release) resolve(LOOPBACK);
      const listed = yield* Fiber.join(listing);
      expect(listed.map((link) => link.status)).toEqual([
        "unreachable",
        "unreachable",
        "reachable",
      ]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("lists a peer as reachable at another address while its first one sleeps", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      const described = yield* HttpClient.get(`${b.url}/.well-known/t3/environment`).pipe(
        Effect.flatMap((response) => response.text),
        Effect.provide(FetchHttpClient.layer),
      );
      // Another address of the same machine that answers.
      const elsewhere = yield* serveRaw(() =>
        Effect.succeed(HttpServerResponse.text(described, { contentType: "application/json" })),
      );
      const a = yield* makeA(laptop);
      const pairing = yield* b.auth.issuePairingCredential();
      yield* a.links.link({
        url: b.url,
        alternateUrls: [elsewhere],
        pairingCode: pairing.credential,
        access: "auto",
      });

      yield* Ref.set(b.asleep, true);
      expect((yield* a.links.list).map((link) => link.status)).toEqual(["reachable"]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("resolves a link at its answering address without waiting out a sleeping first", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      const described = yield* HttpClient.get(`${b.url}/.well-known/t3/environment`).pipe(
        Effect.flatMap((response) => response.text),
        Effect.provide(FetchHttpClient.layer),
      );
      const elsewhere = yield* serveRaw(() =>
        Effect.succeed(HttpServerResponse.text(described, { contentType: "application/json" })),
      );
      const a = yield* makeA(laptop);
      const pairing = yield* b.auth.issuePairingCredential();
      yield* a.links.link({
        url: b.url,
        alternateUrls: [elsewhere],
        pairingCode: pairing.credential,
        access: "auto",
      });

      yield* Ref.set(b.asleep, true);
      const first = yield* a.links.resolve(box.environmentId).pipe(Effect.forkScoped);
      yield* Queue.take(b.unanswered);
      yield* TestClock.adjust(Duration.seconds(3));
      expect((yield* Fiber.join(first)).url).toBe(elsewhere);

      // The clock no longer moves: a resolve that probes the sleeping address first never returns.
      expect((yield* a.links.resolve(box.environmentId)).url).toBe(elsewhere);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("tells the agent to link again once the peer revokes the link or it expires", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveB(box);
      const a = yield* makeA(laptop);
      const pairing = yield* b.auth.issuePairingCredential();
      yield* a.links.link({ url: b.url, pairingCode: pairing.credential, access: "auto" });
      yield* probe(a);

      const [session] = yield* linkedSessions(b);
      yield* b.auth.revokeSession(session!.sessionId);
      const revoked = yield* probe(a).pipe(Effect.flip);
      expect(revoked.code).toBe("capability_denied");
      expect(revoked.message).toContain("revoked there");

      yield* a.links.link({
        url: b.url,
        pairingCode: (yield* b.auth.issuePairingCredential()).credential,
        access: "auto",
      });
      // A link made with a peer that later answers without the fence, as
      // one made before the fence or a peer moved back to such a version.
      yield* Ref.set(b.descriptor, descriptorOf("environment-box", "Box", { linkFence: false }));
      yield* Ref.set(b.bearers, []);
      const unfenced = yield* probe(a).pipe(Effect.flip);
      expect(unfenced.code).toBe("capability_denied");
      expect(unfenced.message).toContain("cannot keep a linked agent's limits");
      expect(yield* Ref.get(b.bearers)).toEqual([]);
      yield* Ref.set(b.descriptor, box);

      // A link stored before links were marked: its session there is not a
      // link's, so the peer would not fence its work even though it can.
      yield* a.sql`UPDATE peer_environment_links SET fenced = 0`;
      // Linking again is its only way back, as for an expired link.
      expect((yield* a.links.list).map((link) => link.status)).toEqual(["expired"]);
      const legacy = yield* probe(a).pipe(Effect.flip);
      expect(legacy.code).toBe("capability_denied");
      expect(legacy.message).toContain("Link it again");
      expect(yield* Ref.get(b.bearers)).toEqual([]);
      yield* a.links.link({
        url: b.url,
        pairingCode: (yield* b.auth.issuePairingCredential()).credential,
        access: "auto",
      });
      yield* probe(a);

      yield* TestClock.adjust(Duration.days(31));
      expect((yield* a.links.list).map((link) => link.status)).toEqual(["expired"]);
      expect(yield* a.links.names).toEqual([]);
      yield* Ref.set(b.bearers, []);
      const expired = yield* probe(a).pipe(Effect.flip);
      expect(expired.code).toBe("capability_denied");
      expect(expired.message).toContain("expired");
      expect(yield* Ref.get(b.bearers)).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect(
  "refuses to link itself, plain http off this machine and the tailnet, or a peer that cannot hold a linked agent to its limits",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const b = yield* serveB(
          descriptorOf("environment-box", "Box", { mcpModeLimitHeader: false }),
        );
        const a = yield* makeA(laptop);
        const pairing = yield* b.auth.issuePairingCredential();
        const older = yield* a.links
          .link({ url: b.url, pairingCode: pairing.credential, access: "auto" })
          .pipe(Effect.flip);
        expect(older.reason).toBe("incompatible");
        // Nor one whose link's work could reach the user's own threads there.
        yield* Ref.set(b.descriptor, descriptorOf("environment-box", "Box", { linkFence: false }));
        const unfenced = yield* a.links
          .link({ url: b.url, pairingCode: pairing.credential, access: "auto" })
          .pipe(Effect.flip);
        expect(unfenced.reason).toBe("incompatible");

        // Plain http to a LAN address would carry the code and token in clear.
        const lan = yield* a.links
          .link({
            url: "http://192.168.1.20:3773",
            pairingCode: pairing.credential,
            access: "auto",
          })
          .pipe(Effect.flip);
        expect(lan.message).toContain("plain http");
        const lanAlternate = yield* a.links
          .link({
            url: b.url,
            alternateUrls: ["http://192.168.1.20:3773"],
            pairingCode: pairing.credential,
            access: "auto",
          })
          .pipe(Effect.flip);
        expect(lanAlternate.message).toContain("plain http");

        yield* Ref.set(b.descriptor, laptop);
        const self = yield* a.links
          .link({ url: b.url, pairingCode: pairing.credential, access: "auto" })
          .pipe(Effect.flip);
        expect(self.reason).toBe("self");
        // Neither attempt spent the pairing code on a session.
        expect(yield* linkedSessions(b)).toEqual([]);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect(
  "linking a picked machine skips an address that answers as another, and never signs in there",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const impostor = yield* serveApart(descriptorOf("environment-impostor", "Impostor"));
        const b = yield* serveB(box);
        const a = yield* makeA(laptop);
        const pairing = yield* b.auth.issuePairingCredential();
        const linked = yield* a.links.link({
          url: impostor.url,
          alternateUrls: [b.url],
          pairingCode: pairing.credential,
          access: "auto",
          expectedEnvironmentId: box.environmentId,
        });
        expect(linked).toMatchObject({ environmentId: box.environmentId, urls: [b.url] });
        // A picked machine is never linked at this machine's own loopback.
        const own = yield* a.links
          .link({
            url: b.url.replace("127.0.0.1", "localhost"),
            pairingCode: pairing.credential,
            access: "auto",
            expectedEnvironmentId: box.environmentId,
          })
          .pipe(Effect.flip);
        expect(own.message).toContain("is this machine");
        yield* probe(a);
        expect(yield* linkedSessions(impostor)).toEqual([]);
        expect(yield* Ref.get(impostor.bearers)).toEqual([]);
        expect((yield* linkedSessions(b)).length).toBe(1);

        // An address alone that answers as the linked box never takes over its link.
        yield* Ref.set(impostor.descriptor, box);
        const second = yield* impostor.auth.issuePairingCredential();
        const taken = yield* a.links
          .link({ url: impostor.url, pairingCode: second.credential, access: "auto" })
          .pipe(Effect.flip);
        expect(taken.message).toContain("already linked");
        expect(yield* linkedSessions(impostor)).toEqual([]);
        expect(Option.getOrUndefined(yield* a.links.get(box.environmentId))?.urls).toEqual([b.url]);
        // The address the link already has still renews it.
        const renewal = yield* b.auth.issuePairingCredential();
        expect(
          yield* a.links.link({ url: b.url, pairingCode: renewal.credential, access: "auto" }),
        ).toMatchObject({ urls: [b.url] });
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

const SAMPLE_PEER_ID = "12D3KooWPjceQrSwdWXPyLLeABRXmuqt69Rg3sBYbU1Nft9HyQ6X";
const SAMPLE_PEER_URL = formatLibp2pPeerUrl({
  peerId: SAMPLE_PEER_ID,
  relayOrigin: "https://relay.example",
  relayMultiaddrs: [],
  directMultiaddrs: [],
});

const syntheticPeerId = (index: number) => {
  const suffix = String(index + 11)
    .replaceAll("0", "A")
    .padStart(4, "1");
  return `12D3KooWPjceQrSwdWXPyLLeABRXmuqt69Rg3sBYbU1Nft9Hy${suffix}`;
};

it("computes probe timeouts by peer address kind", () => {
  expect(Duration.toSeconds(PeerLinks.probeTimeout(`libp2p://${SAMPLE_PEER_ID}`))).toBe(4);
  expect(Duration.toSeconds(PeerLinks.probeTimeout(SAMPLE_PEER_URL))).toBe(15);
  expect(
    Duration.toSeconds(
      PeerLinks.probeTimeout(
        formatLibp2pPeerUrl({
          peerId: SAMPLE_PEER_ID,
          relayMultiaddrs: [
            "/ip4/203.0.113.1/tcp/4001/ws/p2p/12D3KooWRelay1111111111111111111111111111111111",
          ],
          directMultiaddrs: [],
        }),
      ),
    ),
  ).toBe(15);
  expect(Duration.toSeconds(PeerLinks.probeTimeout("http://127.0.0.1:3773"))).toBe(3);
  expect(Duration.toSeconds(PeerLinks.probeTimeout("https://peer.example"))).toBe(10);
});

it.effect("PeerTransport normalizes libp2p and http(s) peer URLs and rejects invalid ones", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const ctx = yield* Layer.build(
        PeerTransport.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      );
      const transport = Context.get(ctx, PeerTransport.PeerTransport);

      const normalizedP2p = yield* transport.normalizeUrl(
        `libp2p://${SAMPLE_PEER_ID}?relay=https://relay.example:443/ignored&addr=/ip4/127.0.0.1/tcp/4001/p2p/${SAMPLE_PEER_ID}&addr=/ip4/198.51.100.2/tcp/4001/p2p/${SAMPLE_PEER_ID}`,
      );
      expect(normalizedP2p).toBe(
        `libp2p://${SAMPLE_PEER_ID}?relay=https%3A%2F%2Frelay.example&addr=%2Fip4%2F198.51.100.2%2Ftcp%2F4001%2Fp2p%2F${SAMPLE_PEER_ID}`,
      );

      for (const badP2p of [
        "libp2p://not-valid",
        `libp2p://${SAMPLE_PEER_ID}?relay=http://192.168.1.5:8080`,
      ]) {
        const failure = yield* transport.normalizeUrl(badP2p).pipe(Effect.flip);
        expect(failure.reason).toBe("unreachable");
        expect(failure.message).toBe("That address is not a valid Cove peer address.");
      }

      expect(yield* transport.normalizeUrl("https://peer.example/path?a=1")).toBe(
        "https://peer.example",
      );
      expect(yield* transport.normalizeUrl("http://127.0.0.1:3773/path")).toBe(
        "http://127.0.0.1:3773",
      );
      const plainLan = yield* transport.normalizeUrl("http://192.168.1.20:3773").pipe(Effect.flip);
      expect(plainLan.message).toContain("plain http");
      const ftp = yield* transport.normalizeUrl("ftp://peer.example").pipe(Effect.flip);
      expect(ftp.message).toBe("That address is not an http or https address.");
    }),
  ),
);

it.effect(
  "PeerTransport caches relay discovery, pools tunnels, evicts on failure/idle/cap, and stops on close",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        let controlPlaneCalls = 0;
        let relayVersion = 1;
        const created: Array<{
          readonly targetPeerId: string;
          readonly relayMultiaddrs: readonly string[];
          readonly directMultiaddrs: readonly string[];
          stopped: boolean;
        }> = [];
        let failNextFetch = false;
        const pending = new TransformStream<Uint8Array>();
        let cancelled = false;

        const fakeHttp = HttpClient.make((request) => {
          if (request.url === "https://relay.example/.well-known/cove-control-plane") {
            controlPlaneCalls += 1;
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    controlPlaneUrl: "https://relay.example",
                    oidc: null,
                    libp2p: {
                      enabled: true,
                      peerId: "12D3KooWRelay1111111111111111111111111111111111",
                      relayMultiaddrs: [`/dns4/relay.example/tcp/${4000 + relayVersion}/ws`],
                    },
                  }),
                  { status: 200, headers: { "content-type": "application/json" } },
                ),
              ),
            );
          }
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response("", { status: 404 })),
          );
        });

        const fakeCreateTunnel = async (options: {
          readonly targetPeerId: string;
          readonly relayMultiaddrs: readonly string[];
          readonly directMultiaddrs?: readonly string[];
        }): Promise<PeerTransport.ClientLibp2pTunnel> => {
          const record = {
            targetPeerId: options.targetPeerId,
            relayMultiaddrs: [...options.relayMultiaddrs],
            directMultiaddrs: [...(options.directMultiaddrs ?? [])],
            stopped: false,
          };
          created.push(record);
          return {
            fetch: async (req) => {
              if (failNextFetch) {
                failNextFetch = false;
                throw new Error("tunnel broken");
              }
              if (req.url.endsWith("/stream")) return new Response(pending.readable);
              if (req.url.endsWith("/unread")) {
                return new Response(
                  new ReadableStream<Uint8Array>({
                    start(controller) {
                      controller.enqueue(new Uint8Array([1]));
                    },
                    cancel() {
                      cancelled = true;
                    },
                  }),
                );
              }
              return new Response(JSON.stringify({ url: req.url }), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            },
            stop: async () => {
              record.stopped = true;
            },
          };
        };

        const transportScope = yield* Scope.fork(yield* Effect.scope);
        const ctx = yield* Layer.build(
          PeerTransport.layer.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, fakeHttp)),
            Layer.provide(Layer.succeed(PeerTransport.CreateLibp2pClientTunnel, fakeCreateTunnel)),
          ),
        ).pipe(Scope.provide(transportScope));
        const transport = Context.get(ctx, PeerTransport.PeerTransport);

        const endpoint = yield* transport.endpointFor(SAMPLE_PEER_URL);
        expect(endpoint.baseUrl).toBe("http://cove.invalid");

        // Repeated calls within 60s reuse both relay discovery and the pooled tunnel.
        const getText = (client: HttpClient.HttpClient, path: string) =>
          client.get(endpoint.baseUrl + path).pipe(Effect.flatMap((response) => response.text));
        yield* getText(endpoint.httpClient, "/one");
        yield* getText(endpoint.httpClient, "/two");
        expect(controlPlaneCalls).toBe(1);
        expect(created).toHaveLength(1);
        expect(created[0]!.stopped).toBe(false);

        // Non-aborted fetch failure evicts the tunnel and invalidates the relay cache immediately.
        failNextFetch = true;
        relayVersion = 2;
        yield* endpoint.httpClient
          .get(`${endpoint.baseUrl}/three`)
          .pipe(Effect.scoped, Effect.flip);
        expect(created[0]!.stopped).toBe(true);

        yield* getText(endpoint.httpClient, "/four");
        expect(controlPlaneCalls).toBe(2);
        expect(created).toHaveLength(2);
        expect(created[1]!.relayMultiaddrs).toEqual(["/dns4/relay.example/tcp/4002/ws"]);

        // Idle > 5 min evicts the older tunnel when another tunnel is acquired.
        yield* TestClock.adjust(Duration.minutes(6));
        for (let i = 0; i < 17; i++) {
          const url = formatLibp2pPeerUrl({
            peerId: syntheticPeerId(i),
            relayOrigin: "https://relay.example",
            relayMultiaddrs: [],
            directMultiaddrs: [],
          });
          const ep = yield* transport.endpointFor(url);
          yield* getText(ep.httpClient, "/ping");
        }
        // Entry 1 (past 5 min idle) and the oldest of the 17 entries (cap 16 idle) were stopped.
        expect(created[1]!.stopped).toBe(true);
        expect(created[2]!.stopped).toBe(true);
        expect(created.at(-1)!.stopped).toBe(false);

        const first = yield* endpoint.httpClient.get(`${endpoint.baseUrl}/stream`);
        const original = created.at(-1)!;
        const updated = yield* transport.endpointFor(
          `${SAMPLE_PEER_URL}&addr=/ip4/198.51.100.2/tcp/4001/p2p/${SAMPLE_PEER_ID}`,
        );
        yield* getText(updated.httpClient, "/new");
        expect(original.stopped).toBe(false);
        const body = yield* first.text.pipe(Effect.forkChild);
        yield* Effect.promise(async () => {
          const writer = pending.writable.getWriter();
          await writer.write(new TextEncoder().encode("last chunk"));
          await writer.close();
        });
        expect(yield* Fiber.join(body)).toBe("last chunk");
        expect(original.stopped).toBe(true);

        const unread = created.at(-1)!;
        yield* HttpClient.withScope(updated.httpClient)
          .get(`${updated.baseUrl}/unread`)
          .pipe(Effect.scoped);
        yield* getText(endpoint.httpClient, "/replaced");
        expect(cancelled).toBe(true);
        expect(unread.stopped).toBe(true);

        // Closing the transport scope stops every remaining pooled tunnel.
        yield* Scope.close(transportScope, Exit.void);
        expect(created.every((entry) => entry.stopped)).toBe(true);
      }),
    ),
);

it.live(
  "uses describePeerUrl in unreachable errors and renews libp2p links across updated hints",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const b = yield* serveB(box);
        const a = yield* makeA(laptop);

        const closedRelayOrigin = yield* Effect.scoped(
          serveRaw(() => Effect.succeed(HttpServerResponse.empty({ status: 404 }))),
        );
        const unreachableUrl = formatLibp2pPeerUrl({
          peerId: SAMPLE_PEER_ID,
          relayOrigin: closedRelayOrigin,
          relayMultiaddrs: [],
          directMultiaddrs: [],
        });
        const failed = yield* a.links
          .link({ url: unreachableUrl, pairingCode: "unused", access: "auto" })
          .pipe(Effect.flip);
        expect(failed.reason).toBe("unreachable");
        expect(failed.message).toContain(
          `${closedRelayOrigin} (${SAMPLE_PEER_ID.slice(0, 8)}…${SAMPLE_PEER_ID.slice(-4)})`,
        );
        expect(failed.message).not.toContain("?relay=");

        // Serve peer B behind a mocked libp2p tunnel forwarding with Host: cove.invalid.
        const peerPort = Number(new URL(b.url).port);
        const fetchThroughB = async (req: Request): Promise<Response> => {
          const parsed = new URL(req.url);
          const bodyBytes = req.body ? Buffer.from(await req.arrayBuffer()) : undefined;
          return new Promise<Response>((resolve, reject) => {
            const proxyReq = NodeHttp.request(
              {
                host: "127.0.0.1",
                port: peerPort,
                method: req.method,
                path: parsed.pathname + parsed.search,
                headers: { ...Object.fromEntries(req.headers), host: "cove.invalid" },
              },
              (res) => {
                const chunks: Array<Buffer> = [];
                res.on("data", (chunk: Buffer) => chunks.push(chunk));
                res.on("end", () => {
                  const headers = new Headers();
                  for (const [name, value] of Object.entries(res.headers)) {
                    if (Array.isArray(value)) {
                      for (const item of value) headers.append(name, item);
                    } else if (value !== undefined) {
                      headers.set(name, value);
                    }
                  }
                  const status = res.statusCode ?? 500;
                  const noBody = req.method === "HEAD" || [204, 205, 304].includes(status);
                  resolve(new Response(noBody ? null : Buffer.concat(chunks), { status, headers }));
                });
              },
            );
            proxyReq.on("error", reject);
            if (req.signal.aborted) {
              proxyReq.destroy(new Error("Request aborted"));
              return;
            }
            const onAbort = () => proxyReq.destroy(new Error("Request aborted"));
            req.signal.addEventListener("abort", onAbort, { once: true });
            proxyReq.on("close", () => req.signal.removeEventListener("abort", onAbort));
            if (bodyBytes !== undefined && bodyBytes.byteLength > 0) {
              proxyReq.write(bodyBytes);
            }
            proxyReq.end();
          });
        };
        const fakeTunnel = async (): Promise<PeerTransport.ClientLibp2pTunnel> => ({
          fetch: (req: Request) => fetchThroughB(req),
          stop: async () => {},
        });

        const ctx = yield* Layer.build(
          layerLinkingEnvironment(laptop).pipe(
            Layer.provide(Layer.succeed(PeerTransport.CreateLibp2pClientTunnel, fakeTunnel)),
          ),
        );
        const links = Context.get(ctx, PeerLinks.PeerLinks);
        const firstUrl = formatLibp2pPeerUrl({
          peerId: SAMPLE_PEER_ID,
          relayMultiaddrs: [
            "/ip4/203.0.113.10/tcp/4001/ws/p2p/12D3KooWRelay1111111111111111111111111111111111",
          ],
          directMultiaddrs: [],
        });
        const updatedUrl = formatLibp2pPeerUrl({
          peerId: SAMPLE_PEER_ID,
          relayMultiaddrs: [
            "/ip4/203.0.113.20/tcp/4001/ws/p2p/12D3KooWRelay1111111111111111111111111111111111",
          ],
          directMultiaddrs: [],
        });
        const p1 = yield* b.auth.issuePairingCredential();
        yield* links.link({ url: firstUrl, pairingCode: p1.credential, access: "auto" });
        const p2 = yield* b.auth.issuePairingCredential();
        const renewed = yield* links.link({
          url: updatedUrl,
          pairingCode: p2.credential,
          access: "auto",
        });
        expect(renewed.urls).toEqual([updatedUrl]);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "links, lists, and calls MCP tools end-to-end over a real encrypted libp2p relay tunnel",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const b = yield* serveB(box);
        const peerPort = Number(new URL(b.url).port);

        const relay = yield* Effect.acquireRelease(
          Effect.promise(() =>
            createRelayLibp2pNode({
              listenMultiaddrs: ["/ip4/127.0.0.1/tcp/0/ws"],
              validateRegistration: () => true,
            }),
          ),
          (node) => Effect.promise(() => node.stop()),
        );

        const tunnel = yield* Effect.acquireRelease(
          Effect.promise(async () => {
            const instance = await createEnvironmentLibp2pTunnel({
              relayMultiaddrs: relay.getMultiaddrs(),
              endpointId: box.environmentId,
              endpointKey: "test-peer-endpoint",
              connectorToken: "test-connector-token",
              enableP2p: false,
              localHost: "127.0.0.1",
              localPort: peerPort,
            });
            await instance.waitForRelayReservation();
            return instance;
          }),
          (instance) => Effect.promise(() => instance.stop()),
        );

        const controlPlaneUrl = yield* serveRaw((request) =>
          request.url === "/.well-known/cove-control-plane"
            ? Effect.succeed(
                HttpServerResponse.text(
                  JSON.stringify({
                    controlPlaneUrl: `http://${request.headers.host ?? "127.0.0.1"}`,
                    oidc: null,
                    libp2p: {
                      enabled: true,
                      peerId: relay.peerId,
                      relayMultiaddrs: relay.getMultiaddrs(),
                    },
                  }),
                  { contentType: "application/json" },
                ),
              )
            : Effect.succeed(HttpServerResponse.empty({ status: 404 })),
        );

        const a = yield* makeA(laptop);
        const peerUrl = formatLibp2pPeerUrl({
          peerId: tunnel.peerId,
          relayOrigin: controlPlaneUrl,
          relayMultiaddrs: [],
          directMultiaddrs: [],
        });
        const pairing = yield* b.auth.issuePairingCredential({
          access: "auto",
          purpose: "peer-link",
        });

        const linked = yield* a.links.link({
          url: peerUrl,
          pairingCode: pairing.credential,
          access: "auto",
        });
        expect(linked).toMatchObject({
          environmentId: box.environmentId,
          label: "Box",
          urls: [peerUrl],
          access: "auto",
        });

        expect(
          (yield* a.links.list).map(({ environmentId, status }) => [environmentId, status]),
        ).toEqual([[box.environmentId, "reachable"]]);

        expect(yield* probe(a)).toEqual({
          caller: "Cove Code · Laptop",
          modes: "auto/default",
        });
        expect(
          yield* probe(a, { runtimeMode: "approval-required", interactionMode: "plan" }),
        ).toEqual({
          caller: "Cove Code · Laptop",
          modes: "approval-required/plan",
        });
        const refused = yield* probe(a, undefined, "refuse").pipe(Effect.flip);
        expect(refused).toMatchObject({ code: "thread_not_found", message: "No such thread." });
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);
