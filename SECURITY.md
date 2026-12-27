# 安全策略（Security Policy）

## 密钥与隐私保护原则

**Lemon** 采用服务端密钥隔离架构：

1. **API Key 永不暴露给前端**：`GEMINI_API_KEY`、`OPENAI_API_KEY`、`DEEPSEEK_API_KEY`、`OPENROUTER_API_KEY` 仅由 `server.ts` 在服务端读取并转发请求。
2. **局域网集群令牌（`LEMON_CLUSTER_TOKEN`）**：在真实局域网接入多台物理机守护脚本前，务必在 `.env` 中设置强随机 Bearer Token，且不要将开启管理端口的服务直接暴露至公网。
3. **Firebase 可选云同步**：默认无 `firebase-applet-config.json` 时运行在本地模式；如需启用云端同步，请自行创建 Firebase 项目并部署仓库内的 `firestore.rules`。
4. **Git 防泄露保护**：`.gitignore` 已默认忽略 `.env*`（保留 `.env.example`）、`firebase-applet-config.json`、`*.pem`、`*.key` 与构建缓存目录 `dev-dist/`。

## 报告安全漏洞

如果你发现了潜在的安全漏洞（例如密钥泄露、未授权访问、XSS / SSRF / 命令注入、Firestore 安全规则绕过等）：

- **请勿**直接在公开 Issue 中披露可复现的利用细节或他人凭据。
- 请通过 GitHub 仓库的 **Security Advisories（Private vulnerability reporting）** 或联系维护者邮箱 `liyangyu001@gmail.com` 进行私密报告。
- 请尽量包含受影响文件、复现步骤、潜在影响与修复建议，我们会在核实后尽快响应并发布修复。
