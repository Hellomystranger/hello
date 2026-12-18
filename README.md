# HelloStranger

Anonymous, real-time text chat with random matching.

## Technologya

- Next.js, React, TypeScript
- Supabase Realtime
- Supabase PostgreSQL
- Cloudflare Pages
- Tailwind CSS

## Local setup

```bash
npm install
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
npm run dev
```

Frontend: `http://localhost:3000`
Backend: `http://localhost:4000`

Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
Apply `supabase/migrations/20261218000000_hellostranger.sql` in the Supabase SQL editor.
Apply the later migrations in filename order:
- `20261218000100_cancel_chat_search.sql`
- `20261218000200_presence.sql`
- `20261218000300_active_user_count.sql`
- `20261218000400_chat_hardening.sql`
- `20261218000500_admin_hardening.sql`
Enable Anonymous Sign-In in Supabase Authentication.

## Production

```bash
npm run build
npm start -w backend
```

The backend is a standard Node.js service and does not depend on Cloudflare services. Deploy the Next.js frontend to Cloudflare Pages or another Next-compatible host. Configure `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SOCKET_URL` to the public backend URL.
