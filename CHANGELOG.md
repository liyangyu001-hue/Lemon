# Changelog

All notable changes to **Lemon** are documented in this file following [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.5.1] - 2026-12-30

### Fixed & Changed
- **全员纯血像素水果战队统一 (`roleTemplates.ts`, `studio3dLogic.ts`)**：将旧版混入的动物/杂项模板名（`Cash喵`、`Fox鬼才`、`Sloth省力君`、`Turbo卷王`、`Shield严谨`、`Sunny星光`、`Cut制片`、`Orbit出海`）全部统一升级为纯水果战队成员（`Mango 芒老板`、`Strawberry 莓鬼才`、`Orange 橙卷王`、`Watermelon 瓜省力`、`Blueberry 莓品控`、`Peach 桃美术`、`Strawberry 莓制片`、`Lemon 柠出海`），`studio_cat` 展示名改为 `像素水果王`；已招聘的旧角色加载时自动无损迁移并保留全部记忆与任务。
- **修复 `createAgent()` 与 Firestore 映射丢失角色个性与水果品种字段的 Bug (`workspaceStore.ts`)**：此前招聘或克隆角色时会静默丢弃 `fruitSpecies`、`personality`、`personalityNote`、`thinkingStyle`、`modelArchetype`、`accentColor`、`providerId`、`modelId`、`temperature`，导致新招角色全部退化为黄色柠檬头像与默认「积极乐观」性格。
- 将 `src/i18n/*.test.ts` 正式纳入 `npm test` 默认执行范围。

## [1.5.0] - 2026-12-30

### Security & Fixed
- **修复 `.env` 密钥在保存无关设置时被清空的问题 (`server.ts`)**：`applySettingsToEnv()` 改为仅按 `patch.clearKeys` 显式清理对应环境变量，不再因 `data/settings.json` 字段为空而误删 `.env` 注入的密钥；显式清空 `LEMON_CLUSTER_TOKEN` 时自动轮换 `runtimeClusterToken` 并持久化。
- **修复真干活沙箱审批可重放已拒绝草案的漏洞 (`server.ts`)**：`POST /api/actions/:id/approve` 对 `rejected`、`executed` 及非 `pending_approval` 状态一律返回 HTTP `409`；`write_file` 草案记录文件 SHA-256 哈希与 `mtimeMs` 基线，审批写入前检测到磁盘文件被外部改动时拦截并返回 HTTP `409`。
- **补齐 `/api/*` 显式 JSON 404 处理器 (`server.ts`)**：在 SPA 回退前拦截未知 API 路径，返回 HTTP `404` JSON，避免误返 `200 text/html`。
- **统一 LAN MCP 认证头 (`server.ts`)**：`verifyWorkerBearer()` 同时支持 `Authorization: Bearer <token>` 与 `X-Lemon-Token` 请求头，与导出配置完全一致。
- **修复集群节点版本漂移与回滚不一致 (`electron/workerClient.ts`, `electron/main.ts`, `src/lib/clusterDaemonTemplates.ts`, `server.ts`)**：桌面端工作机与 Go/Node 守护脚本改为上报真实 `appVersion`（`1.5.0`），心跳版本变化自动持久化；`deploy`/`rollback` 统一遵循 `EXCLUDE_DEMO_NODES`；Windows CPU 负载改为 `os.cpus()` 差分采样。
- **修复云端登录模式下丢失本地 `chatMessages` 与 `connectors` (`src/lib/workspaceStore.ts`)**：即使登录 Firebase 云端模式仍持续将未上云的会话消息与连接器持久化到 `localStorage`。

### Added & Changed
- **高清像素品牌资产与多尺寸 ICO (`public/favicon.ico`, `build/icon.ico`, `public/lemon-mark.svg`, `index.html`, `vite.config.ts`)**：重新生成 `planes=1` 的 16/24/32/48/64/128/256 最近邻像素多帧 ICO 与 16×16 整型网格矢量 `lemon-mark.svg`；桌面端托盘与窗口优先加载 `.ico`（不再强制缩到 16×16）；Manifest 修正 `lang: 'zh-CN'` 与 `background_color: '#FFFBEB'`。
- **多语言 AI 回复提示与接口一致性 (`server.ts`)**：核心 AI 接口新增可选 `locale` 参数（仅非 `zh-CN` 时附加目标语言提示并保留英文 JSON 键）；`GET /api/mcp/export` 支持动态 `companyName`；`POST /api/agent-spaces/:agentId/distill-skill` 返回最新 `space` 快照。
- 同步升级 `package.json` 与 `src/config/capabilities.json` 版本号至 `1.5.0`，并扩展 `scripts/smoke-electron.mjs` 回归断言。

## [1.4.0] - 2026-12-30

