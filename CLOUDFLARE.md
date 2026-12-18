# Cloudflare Workers + Supabase

## Supabase setup

1. Create a Supabase project.
2. Enable Anonymous Sign-In in Authentication settings.
3. Apply `supabase/migrations/20261218000000_hellostranger.sql`.
4. In Supabase Realtime settings, keep Broadcast enabled. Private messages are only delivered through transient Broadcast events and are not stored.

Set the frontend build environment variables:

- `NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key`

## Deploy to Workers

The frontend is exported to static files and uploaded with the existing Worker.

```bash
npm install
npm run build -w frontend
npx wrangler deploy --config workers/wrangler.toml --assets frontend/out
```

## Connect GitHub to Cloudflare

In Cloudflare Dashboard:

1. Open **Workers & Pages**.
2. Select **Create application** → **Workers** → **Connect to Git**.
3. Select the GitHub repository containing this project.
4. Set the project root to `/`.
5. Set the build command to:

   ```bash
   npm run build -w frontend
   ```

6. Set the deploy command to:

   ```bash
   npx wrangler deploy --config workers/wrangler.toml --assets frontend/out
   ```

7. Add these build variables:

   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`

8. Deploy. Cloudflare will rebuild and deploy after each push to the selected branch.

For a one-command local deployment, run:

```bash
npm run deploy:cloudflare
```

Current deployment:

- `https://hellostranger-api.gianmolla456.workers.dev`

## Custom domain

Attach `hellostranger.chat` to the Worker in Cloudflare Dashboard, or add a custom domain route. Supabase remains hosted on your Supabase project domain.
