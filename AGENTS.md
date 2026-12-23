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

> **CURRENT RELEASE SCOPE:** The public catalog (`/codes`, `/costs`, fault codes, city cost pages, legal pages, sitemap) and the nine-item browser quote checklist. **Quote uploads, Stripe checkout, call tracking and report creation stay OFF by default.** Turning any of them on is a separate change that needs the owner's explicit approval and its own review (see Phase 5).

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
| **Multimodal AI** | **Google AI Studio (`gemini-2.5-flash`)** | **$0/mo Free Usage Tier** | **Inactive in this release** (`ENABLE_QUOTE_UPLOADS` off). Never send personal estimates to unpaid Gemini. Enabling uploads needs a separate privacy and provider review. If ever enabled, create the key ONLY at `https://aistudio.google.com/apikey` on a project with **NO Google Cloud Billing account linked**. |
| **CI/CD & Backups** | **GitHub Free + GitHub Actions** | **$0/mo**, unlimited public-repo Actions minutes (2,000/month on private repos) | `cloudflare-deploy.yml` runs a **dry-run build & test check only** on PRs to `main` and manual dispatch — **pushes do not deploy**. Keep Actions spending disabled; check the remaining free allowance before enabling the backup workflow on private repos. |
| **Checkout** | **Stripe Standard** | **$0/mo** (no monthly fee; 2.9% + $0.30 deducted only when a report sells) | **Inactive in this release** (`ENABLE_STRIPE_PAYMENTS` off). Hosted Checkout + `/api/webhooks/stripe`. Enabling follows Phase 5 and `tests/checkout.md` exactly. No paid Radar/Billing. |
| **Pay-Per-Call** | **Marketcall Publisher (or Service Direct Easy Earn)** | **$0/mo** (built-in `mc-calltracking.js` DNI script for affiliates) | **Inactive in this release.** Never sign up for Ringba, TrackDrive, or CallRail trials. |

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

### Required for the current release (catalog only)
1. **`NEXT_PUBLIC_SITE_URL`** — exactly `https://hvaccodecheck.com` (the deploy script refuses anything else).
2. **`NEXT_PUBLIC_SUPABASE_URL`** — Supabase Dashboard -> Project Settings -> API (Free project).
3. **`NEXT_PUBLIC_SUPABASE_ANON_KEY`** — Supabase Dashboard -> Project Settings -> API (`anon` `public` key).
4. **`CRON_SECRET`** — generate locally; do not ask the owner (the deploy script refuses a placeholder or anything shorter than 32 characters):
   ```bash
   CRON_SECRET="$(openssl rand -hex 32)"
   ```
5. **Cloudflare auth** — the named Wrangler profile `hvaccodecheck`, created once per workstation:
   ```bash
   npx wrangler auth create hvaccodecheck --scopes user:read account:read workers_scripts:write workers_routes:write zone:read
   ```

`scripts/deploy_cloudflare_free.sh` sends **only** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `CRON_SECRET` to Cloudflare. Do not add other secrets to it without the owner's approval.

OpenNext copies every `.env.local` value into the Worker bundle at build time. The deploy script therefore runs `node scripts/release_env.mjs seal` after `npm run build:cf`. It keeps only the public settings in the bundle (`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_FALLBACK_PHONE`, `NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY`) and stops the deploy if a private value is found anywhere in it. **Never run `wrangler deploy` by hand on a build the script has not sealed.** The allow-lists live in `scripts/release_env.mjs`; changing them needs the owner's approval.

