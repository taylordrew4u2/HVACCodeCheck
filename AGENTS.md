# AGENTS.md — AI Execution Specification for `hvaccodecheck.com`

> **ROLE & MANDATE FOR EXECUTING AI AGENT**
> You are deploying and verifying `https://hvaccodecheck.com`, a zero-contact programmatic SEO HVAC fault-code lookup site with a private quote checklist.
>
> **NON-NEGOTIABLE FINANCIAL CONSTRAINT ("FREE ONLY — ZERO FREE TRIALS"):**
> The human owner has purchased `hvaccodecheck.com`. Every other service, database, AI API, CI/CD runner, hosting target, and call/payment integration **MUST run on a permanent `$0/month` free tier with NO expiring trial clock.**
> - **NEVER** activate a 7-day, 14-day, 30-day, or 90-day free trial (e.g., Google Cloud $300 90-day trial, CallRail/Ringba 14-day trial, Railway $5 trial credit, or Fly.io unverified 7-day $1 trial).
> - **NEVER** provision expiring free resources (e.g., Render Free Postgres, which self-destructs after 30 days).
> - **NEVER** deploy commercial/monetized code to non-commercial tiers (e.g., Vercel Hobby prohibits commercial monetization).
> - **NEVER** attach paid add-ons (no Fly Managed Postgres [$4/mo], no Fly Dedicated IPv4 [$2/mo], no Fly Volumes, no Cloudflare Workers Paid [$5/mo], no Supabase Pro [$25/mo]).
> - **NEVER** enable billing, a paid plan or a trial to work around a quota error.

> **RELEASE & MONETIZATION SCOPE:** The public catalog (`/codes`, `/costs`, fault codes, city cost pages, legal pages, sitemap) and the nine-item browser quote checklist ship on by default. **Quote uploads (`ENABLE_QUOTE_UPLOADS`) remain OFF.** The three `$0/month` Phase 2 monetization pillars — **Typed Quote Scope Reports (`ENABLE_TYPED_REPORTS`)**, **Stripe Paid Report Unlocks (`ENABLE_STRIPE_PAYMENTS`)**, and **Marketcall Pay-Per-Call (`ENABLE_MARKETCALL`)** — are independently gated, fail closed when unset, and activate only when explicitly enabled by the owner (see Section 3 and Phase 5).

---

## 0. Safety Gates for Every AI Agent

1. **Ask before every live step.** Get the owner's explicit go-ahead, in the current session, before each of: applying SQL to a real database, setting GitHub secrets or variables, deploying, binding domains, registering webhooks, or changing any provider setting. Approval of one step does not carry over to the next.
2. **Never deploy an uncommitted tree.** `git status --porcelain` must be empty before Phase 4, unless the owner approves the exact uncommitted changes. Another agent may be mid-edit.
3. **Check for other agents first.** Before editing, run `git status` and look at recent file modification times. Do not edit files another agent is actively changing.
4. **Credentials never leave their place.** Never print, paste, upload, zip, email or copy `.env.local`, `.dev.vars`, API keys, tokens or credential documents into chat, logs, GitHub, Google Drive or any link-shared folder. If you find credentials in a shared location, stop and tell the owner to restrict access and rotate them.
5. **Use the repository, not old copies.** The GitHub repository (`origin/main`) is the source of truth. Files in the Google Drive "HVACCodeCheck.com — Launch Kit" (`01_…zip`, `02_…sql`, `03_…sql`, `10_…zip`) predate the checkout ledger and must not be applied or deployed.

---

## 1. Approved Permanent-Free Architecture & Service Matrix

