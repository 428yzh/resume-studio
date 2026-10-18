# SECURITY.md

## 安全策略

### P0 — 已实施（必须）

- [x] `.gitignore` 排除敏感文件（.env、__pycache__、node_modules、venv）
- [x] 文件上传大小限制（< 10MB）
- [x] 文件类型白名单（仅允许 .pdf, .txt, .json）
- [x] API Key 不硬编码，通过环境变量读取
- [x] CORS 配置白名单

### P1 — 上线前

- [x] 用户认证与会话管理（2026-10-18：邮箱 + 密码 + 邀请码注册；HttpOnly Cookie + 服务端会话表 `auth_sessions`，库里只存 token 的 sha256；scrypt 密码哈希）
- [x] Rate limiting（登录 10 次/分、注册 5 次/分，按 IP 固定窗口；单进程内存，多实例部署时换 Redis）
- [x] CSRF：会话 Cookie `SameSite=Lax` + 状态变更请求的 Origin/Host 校验（无 Origin 的 curl/测试放行）
- [x] 邮箱验证 / 找回密码（2026-10-18：stdlib SMTP；token 只存 sha256、一次性、验证 24h / 重置 1h；忘记密码对未知邮箱回同一句防枚举；重置后踢掉该用户全部会话）
- [x] 邮箱验证不挡登录（邀请码阶段）：未验证只影响横幅提示与能否收到重置链接
- [ ] 输入校验（XSS 防护）
- [ ] SQL 注入防护（SQLAlchemy 参数化查询已默认）
- [ ] Helmet.js 安全头

### P2 — 待评估

- [ ] HTTPS 强制跳转
- [ ] Content Security Policy
- [ ] 数据备份策略
- [x] 日志脱敏（`audit.py::sanitize_log`：email / 手机号 / 身份证 / API key / Bearer 写入前掩码；人名等自由文本不猜）

### API Key 管理

- DeepSeek API Key 通过 `DEEPSEEK_API_KEY` 环境变量注入
- 前端不存储 API Key，所有 AI 请求通过后端代理转发
- 开发环境使用 `.env` 文件（已加入 .gitignore）
- 账号相关环境变量：`INVITE_CODES`（空 = 注册关闭）、`SESSION_COOKIE_SECURE`（HTTPS 部署设 true）、`EXTENSION_TOKEN`（BOSS 扩展共享密钥，空 = 扩展的两个端点关闭）
- 邮件相关：`SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` / `SMTP_FROM` / `SMTP_TLS`（ssl|starttls|none）、`APP_BASE_URL`（邮件链接前缀）。`SMTP_HOST` 空 = 邮件功能整体关闭（注册登录照常）

### 已知限制

- 没配 SMTP 时无法找回密码（只能手动改库）；邮箱验证入口显示 503 而不是静默失败
- 邮件发送走 `asyncio.to_thread` + stdlib smtplib，没有重试队列：SMTP 临时故障=这封信丢了，用户可点重发（3 次/10 分钟）
- `EXTENSION_TOKEN` 是共享密钥（只对 `/api/jd/from-boss` 与 `/api/jd/by-url/summary` 生效），泄露可冒用 owner 身份发 JD
- 邀请码是一组静态字符串，无用量统计 / 撤销 UI
- 限流是单进程内存计数，多 worker / 多实例时失效

### 文件上传安全

- 上传文件类型校验（服务端 MIME 检测）
- 上传目录隔离
- 文件名随机化防路径遍历