### Not used by the current release (leave unset in production)
`SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `CALL_POSTBACK_SECRET`, `NEXT_PUBLIC_MC_SITE_ID`, `NEXT_PUBLIC_MC_CAMPAIGN_ID`, `ENABLE_QUOTE_UPLOADS`, `ENABLE_TYPED_REPORTS`, and every `STRIPE_*` / `ENABLE_STRIPE_PAYMENTS` setting. The features that use them are off and fail closed without them. The deploy script refuses to build while `NEXT_PUBLIC_MC_SITE_ID` or `NEXT_PUBLIC_MC_CAMPAIGN_ID` is set, because `next build` would inline them into browser code and switch call tracking on.

### Needed only when Stripe is enabled later (Phase 5, owner approval required)
| Setting | Purpose |
| :--- | :--- |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only ledger access for checkout and webhook. |
| `STRIPE_EXPECTED_ACCOUNT_ID` | Independently verified direct account ID (`acct_…`). No default. |
| `STRIPE_EXPECTED_MODE` | Exactly `test` or `live`. No default. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for that account's snapshot event destination in that mode. |
| `STRIPE_WEBHOOK_PIN` | Enrolled HMAC pin for the webhook secret (format in `tests/checkout.md`). |
| `ENABLE_STRIPE_PAYMENTS` | Exactly `true` only when new sales are approved. |
| `STRIPE_SECRET_KEY` | `sk_`/`rk_` key matching the mode. Needed for new sales only. |
| `STRIPE_API_PIN` | Enrolled HMAC pin for the API key. Needed for new sales only. |

If any of the four webhook settings is missing or mismatched, `/api/webhooks/stripe` returns `503` to every delivery by design. Keep the webhook settings installed while any session could still settle, even after new sales are switched off.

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
   - **Fresh, empty database:** `supabase/schema.sql`, then `supabase/seed.sql`.
   - **Existing database:** do **not** re-run `schema.sql`. Apply only the missing files in `supabase/migrations/`, in filename order, one file per transaction, after rehearsing them on a disposable PostgreSQL copy with Supabase roles and a restore point. Follow the checklist in `tests/checkout.md` and stop on any conflict.
   - Application code that calls the new database functions (for example `lookup_private_audit`) must not be deployed before those migrations are applied.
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
1. Write `.env.local` (and `.dev.vars` for local Wrangler testing) with the Section 3 current-release values. Never commit or upload these files.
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

### Phase 3: GitHub Repository & Backup Workflow
- The repository already exists (`origin`). **Do not run `gh repo create`.** Only if no remote exists, ask the owner before creating one:
```bash
gh repo create hvaccodecheck --private --source=. --remote=origin --push
```
- The backup workflow needs exactly these (after owner approval):
```bash
gh secret set SUPABASE_URL --body "$NEXT_PUBLIC_SUPABASE_URL"
gh secret set SUPABASE_ANON_KEY --body "$NEXT_PUBLIC_SUPABASE_ANON_KEY"
gh secret set CRON_SECRET --body "$CRON_SECRET"
gh variable set ENABLE_HVAC_BACKUP --body true
```
- **Never store `SUPABASE_SERVICE_ROLE_KEY` in GitHub.** The workflow does not use it.

### Phase 4A: Deploy via Path A — Cloudflare Workers Free (Recommended)
1. Confirm in the Cloudflare dashboard that the target account is on **Workers Free** (separately from the zone plan).
2. Confirm `git status --porcelain` is empty and the Phase 1 database matches this commit.
3. With the owner's go-ahead:
```bash
CONFIRMED_WORKERS_FREE=1 npm run deploy:cf
```
**What `scripts/deploy_cloudflare_free.sh` does:**
1. Refuses to run unless `CONFIRMED_WORKERS_FREE=1`.
2. Refuses an uncommitted tree, or a copy that is not a git checkout. `ALLOW_UNCOMMITTED_DEPLOY=1` overrides this only for changes the owner has approved exactly (Section 0, rule 2).
3. Reads `.env.local`, requires `NEXT_PUBLIC_SUPABASE_URL` (https), `NEXT_PUBLIC_SUPABASE_ANON_KEY`, a generated `CRON_SECRET` of at least 32 characters and `NEXT_PUBLIC_SITE_URL=https://hvaccodecheck.com`, refuses call-tracking IDs, and writes only the approved runtime secrets to a private temp file that is deleted on exit.
4. Runs `tsc --noEmit`, `npm test`, `npm run build` and `npm run build:cf`.
5. Copies the prerendered pages into the Worker's assets with `opennextjs-cloudflare populateCache remote`. `wrangler deploy` alone would ship the read-only cache empty, and every page would be rendered again on each request.
6. Seals the bundle with `scripts/release_env.mjs seal` (Section 3): private settings are removed from it and the deploy stops if one is still found.
7. Runs `wrangler deploy --dry-run`, then `wrangler deploy` with the `hvaccodecheck` profile and only the approved runtime secrets.
8. Binds `hvaccodecheck.com` and `www.hvaccodecheck.com` as Custom Domains from `wrangler.jsonc` (Universal SSL).
9. Runs `scripts/verify_deployment.sh https://hvaccodecheck.com`.

