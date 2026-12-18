# Deployment

## PostgreSQL

Set `DATABASE_URL`, generate the Prisma client, and apply migrations:

```bash
npm run db:generate
npm run db:migrate
```

PostgreSQL is required for production moderation persistence. The local development server can run without it.

## Local development

```bash
npm install
npm run db:generate
npm run dev
```

Copy `backend/.env.example` and `frontend/.env.example` first.

## Cloudflare Pages

Build from `frontend/`, configure `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SOCKET_URL`, and run the Node.js backend on a VPS or compatible Node host. Configure the backend CORS origin and allow WebSocket upgrades.

## VPS migration

Run PostgreSQL on the server or a managed provider, install dependencies, build the project, set environment variables, and start the backend with `npm start -w backend`. Put Next.js behind a Node process or export it only if SSR rewrites are configured. Use a reverse proxy such as Caddy or Nginx for TLS and WebSocket forwarding.