| Layer | Approved Service | Permanent Free Allowance | Mandatory AI Guardrail |
| :--- | :--- | :--- | :--- |
| **Domain & DNS** | **Cloudflare Registrar & DNS** | User-owned `hvaccodecheck.com` + Free DNS, Universal SSL & DDoS | Keep DNS on Free plan ($0/mo). Never enable paid Cloudflare Pro/Argo/Load Balancing. |
| **Hosting (Path A — Default Recommended)** | **Cloudflare Workers Free (`@opennextjs/cloudflare`)** | **$0/mo**, no card required for Workers, unlimited static asset requests, **100,000 dynamic requests/day** (hard cap — fails instead of billing overages) | Do NOT use R2 or Durable Objects. `open-next.config.ts` uses the read-only `staticAssetsIncrementalCache`, so catalog pages are prerendered at build time: redeploy after changing catalog rows. Deploy only with `CONFIRMED_WORKERS_FREE=1 npm run deploy:cf` after verifying the account's Workers plan in the dashboard. |
| **Hosting (Path B — Container Alternative)** | **Fly.io Free Plan** | **$5/mo permanent org usage credit** (requires card-verified personal org; unverified orgs only get a 7-day $1 trial — abort if unverified!) | `$5/mo` credit is shared across ALL apps in the user's Fly org and has **no hard spend cap**. Keep `min_machines_running = 0`, `auto_stop_machines = "stop"`, 1 `shared-cpu-1x` 512MB Machine, `--shared` IPv4 only, 0 Volumes, 0 Fly Postgres. The Fly GitHub workflow is disabled. |
| **Database & Storage** | **Supabase Free Plan** | **$0/mo** (no trial), 500 MB Postgres, 1 GB Storage, 5 GB egress + 5 GB cached egress, max 2 active free projects | Verify active free project count <= 2. Use the existing free project. The keepalive/backup workflow runs only when the repository variable `ENABLE_HVAC_BACKUP` is `true`; it stores public tables only, for 30 days. |
| **Multimodal AI** | **Google AI Studio (`gemini-2.5-flash`)** | **$0/mo Free Usage Tier** | **Inactive (`ENABLE_QUOTE_UPLOADS` off).** Never send personal estimates to unpaid Gemini. Enabling uploads needs a separate privacy and provider review. If ever enabled, create the key ONLY at `https://aistudio.google.com/apikey` on a project with **NO Google Cloud Billing account linked**. |
| **CI/CD & Backups** | **GitHub Free + GitHub Actions** | **$0/mo**, unlimited public-repo Actions minutes (2,000/month on private repos) | `cloudflare-deploy.yml` runs a **dry-run build & test check** on PRs to `main` and deploys live **only** on manual `workflow_dispatch` (`deploy_live=true` on `main`). Pushes never auto-deploy. Keep Actions spending disabled. |
| **Checkout** | **Stripe Standard** | **$0/mo** (no monthly fee; 2.9% + $0.30 deducted only when a report sells) | Gated behind `ENABLE_STRIPE_PAYMENTS=true` + cryptographic HMAC pins (`STRIPE_WEBHOOK_PIN`, `STRIPE_API_PIN`). Hosted Checkout + `/api/webhooks/stripe`. Enabling follows Phase 5 and `tests/checkout.md` exactly. No paid Radar/Billing. |
| **Pay-Per-Call** | **Marketcall Publisher (or Service Direct Easy Earn)** | **$0/mo** (built-in `mc-calltracking.js` DNI script for affiliates) | Gated behind `ENABLE_MARKETCALL=true`. Never sign up for Ringba, TrackDrive, or CallRail trials. |

---

## 2. Automated Hosting Decision Tree (Execute Before Deploying)

Choose **Path A** by default unless the human explicitly requests Fly.io:

1. **Choose Path A (`Cloudflare Workers Free`)** if:
   - You want a **strict $0.00/month ceiling** where traffic spikes hit a hard 100,000 req/day cap rather than charging a card, OR
   - The user already runs other apps on Fly.io that consume part of their `$5/month` Fly organization credit, OR
   - `hvaccodecheck.com` is already in the user's Cloudflare account (custom domains bind from `wrangler.jsonc` `routes` with no external IP records).
2. **Choose Path B (`Fly.io Free Plan`)** ONLY if:
   - The user explicitly asks for Fly.io container hosting AND `fly apps list` confirms fewer than 3 total Machines across the personal org with estimated monthly run time well below `$3.50/mo`, AND the account is NOT on an unverified 7-day `$1` trial.

---

## 3. Required Inputs Checklist

Check whether `.env.local` already exists (do not print its contents). If a required value is missing, ask the owner once.

