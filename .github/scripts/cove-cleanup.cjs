const STABLE_TAG_RE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const NIGHTLY_TAG_RE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-nightly\.(\d{8})\.(0|[1-9]\d*)$/;
const INTEGER_STRING_RE = /^\d+$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_RUN_STATUSES = ["in_progress", "queued", "waiting"];

function parseReleaseTag(tag) {
  if (typeof tag !== "string") return null;

  const stableMatch = STABLE_TAG_RE.exec(tag);
  if (stableMatch) {
    return {
      channel: "stable",
      major: Number(stableMatch[1]),
      minor: Number(stableMatch[2]),
      patch: Number(stableMatch[3]),
      date: null,
      build: null,
    };
  }

  const nightlyMatch = NIGHTLY_TAG_RE.exec(tag);
  if (nightlyMatch) {
    return {
      channel: "nightly",
      major: Number(nightlyMatch[1]),
      minor: Number(nightlyMatch[2]),
      patch: Number(nightlyMatch[3]),
      date: Number(nightlyMatch[4]),
      build: Number(nightlyMatch[5]),
    };
  }

  return null;
}

function compareParsedVersion(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.channel !== b.channel) return a.channel === "stable" ? 1 : -1;
  if (a.channel === "nightly") {
    if (a.date !== b.date) return a.date - b.date;
    if (a.build !== b.build) return a.build - b.build;
  }
  return 0;
}

