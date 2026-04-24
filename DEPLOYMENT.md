# Docker 部署与安全说明

## 已补上的高风险项

1. `admin` 接口现在支持 `ADMIN_TOKEN` 鉴权。
2. 后端 `CORS`、`trust proxy`、`JSON_LIMIT`、Socket 缓冲大小都改成了可配置。
3. 前端不再写死 `localhost:3001`，支持反向代理后的同源部署。
4. Docker 部署默认通过 `nginx -> frontend/backend` 的方式收口，只暴露一个公网端口。
5. 数据库路径支持 `DB_PATH`，可用 Docker volume 持久化。

## 仍需重点关注的安全点

1. 当前聊天室仍然是匿名用户模式。
说明：任何能访问站点的人都可以发消息、改昵称、上传文件并触发 AI。
建议：如果要对公网开放，下一步加登录、限流、验证码或邀请码。

2. AI 服务密钥仍存储在 SQLite 中。
说明：虽然前端展示时做了掩码，但数据库本身是明文存储。
建议：保护服务器、Docker volume 与备份；更高要求场景可迁移到专门的密钥管理方案。

3. 管理页现在依赖 `ADMIN_TOKEN`。
说明：这已经比裸开放安全很多，但仍建议把 `/admin` 放在 HTTPS 后，并只让内部人员掌握口令。
建议：生产环境至少使用强随机口令，并定期轮换。

4. 当前还没有服务端限流。
说明：恶意请求可能导致模型费用上涨或服务被刷。
建议：后续增加 IP/用户级限流和调用配额。

5. 上传内容目前主要靠前端和 Socket 大小限制控制。
说明：已经比之前收紧了，但如果未来支持更大附件，建议改为对象存储，不要继续走 SQLite/Data URL。

## 推荐部署方式

1. 复制环境文件：
`cp .env.production.example .env.production`

2. 填写至少这几个值：
`CORS_ORIGIN`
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
3. 定期备份 Docker volume 中的 `chat.db`。
4. 监控磁盘占用，因为附件和聊天记录都在数据库里。

