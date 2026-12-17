import type { Messages } from "./en";

export const fr: Messages = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription:
      "CoveCode. Un fork open source indépendant et non officiel de T3 Code pour orchestrer vos agents de codage.",
    socialImageAlt:
      "CoveCode : un fork open source non officiel de T3 Code pour agents de codage, avec Claude Code, Codex, OpenCode, Grok Build, Muse Code et Antigravity.",
    homeLabel: "Accueil CoveCode",
    docs: "Docs",
    download: "Télécharger",
    starsLabel: "Mettre une étoile à CoveCode sur GitHub, {stars} étoiles",
    githubStars: "{stars} étoiles sur GitHub",
    github: "GitHub",
    language: "Langue",
    mitLicensed: "Licence MIT",
    terms: "Conditions",
    privacy: "Confidentialité",
    security: "Sécurité",
    forkDisclaimer:
      "CoveCode est un fork open source indépendant et non officiel basé sur {upstream}, sans affiliation, approbation ni maintenance de la part de T3 Tools, Inc.",
  },
  home: {
    title: "CoveCode | Le poste de pilotage open source pour agents de codage",
    description:
      "CoveCode. Fork open source indépendant et non officiel de T3 Code, sans télémétrie par défaut, avec plan de contrôle auto-hébergé et tunnels libp2p.",
    forkBadge: "Fork non officiel de T3 Code · Non affilié à T3 Tools, Inc.",
    heroTitle: ["Le poste de pilotage", "open source", "pour agents de codage."],
    heroSub:
      "Orchestrez Claude Code, Codex, Antigravity, OpenCode, Grok Build et Muse Code depuis une seule interface. Utilisez votre propre abonnement. Auto-hébergez tout.",
    downloadForMac: "Télécharger pour macOS",
    downloadForWindows: "Télécharger pour Windows",
    downloadForLinux: "Télécharger pour Linux",
    sourceLink: "Voir le code sur GitHub",
    alsoOnPhone: "iOS et Android (compiler depuis les sources)",
    screenshotAlt:
      "CoveCode orchestrant des sous-agents Claude Code, Codex et Antigravity via des tunnels libp2p chiffrés",
    featuresEyebrow: "Pourquoi CoveCode",
    featuresTitle: "Renforcé pour l'auto-hébergement et la confidentialité.",
    featuresSub:
      "Un fork indépendant issu du code source MIT de T3 Code, sans télémétrie par défaut, avec votre propre plan de contrôle et un accès distant pair-à-pair.",
    features: [
      {
        tag: "telemetry: off",
        title: "Zéro télémétrie par défaut",
        body: "Les statistiques d'usage, rapports de plantage et traces de relais sont désactivés d'origine et ne quittent jamais votre machine sans activation explicite.",
      },
      {
        tag: "cove-web · cove-cp",
        title: "Client web et plan de contrôle auto-hébergés",
        body: "Déployez votre client web autonome et votre plan de contrôle sous PostgreSQL depuis nos images GHCR publiées, sans dépendance cloud.",
      },
      {
        tag: "libp2p",
        title: "Tunnels distants P2P chiffrés",
        body: "Transporte HTTP et WebSockets sur des flux libp2p authentifiés pour relier clients web, bureau et mobile à votre machine à travers tout réseau.",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "Installation isolée et cohabitante",
        body: "Utilise son propre répertoire ~/.cove, le binaire cove, le schéma covecode:// et le port 3774 pour coexister proprement avec l'amont.",
      },
    ],
    attributionTitle: "Mention de fork indépendant",
    attributionBody:
      "CoveCode est un fork open source non officiel dérivé du code source sous licence MIT de {upstream}. Il n'est ni affilié à, ni approuvé par, ni maintenu par T3 Tools, Inc., et utilise sa propre marque, ses identifiants et son infrastructure.",
    harnessTitle: "Apportez votre abonnement",
    harnessBody:
      "CoveCode ne revend pas de tokens. Branchez Claude Code, Codex, Antigravity, OpenCode, Grok Build ou Muse Code avec les identifiants que vous avez déjà. Nous les orchestrons, vous gardez votre abonnement.",
    googleSignIn: "Connexion Google",
    harnessPoints: [
      "Aucune clé revendue. Aucun quota imposé.",
      "Changez de modèle en cours de fil.",
      "De nouveaux agents chaque semaine.",
    ],
    gitVisualLabel:
      "Illustration du flux Git de CoveCode : relire un diff, commiter et pousser les modifications, puis ouvrir une pull request.",
    prReady: "Prête",
    prCommits: "3 commits",
    viewDiff: "Voir le diff",
    openPullRequest: "Ouvrir la pull request",
    commitPush: "Commit et push",
    gitTitle: "Un bouton pour commiter, pousser et ouvrir une PR.",
    gitBody:
      "Chaque fil d'agent écrit dans sa propre branche. Quand c'est bon, un bouton ouvre la PR sur GitHub avec un titre, une description et un changelog générés. Plus besoin de jongler dans le terminal.",
    gitPoints: [
      "Titres et descriptions de PR générés automatiquement",
      "Revue du diff intégrée avant de pousser",
      "PR en brouillon, empilées ou amendées",
      "Fonctionne avec votre authentification GitHub actuelle",
    ],
    openTitle: "Si quelque chose ne vous plaît pas, forkez-le.",
    openPoints: [
      { lead: "Changez l'interface.", rest: "Personnalisez chaque écran à votre goût." },
      { lead: "Ajoutez un agent.", rest: "Branchez vos propres outils, modèles et workflows." },
      {
        lead: "Publiez votre propre version.",
        rest: "Hébergez-la vous-même ou distribuez-la sous votre nom.",
      },
    ],
    stars: "{stars} étoiles",
    openMetaFork: "Fork non officiel de T3 Code",
    forkOnGithub: "Forker sur GitHub",
    browseSource: "Parcourir le code",
    ctaTitle: "Vos agents méritent mieux qu'un terminal.",
    ctaSub:
      "CoveCode est gratuit, open source et auto-hébergeable. Installez-le, branchez l'outil auquel vous êtes déjà abonné et laissez vos agents travailler.",
    otherPlatforms: "Autres plateformes",
  },
  download: {
    title: "Télécharger CoveCode pour macOS, Windows et Linux | CoveCode",
    description:
      "Téléchargez CoveCode pour macOS, Windows ou Linux, installez le CLI depuis le terminal ou lancez les conteneurs Docker auto-hébergés.",
    breadcrumb: "Télécharger",
    heading: "Télécharger CoveCode",
    intelNote: "Sur un Mac Intel ? {link}.",
    intelLink: "Téléchargez la version x64",
    armNote: "Sur ARM ? Téléchargez le {deb} ou l'{appimage} arm64.",
    mobile: "Mobile",
    terminal: "Terminal",
    selfHost: "Conteneurs auto-hébergés",
    selfHostNote:
      "Exécutez le client web autonome ou votre propre plan de contrôle avec Docker ({web} et {cp}).",
    allBuilds: "Toutes les versions sont sur la {link}",
    releasesPage: "page des releases GitHub",
    releasesFallback: "Versions",
  },
};