### Added
- **本地算力自动探测 & 句子级省 Token 检索（借鉴 `local-agent-studio` / `ArcRift`）**：
  - `GET /api/hive/discover-local`：一键探测本机 `Ollama (11434)` 与 `LM Studio (1234)` 在线状态和已安装模型；支持动态传入任意 Ollama 模型名，免 Key 白嫖本机显卡。
  - `localBrainRagLogic.ts`：对话上下文自动按关键词与置顶权重进行**句子级精剪（Sentence Trimming）**，大幅降低 Prompt Token 消耗。
  - `NotesView` 新增本地文件拖拽/按钮导入（`.md/.txt/.json/代码` 文本文件，单文件 ≤ 64 KB）。
- **跨工具记忆共享 MCP Server & 技能自进化（借鉴 `Obidel/Agentmemory` / `Hermes Agent`）**：
  - `POST /api/mcp`：标准 JSON-RPC 2.0 MCP 接口，暴露 `lemon_search_memories`、`lemon_list_skills`、`lemon_add_memory`、`lemon_list_opportunities` 4 个工具（本机回环免 Token 直连，局域网调用校验 `X-Lemon-Token`）。
  - `GET /api/mcp/export?format=cursorrules|claudemd|json`：一键导出 `.cursorrules`、`CLAUDE.md` 与 JSON 记忆包，让 Cursor / Claude Desktop / Antigravity 共享 Lemon 记忆与技能。
  - `POST /api/agent-spaces/:agentId/distill-skill` 与对话回复 **「提炼为技能」** 按钮：一键把优质回答蒸馏成可复用技能。
- **真干活沙箱审批 Diff 工作台（借鉴 `Orkas` / `Planning with Files` / `SafeAgents`）**：
  - 新增 `ActionSandboxPanel` 与 `/api/actions*` 后端接口：Commander 自动拆解生成 `PLAN.md` 与文件/命令草案，强校验沙箱目录边界（拦截 `..`、绝对路径、`.env`/`.git`/密钥文件）与高危命令拦截（`rm -rf`/`del /s`/`curl|sh`），先看彩色 Unified Diff 再点「批准并执行」。
- **多通道定时主动推送 Webhook（借鉴 `OpenClaw`）**：
  - 原生支持飞书、钉钉、企业微信、Telegram 与通用 JSON Webhook，内置 SSRF 内网拦截、每日简报定时调度与设置中心一键测试。

### Fixed
- 修复 `extractJsonObject()` 在 JSON 字符串内部包含嵌套 ```` ```python ```` 代码块时提前截断导致 `codeDraft` 落回兜底文案的问题。
- `server.ts` 集群台账 `masterVersion` / `desiredVersion` 改为动态读取 `package.json` 版本号。

## [1.3.1] - 2026-12-27

### Fixed
- **修复结伴协作室与对话中枢底栏聊天输入框被挤出视口/消失的问题**：
  - `CollabWorkflowView.tsx`：将「最新群聊汇报汇总」改为默认收起的单行可展开抽屉（展开后限制 `max-h-40 overflow-y-auto`），「贡献统计看板」默认收起且展开后限制 `max-h-40 overflow-y-auto`，顶部栏与底栏添加 `shrink-0`，消息滚动容器补齐 `min-h-0`；群聊启动后强制滚至最新消息，确保 `#cowork-prompt-input` 在任何长汇总下始终常驻可见。
  - `ChatHubView.tsx`：外层与聊天容器改为 `100dvh` 响应式锁高，顶部栏/搜索栏/Toast 补齐 `shrink-0`，消息流容器补齐 `min-h-0`，发送消息后强制贴底显示，杜绝矮窗口下底栏输入框被裁剪。

## [1.3.0] - 2026-12-27

### Added
- **自主探索与接单中心 (`ExploreEarnView` · 吸收 Muse / OpenClaw+Moltbook / Manus 调研成果)**：
  - **全网公开论坛与悬赏雷达**：直连 GitHub 公开悬赏 Issue、Hacker News 创客盈利帖与自定义 RSS / V2EX 订阅，内置 **Prompt 注入风险扫描 (`detectPromptInjectionRisk`)**、**SSRF 内网拦截 (`isSafePublicFeedUrl`)** 与 **ROI vs Token 成本止损估算 (`estimateGigRoi`)**。
  - **安全程序员接单流水线 (`opportunities.json`)**：一键让 AI 学经验写入员工专属记忆、起草报价单与初始代码骨架（**强制人类确认后手动提交，零封号风险**），并追踪预估总盘、实收金额与净 ROI。
  - **水果赛博广场 (`Lemon Plaza` · 去水贴版)**：多性格像素水果自主发帖、互评、涨亲密度，支持一键将高价值帖子沉淀为团队专属技能 (`skills.json`)。
