import type { Messages } from "./en";

export const zh: Messages = {
  layout: {
    defaultTitle: "CoveCode",
    defaultDescription: "CoveCode：派生自 T3 Code 的独立非官方开源编程智能体控制中心。",
    socialImageAlt:
      "CoveCode：派生自 T3 Code 的非官方开源编程智能体控制中心，支持 Claude Code、Codex、OpenCode、Grok Build、Muse Code 和 Antigravity。",
    homeLabel: "CoveCode 首页",
    docs: "文档",
    download: "下载",
    starsLabel: "在 GitHub 上为 CoveCode 加星标，已有 {stars} 个星标",
    githubStars: "{stars} GitHub 星标",
    github: "GitHub",
    language: "语言",
    mitLicensed: "MIT 许可证",
    terms: "条款",
    privacy: "隐私",
    security: "安全",
    forkDisclaimer:
      "CoveCode 是基于 {upstream} 源代码构建的独立非官方开源 Fork 项目，与 T3 Code 及 T3 Tools, Inc. 没有任何官方联系、授权或背书关系。",
  },
  home: {
    title: "CoveCode | 面向编程智能体的开源控制中心",
    description:
      "CoveCode：派生自 T3 Code 的独立非官方开源分支，默认零遥测、支持自托管控制面与 libp2p 加密远程隧道。",
    forkBadge: "非官方开源 Fork 自 T3 Code · 与 T3 Tools, Inc. 无任何官方联系",
    heroTitle: ["开源的", "编程智能体", "控制中心。"],
    heroSub:
      "在同一个界面里调度 Claude Code、Codex、Antigravity、OpenCode、Grok Build 和 Muse Code。用你自己的订阅。全栈可自托管。",
    downloadForMac: "下载 macOS 版",
    downloadForWindows: "下载 Windows 版",
    downloadForLinux: "下载 Linux 版",
    sourceLink: "在 GitHub 查看源码",
    alsoOnPhone: "iOS 与 Android（从源码构建）",
    screenshotAlt:
      "CoveCode 通过加密 libp2p 隧道协同运行 Claude Code、Codex 和 Antigravity 子智能体",
    featuresEyebrow: "为何选择 CoveCode",
    featuresTitle: "为自托管与隐私而生。",
    featuresSub:
      "基于 MIT 协议的 T3 Code 源码构建的独立分支，默认关闭一切遥测与上报，自带可自部署控制面与点对点加密隧道。",
    features: [
      {
        tag: "telemetry: off",
        title: "默认零遥测上报",
        body: "使用统计、崩溃上报与中继链路追踪默认全部关闭，未经明确开启，任何数据都不会离开你的设备。",
      },
      {
        tag: "cove-web · cove-cp",
        title: "自托管 Web 端与控制面",
        body: "通过官方构建的 GHCR 容器镜像即可自行部署独立 Web 客户端和基于 PostgreSQL 的控制面，不依赖外部云服务。",
      },
      {
        tag: "libp2p",
        title: "加密 P2P 远程隧道",
        body: "基于经过身份校验的 libp2p 流传输 HTTP 与 WebSocket，让 Web、桌面端与移动端跨网络稳定连接你的开发机。",
      },
      {
        tag: "~/.cove · cove · :3774",
        title: "完全隔离、可并存安装",
        body: "采用独立的 ~/.cove 数据目录、cove CLI 命令、covecode:// 协议与 3774 默认端口，可与上游版本共存互不干扰。",
      },
    ],
    attributionTitle: "独立 Fork 声明",
    attributionBody:
      "CoveCode 是基于 MIT 许可证开源项目 {upstream} 派生的非官方独立分支。本项目与 T3 Tools, Inc. 无任何官方关联、授权或维护关系，并使用完全独立的品牌标识、应用标识符与自托管基础设施。",
    harnessTitle: "自带订阅",
    harnessBody:
      "CoveCode 不转售 token。用你现有的凭据接入 Claude Code、Codex、Antigravity、OpenCode、Grok Build 或 Muse Code。我们负责调度，你的套餐还是你的。",
    googleSignIn: "Google 登录",
    harnessPoints: [
      "不转售密钥，不设额度上限。",
      "线程进行中也能切换模型。",
      "每周都有新的智能体接入。",
    ],
    gitVisualLabel: "CoveCode Git 工作流示意图：审查 diff、提交并推送更改、创建 PR。",
    prReady: "就绪",
    prCommits: "3 个提交",
    viewDiff: "查看 diff",
    openPullRequest: "创建 PR",
    commitPush: "提交并推送",
    gitTitle: "一键提交、推送并创建 PR。",
    gitBody:
      "每个智能体线程都写入自己的分支。满意之后，一键在 GitHub 上创建 PR，标题、描述和更新日志都会自动生成。不用在终端里来回折腾。",
    gitPoints: [
      "自动生成 PR 标题和描述",
      "推送前就地审查 diff",
      "草稿 PR、堆叠 PR、修改 PR",
      "沿用你现有的 GitHub 授权",
    ],
    openTitle: "哪里不喜欢，就 fork 它。",
    openPoints: [
      { lead: "改 UI。", rest: "按你的喜好重新设计每个界面。" },
      { lead: "加智能体。", rest: "接入你自己的工具、模型和工作流。" },
      { lead: "发布你自己的版本。", rest: "自行托管，或以你自己的名义分发。" },
    ],
    stars: "{stars} 星标",
    openMetaFork: "派生自 T3 Code 的非官方 Fork",
    forkOnGithub: "在 GitHub 上 fork",
    browseSource: "浏览源码",
    ctaTitle: "终端配不上你的智能体。",
    ctaSub: "CoveCode 免费、开源、支持全套自托管。安装它，接入你已经订阅的智能体，然后让它们开工。",
    otherPlatforms: "其他平台",
  },
  download: {
    title: "下载 CoveCode：macOS、Windows 和 Linux 版 | CoveCode",
    description:
      "下载 CoveCode 桌面应用（macOS、Windows 或 Linux），在终端安装 CLI，或使用 Docker 运行自托管容器。",
    breadcrumb: "下载",
    heading: "下载 CoveCode",
    intelNote: "使用 Intel 芯片的 Mac？{link}。",
    intelLink: "下载 x64 版本",
    armNote: "ARM 架构？下载 arm64 版 {deb} 或 {appimage}。",
    mobile: "移动端",
    terminal: "终端",
    selfHost: "自托管容器",
    selfHostNote: "使用 Docker 运行独立 Web 客户端或自建控制面（{web} 与 {cp}）。",
    allBuilds: "所有版本都在 {link}",
    releasesPage: "GitHub 发布页面",
    releasesFallback: "发布页面",
  },
};
