# ai-realtime-chat

[简体中文](./README.md) | **English** | [Live Demo](https://chat.justvibe.cloud/)

A full-stack real-time multiplayer and AI-assisted chat room organized as a TypeScript monorepo. It combines public lobby and multi-conversation rooms, a zero-friction guest-to-user onboarding funnel, `@AI` streaming replies with in-place retry, Supabase Auth/Storage, and a production-ready Cloudflare + Nginx + Docker deployment stack.

- Production domain config: `https://chat.justvibe.cloud`
- Deployment runbook: [DEPLOYMENT.md](./DEPLOYMENT.md)

---

## Architecture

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

## Key Engineering Highlights

- **Shared Monorepo Contracts**: Structured with `apps/frontend`, `apps/backend`, and `packages/shared` so WebSocket event payloads and HTTP schemas stay strictly aligned.
- **Realtime Rooms & Connection Governance**: Built on `Socket.IO` with room broadcasting, presence sync, reconnect recovery, and tab-visibility safeguards that prevent blank screens after background switching.
- **AI Streaming & Quota Protection**:
  - Streams OpenAI-compatible completions over Socket.IO to all room participants and persists messages cleanly;
  - Supports **in-place retry** on failed AI responses without creating duplicate orphan bubbles;
  - Enforces tiered rate limits for guests vs. registered users (daily quota, per-minute limit, and per-actor concurrency lock via `AI_CONCURRENT_LIMIT_PER_ACTOR`).
- **Guest Funnel & Auth**: Allows instant guest entry into the public lobby before prompting registration, backed by Supabase Auth, PostgreSQL RLS, and an admin control panel.
- **Production Hardening**: Separate frontend/backend Dockerfiles, `docker-compose.yml`, and `deploy/nginx.conf` with route-level rate limiting (`/api/auth/register`, `/api/admin/*`, `/api/*`) and per-IP WebSocket connection caps.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| Frontend | Next.js 14, React 18, TypeScript, Zustand, Tailwind CSS, Socket.IO Client, Lucide |
| Backend | Node.js 24, Express, TypeScript, Socket.IO, OpenAI SDK |
| Data & Auth | Supabase (PostgreSQL + Auth + Storage), schema in [supabase/schema.sql](./supabase/schema.sql) |
| Ops & Deploy | Docker, Docker Compose, Nginx (HTTP/2 + WebSocket + Rate Limiting), Cloudflare |

---

## Directory Layout

```text
.
├── apps/
│   ├── frontend/          # Next.js 14 web app
│   └── backend/           # Express + Socket.IO + OpenAI streaming server
├── packages/
│   └── shared/            # Shared TypeScript protocol & domain types
├── supabase/
│   └── schema.sql         # Database tables, RLS policies, and Storage setup
├── docker/                # Production Dockerfiles for frontend & backend
├── deploy/                # Nginx reverse proxy & rate-limit configs
├── blogs/                 # 5-part architecture & implementation write-ups (Chinese)
├── docker-compose.yml
├── deploy.sh              # One-command production deploy script
└── DEPLOYMENT.md          # Operations & troubleshooting guide
```

---

## Local Development

### 1. Prerequisites
- Node.js `>= 24`
- A Supabase project initialized with [supabase/schema.sql](./supabase/schema.sql)

### 2. Configure Environment Variables

```bash
cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.local.example apps/frontend/.env.local
```

Fill in `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `ADMIN_TOKEN`, and `OPENAI_API_KEY`.

### 3. Install & Start

```bash
npm install
npm run dev
```

- Frontend: `http://localhost:3000`
- Backend: `http://localhost:3001` (health check: `/healthz`)

---

## Production Deployment

```bash
cp .env.production.example .env.production
# Fill in production secrets and domain (default: chat.justvibe.cloud)
./deploy.sh
```

See [DEPLOYMENT.md](./DEPLOYMENT.md) for Cloudflare SSL/TLS `Full (strict)` setup, Nginx rate-limit rules, and verification checks.