function parseNonNegativeInt(raw, fallback, min, name) {
  if (raw === undefined || raw === null) return fallback;
  const trimmed = String(raw).trim();
  if (trimmed === "") return fallback;
  if (!INTEGER_STRING_RE.test(trimmed)) {
    throw new Error(`Invalid ${name}: expected integer >= ${min}, got '${raw}'.`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min) {
    throw new Error(`Invalid ${name}: expected integer >= ${min}, got '${raw}'.`);
  }
  return value;
}

function parseConfig({ keepStable, keepNightly, artifactRetentionDays } = {}) {
  return {
    keepStable: parseNonNegativeInt(keepStable, 3, 1, "keep_stable"),
    keepNightly: parseNonNegativeInt(keepNightly, 2, 0, "keep_nightly"),
    artifactRetentionDays: parseNonNegativeInt(
      artifactRetentionDays,
      1,
      0,
      "artifact_retention_days",
    ),
  };
}

function sumAssetStats(release) {
  const assets = Array.isArray(release.assets) ? release.assets : [];
  let bytes = 0;
  for (const asset of assets) {
    bytes += Number(asset?.size ?? 0);
  }
  return { assetCount: assets.length, bytes };
}

function compareDescending(a, b) {
  const versionOrder = compareParsedVersion(b.parsed, a.parsed);
  if (versionOrder !== 0) return versionOrder;
  return (b.release.id ?? 0) - (a.release.id ?? 0);
}

function planReleaseCleanup(
  releases,
  { keepStable = 3, keepNightly = 2, latestReleaseId = null } = {},
) {
  const stables = [];
  const nightlies = [];

  for (const release of releases) {
    if (!release || release.draft) continue;
    const parsed = parseReleaseTag(release.tag_name);
    if (!parsed) continue;
    if (parsed.channel === "stable") {
      stables.push({ release, parsed });
    } else {
      nightlies.push({ release, parsed });
    }
  }

  stables.sort(compareDescending);
  nightlies.sort(compareDescending);

  const newestStable = stables[0] ?? null;
  const keptStable = [];
  const keptStableIds = new Set();

  for (let index = 0; index < stables.length; index += 1) {
    const entry = stables[index];
    const isLatest = latestReleaseId !== null && entry.release.id === latestReleaseId;
    if (index < keepStable || isLatest) {
      keptStable.push(entry.release);
      keptStableIds.add(entry.release.id);
    }
  }

  const releaseActions = [];
  for (const entry of stables) {
    if (keptStableIds.has(entry.release.id)) continue;
    const { assetCount, bytes } = sumAssetStats(entry.release);
    if (assetCount === 0) continue;
    releaseActions.push({
      action: "delete-assets",
      release: entry.release,
      assetCount,
      bytes,
      reason: "older stable release",
    });
  }

  const keptNightly = [];
  for (const entry of nightlies) {
    const isOlderOrEqualToStable =
      newestStable !== null && compareParsedVersion(entry.parsed, newestStable.parsed) <= 0;
    if (isOlderOrEqualToStable) {
      const { assetCount, bytes } = sumAssetStats(entry.release);
      releaseActions.push({
        action: "delete-release",
        release: entry.release,
        assetCount,
        bytes,
        reason: "older than newest stable",
      });
      continue;
    }

    if (keptNightly.length < keepNightly) {
      keptNightly.push(entry.release);
      continue;
    }

    const { assetCount, bytes } = sumAssetStats(entry.release);
    releaseActions.push({
      action: "delete-release",
      release: entry.release,
      assetCount,
      bytes,
      reason: "exceeds keep_nightly",
    });
  }

  let stableAssetDeletions = 0;
  let nightlyReleaseDeletions = 0;
  let totalAssetsFreed = 0;
  let bytes = 0;

  for (const action of releaseActions) {
    totalAssetsFreed += action.assetCount;
    bytes += action.bytes;
    if (action.action === "delete-assets") {
      stableAssetDeletions += 1;
    } else {
      nightlyReleaseDeletions += 1;
    }
  }

  return {
    keptStable,
    keptNightly,
    releaseActions,
    stats: {
      stableAssetDeletions,
      nightlyReleaseDeletions,
      totalAssetsFreed,
      bytes,
    },
  };
}

function planArtifactCleanup(
  artifacts,
  { artifactRetentionDays = 1, activeRunIds = new Set(), nowMs = Date.now() } = {},
) {
  const cutoffMs = nowMs - artifactRetentionDays * DAY_MS;
  const deleteArtifacts = [];
  let bytes = 0;

  for (const artifact of artifacts) {
    if (!artifact || artifact.expired) continue;
    const runId = artifact.workflow_run?.id;
    if (runId !== undefined && runId !== null && activeRunIds.has(runId)) continue;
    const createdAtMs = Date.parse(artifact.created_at);
    if (Number.isNaN(createdAtMs) || createdAtMs > cutoffMs) continue;
    deleteArtifacts.push(artifact);
    bytes += Number(artifact.size_in_bytes ?? 0);
  }

  return {
    deleteArtifacts,
    stats: {
      count: deleteArtifacts.length,
      bytes,
    },
  };
}

function formatSize(bytes) {
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

async function fetchLatestReleaseId(github, context) {
  try {
    const { data } = await github.rest.repos.getLatestRelease({ ...context.repo });
    return data?.id ?? null;
  } catch (error) {
    if (error && error.status === 404) return null;
    throw error;
  }
}

async function fetchActiveRunIds(github, context) {
  const activeRunIds = new Set();
  for (const status of ACTIVE_RUN_STATUSES) {
    const runs = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, {
      ...context.repo,
      status,
      per_page: 100,
    });
    for (const run of runs) {
      if (run?.id !== undefined && run?.id !== null) {
        activeRunIds.add(run.id);
      }
    }
  }
  return activeRunIds;
}

async function runCleanup({
  github,
  context,
  core,
  dryRun = true,
  keepStable = "3",
  keepNightly = "2",
  artifactRetentionDays = "1",
  nowMs = Date.now(),
}) {
  const config = parseConfig({ keepStable, keepNightly, artifactRetentionDays });
  const modeLabel = dryRun ? "DRY RUN" : "LIVE";

  const [latestReleaseId, releases, activeRunIds, artifacts] = await Promise.all([
    fetchLatestReleaseId(github, context),
    github.paginate(github.rest.repos.listReleases, { ...context.repo, per_page: 100 }),
    fetchActiveRunIds(github, context),
    github.paginate(github.rest.actions.listArtifactsForRepo, { ...context.repo, per_page: 100 }),
  ]);

  const releasePlan = planReleaseCleanup(releases, {
    keepStable: config.keepStable,
    keepNightly: config.keepNightly,
    latestReleaseId,
  });
  const artifactPlan = planArtifactCleanup(artifacts, {
    artifactRetentionDays: config.artifactRetentionDays,
    activeRunIds,
    nowMs,
  });

  const lines = [
    `[${modeLabel}] Cleanup policy: keep_stable=${config.keepStable}, keep_nightly=${config.keepNightly}, artifact_retention_days=${config.artifactRetentionDays}`,
    `Kept stable releases (${releasePlan.keptStable.length}): ${releasePlan.keptStable.map((r) => r.tag_name).join(", ") || "(none)"}`,
    `Kept nightly releases (${releasePlan.keptNightly.length}): ${releasePlan.keptNightly.map((r) => r.tag_name).join(", ") || "(none)"}`,
    `Planned release actions (${releasePlan.releaseActions.length}), freeing ${releasePlan.stats.totalAssetsFreed} assets (${formatSize(releasePlan.stats.bytes)}):`,
  ];
  for (const item of releasePlan.releaseActions) {
    lines.push(
      `  - ${item.action} ${item.release.tag_name} (${item.assetCount} assets, ${formatSize(item.bytes)}; ${item.reason})`,
    );
  }
  lines.push(
    `Planned artifact deletions (${artifactPlan.stats.count}), freeing ${formatSize(artifactPlan.stats.bytes)}:`,
  );
  for (const artifact of artifactPlan.deleteArtifacts) {
    lines.push(
      `  - delete artifact #${artifact.id} ${artifact.name} (${formatSize(Number(artifact.size_in_bytes ?? 0))}, created ${artifact.created_at})`,
    );
  }

  for (const line of lines) {
    core.info(line);
  }

  let deletedReleaseAssets = 0;
  let deletedReleases = 0;
  let deletedArtifacts = 0;

  if (!dryRun) {
    for (const item of releasePlan.releaseActions) {
      if (item.action === "delete-assets") {
        const assets = await github.paginate(github.rest.repos.listReleaseAssets, {
          ...context.repo,
          release_id: item.release.id,
          per_page: 100,
        });
        for (const asset of assets) {
          await github.rest.repos.deleteReleaseAsset({
            ...context.repo,
            asset_id: asset.id,
          });
          deletedReleaseAssets += 1;
        }
      } else {
        await github.rest.repos.deleteRelease({
          ...context.repo,
          release_id: item.release.id,
        });
        deletedReleases += 1;
      }
    }

    for (const artifact of artifactPlan.deleteArtifacts) {
      await github.rest.actions.deleteArtifact({
        ...context.repo,
        artifact_id: artifact.id,
      });
      deletedArtifacts += 1;
    }

    core.info(
      `[LIVE] Completed: deleted ${deletedReleaseAssets} release assets, ${deletedReleases} nightly releases, and ${deletedArtifacts} workflow artifacts.`,
    );
  }

  if (core.summary && typeof core.summary.addRaw === "function") {
    const summaryMarkdown = [
      `### Cove Cleanup (${modeLabel})`,
      "",
      `- **Kept stable releases (${releasePlan.keptStable.length})**: ${releasePlan.keptStable.map((r) => `\`${r.tag_name}\``).join(", ") || "none"}`,
      `- **Kept nightly releases (${releasePlan.keptNightly.length})**: ${releasePlan.keptNightly.map((r) => `\`${r.tag_name}\``).join(", ") || "none"}`,
      `- **Release cleanup**: ${releasePlan.stats.stableAssetDeletions} older stable(s) stripped of assets, ${releasePlan.stats.nightlyReleaseDeletions} nightly release(s) removed (${formatSize(releasePlan.stats.bytes)})`,
      `- **Artifact cleanup**: ${artifactPlan.stats.count} artifact(s) (${formatSize(artifactPlan.stats.bytes)})`,
      dryRun
        ? ""
        : `- **Executed**: ${deletedReleaseAssets} release assets deleted, ${deletedReleases} nightly releases deleted, ${deletedArtifacts} artifacts deleted`,
      "",
    ]
      .filter((line) => line !== "")
      .join("\n");
    await core.summary.addRaw(`${summaryMarkdown}\n`).write();
  }

  return {
    dryRun,
    config,
    releasePlan,
    artifactPlan,
    executed: {
      deletedReleaseAssets,
      deletedReleases,
      deletedArtifacts,
    },
  };
}

module.exports = {
  compareParsedVersion,
  parseConfig,
  parseReleaseTag,
  planArtifactCleanup,
  planReleaseCleanup,
  runCleanup,
};
