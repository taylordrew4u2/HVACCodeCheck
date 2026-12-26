# HVACCodeCheck

HVACCodeCheck helps homeowners identify display codes and compare written replacement quotes. The public catalog covers 240 entries across 10 brands. Of these, 217 cite a manufacturer's reference and 23 explain how to identify a model when the meaning is unconfirmed. The 230 planning examples cover 129 markets across 50 states and Washington, DC, with expanded metro coverage across California and Florida. They use broad ZIP prefixes and illustrative figures. The sitemap includes 484 public URLs and excludes private reports.

## Check a local build

Use Node 22.19 or a compatible newer version for the full build, including Wrangler. From a clean checkout, run these commands without production secrets.

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run build:cf
npx opennextjs-cloudflare populateCache remote
npx wrangler deploy --dry-run --minify
npm run start -- -H 127.0.0.1 -p 3000
```

Tests use synthetic fixtures and need no network or credentials. The public catalog can use the bundled JSON offline. The database health check requires a connection. For that check, use a private `.env.local` based on `.env.example` and supply only the public URL and public key. For production builds set `NEXT_PUBLIC_SITE_URL=https://hvaccodecheck.com`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Anyone can read build-time public variables. Keep private values out of them and keep `.env.local` and `.dev.vars` private.

In a second terminal, run `npm run verify -- http://127.0.0.1:3000`. It checks the public sitemap, canonical links, icons, social preview, 404 search, checklist controls and a simulated www redirect. Only the live check against `https://hvaccodecheck.com` verifies public routing.

## Publish on the existing free plans

Follow the live approval and clean checkout rules in [AGENTS.md](AGENTS.md). Verify Workers Free separately from the domain plan. Keep Supabase Free and the read-only OpenNext static asset cache. No R2 or Durable Objects are configured. Never enable billing, paid add-ons or trials to resolve a quota error.

Pushing to main does not publish. Pull requests run a dry build. The Cloudflare workflow deploys only on a manual dispatch from main with `deploy_live=true`. Keep `seed_catalog=false` for a routine release and use the existing feature flags. The workflow uses `CLOUDFLARE_API_TOKEN`. An authorized local deployment uses the named Wrangler profile `hvaccodecheck` and `CONFIRMED_WORKERS_FREE=1 npm run deploy:cf`. The deploy script validates configuration, builds, copies prerendered pages, removes private settings from the bundle, checks for leaked secrets, runs a dry run, deploys and verifies both hostnames. Never publish an unsealed bundle. The Fly.io deployment is disabled.

## Public catalog changes

Obtain separate approval before any live database write. Save both public tables before applying a catalog change. The approved manual deployment can set `seed_catalog=true` to publish `src/lib/seed-fallback.json` after build validation and before deployment. The local alternative, `npm run db:seed`, requires the Supabase URL, distinct public and service keys, and a subsequent rebuild and deploy. These upserts run in batches and can partially complete. Compare both public tables with the reviewed snapshot before retrying. Keep `supabase/seed.sql` in sync.

When `ENABLE_HVAC_BACKUP=true`, the twice-weekly [backup workflow](.github/workflows/supabase-keepalive.yml) uses `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `CRON_SECRET`. It saves only the public catalog for 30 days. Its health request also asks the service to remove temporary uploads older than 24 hours.

## Reports and payments

- The nine-item browser checklist works independently of the report and payment switches.
- Quote uploads stay off. Keep personal estimates out of unpaid Gemini. Review privacy and provider terms before considering uploads.
- Typed reports use `ENABLE_TYPED_REPORTS=true` and a server-side service key. Free summaries work independently of Stripe.
- Paid unlocks require separate authorization, `ENABLE_STRIPE_PAYMENTS=true`, the expected direct account and mode, and separate webhook and API pins. Follow the enrollment and test sequence in [AGENTS.md](AGENTS.md). Stripe charges transaction fees on live sales.
- The release probes check that unsigned webhook requests and invalid checkout requests are rejected correctly. Validate the paid unlock separately using Stripe test mode and an isolated database.