- **战队战报卡片持久化资产库 (`battle-reports.json` + `/share/report/:id`)**：
  - 群聊一键生成可收藏战报卡片（附 3D 工作室 PNG 快照、水果金句、贡献统计、**逐字一致 Markdown/PRD 导出**、严格转义的只读分享页、`继续追问` / `一键复用此战队` 留存钩子），彻底免疫清缓存丢失。
  - 流式群聊新增 `turnId` 幂等去重与 `last-write-wins` 合并 + `v0 → v1` Schema 迁移。
- **8 种 3D 分层像素水果 & 水果渐变头像**：新增 **西瓜 🍉** 与 **芒果 🥭** 3D 体素水果，`CompanyView` 支持自由切换水果品种，`AgentAvatar` 回退渲染水果渐变徽章。
- **3D 工作室活态升级与移动端降级视图**：摸鱼性格角色自动走去沙发/咖啡吧台端咖啡、新增一键 `拍照` PNG 快照与 `@私聊` 直达；手机竖屏 (`<640px`) 自动切换零重叠轻量水果战队卡片视图。
- **Discord 式固定视口聊天体验（`ChatHubView` + `CollabWorkflowView`）**：锁高内部滚动、底栏输入框常驻、进入/切换 `#` 频道自动直达最新消息、日期分隔线、`↑ 加载更早消息` 窗口化加载、顶部 `搜记录 / 搜频道` 快速定位、以及上翻历史时浮动的「跳回最新 ↓」未读计数胶囊。
- **首屏 30 秒速启 & 流式 `/圆桌`**：`ChatHubView` 首屏推出 3 张核心水果大卡片（柠檬 / 水蜜桃 / 蓝莓），`/圆桌` 升级为实时流式 `streamCoworkGroupChat()` 并支持手动停止。

### Changed
- **路由级按需拆包 (`React.lazy` + `Suspense`)**：主入口 JS Chunk 从 `1.72 MB` 单包拆分为按需加载分包，`Three.js` 3D 工作室独立异步加载。
- 扩展零密钥冒烟脚本 (`scripts/smoke-electron.mjs`) 覆盖防缓存响应头、战报分享页 XSS 转义、SSRF 拦截、机会流水线 CRUD 与水果广场接口。

## [1.2.1] - 2026-12-27

### Fixed
- **彻底修复桌面端 / 浏览器升级后仍显示旧版 `v1.0.0` 界面的缓存问题**：
  - `electron/main.ts`：启动时自动清理残留 `serviceworkers` / `cachestorage` 与 HTTP 缓存（保留 `localStorage`、`IndexedDB` 与 `data/` 设置），并附带 `?appv=<version>` 加载主页面。
  - `server.ts`：对 `index.html`、`sw.js`、`registerSW.js`、`manifest.webmanifest` 与 SPA 回退响应显式下发 `Cache-Control: no-cache, no-store, must-revalidate`。
  - `vite.config.ts`：Workbox 开启 `cleanupOutdatedCaches`、`clientsClaim` 与 `skipWaiting`。
  - `src/main.tsx`：Electron 桌面壳下自动注销历史 Service Worker 并清理 CacheStorage；外部浏览器在新 Service Worker 接管时自动刷新一次。

## [1.2.0] - 2026-12-27

### Changed
- **精装 Blender/Spline 级等轴测 3D 工作室重构 (`studio3dBuilders.ts` + `VisualOfficeStage.tsx`)**：
  - 彻底移除浮空圆盘、裸露网格线 (`GridHelper`) 与放大遮挡 HUD 的 Three.js `Sprite` 名牌。
  - 引入 `RoomEnvironment` PBR 环境反射、`30°` 等轴测摄影机、2048px 软阴影与 `RoundedBoxGeometry` 全倒角建筑与家具。
  - 新增高分辨率程序化 Canvas 纹理：橡木地板 / 赛博暗夜磁砖 / 花园木栈道与草坪 / 美术馆水磨石 / 像素复古棋盘格、窗外天空/霓虹夜景、看板软木板、编织地毯与双屏 IDE 界面。
  - 完整布置 L 型剖面墙体、落地全景采光窗与地面光斑、像素 Lemon 艺术挂画与黄铜画灯、满架书柜、L 型沙发休闲区、咖啡吧台与意式机、中央圆桌笔记本/咖啡杯及 5 套场景专属硬装。
  - 重制 **3D 分层体素像素水果战队（彻底告别方块脑袋）**：柠檬 (`Lemon` 🍋)、水蜜桃 (`Peach` 🍑)、蓝莓 (`Blueberry` 🫐 皇冠萼片)、牛油果 (`Avocado` 🥑 梨形剖面 + 凸出 3D 果核)、草莓 (`Strawberry` 🍓)、甜橙 (`Orange` 🍊)，使用 14×14 有机像素轮廓经 `InstancedMesh` 立体浮雕挤出，配套 `NearestFilter` 透明底像素表情画布、可摆动四肢与球鞋、摸鱼 3D 咖啡杯、像素思考云朵与金星；5 种造型可作为配饰叠加在水果上（赛博护目镜 / 监听耳机 / 猫耳发箍 / 宇航透明头盔）。
  - 修复圆桌角色 `lookAt()` 欧拉角翻转导致的 Blueberry 隐藏 Bug（改用 `YXZ` 纯偏航角旋转），并将圆桌座位改为舒适矮坐垫。
  - 新增 **屏幕空间投影 DOM HTML 名牌标签**：固定像素大小绝不随缩放爆框，自动避让顶角状态胶囊与左下角色卡，支持静默模式与画幅放大/收起开关。
