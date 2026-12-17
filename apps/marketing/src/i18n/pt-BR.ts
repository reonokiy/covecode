import type { Messages } from "./en";

export const ptBR: Messages = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription:
      "CoveCode. Um fork independente e não oficial de código aberto do T3 Code para orquestrar agentes de programação.",
    socialImageAlt:
      "CoveCode: um fork não oficial de código aberto do T3 Code para agentes de programação, com Claude Code, Codex, OpenCode, Grok Build, Muse Code e Antigravity.",
    homeLabel: "Página inicial do CoveCode",
    docs: "Docs",
    download: "Baixar",
    starsLabel: "Dê uma estrela ao CoveCode no GitHub, {stars} estrelas",
    githubStars: "{stars} estrelas no GitHub",
    github: "GitHub",
    language: "Idioma",
    mitLicensed: "Licença MIT",
    terms: "Termos",
    privacy: "Privacidade",
    security: "Segurança",
    forkDisclaimer:
      "CoveCode é um fork independente e não oficial de código aberto baseado no {upstream}, sem afiliação, endosso ou manutenção pela T3 Tools, Inc.",
  },
  home: {
    title: "CoveCode | O painel de controle open source para agentes de programação",
    description:
      "CoveCode. Fork independente e não oficial do T3 Code sem telemetria por padrão, com plano de controle auto-hospedado e túneis libp2p.",
    forkBadge: "Fork não oficial do T3 Code · Sem vínculo com a T3 Tools, Inc.",
    heroTitle: ["O painel de controle", "open source para", "agentes de código."],
    heroSub:
      "Orquestre Claude Code, Codex, Antigravity, OpenCode, Grok Build e Muse Code em um só lugar. Use sua própria assinatura. Auto-hospede tudo.",
    downloadForMac: "Baixar para macOS",
    downloadForWindows: "Baixar para Windows",
    downloadForLinux: "Baixar para Linux",
    sourceLink: "Ver código no GitHub",
    alsoOnPhone: "iOS e Android (compilar a partir do código-fonte)",
    screenshotAlt:
      "CoveCode orquestrando subagentes do Claude Code, Codex e Antigravity por túneis libp2p criptografados",
    featuresEyebrow: "Por que CoveCode",
    featuresTitle: "Reforçado para auto-hospedagem e privacidade.",
    featuresSub:
      "Um fork independente construído sobre o código MIT do T3 Code, com zero telemetria por padrão, seu próprio plano de controle e acesso remoto P2P.",
    features: [
      {
        tag: "telemetry: off",
        title: "Zero telemetria por padrão",
        body: "Análises de uso, relatórios de falhas e rastreamento de relay vêm desativados de fábrica e nunca saem da sua máquina sem consentimento explícito.",
      },
      {
        tag: "cove-web · cove-cp",
        title: "Cliente web e painel de controle auto-hospedados",
        body: "Implante seu próprio cliente web independente e plano de controle com PostgreSQL a partir de imagens GHCR publicadas, sem depender de nuvem externa.",
      },
      {
        tag: "libp2p",
        title: "Túneis remotos P2P criptografados",
        body: "Transporta HTTP e WebSockets por fluxos libp2p autenticados para conectar clientes web, desktop e mobile à sua máquina em qualquer rede.",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "Instalação isolada lado a lado",
        body: "Executa com seu próprio diretório ~/.cove, binário cove, esquema covecode:// e porta 3774 para coexistir sem conflitos com o projeto original.",
      },
    ],
    attributionTitle: "Aviso de fork independente",
    attributionBody:
      "CoveCode é um fork não oficial de código aberto derivado do código-fonte de {upstream} sob licença MIT. Não é afiliado, endossado ou mantido pela T3 Tools, Inc., e usa sua própria marca, identificadores e infraestrutura.",
    harnessTitle: "Traga sua própria assinatura",
    harnessBody:
      "O CoveCode não revende tokens. Conecte Claude Code, Codex, Antigravity, OpenCode, Grok Build ou Muse Code com as credenciais que você já tem. Nós orquestramos, você mantém seu plano.",
    googleSignIn: "Login com Google",
    harnessPoints: [
      "Sem revenda de chaves. Sem limite de cota.",
      "Troque de modelo no meio da thread.",
      "Novos agentes toda semana.",
    ],
    gitVisualLabel:
      "Ilustração do fluxo de Git no CoveCode: revisar um diff, fazer commit e push das alterações e abrir um pull request.",
    prReady: "Pronto",
    prCommits: "3 commits",
    viewDiff: "Ver diff",
    openPullRequest: "Abrir pull request",
    commitPush: "Commit e push",
    gitTitle: "Um botão para fazer commit, push e abrir um PR.",
    gitBody:
      "Cada thread de agente escreve no seu próprio branch. Quando estiver bom, um botão abre o PR no GitHub com título, descrição e changelog gerados. Sem malabarismo no terminal.",
    gitPoints: [
      "Títulos e descrições de PR gerados automaticamente",
      "Revisão do diff inline antes do push",
      "PRs em rascunho, stacks de PRs e atualização de PRs",
      "Funciona com a sua autenticação atual do GitHub",
    ],
    openTitle: "Se não gostar de algo, faça um fork.",
    openPoints: [
      { lead: "Mude a interface.", rest: "Redesenhe cada tela do seu jeito." },
      { lead: "Adicione um agente.", rest: "Integre suas próprias ferramentas, modelos e fluxos." },
      {
        lead: "Lance sua própria versão.",
        rest: "Hospede por conta própria ou distribua como sua.",
      },
    ],
    stars: "{stars} estrelas",
    openMetaFork: "Fork não oficial do T3 Code",
    forkOnGithub: "Fazer fork no GitHub",
    browseSource: "Ver o código",
    ctaTitle: "Seus agentes merecem mais do que um terminal.",
    ctaSub:
      "O CoveCode é gratuito, open source e auto-hospedável. Instale, conecte o provedor que você já paga e coloque seus agentes para trabalhar.",
    otherPlatforms: "Outras plataformas",
  },
  download: {
    title: "Baixe o CoveCode para macOS, Windows e Linux | CoveCode",
    description:
      "Baixe o CoveCode para macOS, Windows ou Linux, instale a CLI pelo terminal ou execute contêineres Docker auto-hospedados.",
    breadcrumb: "Baixar",
    heading: "Baixar o CoveCode",
    intelNote: "Tem um Mac com Intel? {link}.",
    intelLink: "Baixe a versão x64",
    armNote: "Usa ARM? Baixe o {deb} ou o {appimage} para arm64.",
    mobile: "Mobile",
    terminal: "Terminal",
    selfHost: "Contêineres auto-hospedados",
    selfHostNote:
      "Execute o cliente web independente ou seu próprio painel de controle com Docker ({web} e {cp}).",
    allBuilds: "Todas as versões estão na {link}",
    releasesPage: "página de releases do GitHub",
    releasesFallback: "Versões",
  },
};
