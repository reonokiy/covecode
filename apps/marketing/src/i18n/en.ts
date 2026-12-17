// Source strings. Every other locale must provide the same shape (see `Messages`).
// `{name}` placeholders are filled at render time and must survive translation.
export const en = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription:
      "CoveCode. An independent, unofficial open-source fork of T3 Code for orchestrating coding agents.",
    socialImageAlt:
      "CoveCode: an unofficial open-source fork of T3 Code for coding agents, with Claude Code, Codex, OpenCode, Grok Build, Muse Code, and Antigravity.",
    homeLabel: "CoveCode home",
    docs: "Docs",
    download: "Download",
    starsLabel: "Star CoveCode on GitHub, {stars} stars",
    githubStars: "{stars} GitHub stars",
    github: "GitHub",
    language: "Language",
    mitLicensed: "MIT licensed",
    terms: "Terms",
    privacy: "Privacy",
    security: "Security",
    forkDisclaimer:
      "CoveCode is an independent, unofficial open-source fork based on {upstream}, and is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.",
  },
  home: {
    title: "CoveCode | The open-source control plane for coding agents",
    description:
      "CoveCode. An independent, unofficial open-source fork of T3 Code with zero default telemetry, self-hosted control plane, and libp2p remote tunnels.",
    forkBadge: "Unofficial fork of T3 Code · Not affiliated with T3 Tools, Inc.",
    heroTitle: ["The open-source", "control plane", "for coding agents."],
    heroSub:
      "Orchestrate Claude Code, Codex, Antigravity, OpenCode, Grok Build, and Muse Code from one surface. Bring your own subscription. Self-host everything.",
    downloadForMac: "Download for macOS",
    downloadForWindows: "Download for Windows",
    downloadForLinux: "Download for Linux",
    sourceLink: "View source on GitHub",
    alsoOnPhone: "iOS & Android (build from source)",
    screenshotAlt:
      "CoveCode orchestrating Claude Code, Codex, and Antigravity subagents over encrypted libp2p tunnels",
    featuresEyebrow: "Why CoveCode",
    featuresTitle: "Hardened for self-hosting and privacy.",
    featuresSub:
      "An independent fork built on the MIT-licensed T3 Code codebase, with zero default telemetry, your own control plane, and peer-to-peer remote access.",
    features: [
      {
        tag: "telemetry: off",
        title: "Zero telemetry by default",
        body: "Product analytics, crash reporting, and relay tracing are disabled out of the box and never leave your machine unless you explicitly opt in.",
      },
      {
        tag: "cove-web · cove-cp",
        title: "Self-hosted web client & control panel",
        body: "Deploy your own standalone web client and PostgreSQL-backed control plane from published GHCR container images with zero external cloud lock-in.",
      },
      {
        tag: "libp2p",
        title: "Encrypted P2P remote tunnels",
        body: "Carry HTTP and WebSockets over authenticated libp2p streams so web, desktop, and mobile clients reach your dev box reliably across networks.",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "Isolated side-by-side install",
        body: "Runs with its own ~/.cove state directory, cove CLI binary, covecode:// URL scheme, and port 3774 so it coexists cleanly with upstream installs.",
      },
    ],
    attributionTitle: "Independent fork notice",
    attributionBody:
      "CoveCode is an unofficial open-source fork derived from the MIT-licensed {upstream} source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc., and uses its own branding, identifiers, and self-hosted infrastructure.",
    harnessTitle: "Bring your own sub",
    harnessBody:
      "CoveCode doesn't resell tokens. Plug in Claude Code, Codex, Antigravity, OpenCode, Grok Build, or Muse Code with the credentials you already have. We orchestrate them, you keep your plan.",
    googleSignIn: "Google sign-in",
    harnessPoints: [
      "No keys resold. No quota caps.",
      "Switch models mid-thread.",
      "More harnesses shipping weekly.",
    ],
    gitVisualLabel:
      "Illustration of the CoveCode Git workflow: review a diff, commit and push changes, and open a pull request.",
    prReady: "Ready",
    prCommits: "3 commits",
    viewDiff: "View diff",
    openPullRequest: "Open pull request",
    commitPush: "Commit & push",
    gitTitle: "One button to commit, push, and make a PR.",
    gitBody:
      "Every agent thread writes to its own branch. When it's good, one button opens the PR on GitHub with a generated title, body, and changelog. No terminal dance required.",
    gitPoints: [
      "Auto-generated PR titles & bodies",
      "Inline diff review before you push",
      "Draft PRs, stack PRs, amend PRs",
      "Works with your existing GitHub auth",
    ],
    openTitle: "If you don't like something, fork it.",
    openPoints: [
      { lead: "Change the UI.", rest: "Restyle every surface to match your taste." },
      { lead: "Add an agent.", rest: "Wire in your own tools, models, and flows." },
      { lead: "Ship your own build.", rest: "Self-host it or distribute it as your own." },
    ],
    stars: "{stars} stars",
    openMetaFork: "Unofficial fork of T3 Code",
    forkOnGithub: "Fork on GitHub",
    browseSource: "Browse source",
    ctaTitle: "Your agents deserve better than a terminal.",
    ctaSub:
      "CoveCode is free, open source, and self-hostable. Install it, plug in the harness you already pay for, and let your agents get to work.",
    otherPlatforms: "Other platforms",
  },
  download: {
    title: "Download CoveCode for macOS, Windows, and Linux | CoveCode",
    description:
      "Download CoveCode for macOS, Windows, or Linux, install the CLI from the terminal, or run self-hosted Docker containers.",
    breadcrumb: "Download",
    heading: "Download CoveCode",
    intelNote: "On an Intel Mac? {link}.",
    intelLink: "Download the x64 build",
    armNote: "On ARM? Download the arm64 {deb} or {appimage}.",
    mobile: "Mobile",
    terminal: "Terminal",
    selfHost: "Self-hosted containers",
    selfHostNote:
      "Run the standalone web client or your own control panel with Docker ({web} and {cp}).",
    allBuilds: "All builds are on the {link}",
    releasesPage: "GitHub releases page",
    releasesFallback: "Releases",
  },
};

type Widen<T> = T extends string
  ? string
  : T extends ReadonlyArray<infer Item>
    ? ReadonlyArray<Widen<Item>>
    : { readonly [Key in keyof T]: Widen<T[Key]> };

export type Messages = Widen<typeof en>;
