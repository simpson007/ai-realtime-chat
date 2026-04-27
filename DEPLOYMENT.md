# Docker + Nginx + Cloudflare 部署说明

## 已补上的高风险项

1. `admin` 接口现在支持 `ADMIN_TOKEN` 鉴权。
2. 后端 `CORS`、`trust proxy`、`JSON_LIMIT`、Socket 缓冲大小都改成了可配置。
3. 前端不再写死 `localhost:3001`，支持反向代理后的同源部署。
4. Docker 部署改为只监听宿主机回环地址，由宿主机 `nginx` 统一反代，不直接暴露前后端应用端口到公网。
5. 聊天、会话、用户资料、AI 配置都已切到 Supabase，可脱离单机 SQLite 持久化。
6. 登录态改为 Supabase Auth，头像和附件改为 Supabase Storage。

## 仍需重点关注的安全点

1. `SUPABASE_SECRET_KEY` 只允许放在后端环境变量中。
说明：它具备绕过 RLS 的能力，泄露后风险高于普通 API Key。
建议：前端只放 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`，并确保部署平台不会把 secret key 暴露给浏览器。

2. AI 服务密钥现在保存在 Supabase 表中。
说明：前端展示时依然做了掩码，但数据库中仍是明文。
建议：限制后台管理权限、保护 Supabase 项目访问权限，并开启定期轮换。

3. 管理页现在依赖 `ADMIN_TOKEN` 或 Supabase `admin` 角色。
说明：后端启动时会强制校验 `ADMIN_TOKEN` 不是空值或示例值，同时也支持把指定 Supabase 用户提升为 `profiles.role = 'admin'` 后直接管理。
建议：生产环境继续保留强随机 `ADMIN_TOKEN`，并只给极少数账号分配 `admin` 角色。

4. 已补上第一层服务端限流和 AI 配额。
说明：注册接口已经增加 IP 级频率限制，Socket AI 调用已经增加游客/登录用户的分钟级、日级和并发级限制。
建议：如果你的业务规模继续增长，再把这些限制迁移到 Redis 或网关层，避免单机内存计数在多实例部署时失效。

5. 对象存储目前采用 Supabase public bucket 直链访问。
说明：这样接入最简单，但对象 URL 可被持有链接的人访问。
建议：如果未来要放更敏感的文件，再改成私有 bucket + 签名 URL。

## Supabase 初始化

1. 在 Supabase 控制台创建项目，并拿到以下值：
`SUPABASE_URL`
`SUPABASE_SECRET_KEY`
`NEXT_PUBLIC_SUPABASE_URL`
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

2. 打开 SQL Editor，执行仓库里的 [supabase/schema.sql](/data/www/chat-room/supabase/schema.sql)。

3. 确认已经创建：
`profiles`
`conversations`
`messages`
`app_settings`
`ai_services`
`ai_models`
`chat-assets` bucket

4. 如需首个管理员账号，可先注册一个普通账号，再在 Supabase SQL Editor 手动执行：
`update public.profiles set role = 'admin' where email = 'you@example.com';`

## 部署目标

目标域名：`chat.yushenjian.com`

推荐链路：
`Cloudflare -> 宿主机 Nginx -> Docker frontend/backend`

这样做的原因：
1. 宿主机只开放 `80/443`，应用容器只监听 `127.0.0.1:3000/3001`。
2. `nginx` 负责 `/`、`/api/*`、`/socket.io/*` 分流，Socket.IO 可以正常升级连接。
3. Cloudflare 负责 DNS、TLS 前置、防护和 CDN，不需要把 Node 端口直接暴露到公网。

## 服务器前置要求

1. 一台 Linux 主机，已安装：
`docker`
`docker compose`
`nginx`

2. 云服务器安全组只开放：
`80/tcp`
`443/tcp`

3. 域名 `chat.yushenjian.com` 已可在 Cloudflare 控制台管理。

## 第一步：准备环境变量

1. 复制环境文件：
`cp .env.production.example .env.production`

2. 至少填写这些值：
`APP_DOMAIN=chat.yushenjian.com`
`CORS_ORIGIN=https://chat.yushenjian.com`
`SUPABASE_URL`
`SUPABASE_SECRET_KEY`
`NEXT_PUBLIC_SUPABASE_URL`
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
`ADMIN_TOKEN`
`OPENAI_API_KEY`（如果需要默认 OpenAI 配置）

3. 推荐同时确认这些安全阈值：
`REGISTER_LIMIT_MAX_ATTEMPTS=5`
`REGISTER_LIMIT_HOURLY_MAX_ATTEMPTS=20`
`GUEST_AI_DAILY_LIMIT=5`
`GUEST_AI_MINUTE_LIMIT=3`
`USER_AI_DAILY_LIMIT=200`
`USER_AI_MINUTE_LIMIT=20`
`AI_CONCURRENT_LIMIT_PER_ACTOR=1`

4. 保持：
`NEXT_PUBLIC_BACKEND_URL=` 为空

说明：前端会通过同域名相对路径访问后端，线上不需要写死后端地址。

## 第二步：启动 Docker 应用

1. 执行：
`./deploy.sh`

2. 启动后会得到：
`127.0.0.1:3000` 对应 Next.js 前端
`127.0.0.1:3001` 对应 Express + Socket.IO 后端

说明：这两个端口只监听本机，不直接对公网开放。

## 第三步：配置宿主机 Nginx

1. 将仓库里的 [deploy/nginx.conf](/data/www/chat-room/deploy/nginx.conf) 复制到宿主机，例如：
`/etc/nginx/conf.d/chat.yushenjian.com.conf`

2. 如果你使用 Let's Encrypt：
先为 `chat.yushenjian.com` 申请证书，然后保持配置中的证书路径不变。

3. 如果你使用 Cloudflare Origin Certificate：
把证书和私钥放到服务器，再把 [deploy/nginx.conf](/data/www/chat-room/deploy/nginx.conf) 里的：
`ssl_certificate`
`ssl_certificate_key`
改成实际路径。

4. 检查并重载：
`nginx -t`
`systemctl reload nginx`

## 第四步：配置 Cloudflare

1. 在 Cloudflare DNS 中创建：
`Type: A`
`Name: chat`
`Content: 你的服务器公网 IP`
`Proxy status: Proxied`

2. 在 Cloudflare `SSL/TLS` 中设置：
`Encryption mode: Full (strict)`

3. 确认没有把 `chat.yushenjian.com` 设置成 `Flexible`。

说明：`Flexible` 会导致回源不是 HTTPS，容易引发重定向循环或安全问题。

4. 如果你开启了 Cache Rules/Page Rules，不要缓存以下动态路径：
`/api/*`
`/socket.io/*`

5. Cloudflare 对 WebSocket 是支持的，这个项目的 `Socket.IO` 会通过 `nginx` 升级连接。

## 路由结构

1. `/` 转发到 Next.js 前端
2. `/api/*` 转发到后端接口
3. `/socket.io/*` 转发到后端实时通信
4. `/healthz` 转发到后端健康检查

注意：之前配置只转发了 `/api/admin/*`，这会导致正式环境下普通接口例如 `/api/me`、`/api/conversations` 返回 404，现在已修正为整段 `/api/*` 都交给后端。

## 上线检查

1. 打开：
`https://chat.yushenjian.com/healthz`

2. 打开首页并确认：
可以加载页面
可以登录
可以发送消息
Socket.IO 可以建立连接

3. 如需看容器日志：
`docker compose -p ai-chat-stack --env-file .env.production logs -f`

## 生产环境建议

1. 服务器安全组只开放 `80/443`，不要放开 `3000/3001`。
2. 使用 Cloudflare `Full (strict)`，不要使用 `Flexible`。
3. 使用 Supabase 自带备份/Point-in-Time Recovery 或定期导出关键表。
4. 监控 Supabase Storage、数据库行数和 AI 请求量，防止免费额度被打满。
5. 宿主机 `nginx` 已加入 `/api/auth/register`、`/api/admin/*`、`/socket.io/*` 的基础限流，更新配置后记得执行：
`nginx -t`
`systemctl reload nginx`
