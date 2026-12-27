# Lemon 🍋 · 个人助手、多智能体公司与局域网算力集群

**Lemon** 是一个面向个人与一人公司的跨端（macOS / Windows / iOS / Android）协同工作台，融合了个人知识笔记、日程管理、智能对话、水果战队多智能体公司（**Lemon / Peach / Blueberry / Avocado**）、AI 模型蜂巢路由、局域网多机算力集群以及中间服务网关。

## 核心能力

- **个人执行中枢**：对话直接关联笔记、日程与公司任务，支持一键存为笔记或派发任务。
- **知识笔记与日程管理**：Markdown 笔记库 + AI 结构化整理、行动项提取；时间轴日程 + 冲突自动检测。
- **AI 虚拟公司 & 蜂巢多模型绑定（Model Hive）**：按汇报树管理水果战队，每位智能体可单独绑定不同的服务端大模型通道（Gemini、DeepSeek、OpenAI、OpenRouter 或本地局域网 Ollama）。
- **结伴办公 & 自动化工作流 & 服务网关**：多角色接力共创、SOP 流水线，以及对接自建 Go/Node 服务器和 Webhook 的安全中继层。
- **局域网多机算力集群**：统一控制局域网内的多台 Windows / macOS / Linux 电脑，每台机器可动态切换「全核聚合」或「多体分化」隔离执行，支持跨机 DAG 接力协作，内置零依赖 Go / Node.js 守护脚本。

## 安装为独立桌面 / 手机 App（PWA Standalone）

Lemon 已内置完整的 PWA（Web App Manifest + Service Worker 离线支持）：

- **macOS / Windows**：用 Chrome / Edge 打开后点击侧边栏的 **「安装独立应用」**（或 Safari 点击「文件 → 添加到程序坞」），即可以独立无地址栏窗口运行并固定在桌面/程序坞。
- **Android**：用 Chrome 打开后点击 **「安装应用」**，即作为独立 App 添加至主屏幕。
- **iOS（iPhone / iPad）**：用 Safari 打开后点击底部「分享 → 添加到主屏幕」，即以全屏独立 App 形态使用。
- 如需进一步打包为原生 `.dmg` / `.exe` / `.ipa` / `.apk` 安装包，可直接使用 **Tauri 2** 或 **Capacitor** 包装构建后的 `dist/` 产物。

## 快速本地启动

```bash
# 1. 安装依赖
npm install

# 2. 配置环境变量（请勿提交 .env 到 Git）
cp .env.example .env

# 3. 可选：如需 Firebase 云端跨端同步，复制模板并填入自己的项目配置
cp firebase-applet-config.example.json firebase-applet-config.json

# 4. 启动全栈服务（端口 3000）
npm run dev
```

## 隐私与安全说明

- `.env*` 与 `firebase-applet-config.json` 已加入 `.gitignore`，不会随代码推送到公开仓库。
- 所有 AI 模型 API Key（`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`OPENAI_API_KEY`、`OPENROUTER_API_KEY` 等）与局域网节点配对令牌（`LEMON_CLUSTER_TOKEN`）仅保存在服务端环境变量中，绝不暴露给浏览器前端。