Pushing to GitHub does not deploy.

### Phase 4B: Deploy via Path B — Fly.io Free Plan (Only If Explicitly Selected)
```bash
CONFIRMED_FLY_FREE=1 ./scripts/deploy_fly_free.sh hvaccodecheck hvaccodecheck
```
**Guardrails enforced by `scripts/deploy_fly_free.sh`:**
1. Refuses to run unless `CONFIRMED_FLY_FREE=1`. Set it only after confirming the Section 2 conditions: a card-verified org, no trial, and unused monthly credit. Also refuses an uncommitted tree.
2. Confirms `fly.toml` enforces `min_machines_running = 0`, `auto_stop_machines = "stop"`, `memory = "512mb"`, and zero `[mounts]` volumes, before it creates anything on Fly. It compares values, so the single quotes that Fly's own tooling writes are accepted. Every place that sets one of these must carry that value; a commented-out line does not count.
3. Lists existing apps in the personal Fly org (`fly apps list`), because every app shares the `$5/mo` allowance.
4. Allocates ONLY `--shared` IPv4 (`$0`) and Anycast IPv6 (`$0`) — **never** dedicated IPv4 (`$2/mo`).
5. Imports only the current-release runtime settings as Fly secrets, never the whole `.env.local`. Passes the two public Supabase settings as build args so the image prerenders the catalog from the database.
6. Targets the app with `-a` and does not rewrite `fly.toml`.
7. Builds remotely (`DOCKER_BUILD=1` enabling `output: "standalone"`) and issues free Let's Encrypt certs for both hostnames.
8. Prints the Cloudflare DNS records to add, with the proxy set to **DNS Only (Grey Cloud)** until `fly certs check hvaccodecheck.com` reports `Issued`.

### Phase 5: Monetization & Search Console
1. **Google Search Console ($0/mo):** add the domain property `hvaccodecheck.com` (verified through Cloudflare DNS) and submit `https://hvaccodecheck.com/sitemap.xml`.
2. **Typed Quote Scope Reports (No-AI, No-Upload) — OFF by default (`ENABLE_TYPED_REPORTS`).** Enable only with the owner's explicit approval after Phase 1 migrations (at minimum `20261222_checkout_isolation.sql` defining `lookup_private_audit`) are applied to Supabase, by setting `ENABLE_TYPED_REPORTS=true` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` and redeploying via `npm run deploy:cf`. Free report summaries work while `ENABLE_STRIPE_PAYMENTS` remains off.
3. **Stripe — OFF in this release.** Enable only with the owner's explicit approval, in this order:
   1. Finish and commit the checkout code; `node --test tests/checkout.test.cjs` passes.
   2. Rehearse and apply the `supabase/migrations/` files (Phase 1) and verify the PostgREST schema cache.
   3. Verify the intended direct account and mode independently. In Stripe -> Workbench -> Webhooks, create a **snapshot** event destination for **Your account** at `https://hvaccodecheck.com/api/webhooks/stripe` subscribed to **all three** events:
      - `checkout.session.completed`
      - `checkout.session.async_payment_succeeded`
      - `checkout.session.async_payment_failed`

      Subscribing to `checkout.session.completed` alone leaves delayed (bank) payments permanently locked.
   4. Enroll the webhook and API pins (`tests/checkout.md`), then extend the release script, with owner review, to pass the Section 3 Stripe settings.
   5. Deploy with `ENABLE_STRIPE_PAYMENTS` still off. Confirm the webhook accepts a signed test delivery in test mode.
   6. Switch `ENABLE_STRIPE_PAYMENTS=true` only after reconciliation is complete and the owner approves.
4. **Marketcall — OFF in this release.** When approved: join a US Residential HVAC inbound call offer, add `hvaccodecheck.com` under *Call Tracking -> Sites* (DOM selector `a.hvac-dni-phone`), set the server postback to `https://hvaccodecheck.com/api/webhooks/call-postback?token=<CALL_POSTBACK_SECRET>&subid={subid}&payout={payout}&status={status}`, then, with owner review, extend `scripts/release_env.mjs` to allow the two `NEXT_PUBLIC_MC_*` IDs and to send `CALL_POSTBACK_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` as runtime secrets, set the IDs and redeploy. The postback answers `401` without its secret, `503` without the service-role key and `400` for a payout that is not a dollar amount.