### Base catalog settings (always required)
1. **`NEXT_PUBLIC_SITE_URL`** — exactly `https://hvaccodecheck.com` (the deploy script refuses anything else).
2. **`NEXT_PUBLIC_SUPABASE_URL`** — Supabase Dashboard -> Project Settings -> API (Free project).
3. **`NEXT_PUBLIC_SUPABASE_ANON_KEY`** — Supabase Dashboard -> Project Settings -> API (`anon` `public` key).
4. **`CRON_SECRET`** — generate locally; do not ask the owner (the deploy script refuses a placeholder or anything shorter than 32 characters):
   ```bash
   CRON_SECRET="$(openssl rand -hex 32)"
   ```
5. **Cloudflare auth** — `CLOUDFLARE_API_TOKEN` (for GitHub Actions `deploy_live`) or the named Wrangler profile `hvaccodecheck` on a workstation:
   ```bash
   npx wrangler auth create hvaccodecheck --scopes user:read account:read workers_scripts:write workers_routes:write zone:read
   ```

By default (while `ENABLE_TYPED_REPORTS`, `ENABLE_STRIPE_PAYMENTS`, `ENABLE_MARKETCALL`, and `STRIPE_*` are empty), `scripts/deploy_cloudflare_free.sh` sends **only** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `CRON_SECRET` to Cloudflare.

OpenNext copies every `.env.local` value into the Worker bundle at build time. The deploy script therefore runs `node scripts/release_env.mjs seal` after `npm run build:cf`. It keeps only the public allow-list in the bundle (`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_FALLBACK_PHONE`, `NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY`, plus `ENABLE_TYPED_REPORTS` only when `"true"`, plus `NEXT_PUBLIC_MC_SITE_ID` and `NEXT_PUBLIC_MC_CAMPAIGN_ID` only when `ENABLE_MARKETCALL="true"`) and stops the deploy if any private secret or HMAC pin (`SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_PIN`, `STRIPE_SECRET_KEY`, `STRIPE_API_PIN`, `CALL_POSTBACK_SECRET`, `GEMINI_API_KEY`) is found anywhere in `.open-next`. **Never run `wrangler deploy` by hand on a build the script has not sealed.**

### Phase 2 Monetization Settings (Owner-Approved Gates)

| Pillar & Switch | Required Settings | Guardrail Enforced by `scripts/release_env.mjs` |
| :--- | :--- | :--- |
| **1. Typed Quote Scope Reports** (`ENABLE_TYPED_REPORTS=true`) | `SUPABASE_SERVICE_ROLE_KEY` | Requires all 10 checkout/RPC schema definitions (`lookup_private_audit`, `hvac_payments`). `SUPABASE_SERVICE_ROLE_KEY` is sent only as a Worker runtime secret and scanned out of `.open-next`. |
| **2A. Stripe Webhook & Delayed Settlement** (`ENABLE_STRIPE_PAYMENTS` empty or `false` while `STRIPE_*` configured) | `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_EXPECTED_ACCOUNT_ID` (`acct_…`), `STRIPE_EXPECTED_MODE` (`test` or `live`), `STRIPE_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_PIN` | Pre-validates `STRIPE_WEBHOOK_PIN` via constant-time HMAC-SHA256 (`npm run stripe:pins`) before building. Keeps `/api/webhooks/stripe` active while new sales stay paused. |
| **2B. Stripe Paid Report Unlocks** (`ENABLE_STRIPE_PAYMENTS=true`) | All 2A settings + `STRIPE_SECRET_KEY`, `STRIPE_API_PIN` (and optional `STRIPE_AUDIT_PRICE_CENTS`, default `1500`) | Pre-validates `sk_test_`/`rk_test_` vs `sk_live_`/`rk_live_` mode match and `STRIPE_API_PIN` HMAC-SHA256 before building. All Stripe settings stay runtime-only secrets. |
| **3. Marketcall Pay-Per-Call** (`ENABLE_MARKETCALL=true`) | `SUPABASE_SERVICE_ROLE_KEY`, `CALL_POSTBACK_SECRET` (>= 32 chars), numeric `NEXT_PUBLIC_MC_SITE_ID` & `NEXT_PUBLIC_MC_CAMPAIGN_ID`, real `NEXT_PUBLIC_FALLBACK_PHONE` (and optional `NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY`) | Refuses `NEXT_PUBLIC_MC_*` unless `ENABLE_MARKETCALL=true`. Refuses the `8005550199` placeholder phone so `PayPerCallBanner` cannot deploy hidden. |

