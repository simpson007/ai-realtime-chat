# ai-realtime-chat

**简体中文** | [English](./README.en.md) | [在线演示](https://chat.justvibe.cloud/)

> A full-stack real-time multiplayer & AI chat room built with Next.js 14, Express, Socket.IO, OpenAI streaming, Supabase Auth/Storage, and Docker/Nginx production deployment.

一个“真人多人实时交流 + AI 流式助手”混合的全栈聊天室项目（Monorepo 架构）。支持公共大厅与多会话切换、游客零门槛体验到注册用户的转化漏斗、群聊内 `@AI` 流式回复与原地重试、Supabase 鉴权与对象存储，以及完整的 Cloudflare + Nginx + Docker 生产部署方案。

- 线上部署域名配置：`https://chat.justvibe.cloud`
- 详细部署手册：[DEPLOYMENT.md](./DEPLOYMENT.md)

---

## 系统架构

```mermaid
flowchart LR
  Client["Next.js 14 + React 18<br/>Zustand + Socket.IO Client"] -->|HTTPS / WSS| CF["Cloudflare DNS & TLS"]
  CF --> Nginx["Host Nginx<br/>Rate Limit & WS Upgrade"]
  Nginx -->|"/"| FE["chat-frontend :3000<br/>Next.js Standalone"]
  Nginx -->|"/api/* & /socket.io/*"| BE["chat-backend :3001<br/>Express + Socket.IO"]
  BE --> OpenAI["OpenAI-Compatible API<br/>Streaming Completions"]
  BE --> Supabase["Supabase<br/>Auth / Postgres / Storage"]
  Client -.->|Auth & Media| Supabase
```

---

## 核心工程特性

- **Monorepo 类型共享**：采用 `apps/frontend` + `apps/backend` + `packages/shared` 组织前后端与共享协议类型，保证 WebSocket 事件载荷与 HTTP 响应结构一致。
- **实时多房间与连接治理**：基于 `Socket.IO` 实现房间广播、在线状态同步、断线重连与切页恢复，修复浏览器后台切回导致的白屏与状态不同步问题。
- **AI 流式对话与配额控制**：
  - 后端接入 OpenAI 兼容流式接口，通过 Socket 实时增量推送给房间内所有成员并落库持久化；
  - 支持 AI 回复失败后的**原地重试**，不产生重复垃圾消息；
  - 内置访客与注册用户分级限流（日配额、分钟配额及单用户并发锁 `AI_CONCURRENT_LIMIT_PER_ACTOR`）。
- **游客体验漏斗与鉴权体系**：支持游客免登录进入公共大厅体验，平滑引导注册/登录；基于 Supabase Auth + Postgres RLS 管理用户资料、会话、消息与管理员控制面板。
- **生产级部署与安全防护**：提供前后端独立 Dockerfile、`docker-compose.yml` 与 `deploy/nginx.conf`，包含按路由分级限流（`/api/auth/register`、`/api/admin/*`、`/api/*`）和单 IP WebSocket 并发连接限制。

---

## 技术栈

| 层级 | 技术选型 |
| :--- | :--- |
| 前端 | Next.js 14、React 18、TypeScript、Zustand、Tailwind CSS、Socket.IO Client、Lucide |
| 后端 | Node.js 24、Express、TypeScript、Socket.IO、OpenAI SDK |
| 数据与认证 | Supabase（PostgreSQL + Auth + Storage），表结构见 [supabase/schema.sql](./supabase/schema.sql) |
| 运维与部署 | Docker、Docker Compose、Nginx（HTTP/2 + WebSocket + 限流）、Cloudflare |

---

## 目录结构

```text
.
├── apps/
│   ├── frontend/          # Next.js 14 前端应用
│   └── backend/           # Express + Socket.IO + OpenAI 流式服务
├── packages/
│   └── shared/            # 前后端共享 TypeScript 类型定义
├── supabase/
│   └── schema.sql         # 数据库表结构与 Storage 初始化脚本
├── docker/                # 前后端生产 Dockerfile
├── deploy/                # Nginx 反向代理与限流配置
├── blogs/                 # 5 篇完整架构演进与实现复盘文档
├── docker-compose.yml
├── deploy.sh              # 生产环境一键部署脚本
└── DEPLOYMENT.md          # 完整上线与排障手册
```

---

## 开发复盘系列文档（`blogs/`）

项目配套记录了从 0 到 1 上线过程中的 5 篇工程设计文档：

1. [从零开始：构建全栈 AI 聊天室 (一) - 架构设计、Monorepo 与可演进的技术选型](./blogs/01-setup.md)
2. [从零开始：构建全栈 AI 聊天室 (二) - Zustand、界面状态与多会话前端建模](./blogs/02-ui-state.md)
3. [从零开始：构建全栈 AI 聊天室 (三) - Socket.io、实时同步与登录态下的连接治理](./blogs/03-socket-realtime.md)
4. [从零开始：构建全栈 AI 聊天室 (四) - AI 流式输出、上下文组织与消息持久化](./blogs/04-ai-streaming.md)
5. [从零开始：构建全栈 AI 聊天室 (五) - Supabase 登录、权限、对象存储与多机部署](./blogs/05-supabase-auth-storage.md)

---

## 本地运行

### 1. 环境要求
- Node.js `>= 24`（见 `package.json` `engines`）
- 一个 Supabase 项目（用于 Auth / Postgres / Storage），先在 SQL Editor 中执行 [supabase/schema.sql](./supabase/schema.sql)

### 2. 配置环境变量

```bash
# 后端环境变量
cp apps/backend/.env.example apps/backend/.env

# 前端环境变量
cp apps/frontend/.env.local.example apps/frontend/.env.local
```

按模板填入 `SUPABASE_URL`、`SUPABASE_SECRET_KEY`、`NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`、`ADMIN_TOKEN` 以及 `OPENAI_API_KEY`。

### 3. 安装依赖并启动

```bash
npm install
npm run dev
```

启动后默认访问：
- 前端：`http://localhost:3000`
- 后端：`http://localhost:3001`（健康检查：`/healthz`）

---

## 生产部署

使用 Docker Compose + 宿主机 Nginx 一键部署：

```bash
cp .env.production.example .env.production
# 编辑 .env.production 填入生产密钥与域名（默认 chat.justvibe.cloud）
./deploy.sh
```

完整的 Cloudflare SSL/TLS、Nginx 限流与排障步骤请查看 [DEPLOYMENT.md](./DEPLOYMENT.md)。