### Phase 6: Post-Deploy Verification Suite
```bash
npm run verify -- https://hvaccodecheck.com
```
Do **not** report completion until all 11 checks print `[PASS]`:
1. `homepage` — `GET /` returns `200`, contains `HVACCodeCheck`, and sets `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`.
2. `directories` — `GET /codes` and `GET /costs` return `200` with no upload field or AI-analysis claim.
3. `database` — `GET /api/health` returns `200` with `"dbConnected":true`.
4. `carrier` — `/codes/carrier/code-33` contains `FAQPage` and `TechArticle` JSON-LD.
5. `trane` — `/codes/trane/5-blinks` shows `Critical Safety Lockout` and `Immediate Precautions` and hides DIY checks.
6. `phoenix` — `/costs/ac-replacement/arizona/phoenix` contains `$7,800`.
7. `sitemap` — `/sitemap.xml` has >= 80 unique paths (including `/codes` and `/costs`), all on `https://hvaccodecheck.com`.
8. `legal` — `/privacy`, `/terms` and `/disclosure` return `200`.
9. `redirect` — `https://www.hvaccodecheck.com` returns `308` to `https://hvaccodecheck.com/`.
10. `checklists` — `/`, `/quote-check` and >= 20 city pages each show the nine-item checklist, scope score, disabled Print button, and Clear button, with no upload field or AI-analysis claim.
11. `faultChecklists` — >= 60 fault pages each link to the `/quote-check` checklist with no upload field.

---

## 5. Troubleshooting & Edge-Case Recovery

- **Supabase Free 7-day pause warning:** confirm the repository variable `ENABLE_HVAC_BACKUP` is `true` and the `Supabase health and public catalog backup` workflow is enabled. It reads `fault_codes` and `city_cost_benchmarks` and checks `/api/health` every Monday and Thursday at 09:00 UTC, keeping JSON artifacts for 30 days.
- **Stripe webhook returns 503 on every delivery:** one of `STRIPE_EXPECTED_ACCOUNT_ID`, `STRIPE_EXPECTED_MODE`, `STRIPE_WEBHOOK_SECRET` or `STRIPE_WEBHOOK_PIN` is missing or does not match. This fails closed on purpose. Fix the configuration, then resend undelivered events (Dashboard: up to 15 days; Stripe CLI: up to 30 days).
- **Gemini Free Tier `429 RESOURCE_EXHAUSTED`:** only relevant if uploads are enabled later. `/api/audit` returns a clean retry message. Do NOT attach a billing card unless the owner explicitly moves to a paid tier.
- **Cloudflare Workers `1102` CPU limit (10 ms CPU on Workers Free):** network wait time does not count; only active JS parsing/crypto does. Avoid heavy synchronous PDF-rendering or image-resizing libraries in Worker routes.
- **Deploy script stops with "Verify the target account uses Workers Free":** check the plan in the dashboard first, then rerun with `CONFIRMED_WORKERS_FREE=1`.
- **Deploy script stops with "Uncommitted changes":** commit first (Section 0, rule 2). Use `ALLOW_UNCOMMITTED_DEPLOY=1` only for changes the owner has approved exactly.
- **Deploy script stops with "Release check failed":** the message names a setting or a file, never a value. Fix `.env.local` (missing value, wrong site URL, placeholder or short `CRON_SECRET`, a call-tracking ID that must stay empty). If it says "Private settings found in the bundle", do not deploy: a private value was compiled into the build output. Tell the owner.
- **A catalog change in Supabase does not show on the site:** catalog pages are prerendered at build time. Redeploy (Phase 4A) to refresh them.
- **Checking that pages come from the prerender cache:** a prerendered page answers with the header `x-opennext-cache: HIT` on Cloudflare. If a catalog page lacks it, the cache was not uploaded: deploy with the script, never with `wrangler deploy` alone. Local `wrangler dev` always presents requests as `hvaccodecheck.com`, so test the `www` redirect with `npm run start` as in Phase 2.