If any of the four Stripe webhook settings is missing or mismatched, `/api/webhooks/stripe` returns `503` to every delivery by design. Keep the webhook settings installed while any session could still settle, even after new sales are switched off.

---

## 4. Execution Phases

Execute each phase in order. **Do not skip verification gates.** Phases 1, 3, 4 and 5 change real systems: get the owner's go-ahead for each one (Section 0).

### Phase 0: Workspace & Toolchain Pre-Flight
```bash
node -v   # Node 22.13 or a newer compatible release
npm -v
git --version
gh auth status
git status --porcelain   # must be empty before Phase 4
```
- Work in a clone of the GitHub repository, not the Drive zips.
- Install the locked dependencies:
```bash
npm ci
```

### Phase 1: Supabase Free Database
1. Verify the owner has at most 2 active Free Supabase projects.
2. Apply SQL from **this repository only**, with `psql -v ON_ERROR_STOP=1`:
   - **Fresh, empty database:** `supabase/schema.sql` (which includes all 10 checkout/RPC migrations at the end), then `supabase/seed.sql`.
   - **Existing pre-migration database:** do **not** re-run `schema.sql`. Apply only the missing files in `supabase/migrations/`, in filename order, one file per transaction, after rehearsing them on a disposable PostgreSQL copy with Supabase roles and a restore point. Follow the checklist in `tests/checkout.md` and stop on any conflict.
   - Application code that calls the new database functions (for example `lookup_private_audit` or `hvac_checkout_step`) must not be deployed before those definitions exist and PostgREST has reloaded its schema cache (`NOTIFY pgrst, 'reload schema';`).
3. **Verification Gate 1 (60 fault codes and 20 city benchmarks):**
```bash
curl -sS "${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/fault_codes?select=id" \
  -H "apikey: ${NEXT_PUBLIC_SUPABASE_ANON_KEY}" | jq 'length'
# Expected output: 60

curl -sS "${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/city_cost_benchmarks?select=id" \
  -H "apikey: ${NEXT_PUBLIC_SUPABASE_ANON_KEY}" | jq 'length'
# Expected output: 20
```

### Phase 2: `.env.local` & Local Build Gate
1. Write `.env.local` (and `.dev.vars` for local Wrangler testing) with the Section 3 values. Never commit or upload these files.
2. Run every gate; all must exit `0`:
```bash
npx tsc --noEmit
npm test   # offline, synthetic fixtures only
npm run build
npm run build:cf
npx wrangler deploy --dry-run --minify
```
3. Local smoke test (two terminals):
```bash
npm run start -- -H 127.0.0.1 -p 3000
npm run verify -- http://127.0.0.1:3000
```
- **Verification Gate 2:** every command passes and every local check prints `[PASS]` before any cloud deployment.

### Phase 3: GitHub Repository, Backup Workflow & Cloud Deploy Secrets
- The repository already exists (`origin`). **Do not run `gh repo create`.**
- The twice-weekly catalog backup workflow (`supabase-keepalive-backup.yml`) uses ONLY public catalog read keys plus `CRON_SECRET`:
```bash
gh secret set SUPABASE_URL --body "$NEXT_PUBLIC_SUPABASE_URL"
gh secret set SUPABASE_ANON_KEY --body "$NEXT_PUBLIC_SUPABASE_ANON_KEY"
gh secret set CRON_SECRET --body "$CRON_SECRET"
gh variable set ENABLE_HVAC_BACKUP --body true
```
- With the owner's explicit approval, `cloudflare-deploy.yml` (`workflow_dispatch` with `deploy_live=true` on `main`) accepts `CLOUDFLARE_API_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_PIN`, `STRIPE_SECRET_KEY`, `STRIPE_API_PIN`, and `CALL_POSTBACK_SECRET` from GitHub Repository Secrets, plus non-secret flags and IDs (`ENABLE_TYPED_REPORTS`, `ENABLE_STRIPE_PAYMENTS`, `ENABLE_MARKETCALL`, `STRIPE_EXPECTED_ACCOUNT_ID`, `STRIPE_EXPECTED_MODE`, `STRIPE_AUDIT_PRICE_CENTS`, `NEXT_PUBLIC_MC_SITE_ID`, `NEXT_PUBLIC_MC_CAMPAIGN_ID`, `NEXT_PUBLIC_FALLBACK_PHONE`, `NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY`) from GitHub Repository Variables (or Secrets). The backup workflow never receives `SUPABASE_SERVICE_ROLE_KEY` or Stripe/Marketcall secrets.

