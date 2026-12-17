// Polish. Same shape as `en` (see `Messages`). `{name}` placeholders survive translation.
import type { Messages } from "./en";

export const pl: Messages = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription:
      "CoveCode. Niezależny, nieoficjalny fork open source projektu T3 Code do orkiestracji agentów kodujących.",
    socialImageAlt:
      "CoveCode: nieoficjalny fork open source projektu T3 Code dla agentów kodujących, z Claude Code, Codex, OpenCode, Grok Build, Muse Code i Antigravity.",
    homeLabel: "Strona główna CoveCode",
    docs: "Dokumentacja",
    download: "Pobierz",
    starsLabel: "Oznacz CoveCode gwiazdką na GitHubie, {stars} gwiazdek",
    githubStars: "{stars} gwiazdek na GitHubie",
    github: "GitHub",
    language: "Język",
    mitLicensed: "Licencja MIT",
    terms: "Warunki",
    privacy: "Prywatność",
    security: "Bezpieczeństwo",
    forkDisclaimer:
      "CoveCode jest niezależnym, nieoficjalnym forkiem open source opartym na {upstream} i nie jest powiązany, wspierany ani utrzymywany przez T3 Tools, Inc.",
  },
  home: {
    title: "CoveCode | Open source'owa płaszczyzna sterowania dla agentów kodujących",
    description:
      "CoveCode. Niezależny, nieoficjalny fork open source projektu T3 Code z domyślnie wyłączoną telemetrią, samodzielnie hostowaną płaszczyzną sterowania i zdalnymi tunelami libp2p.",
    forkBadge: "Nieoficjalny fork T3 Code · Brak powiązania z T3 Tools, Inc.",
    heroTitle: ["Open source'owa", "płaszczyzna sterowania", "dla agentów kodujących."],
    heroSub:
      "Orkiestruj Claude Code, Codex, Antigravity, OpenCode, Grok Build i Muse Code z jednego miejsca. Używaj własnej subskrypcji. Hostuj wszystko samodzielnie.",
    downloadForMac: "Pobierz na macOS",
    downloadForWindows: "Pobierz na Windows",
    downloadForLinux: "Pobierz na Linuksa",
    sourceLink: "Zobacz kod na GitHubie",
    alsoOnPhone: "iOS i Android (budowanie ze źródeł)",
    screenshotAlt:
      "CoveCode orkiestrujący subagenty Claude Code, Codex i Antigravity przez szyfrowane tunele libp2p",
    featuresEyebrow: "Dlaczego CoveCode",
    featuresTitle: "Zaprojektowany z myślą o self-hostingu i prywatności.",
    featuresSub:
      "Niezależny fork zbudowany na bazie kodu T3 Code na licencji MIT, z zerową domyślną telemetrią, własną płaszczyzną sterowania i zdalnym dostępem peer-to-peer.",
    features: [
      {
        tag: "telemetry: off",
        title: "Zero telemetrii domyślnie",
        body: "Analityka produktu, raporty o awariach i śledzenie przekaźników są domyślnie wyłączone i nigdy nie opuszczają Twojej maszyny, chyba że wyraźnie wyrazisz na to zgodę.",
      },
      {
        tag: "cove-web · cove-cp",
        title: "Samodzielnie hostowany klient web i panel sterowania",
        body: "Wdróż własnego samodzielnego klienta webowego oraz płaszczyznę sterowania opartą na PostgreSQL z opublikowanych obrazów kontenerów GHCR, bez uzależnienia od zewnętrznej chmury.",
      },
      {
        tag: "libp2p",
        title: "Szyfrowane zdalne tunele P2P",
        body: "Przesyłaj ruch HTTP i WebSockets przez uwierzytelnione strumienie libp2p, aby klienci webowi, desktopowi i mobilni niezawodnie łączyli się z Twoją maszyną deweloperską między sieciami.",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "Izolowana instalacja równoległa",
        body: "Działa z własnym katalogiem stanu ~/.cove, binarką CLI cove, schematem URL covecode:// oraz portem 3774, dzięki czemu bezkonfliktowo współistnieje z instalacjami upstream.",
      },
    ],
    attributionTitle: "Informacja o niezależnym forku",
    attributionBody:
      "CoveCode jest nieoficjalnym forkiem open source pochodzącym z kodu źródłowego {upstream} na licencji MIT. Nie jest powiązany, wspierany ani utrzymywany przez T3 Tools, Inc. i korzysta z własnej marki, identyfikatorów oraz samodzielnie hostowanej infrastruktury.",
    harnessTitle: "Przynieś własną subskrypcję",
    harnessBody:
      "CoveCode nie odsprzedaje tokenów. Podłącz Claude Code, Codex, Antigravity, OpenCode, Grok Build lub Muse Code z danymi uwierzytelniającymi, które już masz. My nimi orkiestrujemy, a Ty zachowujesz swój plan.",
    googleSignIn: "Logowanie Google",
    harnessPoints: [
      "Bez odsprzedaży kluczy. Bez limitów.",
      "Zmieniaj modele w trakcie wątku.",
      "Kolejne harnessy wypuszczamy co tydzień.",
    ],
    gitVisualLabel:
      "Ilustracja przepływu Git w CoveCode: przegląd diffa, commit i push zmian oraz otwarcie pull requesta.",
    prReady: "Gotowy",
    prCommits: "3 commity",
    viewDiff: "Zobacz diff",
    openPullRequest: "Otwórz pull request",
    commitPush: "Commit i push",
    gitTitle: "Jeden przycisk: commit, push i PR.",
    gitBody:
      "Każdy wątek agenta pisze na własnej gałęzi. Gdy wszystko wygląda dobrze, jeden przycisk otwiera PR na GitHubie z wygenerowanym tytułem, opisem i listą zmian. Bez tańczenia w terminalu.",
    gitPoints: [
      "Automatycznie generowane tytuły i opisy PR",
      "Przegląd diffa przed pushem",
      "Draft PR, stack PR, amend PR",
      "Działa z Twoim istniejącym logowaniem do GitHuba",
    ],
    openTitle: "Nie podoba Ci się coś? Sforkuj to.",
    openPoints: [
      { lead: "Zmień interfejs.", rest: "Przystosuj każdy ekran do własnego gustu." },
      { lead: "Dodaj agenta.", rest: "Podłącz własne narzędzia, modele i przepływy." },
      {
        lead: "Wydaj własną wersję.",
        rest: "Hostuj samodzielnie albo dystrybuuj jako swój produkt.",
      },
    ],
    stars: "{stars} gwiazdek",
    openMetaFork: "Nieoficjalny fork T3 Code",
    forkOnGithub: "Forkuj na GitHubie",
    browseSource: "Przeglądaj kod źródłowy",
    ctaTitle: "Twoi agenci zasługują na coś lepszego niż terminal.",
    ctaSub:
      "CoveCode jest darmowy, open source i gotowy do samodzielnego hostingu. Zainstaluj go, podłącz harness, za który już płacisz, i pozwól agentom zabrać się do pracy.",
    otherPlatforms: "Inne platformy",
  },
  download: {
    title: "Pobierz CoveCode na macOS, Windows i Linux | CoveCode",
    description:
      "Pobierz CoveCode na macOS, Windows lub Linux, zainstaluj CLI z terminala albo uruchom samodzielnie hostowane kontenery Docker.",
    breadcrumb: "Pobierz",
    heading: "Pobierz CoveCode",
    intelNote: "Masz Maca z Intelem? {link}.",
    intelLink: "Pobierz wersję x64",
    armNote: "Masz ARM? Pobierz arm64: {deb} lub {appimage}.",
    mobile: "Mobile",
    terminal: "Terminal",
    selfHost: "Samodzielnie hostowane kontenery",
    selfHostNote:
      "Uruchom samodzielnego klienta webowego lub własny panel sterowania za pomocą Dockera ({web} i {cp}).",
    allBuilds: "Wszystkie wersje znajdziesz na: {link}",
    releasesPage: "stronie wydań na GitHubie",
    releasesFallback: "Wydania",
  },
};
