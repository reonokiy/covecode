# Release Runbook

Unified release workflow: `.github/workflows/cove-release.yml`. Beta is a product label, not a release channel—channels remain `stable` and `nightly`. The inherited upstream `release.yml` only runs on `pingdotgg/t3code`; do not wire Cove releases back into it.

## Channels and triggers

- **Stable (`vX.Y.Z` tag):** Builds that exact commit, signs and launch-checks every desktop target, publishes the `latest` updater manifests, publishes the `control-panel` and `web` container images for that version, and publishes `covecode` to npm under `latest`.
- **Nightly (`vX.Y.Z-nightly.YYYYMMDD.N` tag):** The same jobs on the `nightly` updater channel, published as a GitHub prerelease that is never marked latest, and published to npm as `covecode` under `nightly`.
- **Preferred trigger (`workflow_dispatch` on `main`):** Dispatch **Release Cove Code** from `main` with `channel=nightly|stable` (leave `version` blank to auto-increment from the latest `vX.Y.Z` tag, or pass a version without `v`). Running on `refs/heads/main` shares GitHub Actions caches across releases for all platforms; `publish` creates the release tag on the built commit when publishing the draft. Pushing a `vX.Y.Z` or `vX.Y.Z-nightly.YYYYMMDD.N` tag directly also works for a specific `main`-ancestor commit (other tags and non-`main`-ancestor commits are rejected). Validate branches with normal CI; never push a tag or dispatch a release just to test the workflow.
- **PR macOS previews:** Applying the `preview:mac` label builds the PR's JS bundle with no secrets, then packages and signs it from `main` and publishes to the rolling `desktop-preview` prerelease. One-shot per commit; the label is removed automatically.

## Critical release invariants

- **Self-update ordering:** Connected servers and the desktop updater download the GitHub Release CLI archive (`cove-<version>-<platform>-<arch>.tar.gz`, `.zip` on Windows) for the exact client version. The publish job uploads every asset to a draft and flips it public only after `SHA256SUMS`, the installers, and the merged update manifests are attached; never publish the draft by hand in between.
- **npm launcher ordering:** `publish_cli` publishes `covecode` to npm only after `publish` flips the GitHub Release public, so `npx covecode` finds the release's `SHA256SUMS` and CLI archives immediately, and in-app track switching can read `t3code.databaseMigration` from the published manifest.
- **Standalone CLI archives and Node pin:** `engines.node` in root `package.json` must stay exact (Node SEA builds reject mismatches). There is no macOS x64 CLI archive: SEA is unsupported there, and the x64 desktop app is Electron.
- **Smoke fixture:** `scripts/fixtures/desktop-launch` is intentionally an old SQLite snapshot to verify forward migrations on packaged builds—never regenerate it on schema changes.
- **macOS signing is optional.** With the Developer ID secrets present the packager signs and notarizes; with none configured it writes an ad hoc signature instead. Every native macOS target installs the packaged app against the seeded database and opens a thread before the release publishes.
- **Images ship with the version.** The workflow builds `ghcr.io/reonokiy/cove-cp` and `ghcr.io/reonokiy/cove-web` from the tagged commit before the GitHub Release, so a version's images exist when the release appears.
- **Hosted web and marketing:** Vercel Git auto-deployments stay disabled (`apps/{web,marketing}/vercel.ts`). When the hosted channels are deployed for a release, alias `app.t3.codes`/`latest.app.t3.codes` (stable) or `nightly.app.t3.codes` plus marketing (nightly) only after the GitHub Release publishes.

## Update feed

Desktop installs read `releases.atom` from `reonokiy/covecode` (the 10 newest tags), then `releases/download/update-feed/nightly.json` when one exists, then the GitHub API. The Cove workflow does not write that pointer release, so nightly discovery depends on the atom feed: keep unrelated tags out of the repository, because ten newer tags hide every nightly from installs that read only the feed.

To pull a bad nightly, delete its release and tag; installs fall back to the atom feed. If an `update-feed` pointer names the pulled build, also run `gh release delete-asset update-feed nightly.json`.

## cove-cp deployment

