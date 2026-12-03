const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  compareParsedVersion,
  parseConfig,
  parseReleaseTag,
  planArtifactCleanup,
  planReleaseCleanup,
  runCleanup,
} = require("./cove-cleanup.cjs");

function makeRelease({ id, tag_name, draft = false, assets = [{ id: id * 10, size: 1024 }] }) {
  return { id, tag_name, draft, assets };
}

test("parseReleaseTag parses stable and nightly tags and ignores others", () => {
  assert.deepEqual(parseReleaseTag("v0.1.1301"), {
    channel: "stable",
    major: 0,
    minor: 1,
    patch: 1301,
    date: null,
    build: null,
  });
  assert.deepEqual(parseReleaseTag("v0.1.14-nightly.20261203.2"), {
    channel: "nightly",
    major: 0,
    minor: 1,
    patch: 14,
    date: 20261203,
    build: 2,
  });
  assert.equal(parseReleaseTag("v0.1.13-preview.20261203.1"), null);
  assert.equal(parseReleaseTag("v0.1.13-cove.1"), null);
  assert.equal(parseReleaseTag("nightly-v0.1.13"), null);
});

test("compareParsedVersion orders B1 versions, stables, and nightlies numerically", () => {
  const tags = [
    "v0.1.13-nightly.20261202.2",
    "v0.1.13",
    "v0.1.14-nightly.20261203.1",
    "v0.1.14-nightly.20261203.10",
    "v0.1.1301",
    "v0.1.1400-nightly.20261204.1",
    "v0.1.1400",
  ];
  const sorted = [...tags].sort((left, right) =>
    compareParsedVersion(parseReleaseTag(left), parseReleaseTag(right)),
  );
  assert.deepEqual(sorted, tags);
});

test("planReleaseCleanup keeps newest 3 stables by semver, skips empty stables, and protects latest", () => {
  const releases = [
    makeRelease({ id: 1, tag_name: "v0.1.11", assets: [{ id: 11, size: 100 }] }),
    makeRelease({ id: 2, tag_name: "v0.1.12", assets: [] }),
    makeRelease({ id: 3, tag_name: "v0.1.13", assets: [{ id: 31, size: 300 }] }),
    makeRelease({ id: 4, tag_name: "v0.1.1301", assets: [{ id: 41, size: 400 }] }),
    makeRelease({ id: 5, tag_name: "v0.1.1400", assets: [{ id: 51, size: 500 }] }),
    makeRelease({ id: 6, tag_name: "v0.1.1500", draft: true }),
    makeRelease({ id: 7, tag_name: "v0.1.1302-preview.20261203.1" }),
  ];

  // v0.1.11 is marked as Latest even though older, so it stays protected too.
  const plan = planReleaseCleanup(releases, { keepStable: 3, keepNightly: 2, latestReleaseId: 1 });
  assert.deepEqual(
    plan.keptStable.map((r) => r.tag_name),
    ["v0.1.1400", "v0.1.1301", "v0.1.13", "v0.1.11"],
  );
  assert.deepEqual(plan.releaseActions, []);

  // Without Latest pinning v0.1.11, v0.1.11 has its assets stripped while empty v0.1.12 is skipped.
  const normalPlan = planReleaseCleanup(releases, { keepStable: 3, keepNightly: 2 });
  assert.deepEqual(
    normalPlan.keptStable.map((r) => r.tag_name),
    ["v0.1.1400", "v0.1.1301", "v0.1.13"],
  );
  assert.equal(normalPlan.releaseActions.length, 1);
  assert.equal(normalPlan.releaseActions[0].action, "delete-assets");
  assert.equal(normalPlan.releaseActions[0].release.tag_name, "v0.1.11");
  assert.equal(normalPlan.releaseActions[0].bytes, 100);
});

