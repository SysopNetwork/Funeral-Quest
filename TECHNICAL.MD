# Technical Overview

> **Status:** v1.0.0 released. The detail is in [`DOCS/ARCHITECTURE.MD`](DOCS/ARCHITECTURE.MD).

## Components

| Component | Location | Technology |
|---|---|---|
| Game server and engine | `SRC/server/` | Node.js LTS, TypeScript, Fastify 5 |
| Shared protocol | `SRC/shared/` | TypeScript types and schemas (`Scene`, `Action`, `RichText`) |
| Game client | `SRC/client/` | Vanilla TypeScript, HTML5, CSS; Vite build |
| Admin client | `SRC/admin/` | Vanilla TypeScript; Vite build |
| Database | `SRC/database/` | MariaDB 10.11+, Kysely migrations and seeds |
| Assets | `SRC/assets/` | Converted from the original SWFs by `TOOLS/assets/` |

## System dependencies

- Node.js (current LTS) and npm.
- MariaDB 10.11 or newer.
- For production: a Linux server with a reverse proxy for HTTPS (for example nginx) and PM2 to keep the process running.
- Build-time only: JPEXS FFDec (Java) and `sharp` for converting the original Flash art (`npm run assets:convert`).

## Key design points

- **A server-driven scene protocol.** The client renders `Scene` JSON, and every rule stays on the server.
- **One process.** Actions are serialized per player; two-player actions run in DB transactions; MariaDB is the source of truth.
- **HTTPS POST for actions, and a WebSocket for chat and push**, with a polling fallback.
- **The original scripts are ported to TypeScript coroutines**.