The release workflow publishes the control-plane image; it does not deploy it. Follow the [control-plane deployment guide](../../infra/cp/README.md#docker-compose-deployment) and deploy that version with your own database, OIDC provider, and persistent libp2p peer keys.

Set `COVECODE_RELAY_URL` to the same public control-plane origin across client release channels. Clients can also select a self-hosted control plane at runtime. Clerk variables remain optional for separate account integrations and are not required by the control plane.

Relay-client tracing is optional. Set `T3CODE_RELAY_CLIENT_OTLP_TRACES_URL` and `T3CODE_RELAY_CLIENT_OTLP_TRACES_DATASET` as variables, and `T3CODE_RELAY_CLIENT_OTLP_TRACES_TOKEN` as a secret. Builds no longer read Cloudflare or Alchemy state; the old tunnel preview deployment and cleanup workflows are gone.

## Mobile releases

- **Cove Code iOS TestFlight:** `.github/workflows/cove-mobile-testflight.yml` (**Cove Mobile TestFlight**) runs via `.github/workflows/cove-release.yml` in two phases: `mobile_ios` builds `net.nokiy.cove` (plus `net.nokiy.cove.widgets` and `net.nokiy.cove.sharing` under App Group `group.net.nokiy.cove`) on GitHub's `xcode-27` runner via `eas build --local` (`submit: false`, with Rust `aarch64-apple-ios` for `native/cove-p2p`) as a build dependency of `publish`, and once `publish` completes, `publish_mobile_ios` submits the `testflight` (`3.0.0`) IPA artifact on `ubuntu-24.04` (in parallel with `publish_cli`) with the release tag in `what_to_test`. Standalone manual `workflow_dispatch` on **Cove Mobile TestFlight** still builds and submits in one run.
- **iOS TestFlight / App Store (upstream `pingdotgg/t3code` workflow):** Merges to `main` in the upstream **Mobile EAS Production** workflow publish compatible OTAs and build TestFlight prereleases (`testflight` profile at `3.0.0`). To cut an App Store build, dispatch **Mobile EAS Production** (`mode=build`, `profile=production`, `platform=ios`, explicit version). Before shipping `3.0.0` to the App Store, advance `build.testflight.env.T3CODE_MOBILE_VERSION` in `apps/mobile/eas.json` to the next unreleased major.
- **Android APK mirror:** `.github/workflows/mobile-android-apk.yml` polls Google Play Alpha hourly and mirrors new Play-signed universal APKs to `android-beta-<build-number>` prereleases (`GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`). Nightlies attach the latest internal-testing APK when available.

## Windows payload topology and update validation

Windows packages the bundled server and its unpacked native modules in `resources/server.asar` (+ `server.asar.unpacked`) and embeds the matching-architecture Linux CLI archive as `resources/wsl-runtime.tar.gz` + SHA-256 sidecar (passed via `--wsl-runtime`). Avoid whole-package smart unpacking (keeps unpacked file counts and NSIS differential blockmaps bounded). `scripts/build-desktop-artifact.ts` enforces all structural, native-load, and WSL archive checks at build time.

## One-time credentials setup

### Apple signing and notarization (macOS)

- **Secrets:** `CSC_LINK` (base64 `.p12`), `CSC_KEY_PASSWORD`, `APPLE_API_KEY` (raw `.p8`), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, `MACOS_PROVISIONING_PROFILE` (base64 profile for `net.nokiy.cove` with Associated Domains).
- **Variables:** `APPLE_TEAM_ID` and, for passkeys in the desktop app's built-in browser, an optional comma-separated list of RP domains in `T3CODE_PASSKEY_RP_DOMAINS`.
- The packager only enables passkey entitlements (`keychain-access-groups`, `com.apple.developer.web-browser.public-key-credential`) present in the provisioning profile; regenerate and re-upload `MACOS_PROVISIONING_PROFILE` after Apple approves managed capabilities. RP domains belong to the OIDC provider; see [Connect setup](./02_connect-setup.md#desktop-passkeys).

### Mobile iOS TestFlight (EAS)

- **One-time EAS setup (in `apps/mobile`):** create the App Store Connect app for `net.nokiy.cove` (with App Group `group.net.nokiy.cove` and extension Bundle IDs `net.nokiy.cove.widgets` and `net.nokiy.cove.sharing`), run `eas init` under owner `reonokiy` (or `COVE_EXPO_OWNER`), and run `eas credentials --platform ios` once to configure the Distribution Certificate, Provisioning Profiles, and App Store Connect API Key.
- **Secrets:** `EXPO_TOKEN` (optional: `MOBILE_SOURCEMAPS_R2`).
- **Variables:** `COVE_EAS_PROJECT_ID`, `COVE_APPLE_TEAM_ID`, `COVE_ASC_APP_ID` (optional: `COVE_EXPO_OWNER`, `COVECODE_RELAY_URL`, `T3CODE_RELAY_URL`).

### Azure Trusted Signing (Windows)

Set secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TRUSTED_SIGNING_ENDPOINT`, `AZURE_TRUSTED_SIGNING_ACCOUNT_NAME`, `AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME`, and `AZURE_TRUSTED_SIGNING_PUBLISHER_NAME` with an Entra service principal granted Trusted Signing permissions.

### npm Trusted Publisher (`covecode`)

npm requires the package to exist on the registry before Trusted Publishing can be configured, so bootstrap `covecode` once with a manual `npm publish --access public --tag latest <tarball>`. Afterward, configure **Package Settings → Trusted Publisher → GitHub Actions** on npmjs.com with:

- **Organization or user:** `reonokiy`
- **Repository:** `covecode`
- **Workflow filename:** `cove-release.yml`
- **Environment name:** leave blank
- **Allowed actions:** check **Allow npm publish** (leave **Allow npm dist-tag** unchecked)

## Ongoing stable release checklist

1. Verify the latest nightly: install it, launch every desktop target, and check the nightly updater channel for regressions.
2. Dispatch **Release Cove Code** from `main` with `channel=stable` (or push a `vX.Y.Z` tag for the specific commit you verified).
3. Confirm the run reports `stable` and that `bundle` → `desktop` / `control_panel` / `web` / `mobile_ios` → `publish` → `publish_cli` / `publish_mobile_ios` all succeed.
4. Smoke-test the published artifacts, including a server update from the previous version that applies migrations and reconnects.