test("planReleaseCleanup removes nightlies older than newest stable and limits newer nightlies", () => {
  const releases = [
    makeRelease({ id: 1, tag_name: "v0.1.1301" }),
    makeRelease({ id: 2, tag_name: "v0.1.13-nightly.20261202.2" }),
    makeRelease({ id: 3, tag_name: "v0.1.1301-nightly.20261203.1" }),
    makeRelease({ id: 4, tag_name: "v0.1.1400-nightly.20261204.1" }),
    makeRelease({ id: 5, tag_name: "v0.1.1400-nightly.20261205.1" }),
    makeRelease({ id: 6, tag_name: "v0.1.1400-nightly.20261206.1" }),
  ];

  const plan = planReleaseCleanup(releases, { keepStable: 3, keepNightly: 2 });
  assert.deepEqual(
    plan.keptNightly.map((r) => r.tag_name),
    ["v0.1.1400-nightly.20261206.1", "v0.1.1400-nightly.20261205.1"],
  );
  assert.deepEqual(
    plan.releaseActions.map((item) => ({
      action: item.action,
      tag: item.release.tag_name,
      reason: item.reason,
    })),
    [
      {
        action: "delete-release",
        tag: "v0.1.1400-nightly.20261204.1",
        reason: "exceeds keep_nightly",
      },
      {
        action: "delete-release",
        tag: "v0.1.1301-nightly.20261203.1",
        reason: "older than newest stable",
      },
      {
        action: "delete-release",
        tag: "v0.1.13-nightly.20261202.2",
        reason: "older than newest stable",
      },
    ],
  );
});

test("planReleaseCleanup keeps newest nightlies when no stable release exists", () => {
  const releases = [
    makeRelease({ id: 1, tag_name: "v0.1.14-nightly.20261201.1" }),
    makeRelease({ id: 2, tag_name: "v0.1.14-nightly.20261202.1" }),
    makeRelease({ id: 3, tag_name: "v0.1.14-nightly.20261203.1" }),
  ];

  const plan = planReleaseCleanup(releases, { keepStable: 3, keepNightly: 1 });
  assert.deepEqual(
    plan.keptNightly.map((r) => r.tag_name),
    ["v0.1.14-nightly.20261203.1"],
  );
  assert.deepEqual(
    plan.releaseActions.map((item) => item.release.tag_name),
    ["v0.1.14-nightly.20261202.1", "v0.1.14-nightly.20261201.1"],
  );
});

test("planArtifactCleanup preserves active, recent, and expired artifacts", () => {
  const nowMs = Date.parse("2026-12-03T16:00:00Z");
  const artifacts = [
    {
      id: 1,
      name: "old-completed",
      expired: false,
      size_in_bytes: 2048,
      created_at: "2026-12-02T15:59:59Z",
      workflow_run: { id: 100 },
    },
    {
      id: 2,
      name: "old-active-run",
      expired: false,
      size_in_bytes: 4096,
      created_at: "2026-12-01T00:00:00Z",
      workflow_run: { id: 200 },
    },
    {
      id: 3,
      name: "recent-completed",
      expired: false,
      size_in_bytes: 512,
      created_at: "2026-12-03T10:00:00Z",
      workflow_run: { id: 101 },
    },
    {
      id: 4,
      name: "already-expired",
      expired: true,
      size_in_bytes: 1024,
      created_at: "2026-11-01T00:00:00Z",
      workflow_run: { id: 102 },
    },
  ];

  const plan = planArtifactCleanup(artifacts, {
    artifactRetentionDays: 1,
    activeRunIds: new Set([200]),
    nowMs,
  });
  assert.deepEqual(
    plan.deleteArtifacts.map((a) => a.id),
    [1],
  );
  assert.equal(plan.stats.bytes, 2048);

  const zeroDayPlan = planArtifactCleanup(artifacts, {
    artifactRetentionDays: 0,
    activeRunIds: new Set([200]),
    nowMs,
  });
  assert.deepEqual(
    zeroDayPlan.deleteArtifacts.map((a) => a.id),
    [1, 3],
  );
});

test("parseConfig validates integer inputs", () => {
  assert.deepEqual(parseConfig(), { keepStable: 3, keepNightly: 2, artifactRetentionDays: 1 });
  assert.deepEqual(parseConfig({ keepStable: "5", keepNightly: "0", artifactRetentionDays: "7" }), {
    keepStable: 5,
    keepNightly: 0,
    artifactRetentionDays: 7,
  });
  assert.throws(() => parseConfig({ keepStable: "0" }), /keep_stable/);
  assert.throws(() => parseConfig({ keepNightly: "-1" }), /keep_nightly/);
  assert.throws(() => parseConfig({ artifactRetentionDays: "abc" }), /artifact_retention_days/);
});

