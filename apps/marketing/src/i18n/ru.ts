import type { Messages } from "./en";

export const ru: Messages = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription:
      "CoveCode. Независимый неофициальный форк T3 Code с открытым исходным кодом для оркестрации ИИ-агентов.",
    socialImageAlt:
      "CoveCode: неофициальный открытый форк T3 Code для ИИ-агентов программирования. Claude Code, Codex, OpenCode, Grok Build, Muse Code и Antigravity.",
    homeLabel: "Главная страница CoveCode",
    docs: "Документация",
    download: "Скачать",
    starsLabel: "Поставить звезду CoveCode на GitHub, звёзд: {stars}",
    githubStars: "{stars} звёзд на GitHub",
    github: "GitHub",
    language: "Язык",
    mitLicensed: "Лицензия MIT",
    terms: "Условия",
    privacy: "Конфиденциальность",
    security: "Безопасность",
    forkDisclaimer:
      "CoveCode является независимым неофициальным форком с открытым исходным кодом на базе {upstream} и не связан, не одобрен и не поддерживается компанией T3 Tools, Inc.",
  },
  home: {
    title: "CoveCode | Открытый пульт управления ИИ-агентами для программирования",
    description:
      "CoveCode. Независимый неофициальный форк T3 Code без телеметрии по умолчанию, с self-hosted панелью управления и туннелями libp2p.",
    forkBadge: "Неофициальный форк T3 Code · Не связан с T3 Tools, Inc.",
    heroTitle: ["Открытый пульт", "управления", "ИИ-агентами для кода."],
    heroSub:
      "Управляйте Claude Code, Codex, Antigravity, OpenCode, Grok Build и Muse Code из одного окна. Пользуйтесь своей подпиской. Разворачивайте всё на своих серверах.",
    downloadForMac: "Скачать для macOS",
    downloadForWindows: "Скачать для Windows",
    downloadForLinux: "Скачать для Linux",
    sourceLink: "Исходный код на GitHub",
    alsoOnPhone: "iOS и Android (сборка из исходного кода)",
    screenshotAlt:
      "CoveCode координирует субагентов Claude Code, Codex и Antigravity через зашифрованные туннели libp2p",
    featuresEyebrow: "Почему CoveCode",
    featuresTitle: "Усилен для self-hosting и приватности.",
    featuresSub:
      "Независимый форк на базе открытого кода T3 Code (MIT) с отключённой по умолчанию телеметрией, собственной панелью управления и P2P-доступом.",
    features: [
      {
        tag: "telemetry: off",
        title: "Ноль телеметрии по умолчанию",
        body: "Аналитика использования, отчёты о сбоях и трассировка релея отключены изначально и не покидают ваше устройство без явного включения.",
      },
      {
        tag: "cove-web · cove-cp",
        title: "Self-hosted веб-клиент и панель управления",
        body: "Разворачивайте собственный автономный веб-клиент и панель управления с PostgreSQL из готовых образов GHCR без привязки к внешним облакам.",
      },
      {
        tag: "libp2p",
        title: "Шифрованные P2P-туннели",
        body: "Передача HTTP и WebSocket через аутентифицированные потоки libp2p надёжно связывает веб-, десктоп- и мобильные клиенты с вашей машиной.",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "Изолированная установка рядом с оригиналом",
        body: "Использует каталог ~/.cove, команду cove, схему covecode:// и порт 3774, поэтому не конфликтует с установленным T3 Code.",
      },
    ],
    attributionTitle: "Уведомление о независимом форке",
    attributionBody:
      "CoveCode представляет собой неофициальный форк с открытым исходным кодом, созданный на основе {upstream} по лицензии MIT. Проект не связан с T3 Tools, Inc., не поддерживается ею и использует собственный бренд, идентификаторы и инфраструктуру.",
    harnessTitle: "Со своей подпиской",
    harnessBody:
      "CoveCode не перепродаёт токены. Подключайте Claude Code, Codex, Antigravity, OpenCode, Grok Build или Muse Code с учётными данными, которые у вас уже есть. Мы управляем агентами, тариф остаётся вашим.",
    googleSignIn: "Вход через Google",
    harnessPoints: [
      "Никакой перепродажи ключей. Никаких лимитов.",
      "Меняйте модель прямо посреди треда.",
      "Новые агенты каждую неделю.",
    ],
    gitVisualLabel:
      "Схема работы с Git в CoveCode: просмотр диффа, коммит и пуш изменений, создание пул-реквеста.",
    prReady: "Готово",
    prCommits: "3 коммита",
    viewDiff: "Открыть дифф",
    openPullRequest: "Создать пул-реквест",
    commitPush: "Коммит и пуш",
    gitTitle: "Одна кнопка для коммита, пуша и PR.",
    gitBody:
      "Каждый тред агента работает в своей ветке. Когда всё готово, одна кнопка открывает PR на GitHub со сгенерированным заголовком, описанием и списком изменений. Никаких плясок с терминалом.",
    gitPoints: [
      "Автоматические заголовки и описания PR",
      "Просмотр диффа перед пушем",
      "Черновые PR, стеки PR, правки PR",
      "Работает с вашей текущей авторизацией GitHub",
    ],
    openTitle: "Что-то не нравится? Форкните.",
    openPoints: [
      { lead: "Измените интерфейс.", rest: "Перерисуйте каждый экран на свой вкус." },
      { lead: "Добавьте агента.", rest: "Подключите свои инструменты, модели и сценарии." },
      { lead: "Выпустите свою сборку.", rest: "Хостите сами или распространяйте как свою." },
    ],
    stars: "{stars} звёзд",
    openMetaFork: "Неофициальный форк T3 Code",
    forkOnGithub: "Форкнуть на GitHub",
    browseSource: "Исходный код",
    ctaTitle: "Ваши агенты заслуживают лучшего, чем терминал.",
    ctaSub:
      "CoveCode бесплатный, открытый и готов к self-hosting. Установите его, подключите провайдера, которому уже платите, и агенты сразу возьмутся за дело.",
    otherPlatforms: "Другие платформы",
  },
  download: {
    title: "Скачать CoveCode для macOS, Windows и Linux | CoveCode",
    description:
      "Скачайте десктопное приложение CoveCode для macOS, Windows или Linux, установите CLI из терминала или запустите Docker-контейнеры.",
    breadcrumb: "Скачать",
    heading: "Скачать CoveCode",
    intelNote: "Mac на Intel? {link}.",
    intelLink: "Скачайте сборку x64",
    armNote: "На ARM? Скачайте {deb} или {appimage} для arm64.",
    mobile: "Мобильные приложения",
    terminal: "Терминал",
    selfHost: "Self-hosted контейнеры",
    selfHostNote:
      "Запустите автономный веб-клиент или собственную панель управления в Docker ({web} и {cp}).",
    allBuilds: "Все сборки на {link}",
    releasesPage: "странице релизов GitHub",
    releasesFallback: "Релизы",
  },
};
