import type { Messages } from "./en";

export const de: Messages = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription:
      "CoveCode. Ein unabhängiger, inoffizieller Open-Source-Fork von T3 Code zur Orchestrierung von Coding-Agenten.",
    socialImageAlt:
      "CoveCode: ein inoffizieller Open-Source-Fork von T3 Code für Coding-Agenten mit Claude Code, Codex, OpenCode, Grok Build, Muse Code und Antigravity.",
    homeLabel: "Startseite von CoveCode",
    docs: "Doku",
    download: "Download",
    starsLabel: "CoveCode auf GitHub einen Stern geben, {stars} Sterne",
    githubStars: "{stars} GitHub-Sterne",
    github: "GitHub",
    language: "Sprache",
    mitLicensed: "MIT-lizenziert",
    terms: "Nutzungsbedingungen",
    privacy: "Datenschutz",
    security: "Sicherheit",
    forkDisclaimer:
      "CoveCode ist ein unabhängiger, inoffizieller Open-Source-Fork auf Basis von {upstream} und steht in keiner offiziellen Verbindung zu T3 Tools, Inc.",
  },
  home: {
    title: "CoveCode | Die Open-Source-Steuerzentrale für Coding-Agenten",
    description:
      "CoveCode. Ein unabhängiger, inoffizieller Open-Source-Fork von T3 Code ohne Standard-Telemetrie, mit selbst gehosteter Control Plane und libp2p-Tunneln.",
    forkBadge: "Inoffizieller Fork von T3 Code · Keine Verbindung zu T3 Tools, Inc.",
    heroTitle: ["Die Open-Source-", "Steuerzentrale", "für Coding-Agenten."],
    heroSub:
      "Steuere Claude Code, Codex, Antigravity, OpenCode, Grok Build und Muse Code von einer Oberfläche aus. Nutze dein eigenes Abo. Hoste alles selbst.",
    downloadForMac: "Für macOS herunterladen",
    downloadForWindows: "Für Windows herunterladen",
    downloadForLinux: "Für Linux herunterladen",
    sourceLink: "Quellcode auf GitHub ansehen",
    alsoOnPhone: "iOS & Android (aus Quellcode bauen)",
    screenshotAlt:
      "CoveCode orchestriert Subagenten von Claude Code, Codex und Antigravity über verschlüsselte libp2p-Tunnel",
    featuresEyebrow: "Warum CoveCode",
    featuresTitle: "Gehärtet für Self-Hosting und Datenschutz.",
    featuresSub:
      "Ein unabhängiger Fork auf Basis des MIT-lizenzierten T3 Code, standardmäßig ohne Telemetrie, mit eigener Control Plane und Peer-to-Peer-Fernzugriff.",
    features: [
      {
        tag: "telemetry: off",
        title: "Standardmäßig ohne Telemetrie",
        body: "Nutzungsanalysen, Absturzberichte und Relay-Tracing sind ab Werk deaktiviert und verlassen deinen Rechner nur nach ausdrücklicher Aktivierung.",
      },
      {
        tag: "cove-web · cove-cp",
        title: "Self-Hosted Web-Client & Control Panel",
        body: "Betreibe deinen eigenen Web-Client und eine PostgreSQL-gestützte Control Plane aus veröffentlichten GHCR-Container-Images ohne Cloud-Bindung.",
      },
      {
        tag: "libp2p",
        title: "Verschlüsselte P2P-Remote-Tunnel",
        body: "Überträgt HTTP und WebSockets über authentifizierte libp2p-Streams, damit Web, Desktop und Mobile deine Entwicklungsumgebung zuverlässig erreichen.",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "Isolierte Parallelinstallation",
        body: "Nutzt ein eigenes ~/.cove-Verzeichnis, die cove-CLI, das Schema covecode:// und Port 3774 für einen konfliktfreien Betrieb neben anderen Installationen.",
      },
    ],
    attributionTitle: "Hinweis zum unabhängigen Fork",
    attributionBody:
      "CoveCode ist ein inoffizieller Open-Source-Fork auf Basis des MIT-lizenzierten Quellcodes von {upstream}. Das Projekt wird nicht von T3 Tools, Inc. gepflegt oder unterstützt und nutzt eigene Marken, Kennungen und Infrastruktur.",
    harnessTitle: "Bring dein eigenes Abo mit",
    harnessBody:
      "CoveCode verkauft keine Tokens weiter. Verbinde Claude Code, Codex, Antigravity, OpenCode, Grok Build oder Muse Code mit den Zugangsdaten, die du schon hast. Wir orchestrieren sie, du behältst dein Abo.",
    googleSignIn: "Google-Anmeldung",
    harnessPoints: [
      "Keine weiterverkauften Keys. Keine Kontingentgrenzen.",
      "Modell mitten im Thread wechseln.",
      "Jede Woche neue Agenten.",
    ],
    gitVisualLabel:
      "Illustration des Git-Workflows in CoveCode: Diff prüfen, Änderungen committen und pushen, Pull Request öffnen.",
    prReady: "Bereit",
    prCommits: "3 Commits",
    viewDiff: "Diff ansehen",
    openPullRequest: "Pull Request öffnen",
    commitPush: "Commit & Push",
    gitTitle: "Ein Klick für Commit, Push und PR.",
    gitBody:
      "Jeder Agenten-Thread schreibt in seinen eigenen Branch. Wenn alles passt, öffnet ein Klick den PR auf GitHub, mit generiertem Titel, Beschreibung und Changelog. Kein Terminal-Gefrickel nötig.",
    gitPoints: [
      "Automatisch generierte PR-Titel und -Beschreibungen",
      "Inline-Diff-Review vor dem Push",
      "Draft-PRs, gestapelte PRs, PRs nachbessern",
      "Funktioniert mit deinem bestehenden GitHub-Login",
    ],
    openTitle: "Wenn dir etwas nicht gefällt, forke es.",
    openPoints: [
      { lead: "Ändere die UI.", rest: "Gestalte jede Oberfläche nach deinem Geschmack." },
      { lead: "Füge einen Agenten hinzu.", rest: "Binde eigene Tools, Modelle und Abläufe ein." },
      {
        lead: "Veröffentliche deinen eigenen Build.",
        rest: "Hoste ihn selbst oder vertreibe ihn als deinen eigenen.",
      },
    ],
    stars: "{stars} Sterne",
    openMetaFork: "Inoffizieller Fork von T3 Code",
    forkOnGithub: "Auf GitHub forken",
    browseSource: "Quellcode ansehen",
    ctaTitle: "Deine Agenten verdienen Besseres als ein Terminal.",
    ctaSub:
      "CoveCode ist kostenlos, Open Source und selbst hostbar. Installier es, verbinde die Agenten, für die du schon zahlst, und lass sie loslegen.",
    otherPlatforms: "Andere Plattformen",
  },
  download: {
    title: "CoveCode für macOS, Windows und Linux herunterladen | CoveCode",
    description:
      "Lade CoveCode für macOS, Windows oder Linux herunter, installiere die CLI im Terminal oder starte selbst gehostete Docker-Container.",
    breadcrumb: "Download",
    heading: "CoveCode herunterladen",
    intelNote: "Mac mit Intel-Chip? {link}.",
    intelLink: "Lade den x64-Build herunter",
    armNote: "Auf ARM? Lade das {deb} oder {appimage} für arm64 herunter.",
    mobile: "Mobil",
    terminal: "Terminal",
    selfHost: "Self-Hosted-Container",
    selfHostNote:
      "Starte den eigenständigen Web-Client oder deine eigene Control Plane mit Docker ({web} und {cp}).",
    allBuilds: "Alle Builds findest du auf der {link}",
    releasesPage: "GitHub-Releases-Seite",
    releasesFallback: "Releases",
  },
};