test("runCleanup respects dryRun and executes exact deletions in live mode", async () => {
  const deletedAssets = [];
  const deletedReleases = [];
  const deletedArtifacts = [];
  const infoLogs = [];
  const summaryWrites = [];

  const releases = [
    makeRelease({ id: 1, tag_name: "v0.1.10", assets: [{ id: 101, size: 500 }] }),
    makeRelease({ id: 2, tag_name: "v0.1.11", assets: [{ id: 201, size: 500 }] }),
    makeRelease({ id: 3, tag_name: "v0.1.12", assets: [{ id: 301, size: 500 }] }),
    makeRelease({ id: 4, tag_name: "v0.1.13", assets: [{ id: 401, size: 500 }] }),
    makeRelease({
      id: 5,
      tag_name: "v0.1.13-nightly.20261202.1",
      assets: [{ id: 501, size: 700 }],
    }),
  ];
  const artifacts = [
    {
      id: 901,
      name: "js-bundle",
      expired: false,
      size_in_bytes: 1000,
      created_at: "2026-12-01T00:00:00Z",
      workflow_run: { id: 10 },
    },
    {
      id: 902,
      name: "active-bundle",
      expired: false,
      size_in_bytes: 1000,
      created_at: "2026-12-01T00:00:00Z",
      workflow_run: { id: 20 },
    },
  ];

  const makeGithub = (latest404 = false) => ({
    rest: {
      repos: {
        getLatestRelease: async () => {
          if (latest404) {
            const error = new Error("Not Found");
            error.status = 404;
            throw error;
          }
          return { data: { id: 4 } };
        },
        listReleases: "listReleases",
        listReleaseAssets: "listReleaseAssets",
        deleteReleaseAsset: async ({ asset_id }) => {
          deletedAssets.push(asset_id);
        },
        deleteRelease: async ({ release_id }) => {
          deletedReleases.push(release_id);
        },
      },
      actions: {
        listWorkflowRunsForRepo: "listWorkflowRunsForRepo",
        listArtifactsForRepo: "listArtifactsForRepo",
        deleteArtifact: async ({ artifact_id }) => {
          deletedArtifacts.push(artifact_id);
        },
      },
    },
    paginate: async (endpoint, params) => {
      if (endpoint === "listReleases") return releases;
      if (endpoint === "listReleaseAssets") {
        const match = releases.find((r) => r.id === params.release_id);
        return match ? match.assets : [];
      }
      if (endpoint === "listWorkflowRunsForRepo") {
        return params.status === "in_progress" ? [{ id: 20 }] : [];
      }
      if (endpoint === "listArtifactsForRepo") return artifacts;
      throw new Error(`Unexpected endpoint: ${endpoint}`);
    },
  });

  const context = { repo: { owner: "reonokiy", repo: "covecode" } };
  const core = {
    info: (message) => infoLogs.push(message),
    summary: {
      addRaw: (text) => ({
        write: async () => {
          summaryWrites.push(text);
        },
      }),
    },
  };
  const nowMs = Date.parse("2026-12-03T16:00:00Z");

  const dryResult = await runCleanup({
    github: makeGithub(true),
    context,
    core,
    dryRun: true,
    nowMs,
  });
  assert.equal(dryResult.dryRun, true);
  assert.deepEqual(deletedAssets, []);
  assert.deepEqual(deletedReleases, []);
  assert.deepEqual(deletedArtifacts, []);
  assert.equal(dryResult.releasePlan.stats.stableAssetDeletions, 1);
  assert.equal(dryResult.releasePlan.stats.nightlyReleaseDeletions, 1);
  assert.equal(dryResult.artifactPlan.stats.count, 1);

  const liveResult = await runCleanup({
    github: makeGithub(false),
    context,
    core,
    dryRun: false,
    nowMs,
  });
  assert.equal(liveResult.dryRun, false);
  assert.deepEqual(deletedAssets, [101]);
  assert.deepEqual(deletedReleases, [5]);
  assert.deepEqual(deletedArtifacts, [901]);
  assert.equal(liveResult.executed.deletedReleaseAssets, 1);
  assert.equal(liveResult.executed.deletedReleases, 1);
  assert.equal(liveResult.executed.deletedArtifacts, 1);
  assert.equal(summaryWrites.length, 2);
});
