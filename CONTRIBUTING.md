# 参与贡献（Contributing to Lemon）

感谢关注并参与 **Lemon** 开源项目！无论是修复 Bug、优化 UI、新增模型通道，还是完善文档，都非常欢迎。

## 开发流程

1. **Fork 本仓库**并克隆到本地：
   ```bash
   git clone https://github.com/<your-username>/Lemon.git
   cd Lemon
   ```
2. **创建功能分支**：
   ```bash
   git checkout -b feat/your-feature-name
   ```
3. **安装依赖并配置本地环境变量**：
   - Windows (PowerShell): `Copy-Item .env.example .env`
   - macOS / Linux: `cp .env.example .env`
   - 在 `.env` 中填入你自己的 `GEMINI_API_KEY`（可选：仅前端本地体验或运行测试/构建时无需填写真实 Key）。
4. **运行本地开发服务**：
   ```bash
   npm install
   npm run dev
   ```
5. **提交前必跑校验**：
   ```bash
   npm run lint
   npm test
   npm run build
   ```
6. **提交 PR**：请使用仓库内的 PR 模板，简明描述改动动机、影响范围与自测结果。

## 安全红线

- **严禁提交** `.env`、`.env.local`、`firebase-applet-config.json`、`*.pem`、`*.key` 或任何真实 API Key / Token。
- **严禁提交** `dev-dist/`、`dist/`、`node_modules/` 等构建产物或缓存。
- 所有第三方大模型 API Key 与 `LEMON_CLUSTER_TOKEN` 必须仅在服务端 `server.ts` 中读取，不得硬编码或透传到浏览器前端。

## 代码约定

- 使用 TypeScript 严格模式思考，避免无谓的 `any`。
- 新增纯业务逻辑建议放在 `src/utils/` 并附带 `node:test` 单元测试（`*.test.ts`）。
- 界面改动请同时兼顾桌面端与移动端 PWA 布局体验。