- **确定性防穿模工位布局 (`computeStudioWorkstationSlots`)**：支持最多 12 位角色合理环绕排列，彻底避开书柜、咖啡吧台与沙发区，并配套单元测试。

## [1.1.0] - 2026-12-27

### Added
- **5 套 3D 可视化协作工作室场景**：日光创意工坊 (`warm`)、赛博算力指挥舱 (`cyber`)、露台花园咖啡厅 (`garden`)、极简美术馆画室 (`gallery`)、像素复古游戏室 (`pixel`)，每个场景含独立建筑装饰、光影与像素 Lemon 主墙徽标。
- **5 种独立程序化 3D 角色模型**：水果萌宠 (`fruit_mascot`)、赛博机械体 (`cyber_bot`)、体素像素人 (`pixel_voxel`)、工坊灵猫 (`studio_cat`)、星际探索者 (`astronaut`)，支持动态 2D Canvas 表情切换（平静 / 专注 / 沉思 / 愉悦 / 亢奋 / 摸鱼犯困）与 7 种动作动画（待命 / 走位 / 伏案打字 / 思考星环 / 群聊发言 / 庆祝跳跃 / 咖啡摸鱼 Zzz 与 💡 灵感气泡）。
- **6 种鲜活预设性格与 5 种思考方式**：支持 `心思缜密`、`积极乐观`、`搞钱狂魔`、`拼命卷王`、`怠惰摸鱼`、`摸鱼鬼才` 及自定义补充说明；性格会同时驱动 AI 群聊语气、后端 Prompt、3D 动作能量值与表情。
- **实时流式群聊 (`POST /api/ai/cowork-stream`) 与汇报统计看板**：支持最多 12 位共享同一 API Key 的角色实时轮流互动、顶部步骤进度条、停止按钮、自动生成汇报汇总 Markdown，并统计总发言轮次、总字数、估算 Token、累计耗时及每位成员贡献占比。
- **1 个 API Key 共享池与无限多开**：AI 公司页新增共享池状态栏、8 套鲜活角色模板秒招、每张角色卡「一键克隆多开」及内联性格 / 3D 模型 / 思考方式 / 通道切换器。
- **Google AI Studio 风格互动动画向导 (`StudioTourModal`)**：5 步动画向导带你完成引擎体检、一键开公司、批量招募多性格员工、挑选 3D 场景并发起首场群聊创作。
- **Git 项目工程规范**：新增 `.gitattributes` 统一跨平台换行符、`CHANGELOG.md` 与 `v1.1.0` 语义化版本标签发布。

## [1.0.0] - 2026-12-27

### Added
- 零黑框 Electron 桌面版（主控台 / 算力工作机双模切换、系统托盘常驻、可视化设置中心、单文件便携包）。
- 像素风 Lemon 多尺寸桌面图标 (`icon.ico` / `pwa` / `apple-touch`)。
- 统一多厂商 AI 大脑 (`invokeUnifiedBrain`)、自动容灾（Gemini / DeepSeek / OpenAI / OpenRouter / Ollama）与真实 SSE 流式对话 (`/api/ai/chat/stream`)。
- 对话即操作系统（`@角色` 及中文别名直达专属记忆、`/圆桌` 4 人审辩、`/集群` 安全审批门禁）与统一能力面板 (`Ctrl+K` / `capabilities.json`)。
- 三态诚实心跳顶栏（在线 / 离线 / 待确认 + 可能已休眠说明与重新探测）与集群版本对账/3 分钟回滚闭环 (`CLUSTER_ROLLBACK_RUNBOOK.md`)。
- 零密钥自动化冒烟回归 (`scripts/smoke-electron.mjs`) 并接入 GitHub Actions CI。
