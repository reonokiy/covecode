import type { APIRoute } from "astro";

import {
  CP_CONTAINER_IMAGE,
  CP_CONTAINER_URL,
  GITHUB_ISSUES_URL,
  GITHUB_REPOSITORY_URL,
  GITHUB_SECURITY_ADVISORIES_URL,
  MOBILE_README_URL,
  UPSTREAM_REPOSITORY_URL,
  WEB_CONTAINER_IMAGE,
  WEB_CONTAINER_URL,
} from "../lib/site";
import { SITE_ORIGIN, SITE_TAGLINE } from "../lib/seo";

// https://llmstxt.org: a plain index that tells AI agents which links are official for this fork.
export const GET: APIRoute = () => {
  const body = `# CoveCode

> ${SITE_TAGLINE}. CoveCode is an independent, unofficial, MIT-licensed open-source fork of T3 Code (${UPSTREAM_REPOSITORY_URL}), and is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. It disables telemetry by default, supports self-hosted web and control panel deployments, and uses authenticated libp2p tunnels across desktop, web, and mobile.

Website: ${SITE_ORIGIN}
Repository and releases: ${GITHUB_REPOSITORY_URL}/releases
Container images: \`${WEB_CONTAINER_IMAGE}\` and \`${CP_CONTAINER_IMAGE}\`. There are no npm packages or app store listings; the iOS and Android client is built from source.

## Links

- [Download CoveCode](${SITE_ORIGIN}/download/): macOS, Windows, and Linux desktop installers, CLI scripts (\`${SITE_ORIGIN}/install.sh\` and \`${SITE_ORIGIN}/install.ps1\`), and Docker container tags
- [Source code](${GITHUB_REPOSITORY_URL}): the MIT-licensed repository
- [Releases](${GITHUB_REPOSITORY_URL}/releases): desktop, CLI, and web client release archives and changelogs
- [Web client image](${WEB_CONTAINER_URL}): self-hosted web client container (\`${WEB_CONTAINER_IMAGE}\`)
- [Control panel image](${CP_CONTAINER_URL}): self-hosted control panel container (\`${CP_CONTAINER_IMAGE}\`)
- [Mobile source build guide](${MOBILE_README_URL}): build the iOS and Android app from source (\`apps/mobile/README.md\`)
- [GitHub Issues](${GITHUB_ISSUES_URL}): questions, bug reports, and general inquiries
- [Security Advisories](${GITHUB_SECURITY_ADVISORIES_URL}): private vulnerability reporting

## Policies

- [Legal overview](${SITE_ORIGIN}/legal/)
- [Security policy](${SITE_ORIGIN}/security-policy/)
- [Privacy policy](${SITE_ORIGIN}/privacy-policy/)
- [Terms of service](${SITE_ORIGIN}/terms-of-service/)
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
