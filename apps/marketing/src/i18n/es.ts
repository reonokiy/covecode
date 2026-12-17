import type { Messages } from "./en";

export const es: Messages = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription:
      "CoveCode. Un fork independiente y no oficial de código abierto de T3 Code para orquestar agentes de programación.",
    socialImageAlt:
      "CoveCode: un fork no oficial de código abierto de T3 Code para agentes de programación, con Claude Code, Codex, OpenCode, Grok Build, Muse Code y Antigravity.",
    homeLabel: "Inicio de CoveCode",
    docs: "Docs",
    download: "Descargar",
    starsLabel: "Dale una estrella a CoveCode en GitHub, {stars} estrellas",
    githubStars: "{stars} estrellas en GitHub",
    github: "GitHub",
    language: "Idioma",
    mitLicensed: "Licencia MIT",
    terms: "Términos",
    privacy: "Privacidad",
    security: "Seguridad",
    forkDisclaimer:
      "CoveCode es un fork independiente y no oficial de código abierto basado en {upstream}, sin afiliación, respaldo ni mantenimiento por parte de T3 Tools, Inc.",
  },
  home: {
    title: "CoveCode | El panel de control de código abierto para agentes de programación",
    description:
      "CoveCode. Fork independiente y no oficial de T3 Code sin telemetría por defecto, con plano de control autoalojado y túneles remotos libp2p.",
    forkBadge: "Fork no oficial de T3 Code · Sin afiliación con T3 Tools, Inc.",
    heroTitle: ["El panel de control", "de código abierto", "para agentes de código."],
    heroSub:
      "Orquesta Claude Code, Codex, Antigravity, OpenCode, Grok Build y Muse Code desde un solo lugar. Usa tu propia suscripción. Aloja todo por tu cuenta.",
    downloadForMac: "Descargar para macOS",
    downloadForWindows: "Descargar para Windows",
    downloadForLinux: "Descargar para Linux",
    sourceLink: "Ver el código en GitHub",
    alsoOnPhone: "iOS y Android (compilar desde el código fuente)",
    screenshotAlt:
      "CoveCode orquestando subagentes de Claude Code, Codex y Antigravity sobre túneles libp2p cifrados",
    featuresEyebrow: "Por qué CoveCode",
    featuresTitle: "Endurecido para el autoalojamiento y la privacidad.",
    featuresSub:
      "Un fork independiente basado en el código fuente MIT de T3 Code, sin telemetría predeterminada, con tu propio plano de control y acceso remoto P2P.",
    features: [
      {
        tag: "telemetry: off",
        title: "Cero telemetría por defecto",
        body: "La analítica de producto, los informes de fallos y el rastreo del relay vienen desactivados de serie y nunca salen de tu equipo salvo autorización explícita.",
      },
      {
        tag: "cove-web · cove-cp",
        title: "Cliente web y panel de control autoalojados",
        body: "Despliega tu propio cliente web independiente y un plano de control con PostgreSQL desde imágenes GHCR sin depender de nubes externas.",
      },
      {
        tag: "libp2p",
        title: "Túneles remotos P2P cifrados",
        body: "Transporta HTTP y WebSockets mediante flujos libp2p autenticados para que web, escritorio y móvil conecten con tu máquina desde cualquier red.",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "Instalación aislada y coexistente",
        body: "Opera con su propio directorio ~/.cove, binario cove, esquema covecode:// y puerto 3774 para convivir sin conflictos con otras instalaciones.",
      },
    ],
    attributionTitle: "Aviso de fork independiente",
    attributionBody:
      "CoveCode es un fork no oficial de código abierto derivado del código fuente de {upstream} bajo licencia MIT. No está afiliado, respaldado ni mantenido por T3 Tools, Inc., y emplea su propia marca, identificadores e infraestructura.",
    harnessTitle: "Trae tu propia suscripción",
    harnessBody:
      "CoveCode no revende tokens. Conecta Claude Code, Codex, Antigravity, OpenCode, Grok Build o Muse Code con las credenciales que ya tienes. Nosotros los orquestamos, tú conservas tu plan.",
    googleSignIn: "Inicio de sesión con Google",
    harnessPoints: [
      "Sin venta de claves. Sin límites de cuota.",
      "Cambia de modelo a mitad del hilo.",
      "Nuevas integraciones cada semana.",
    ],
    gitVisualLabel:
      "Ilustración del flujo de Git en CoveCode: revisar un diff, hacer commit y push de los cambios y abrir un pull request.",
    prReady: "Listo",
    prCommits: "3 commits",
    viewDiff: "Ver diff",
    openPullRequest: "Abrir pull request",
    commitPush: "Commit y push",
    gitTitle: "Un botón para hacer commit, push y abrir un PR.",
    gitBody:
      "Cada hilo de agente escribe en su propia rama. Cuando está listo, un botón abre el PR en GitHub con título, descripción y changelog generados. Sin malabares en la terminal.",
    gitPoints: [
      "Títulos y descripciones de PR generados automáticamente",
      "Revisa el diff en la app antes de hacer push",
      "Crea PRs en borrador, apílalos o modifícalos",
      "Funciona con tu autenticación de GitHub actual",
    ],
    openTitle: "Si algo no te gusta, haz un fork.",
    openPoints: [
      { lead: "Cambia la interfaz.", rest: "Rediseña cada pantalla a tu gusto." },
      { lead: "Añade un agente.", rest: "Integra tus propias herramientas, modelos y flujos." },
      { lead: "Publica tu propia versión.", rest: "Alójala tú mismo o distribúyela como tuya." },
    ],
    stars: "{stars} estrellas",
    openMetaFork: "Fork no oficial de T3 Code",
    forkOnGithub: "Hacer fork en GitHub",
    browseSource: "Ver el código",
    ctaTitle: "Tus agentes merecen algo mejor que una terminal.",
    ctaSub:
      "CoveCode es gratis, de código abierto y autoalojable. Instálalo, conecta la herramienta que ya pagas y deja que tus agentes se pongan a trabajar.",
    otherPlatforms: "Otras plataformas",
  },
  download: {
    title: "Descarga CoveCode para macOS, Windows y Linux | CoveCode",
    description:
      "Descarga CoveCode para macOS, Windows o Linux, instala la CLI desde la terminal o ejecuta contenedores Docker autoalojados.",
    breadcrumb: "Descargar",
    heading: "Descargar CoveCode",
    intelNote: "¿Tienes un Mac con Intel? {link}.",
    intelLink: "Descarga la versión x64",
    armNote: "¿Usas ARM? Descarga el {deb} o el {appimage} para arm64.",
    mobile: "Móvil",
    terminal: "Terminal",
    selfHost: "Contenedores autoalojados",
    selfHostNote:
      "Ejecuta el cliente web independiente o tu propio panel de control con Docker ({web} y {cp}).",
    allBuilds: "Todas las compilaciones están en la {link}",
    releasesPage: "página de versiones de GitHub",
    releasesFallback: "Versiones",
  },
};
