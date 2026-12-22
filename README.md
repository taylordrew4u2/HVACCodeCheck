# HVACCodeCheck

## Local verification

Use Node 22.13 or a newer compatible Node release. Install the locked dependencies in the project directory. Copy .env.example to .env.local and fill it in. Keep .env.local and .dev.vars private. Set NEXT_PUBLIC_SITE_URL=https://hvaccodecheck.com, NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY before building for production. The catalog can fall back to bundled JSON, so check database health separately. Build-time public variables are included in the generated app.

```sh
npm ci
npx tsc --noEmit
npm test
npm run build
npm run build:cf
npx wrangler deploy --dry-run --minify
npm run start -- -H 127.0.0.1 -p 3000
```

`npm test` runs offline against synthetic fixtures. It needs no credentials, database or network.

In a second terminal run `npm run verify -- http://127.0.0.1:3000`. This checks the production sitemap origin and simulates the www request locally. Repeat against https://hvaccodecheck.com after publication. Only the live check verifies public routing.

## Free deployment safeguards

The deploy script uses the named Wrangler profile `hvaccodecheck`. Create it once on a new workstation with `npx wrangler auth create hvaccodecheck --scopes user:read account:read workers_scripts:write workers_routes:write zone:read`. Verify the target account and its Workers plan in the dashboard before running `CONFIRMED_WORKERS_FREE=1 npm run deploy:cf`. The command needs a clean git checkout. It type-checks, runs the tests, rebuilds, copies the prerendered pages into the Worker's assets, removes private settings from the Worker bundle, dry-runs, deploys and checks both live hostnames.

Confirm Workers Free separately from the zone plan. Use the existing Supabase Free project. Never enable trials, paid plans or billing to handle quota errors. Keep the OpenNext static asset cache read-only. Catalog pages are prerendered at build time, so redeploy after changing catalog rows. No R2 or Durable Objects are configured.

The Cloudflare workflow is a manual dry run. Pushes do not deploy. The backup workflow needs ENABLE_HVAC_BACKUP=true and the repository secrets SUPABASE_URL, SUPABASE_ANON_KEY and CRON_SECRET. It stores only the public tables for 30 days. Keep Actions spending disabled and check the remaining free allowance before enabling it. The Fly workflow is disabled.

The current release uses a nine-item browser checklist. Quote uploads, Stripe checkout, call tracking and report creation remain inactive. Only the Supabase public URL, public key and CRON_SECRET are passed to Wrangler by the release script. OpenNext copies every .env.local value into the Worker bundle at build time, so the script removes everything except the public settings before the upload and stops if a private value is still found. Do not run `wrangler deploy` by hand on a build the script has not sealed. The full upload feature needs a separate privacy and provider review before enabling it. Never send personal estimates to unpaid Gemini.
