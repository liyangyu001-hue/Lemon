<div align="center">

# Lemon 🍋

**个人助手 · 多智能体 AI 公司 · 蜂巢模型路由 · 局域网多机算力集群**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![CI](https://github.com/liyangyu001-hue/Lemon/actions/workflows/ci.yml/badge.svg)](https://github.com/liyangyu001-hue/Lemon/actions/workflows/ci.yml)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)
![PWA Ready](https://img.shields.io/badge/PWA-Standalone-5A0FC8)

</div>

**Lemon** 是一个面向个人与一人公司的跨端（macOS / Windows / iOS / Android）协同工作台，融合了个人知识笔记、日程管理、智能对话、水果战队多智能体公司（**Lemon / Peach / Blueberry / Avocado**）、AI 模型蜂巢路由、局域网多机算力集群以及中间服务网关。

---

## 核心能力

- **个人执行中枢**：对话直接关联笔记、日程与公司任务，支持一键存为笔记或派发任务。
- **知识笔记与日程管理**：Markdown 笔记库 + AI 结构化整理、行动项提取；时间轴日程 + 冲突自动检测。
- **AI 虚拟公司 & 蜂巢多模型绑定（Model Hive）**：按汇报树管理水果战队，每位智能体可单独绑定不同的服务端大模型通道（Gemini、DeepSeek、OpenAI、OpenRouter 或本地局域网 Ollama）。
- **智能体专属空间（Independent Spaces）**：每位智能体拥有物理隔离的本地工作空间 `data/agent-workspaces/<agentId>/`，独立保管专属长期记忆（偏好/事实/决策/避坑）、专属技能 SOP（支持一键启停）与专属文件柜（`.md`/`.txt`/`.json`）。执行任务或圆桌协作时自动注入置顶记忆与已启用技能。
- **3D 可视化协作工作室（Three.js · v1.3.0 精装等轴测 & 按需拆包）**：内置零第三方素材依赖的 **Spline/Blender 级 L 型剖面 3D 工作室**，提供 **5 套主题场景**、**8 种 3D 分层体素像素水果**（柠檬/水蜜桃/蓝莓/牛油果/草莓/甜橙/西瓜/芒果）、摸鱼角色自动逛沙发/咖啡吧台、PNG 快照、移动端轻量降级视图及屏幕空间 DOM 标签。
- **自主探索与接单中心（Explore & Earn）**：吸取 Muse / OpenClaw+Moltbook / Manus 经验教训，实时扫描 GitHub 公开悬赏 / HN / RSS，内置 Prompt 注入体检、SSRF 拦截、ROI vs Token 止损、人类把关报价+代码骨架草案、水果赛博广场（Lemon Plaza）与「一键沉淀技能」。
- **战队战报卡片资产库**：群聊一键生成可收藏战报卡片（附 3D 缩略图、逐字一致 `.md` 导出、`/share/report/:id` 只读分享页、继续追问与复用战队），持久化于 `data/battle-reports.json`。
- **结伴办公 & 自动化工作流 & 服务网关**：多角色实时流式群聊 (`POST /api/ai/cowork-stream`)、SOP 流水线、贡献统计看板，以及对接自建 Go/Node 服务器和 Webhook 的安全中继层。
- **1 个 API Key 共享池与新手动画引导**：单个 Key 可无限多开/克隆不同性格与思考方式的角色，内置 Google AI Studio 风格 5 步互动引导动画。
- **更新日志与运维手册**：详见 [CHANGELOG.md](./CHANGELOG.md) 与 [docs/CLUSTER_ROLLBACK_RUNBOOK.md](./docs/CLUSTER_ROLLBACK_RUNBOOK.md)。
- **局域网多机算力集群 · 手机指挥台 & 自治调度（Autopilot）**：同一 Wi-Fi（或 Tailscale）手机打开即可一键向 7–8 台电脑并发/接力派单；支持**审批门禁（Approval Gate）**（先审批再执行 / 全自动立即开工）、**定时自治巡检/批处理**、**30 秒一行命令接入**真实 Node.js Worker（支持真实 `nvidia-smi` GPU 采集、本地 Ollama 与白名单脚本），并持久化保存配对状态至 `data/cluster-state.json`。
- **本地优先 & 可选云同步**：默认无 Firebase 配置也可完整本地运行（`localStorage` 持久化）；按需填入自己的 Firebase 配置即可开启跨端云端同步。

---

## 桌面软件版（零黑框 · 系统托盘 · 一键分发）

Lemon 已内置 **Electron 双模式桌面壳**，无需安装 Node.js、无需手改 `.env`、关窗口后台照常服务手机：

- **主控台模式（默认）**：双击即开，内嵌后端服务与本机实机算力节点，关窗口缩至右下角系统托盘，手机同一 Wi-Fi 照样访问；左下角 **「设置中心」** 可直接可视化填写 `GEMINI_API_KEY`、Ollama 与集群密钥并热生效。
- **算力工作机模式（`--worker` 或设置/托盘一键切换）**：将同一个 `Lemon-Portable.exe` 拷到其余 7–8 台电脑，切到「算力工作机模式」填写主控地址与密钥并勾选开机自启，零黑框后台干活。

```bash
# 本地启动桌面开发模式
npm run desktop:dev

# 打包 Windows 免安装目录版与单文件绿色便携版（输出至 release/）
npm run dist:win
```

推送 `v*` 标签（如 `git tag v1.0.0 && git push --tags`）时，`.github/workflows/release.yml` 会自动编译并发布 **Windows `.exe`** 与 **macOS `.dmg`** 到 GitHub Releases。

---

## 快速本地启动（开发者）

前置环境：**Node.js >= 22**（推荐 **Node.js 24**，可直接运行 TypeScript 单元测试）。

```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/liyangyu001-hue/Lemon.git
cd Lemon
npm install

# 2. 复制环境变量模板（请勿提交 .env 到 Git）
# macOS / Linux:
cp .env.example .env
# Windows PowerShell:
# Copy-Item .env.example .env

# 3. 在 .env 中填入 GEMINI_API_KEY（如需云端同步，再可选复制 Firebase 配置模板）
# cp firebase-applet-config.example.json firebase-applet-config.json

# 4. 启动全栈服务（默认 http://localhost:3000）
npm run dev
```

---

## 环境变量说明

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `GEMINI_API_KEY` | 推荐 | 空 | 服务端调用 Gemini 模型的密钥 |
| `GEMINI_MODEL` | 否 | `gemini-helium` | 服务端默认 Gemini 模型名覆盖 |
| `PORT` | 否 | `3000` | 本地全栈服务监听端口 |
| `APP_URL` | 否 | `http://localhost:3000` | 应用访问地址（用于回调与链接） |
| `LEMON_CLUSTER_TOKEN` | 否 | 空 | 局域网物理机守护脚本配对 Bearer Token |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` | 否 | `https://api.openai.com/v1` | Model Hive OpenAI 兼容通道 |
| `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` | 否 | `https://api.deepseek.com/v1` | Model Hive DeepSeek 通道 |
| `OPENROUTER_API_KEY` | 否 | 空 | Model Hive OpenRouter 通道 |
| `OLLAMA_BASE_URL` | 否 | 空 | 本地/局域网 Ollama 服务地址 |

> 所有密钥仅保存在服务端环境变量中，绝不暴露给浏览器前端。

---

## 常用脚本

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev` | 启动全栈开发服务（`tsx server.ts`） |
| `npm run start` | 启动服务端（`tsx server.ts`） |
| `npm run build` | 使用 Vite 构建生产包（输出至 `dist/`） |
| `npm run preview` | 预览生产构建产物 |
| `npm run lint` | 执行 TypeScript 类型检查（`tsc --noEmit`） |
| `npm test` | 运行单元逻辑测试（`node --test src/utils/*.test.ts`） |
| `npm run clean` | 跨平台清理 `dist`、`dev-dist` 与 `server.js` |

---

## 安装为独立桌面 / 手机 App（PWA Standalone）

Lemon 已内置完整的 PWA（Web App Manifest + Service Worker 离线支持）：

- **macOS / Windows**：用 Chrome / Edge 打开后点击侧边栏的 **「安装独立应用」**（或 Safari 点击「文件 → 添加到程序坞」），即可以独立无地址栏窗口运行并固定在桌面/程序坞。
- **Android**：用 Chrome 打开后点击 **「安装应用」**，即作为独立 App 添加至主屏幕。
- **iOS（iPhone / iPad）**：用 Safari 打开后点击底部「分享 → 添加到主屏幕」，即以全屏独立 App 形态使用。
- 如需进一步打包为原生 `.dmg` / `.exe` / `.ipa` / `.apk` 安装包，可直接使用 **Tauri 2** 或 **Capacitor** 包装构建后的 `dist/` 产物。

---

## 目录结构

```text
Lemon/
├── server.ts                          # Express + Gemini / 多模型蜂巢代理 / 集群调度后端
├── src/
│   ├── App.tsx                        # 主工作台布局与导航
│   ├── components/                    # 对话、笔记、日程、公司、专属空间、3D 工作室、集群等组件
│   ├── hooks/                         # PWA 安装等自定义 Hook
│   ├── lib/                           # 状态存储、API 客户端、可选 Firebase 适配、守护脚本模板
│   └── utils/                         # 工作区 / 专属空间 / 集群调度纯函数 + node:test 单元测试
├── data/agent-workspaces/             # 运行时自动生成的智能体隔离空间（已 gitignore）
├── public/                            # PWA 图标资源
├── firestore.rules                    # 可选 Firebase Firestore 安全规则
├── .github/                           # CI 工作流与 Issue/PR 模板
├── .env.example                       # 环境变量模板
├── CONTRIBUTING.md                    # 贡献指南
├── SECURITY.md                        # 安全策略
└── LICENSE                            # MIT 协议
```

---

## 隐私与安全

- `.env*`、`firebase-applet-config.json` 与 `dev-dist/` 已加入 `.gitignore`，不会随代码推送到公开仓库。
- 安全策略与漏洞反馈渠道请查看 [SECURITY.md](./SECURITY.md)。

## 参与贡献 & 开源协议

- 欢迎提 Issue 或 Pull Request，详情见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- 本项目基于 [MIT License](./LICENSE) 开源。
