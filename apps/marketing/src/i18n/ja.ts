import type { Messages } from "./en";

export const ja: Messages = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription:
      "CoveCode。T3 Code から派生した独立系・非公式のオープンソースコーディングエージェント制御プレーン。",
    socialImageAlt:
      "CoveCode：T3 Code の非公式オープンソースフォーク。Claude Code、Codex、OpenCode、Grok Build、Muse Code、Antigravity に対応。",
    homeLabel: "CoveCode ホーム",
    docs: "ドキュメント",
    download: "ダウンロード",
    starsLabel: "GitHub で CoveCode にスターを付ける（{stars} スター）",
    githubStars: "GitHub スター {stars}",
    github: "GitHub",
    language: "言語",
    mitLicensed: "MIT ライセンス",
    terms: "利用規約",
    privacy: "プライバシー",
    security: "セキュリティ",
    forkDisclaimer:
      "CoveCode は {upstream} のソースコードを基にした独立かつ非公式のオープンソースフォークであり、T3 Tools, Inc. とは一切関係・提携・承認・保守関係にありません。",
  },
  home: {
    title: "CoveCode | オープンソースのコーディングエージェント制御プレーン",
    description:
      "CoveCode。T3 Code の独立した非公式フォーク。既定でテレメトリ無効、セルフホスト可能な制御プレーン、libp2p リモートトンネルを備えています。",
    forkBadge: "T3 Code の非公式フォーク · T3 Tools, Inc. とは無関係",
    heroTitle: ["オープンソースの", "コーディングエージェント", "制御プレーン。"],
    heroSub:
      "Claude Code、Codex、Antigravity、OpenCode、Grok Build、Muse Code をひとつの画面からオーケストレーション。手持ちのサブスクリプションをそのまま使い、すべてをセルフホストできます。",
    downloadForMac: "macOS 版をダウンロード",
    downloadForWindows: "Windows 版をダウンロード",
    downloadForLinux: "Linux 版をダウンロード",
    sourceLink: "GitHub でソースを見る",
    alsoOnPhone: "iOS・Android（ソースからビルド）",
    screenshotAlt:
      "暗号化された libp2p トンネル経由で Claude Code、Codex、Antigravity サブエージェントを実行する CoveCode",
    featuresEyebrow: "CoveCode の特徴",
    featuresTitle: "セルフホストとプライバシーのために強化。",
    featuresSub:
      "MIT ライセンスの T3 Code コードベースから生まれた独立フォーク。既定でテレメトリを無効化し、独自制御プレーンと P2P リモートアクセスを搭載しています。",
    features: [
      {
        tag: "telemetry: off",
        title: "既定でテレメトリ無効",
        body: "利用状況の分析、クラッシュレポート、リレートレースは初期状態で無効になっており、明示的に有効化しない限り外部へ送信されません。",
      },
      {
        tag: "cove-web · cove-cp",
        title: "セルフホスト Web クライアント＆制御プレーン",
        body: "公開されている GHCR コンテナイメージを使って、外部クラウドに依存せず独自の Web クライアントと PostgreSQL 制御プレーンを運用できます。",
      },
      {
        tag: "libp2p",
        title: "暗号化 P2P リモートトンネル",
        body: "認証済み libp2p ストリーム上で HTTP と WebSocket を中継し、Web・デスクトップ・モバイルから開発環境へ安全かつ安定して接続します。",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "競合しない分離インストール",
        body: "専用の ~/.cove データディレクトリ、cove CLI、covecode:// スキーム、ポート 3774 を使用し、アップストリーム版と共存できます。",
      },
    ],
    attributionTitle: "独立フォークに関する注記",
    attributionBody:
      "CoveCode は MIT ライセンスで公開されている {upstream} のソースコードから派生した非公式のオープンソースフォークです。T3 Tools, Inc. との提携・承認・保守関係はなく、独自のブランド、識別子、セルフホスト基盤を使用しています。",
    harnessTitle: "サブスクは持ち込みで",
    harnessBody:
      "CoveCode はトークンの上乗せ販売を行いません。すでにお持ちの認証情報で、Claude Code、Codex、Antigravity、OpenCode、Grok Build、Muse Code をつなぐだけ。CoveCode は制御プレーンのみを提供。プランは今のままで。",
    googleSignIn: "Google でサインイン",
    harnessPoints: [
      "キーの再販なし。使用量の上限なし。",
      "スレッドの途中でモデルを切り替え。",
      "対応エージェントは毎週追加。",
    ],
    gitVisualLabel:
      "CoveCode の Git ワークフローの図：diff を確認し、変更をコミットしてプッシュし、プルリクエストを作成する。",
    prReady: "準備完了",
    prCommits: "3 コミット",
    viewDiff: "diff を表示",
    openPullRequest: "プルリクエストを作成",
    commitPush: "コミット＆プッシュ",
    gitTitle: "ボタンひとつでコミット、プッシュ、PR 作成。",
    gitBody:
      "エージェントのスレッドはそれぞれ専用のブランチに書き込みます。仕上がったら、ボタンひとつで GitHub に PR を作成。タイトル、本文、変更履歴も自動で生成されます。ターミナルでの面倒な操作は不要です。",
    gitPoints: [
      "PR のタイトルと本文を自動生成",
      "プッシュ前にインラインで diff をレビュー",
      "ドラフト PR、スタック PR、PR の修正",
      "既存の GitHub 認証をそのまま利用",
    ],
    openTitle: "気に入らなければ、フォークすればいい。",
    openPoints: [
      { lead: "UI を変える。", rest: "あらゆる画面を好みのスタイルに。" },
      { lead: "エージェントを追加する。", rest: "独自のツール、モデル、フローを組み込めます。" },
      {
        lead: "自分のビルドを出す。",
        rest: "セルフホストも、自分のアプリとして配布するのも自由です。",
      },
    ],
    stars: "{stars} スター",
    openMetaFork: "T3 Code の非公式フォーク",
    forkOnGithub: "GitHub でフォーク",
    browseSource: "ソースを見る",
    ctaTitle: "あなたのエージェントに、ターミナルよりふさわしい場所を。",
    ctaSub:
      "CoveCode は無料、オープンソースでセルフホスト可能です。インストールしてお使いのハーネスをつなげば、すぐに作業を始められます。",
    otherPlatforms: "ほかのプラットフォーム",
  },
  download: {
    title: "CoveCode をダウンロード（macOS、Windows、Linux）| CoveCode",
    description:
      "CoveCode デスクトップアプリ（macOS、Windows、Linux）をダウンロードするか、ターミナルから CLI や Docker コンテナを起動できます。",
    breadcrumb: "ダウンロード",
    heading: "CoveCode をダウンロード",
    intelNote: "Intel Mac をお使いですか？　{link}。",
    intelLink: "x64 版をダウンロード",
    armNote: "ARM をお使いですか？　arm64 版の {deb} または {appimage} をダウンロード。",
    mobile: "モバイル",
    terminal: "ターミナル",
    selfHost: "セルフホストコンテナ",
    selfHostNote:
      "Docker を使って独立した Web クライアントや独自の制御プレーンを起動できます（{web} と {cp}）。",
    allBuilds: "すべてのビルド：{link}",
    releasesPage: "GitHub のリリースページ",
    releasesFallback: "リリース",
  },
};