### Phase 4A: Deploy via Path A — Cloudflare Workers Free (Recommended)
1. Confirm in the Cloudflare dashboard that the target account is on **Workers Free** (separately from the zone plan).
2. Confirm `git status --porcelain` is empty and the Phase 1 database matches this commit.
3. With the owner's go-ahead, either dispatch `Cloudflare Workers build verification` on `main` with `deploy_live=true` in GitHub Actions, or run locally:
```bash
CONFIRMED_WORKERS_FREE=1 npm run deploy:cf
```
**What `scripts/deploy_cloudflare_free.sh` does:**
1. Refuses to run unless `CONFIRMED_WORKERS_FREE=1`.
2. Refuses an uncommitted tree, or a copy that is not a git checkout. `ALLOW_UNCOMMITTED_DEPLOY=1` overrides this only for changes the owner has approved exactly (Section 0, rule 2).
3. Validates `.env.local` via `scripts/release_env.mjs prepare` (including HMAC pins, Stripe mode match, and Marketcall phone/ID checks when enabled) and writes only the approved runtime secrets to a private temp file deleted on exit.
4. Runs `tsc --noEmit`, `npm test`, `npm run build` and `npm run build:cf`.
5. Copies the prerendered pages into the Worker's assets with `opennextjs-cloudflare populateCache remote`.
6. Seals the bundle with `scripts/release_env.mjs seal` (Section 3): private settings are removed from `next-env.mjs` and the deploy stops if any secret or pin appears anywhere in `.open-next`.
7. Runs `wrangler deploy --dry-run`, then `wrangler deploy` with only the approved runtime secrets.
8. Binds `hvaccodecheck.com` and `www.hvaccodecheck.com` as Custom Domains from `wrangler.jsonc` (Universal SSL).
9. Runs `scripts/verify_deployment.sh https://hvaccodecheck.com` (11 core checks + live Phase 2 checks for every enabled monetization pillar).

Pushing to GitHub does not deploy.

### Phase 4B: Deploy via Path B — Fly.io Free Plan (Only If Explicitly Selected)
```bash
CONFIRMED_FLY_FREE=1 ./scripts/deploy_fly_free.sh hvaccodecheck hvaccodecheck
```
**Guardrails enforced by `scripts/deploy_fly_free.sh`:**
1. Refuses to run unless `CONFIRMED_FLY_FREE=1`. Set it only after confirming the Section 2 conditions: a card-verified org, no trial, and unused monthly credit. Also refuses an uncommitted tree.
2. Confirms `fly.toml` enforces `min_machines_running = 0`, `auto_stop_machines = "stop"`, `memory = "512mb"`, and zero `[mounts]` volumes, before it creates anything on Fly.
3. Lists existing apps in the personal Fly org (`fly apps list`), because every app shares the `$5/mo` allowance.
4. Allocates ONLY `--shared` IPv4 (`$0`) and Anycast IPv6 (`$0`) — **never** dedicated IPv4 (`$2/mo`).
5. Imports only the validated runtime settings as Fly secrets, never the whole `.env.local`, and passes `NEXT_PUBLIC_*` settings as build args.
6. Targets the app with `-a` and does not rewrite `fly.toml`.
7. Builds remotely (`DOCKER_BUILD=1` enabling `output: "standalone"`) and issues free Let's Encrypt certs for both hostnames.

### Phase 5: Monetization & Search Console Rollout Order
1. **Google Search Console ($0/mo):** domain property `hvaccodecheck.com` verified via Cloudflare DNS with `https://hvaccodecheck.com/sitemap.xml` submitted.
2. **Typed Quote Scope Reports (No-AI, No-Upload — `ENABLE_TYPED_REPORTS=true`):**
   1. Confirm `public.lookup_private_audit` and `hvac_payments` exist on Supabase Free and run `NOTIFY pgrst, 'reload schema';`.
   2. Set `SUPABASE_SERVICE_ROLE_KEY` and `ENABLE_TYPED_REPORTS=true`, then deploy. Free report summaries (`/quote-check/audit` -> `/quote-check/report/<token>`) work immediately even while Stripe remains off.
