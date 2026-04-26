# Docker 部署与安全说明

## 已补上的高风险项

1. `admin` 接口现在支持 `ADMIN_TOKEN` 鉴权。
2. 后端 `CORS`、`trust proxy`、`JSON_LIMIT`、Socket 缓冲大小都改成了可配置。
3. 前端不再写死 `localhost:3001`，支持反向代理后的同源部署。
4. Docker 部署默认通过 `nginx -> frontend/backend` 的方式收口，只暴露一个公网端口。
5. 聊天、会话、用户资料、AI 配置都已切到 Supabase，可脱离单机 SQLite 持久化。
6. 登录态改为 Supabase Auth，头像和附件改为 Supabase Storage。

## 仍需重点关注的安全点

1. `SUPABASE_SECRET_KEY` 只允许放在后端环境变量中。
说明：它具备绕过 RLS 的能力，泄露后风险高于普通 API Key。
建议：前端只放 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`，并确保部署平台不会把 secret key 暴露给浏览器。

2. AI 服务密钥现在保存在 Supabase 表中。
说明：前端展示时依然做了掩码，但数据库中仍是明文。
建议：限制后台管理权限、保护 Supabase 项目访问权限，并开启定期轮换。

3. 管理页现在依赖 `ADMIN_TOKEN`。
说明：这已经比裸开放安全很多，但仍建议把 `/admin` 放在 HTTPS 后，并只让内部人员掌握口令。
建议：生产环境至少使用强随机口令，并定期轮换。

4. 当前还没有服务端限流。
说明：恶意请求可能导致模型费用上涨或服务被刷。
建议：后续增加 IP/用户级限流和调用配额。

5. 对象存储目前采用 Supabase public bucket 直链访问。
说明：这样接入最简单，但对象 URL 可被持有链接的人访问。
建议：如果未来要放更敏感的文件，再改成私有 bucket + 签名 URL。

## Supabase 初始化

1. 在 Supabase 控制台创建项目，并拿到以下值：
`SUPABASE_URL`
`SUPABASE_SECRET_KEY`
`NEXT_PUBLIC_SUPABASE_URL`
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

2. 打开 SQL Editor，执行仓库里的 [supabase/schema.sql](/Users/yushenjian/Desktop/yusj-Project/聊天室/supabase/schema.sql)。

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

## 推荐部署方式

1. 复制环境文件：
`cp .env.production.example .env.production`

2. 填写至少这几个值：
`CORS_ORIGIN`
`SUPABASE_URL`
`SUPABASE_SECRET_KEY`
`NEXT_PUBLIC_SUPABASE_URL`
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
`ADMIN_TOKEN`
`OPENAI_API_KEY`（如果需要默认 OpenAI 配置）

3. 启动：
`./deploy.sh`

## 反向代理结构

1. `/` 转发到 Next.js 前端
2. `/api/admin/*` 转发到后端管理接口
3. `/socket.io/*` 转发到后端实时通信
4. `/healthz` 转发到后端健康检查

## 生产环境建议

1. 给 `nginx` 前面再加 HTTPS 终止层，例如云负载均衡、Caddy、Traefik 或 Nginx TLS。
2. 服务器安全组只开放 80/443，不要直接暴露后端 3001。
3. 使用 Supabase 自带备份/Point-in-Time Recovery 或定期导出关键表。
4. 监控 Supabase Storage、数据库行数和 AI 请求量，防止免费额度被打满。
