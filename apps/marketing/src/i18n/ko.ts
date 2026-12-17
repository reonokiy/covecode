import type { Messages } from "./en";

export const ko: Messages = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription:
      "CoveCode. T3 Code에서 포크된 독립 비공식 오픈 소스 코딩 에이전트 컨트롤 플레인입니다.",
    socialImageAlt:
      "CoveCode: Claude Code, Codex, OpenCode, Grok Build, Muse Code, Antigravity를 지원하는 T3 Code의 비공식 오픈 소스 포크입니다.",
    homeLabel: "CoveCode 홈",
    docs: "문서",
    download: "다운로드",
    starsLabel: "GitHub에서 CoveCode에 스타 주기, 현재 스타 {stars}",
    githubStars: "GitHub 스타 {stars}",
    github: "GitHub",
    language: "언어",
    mitLicensed: "MIT 라이선스",
    terms: "이용약관",
    privacy: "개인정보처리방침",
    security: "보안",
    forkDisclaimer:
      "CoveCode는 {upstream} 소스 코드를 기반으로 한 독립적인 비공식 오픈 소스 포크이며, T3 Tools, Inc.와 어떠한 공식 제휴, 보증 또는 유지보수 관계도 없습니다.",
  },
  home: {
    title: "CoveCode | 코딩 에이전트를 위한 오픈 소스 컨트롤 플레인",
    description:
      "CoveCode. 기본 텔레메트리 비활성화, 자체 호스팅 컨트롤 플레인, libp2p 원격 터널을 갖춘 T3 Code의 독립 비공식 오픈 소스 포크입니다.",
    forkBadge: "T3 Code 비공식 포크 · T3 Tools, Inc.와 무관",
    heroTitle: ["코딩 에이전트를 위한", "오픈 소스", "컨트롤 플레인."],
    heroSub:
      "Claude Code, Codex, Antigravity, OpenCode, Grok Build, Muse Code를 한 화면에서 오케스트레이션하세요. 쓰던 구독 그대로, 모든 구성 요소를 자체 호스팅할 수 있습니다.",
    downloadForMac: "macOS용 다운로드",
    downloadForWindows: "Windows용 다운로드",
    downloadForLinux: "Linux용 다운로드",
    sourceLink: "GitHub에서 소스 보기",
    alsoOnPhone: "iOS 및 Android(소스에서 빌드)",
    screenshotAlt:
      "암호화된 libp2p 터널을 통해 Claude Code, Codex, Antigravity 서브에이전트를 실행하는 CoveCode",
    featuresEyebrow: "왜 CoveCode인가",
    featuresTitle: "자체 호스팅과 프라이버시를 위해 강화되었습니다.",
    featuresSub:
      "MIT 라이선스의 T3 Code 코드베이스를 바탕으로 만든 독립 포크로, 기본 텔레메트리를 끄고 자체 컨트롤 플레인과 P2P 원격 접속을 제공합니다.",
    features: [
      {
        tag: "telemetry: off",
        title: "기본 텔레메트리 완전 비활성화",
        body: "사용 분석, 오류 보고, 릴레이 추적이 기본적으로 꺼져 있어 사용자가 직접 활성화하지 않는 한 어떤 데이터도 기기 밖으로 전송되지 않습니다.",
      },
      {
        tag: "cove-web · cove-cp",
        title: "자체 호스팅 웹 클라이언트 및 컨트롤 패널",
        body: "공개된 GHCR 컨테이너 이미지를 이용해 외부 클라우드 종속 없이 단독 웹 클라이언트와 PostgreSQL 기반 컨트롤 플레인을 직접 운영할 수 있습니다.",
      },
      {
        tag: "libp2p",
        title: "암호화된 P2P 원격 터널",
        body: "인증된 libp2p 스트림으로 HTTP와 WebSocket을 전달해 웹, 데스크톱, 모바일 어디서든 내 개발 머신에 안정적으로 연결됩니다.",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "충돌 없는 격리 설치",
        body: "별도의 ~/.cove 상태 디렉터리, cove CLI, covecode:// 스킴, 3774 포트를 사용해 업스트림 설치와 깔끔하게 공존합니다.",
      },
    ],
    attributionTitle: "독립 포크 안내",
    attributionBody:
      "CoveCode는 MIT 라이선스 {upstream} 소스 코드에서 파생된 비공식 오픈 소스 포크입니다. T3 Tools, Inc.와 제휴, 보증 또는 유지보수 관계가 없으며 독자적인 브랜드, 식별자 및 자체 호스팅 인프라를 사용합니다.",
    harnessTitle: "쓰던 구독 그대로",
    harnessBody:
      "CoveCode는 토큰을 재판매하지 않습니다. 이미 쓰고 있는 계정으로 Claude Code, Codex, Antigravity, OpenCode, Grok Build, Muse Code를 연결하세요. 오케스트레이션은 저희가, 요금제는 그대로.",
    googleSignIn: "Google 로그인",
    harnessPoints: [
      "키 재판매 없음. 사용량 한도 없음.",
      "스레드 도중 모델 전환.",
      "매주 새 에이전트 추가.",
    ],
    gitVisualLabel:
      "CoveCode Git 워크플로 그림: diff를 검토하고, 변경 사항을 커밋 및 푸시하고, 풀 리퀘스트를 엽니다.",
    prReady: "준비됨",
    prCommits: "커밋 3개",
    viewDiff: "diff 보기",
    openPullRequest: "풀 리퀘스트 열기",
    commitPush: "커밋 & 푸시",
    gitTitle: "버튼 하나로 커밋, 푸시, PR까지.",
    gitBody:
      "에이전트 스레드마다 별도 브랜치에서 작업합니다. 결과가 마음에 들면 버튼 하나로 GitHub에 PR이 열리고, 제목과 본문, 변경 로그까지 자동으로 생성됩니다. 터미널에서 씨름할 필요가 없습니다.",
    gitPoints: [
      "PR 제목과 본문 자동 생성",
      "푸시 전에 인라인 diff 리뷰",
      "드래프트 PR, 스택 PR, PR 수정",
      "기존 GitHub 인증 그대로 사용",
    ],
    openTitle: "마음에 안 들면 포크하세요.",
    openPoints: [
      { lead: "UI를 바꾸세요.", rest: "모든 화면을 취향대로 꾸밀 수 있습니다." },
      { lead: "에이전트를 추가하세요.", rest: "나만의 도구, 모델, 워크플로를 연결하세요." },
      { lead: "나만의 빌드를 만드세요.", rest: "직접 호스팅하거나 내 이름으로 배포하세요." },
    ],
    stars: "스타 {stars}",
    openMetaFork: "T3 Code 비공식 포크",
    forkOnGithub: "GitHub에서 포크",
    browseSource: "소스 보기",
    ctaTitle: "에이전트에게 터미널보다 나은 작업 공간을.",
    ctaSub:
      "CoveCode는 무료이고, 오픈 소스이며, 자체 호스팅이 가능합니다. 설치하고 이미 쓰고 있는 에이전트를 연결해 바로 작업을 시작하세요.",
    otherPlatforms: "다른 플랫폼",
  },
  download: {
    title: "macOS, Windows, Linux용 CoveCode 다운로드 | CoveCode",
    description:
      "macOS, Windows, Linux용 CoveCode 데스크톱 앱을 다운로드하거나 터미널에서 CLI 및 자체 호스팅 Docker 컨테이너를 실행하세요.",
    breadcrumb: "다운로드",
    heading: "CoveCode 다운로드",
    intelNote: "Intel Mac을 쓰시나요? {link}.",
    intelLink: "x64 빌드 다운로드",
    armNote: "ARM을 쓰시나요? arm64 {deb} 또는 {appimage}를 다운로드하세요.",
    mobile: "모바일",
    terminal: "터미널",
    selfHost: "자체 호스팅 컨테이너",
    selfHostNote:
      "Docker로 독립형 웹 클라이언트 또는 자체 컨트롤 패널을 실행하세요({web} 및 {cp}).",
    allBuilds: "모든 빌드: {link}",
    releasesPage: "GitHub 릴리스 페이지",
    releasesFallback: "릴리스",
  },
};