3. **Stripe Paid Report Unlocks (`ENABLE_STRIPE_PAYMENTS=true`):**
   1. Verify the intended direct Stripe account ID (`acct_…`) and mode (`test` or `live`) independently.
   2. In Stripe -> Workbench -> Webhooks, create a **snapshot** event destination for **Your account** at `https://hvaccodecheck.com/api/webhooks/stripe` subscribed to **all three** events:
      - `checkout.session.completed`
      - `checkout.session.async_payment_succeeded`
      - `checkout.session.async_payment_failed`

      Subscribing to `checkout.session.completed` alone leaves delayed (bank) payments permanently locked.
   3. Enroll `STRIPE_WEBHOOK_PIN` and `STRIPE_API_PIN` locally with `npm run stripe:pins` (never in shared/cloud shells).
   4. Deploy first with `ENABLE_STRIPE_PAYMENTS=false` (webhook active, sales paused) and confirm Stripe delivers a signed test event (`200`) and unsigned POSTs return `400` (`[PASS] stripeWebhook`).
   5. Switch `ENABLE_STRIPE_PAYMENTS=true` and redeploy (`[PASS] stripeCheckout`).
4. **Marketcall Pay-Per-Call (`ENABLE_MARKETCALL=true`):**
   1. Join a US Residential HVAC inbound call offer on Marketcall ($0/mo affiliate publisher account; never sign up for Ringba, TrackDrive, or CallRail trials).
   2. Add `hvaccodecheck.com` under *Call Tracking -> Sites* (DOM selector `a.hvac-dni-phone`) and note the numeric `NEXT_PUBLIC_MC_SITE_ID`, numeric `NEXT_PUBLIC_MC_CAMPAIGN_ID`, and assigned tracking/fallback phone number (`NEXT_PUBLIC_FALLBACK_PHONE` & `NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY`).
   3. Generate `CALL_POSTBACK_SECRET="$(openssl rand -hex 32)"` and configure the Marketcall server postback URL:
      `https://hvaccodecheck.com/api/webhooks/call-postback?token=<CALL_POSTBACK_SECRET>&subid={subid}&payout={payout}&status={status}`
   4. Set `ENABLE_MARKETCALL=true` with those values and redeploy (`[PASS] marketcall`).

### Phase 6: Post-Deploy Verification Suite
```bash
npm run verify -- https://hvaccodecheck.com
```
Do **not** report completion until all 11 core checks (plus active Phase 2 checks `typedReports`, `stripeWebhook`, `stripeCheckout`, `marketcall`) print `[PASS]`.

---

## 5. Troubleshooting & Edge-Case Recovery

- **Supabase Free 7-day pause warning:** confirm the repository variable `ENABLE_HVAC_BACKUP` is `true` and the `Supabase health and public catalog backup` workflow is enabled.
- **Stripe webhook returns 503 on every delivery:** one of `STRIPE_EXPECTED_ACCOUNT_ID`, `STRIPE_EXPECTED_MODE`, `STRIPE_WEBHOOK_SECRET` or `STRIPE_WEBHOOK_PIN` is missing or does not match. Run `npm run stripe:pins` locally to verify pins, redeploy, then resend undelivered events (Dashboard: up to 15 days; Stripe CLI: up to 30 days).
- **Marketcall banner does not appear on fault or city pages:** verify `ENABLE_MARKETCALL=true` and `NEXT_PUBLIC_FALLBACK_PHONE` is a real phone number (not `+18005550199`), then redeploy so static pages re-prerender with the updated public env.
- **Cloudflare Workers `1102` CPU limit (10 ms CPU on Workers Free):** network wait time does not count; only active JS parsing/crypto does. Avoid heavy synchronous PDF-rendering or image-resizing libraries in Worker routes.
- **Deploy script stops with "Release check failed":** the message names a setting or a file, never a value. Fix `.env.local` or GitHub Secrets/Variables. If it says "Private settings found in the bundle", do not deploy: a private value was compiled into the build output.
