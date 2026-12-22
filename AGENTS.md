# AGENTS.md — Autonomous AI Execution Specification for `hvaccodecheck.com`

> **ROLE & MANDATE FOR EXECUTING AI AGENT**
> You are deploying and verifying `https://hvaccodecheck.com`, a zero-contact programmatic SEO HVAC fault-code lookup and multimodal AI quote-auditing web application.
>
> **NON-NEGOTIABLE FINANCIAL CONSTRAINT ("FREE ONLY — ZERO FREE TRIALS"):**
> The human owner has purchased `hvaccodecheck.com`. Every other service, database, AI API, CI/CD runner, hosting target, and call/payment integration **MUST run on a permanent `$0/month` free tier with NO expiring trial clock.**
> - **NEVER** activate a 7-day, 14-day, 30-day, or 90-day free trial (e.g., Google Cloud $300 90-day trial, CallRail/Ringba 14-day trial, Railway $5 trial credit, or Fly.io unverified 7-day $1 trial).
> - **NEVER** provision expiring free resources (e.g., Render Free Postgres, which self-destructs after 30 days).
> - **NEVER** deploy commercial/monetized code to non-commercial tiers (e.g., Vercel Hobby prohibits commercial monetization).
> - **NEVER** attach paid add-ons (no Fly Managed Postgres [$4/mo], no Fly Dedicated IPv4 [$2/mo], no Fly Volumes, no Cloudflare Workers Paid [$5/mo], no Supabase Pro [$25/mo]).

---

## 1. Approved Permanent-Free Architecture & Service Matrix

| Layer | Approved Service | Permanent Free Allowance | Mandatory AI Guardrail |
| :--- | :--- | :--- | :--- |
| **Domain & DNS** | **Cloudflare Registrar & DNS** | User-owned `hvaccodecheck.com` + Free DNS, Universal SSL & DDoS | Keep DNS on Free plan ($0/mo). Never enable paid Cloudflare Pro/Argo/Load Balancing. |
| **Hosting (Path A — Default Recommended)** | **Cloudflare Workers Free (`@opennextjs/cloudflare`)** | **$0/mo forever**, no card required for Workers, unlimited static asset requests, **100,000 dynamic SSR/API requests/day** (hard cap — fails safely instead of billing overages) | Do NOT use R2 or Durable Object ISR queues. Use `npm run deploy:cf` (`scripts/deploy_cloudflare_free.sh`), which sets `CF_PAGES_STATIC=1` and `staticAssetsIncrementalCache`. |
| **Hosting (Path B — Container Alternative)** | **Fly.io Free Plan** | **$5/mo permanent org usage credit** (requires card-verified personal org; unverified orgs only get a 7-day $1 trial — abort if unverified!) | `$5/mo` credit is shared across ALL apps in the user's Fly org and has **no hard spend cap** (crossing $5.00 bills the full month from $0.01). Keep `min_machines_running = 0`, `auto_stop_machines = "stop"`, 1 `shared-cpu-1x` 512MB Machine, `--shared` IPv4 only, 0 Volumes, 0 Fly Postgres. |
| **Database & Storage** | **Supabase Free Plan** | **$0/mo forever** (no trial), 500 MB Postgres, 1 GB Storage, 5 GB egress + 5 GB cached egress, max 2 active free projects | Verify active free project count <= 2. Raw quote files in `quote-uploads` delete immediately in `finally` block. Enable `.github/workflows/supabase-keepalive.yml` to prevent 7-day inactivity pause and save JSON backups. |
| **Multimodal AI** | **Google AI Studio (`gemini-2.5-flash`)** | **$0/mo Free Usage Tier** (~10–15 RPM, ~500–1,500 RPD depending on active Flash model) | Create key ONLY at `https://aistudio.google.com/apikey` on a project with **NO Google Cloud Billing account linked**. Never enable Vertex AI or GCP $300 Free Trial. |
| **CI/CD & Backups** | **GitHub Free + GitHub Actions** | **$0/mo forever**, unlimited private repos, 2,000 Actions minutes/month | Twice-weekly cron uses <6 minutes/month total. |
| **Checkout** | **Stripe Standard** | **$0/mo forever** (no monthly fee; 2.9% + $0.30 deducted only when a $15 report sells) | Use Stripe Checkout hosted session + `/api/webhooks/stripe`. Do not enable paid Stripe Radar/Billing subscriptions. |
| **Pay-Per-Call** | **Marketcall Publisher (or Service Direct Easy Earn)** | **$0/mo forever** (built-in `mc-calltracking.js` DNI script included free for affiliates) | Never sign up for Ringba, TrackDrive, or CallRail trials. |

---

## 2. Automated Hosting Decision Tree (Execute Before Deploying)

Choose **Path A** by default unless the human explicitly requests Fly.io:

1. **Choose Path A (`Cloudflare Workers Free`)** if:
   - You want a **strict mathematical $0.00/month ceiling** where traffic spikes hit a hard 100,000 req/day cap rather than charging a credit card, OR
   - The user already runs other apps on Fly.io (such as `hellishot-web-taylor.fly.dev`) that consume part of their `$5/month` Fly organization credit, OR
   - `hvaccodecheck.com` is already registered in the user's Cloudflare account (allowing 1-step custom domain binding in Wrangler with zero external A/AAAA IP glue).
2. **Choose Path B (`Fly.io Free Plan`)** ONLY if:
   - The user explicitly asks for Fly.io container hosting AND `fly apps list` confirms fewer than 3 total Machines across the personal org with estimated monthly run time well below `$3.50/mo`, AND the account is NOT on an unverified 7-day `$1` trial.

---

## 3. Required Inputs Checklist (Collect From Human or `.env.local` Before Phase 2)

Check whether `.env.local` already exists. If any required key is missing, prompt the human once with this exact list:

### Required to Go Live Today (All $0 Permanent Free)
1. **`NEXT_PUBLIC_SUPABASE_URL`** — From Supabase Dashboard -> Project Settings -> API (Free Tier project).
2. **`NEXT_PUBLIC_SUPABASE_ANON_KEY`** — From Supabase Dashboard -> Project Settings -> API (`anon` `public` key).
3. **`SUPABASE_SERVICE_ROLE_KEY`** — From Supabase Dashboard -> Project Settings -> API (`service_role` secret key).
4. **`GEMINI_API_KEY`** — From `https://aistudio.google.com/apikey` (ensure **Plan: Free** with NO billing account attached).
5. **Cloudflare Auth (for Path A + DNS)** — Run `npx wrangler login` (OAuth browser login) OR provide `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`.

### Optional at Launch (App Degrades Gracefully Until Approved)
6. **`STRIPE_SECRET_KEY`** & **`STRIPE_WEBHOOK_SECRET`** — If omitted, free AI quote scope scores still work and the $15 unlock button returns a clean configuration notice.
7. **`NEXT_PUBLIC_MC_SITE_ID`** & **`NEXT_PUBLIC_MC_CAMPAIGN_ID`** — If omitted, diagnostic pages render the fallback phone number without throwing client errors.

Generate two random 32-byte hex secrets automatically (do NOT bother the human for these):
```bash
CALL_POSTBACK_SECRET="$(openssl rand -hex 32)"
CRON_SECRET="$(openssl rand -hex 32)"
```

---

## 4. Start-to-Finish Deterministic Execution Phases

Execute each phase sequentially. **Do not skip verification gates.**

### Phase 0: Workspace & Toolchain Pre-Flight
```bash
node -v   # Must be >= v20.0.0 (v22 LTS recommended)
npm -v
git --version
gh auth status
```
- Unzip `10_hvaccodecheck_agent_ready_repo.zip` (if working from the Google Drive Launch Kit folder `HVACCodeCheck.com — Launch Kit`) and `cd hvaccodecheck`.
- Install dependencies cleanly:
```bash
npm install
```

### Phase 1: Provision & Seed Permanent-Free Supabase Database
1. Verify the user has at most 2 active Free Supabase projects (Supabase Free allows 2 active projects across orgs where the user is Owner/Admin).
2. Apply `supabase/schema.sql` followed by `supabase/seed.sql`:
   - **If `psql` / Direct Connection URI (`DATABASE_URL`) is available:**
     ```bash
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/schema.sql
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed.sql
     ```
   - **If using Supabase SQL Editor (no local `psql`):** Instruct the user (or browser tool) to run `02_supabase_schema_hvaccodecheck.sql` then `03_supabase_seed_60_codes_20_cities.sql`.
3. **Verification Gate 1 (Must Return 60 Fault Codes and 20 City Benchmarks):**
```bash
curl -sS "${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/fault_codes?select=id" \
  -H "apikey: ${NEXT_PUBLIC_SUPABASE_ANON_KEY}" | jq 'length'
# Expected output: 60

curl -sS "${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/city_cost_benchmarks?select=id" \
  -H "apikey: ${NEXT_PUBLIC_SUPABASE_ANON_KEY}" | jq 'length'
# Expected output: 20
```

### Phase 2: Configure `.env.local` & Local Production Build Gate
1. Write `.env.local` (and `.dev.vars` if testing Wrangler locally) with `NEXT_PUBLIC_SITE_URL=https://hvaccodecheck.com` plus the keys from Section 3.
2. Run typecheck and Next.js build verification:
```bash
npx tsc --noEmit
npm run build
```
- **Verification Gate 2:** Both commands must exit with code `0` before any cloud deployment is attempted.

### Phase 3: Initialize Private GitHub Repository & Free Keepalive Secrets
```bash
if [ ! -d .git ]; then
  git init -b main
  git add .
  git commit -m "Initial production build for hvaccodecheck.com (permanent-free stack)"
fi

gh repo create hvaccodecheck --private --source=. --remote=origin --push
gh secret set CRON_SECRET --body "$CRON_SECRET"
gh secret set APP_HEALTH_URL --body "https://hvaccodecheck.com/api/health"
gh secret set SUPABASE_URL --body "$NEXT_PUBLIC_SUPABASE_URL"
gh secret set SUPABASE_SERVICE_ROLE_KEY --body "$SUPABASE_SERVICE_ROLE_KEY"
```

### Phase 4A: Deploy via Path A — Cloudflare Workers Free ($0 Hard Cap, Recommended)
Run the automated Cloudflare Free deploy script:
```bash
chmod +x scripts/deploy_cloudflare_free.sh
./scripts/deploy_cloudflare_free.sh
```
**What this does under the hood:**
1. Authenticates via `npx wrangler whoami` (prompts `npx wrangler login` if needed).
2. Builds the OpenNext Worker bundle (`npx @opennextjs/cloudflare build`) using `open-next.config.ts` (`staticAssetsIncrementalCache` — zero paid R2 or Durable Objects required).
3. Pushes runtime secrets (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `CALL_POSTBACK_SECRET`, `CRON_SECRET`, and optional Stripe keys) via `npx wrangler secret bulk`.
4. Deploys the Worker (`npx wrangler deploy`) to Cloudflare's global edge on the **Workers Free** plan (`100,000` dynamic requests/day + unlimited static asset requests at `$0.00/mo`).
5. Binds custom domains `hvaccodecheck.com` and `www.hvaccodecheck.com` automatically inside your Cloudflare zone (configured in `wrangler.jsonc` `routes` / Custom Domains) with automatic Universal SSL.
6. Sets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in GitHub Actions if provided so `.github/workflows/cloudflare-deploy.yml` auto-deploys on push.

### Phase 4B: Deploy via Path B — Fly.io Free Plan (Only If Explicitly Selected)
If deploying to Fly.io instead of Cloudflare Workers:
```bash
chmod +x scripts/deploy_fly_free.sh
./scripts/deploy_fly_free.sh hvaccodecheck hvaccodecheck
```
**Mandatory Guardrails Enforced by `scripts/deploy_fly_free.sh`:**
1. Lists existing apps in the personal Fly org (`fly apps list`) and warns if other active apps share the `$5/mo` allowance.
2. Allocates ONLY `--shared` IPv4 (`$0`) and Anycast IPv6 (`$0`) — **never** dedicated IPv4 (`$2/mo`).
3. Confirms `fly.toml` enforces `min_machines_running = 0`, `auto_stop_machines = "stop"`, `memory = "512mb"`, and zero `[mounts]` volumes.
4. Builds remotely (`DOCKER_BUILD=1` inside `Dockerfile` enabling `output: "standalone"`), imports `.env.local` secrets, and issues free Let's Encrypt certs (`fly certs add hvaccodecheck.com` and `fly certs add www.hvaccodecheck.com`, first 10 single-hostname certs are free).
5. Prints exact Cloudflare DNS records (`@` A -> shared IPv4, `@` AAAA -> IPv6, `www` CNAME -> `<app>.fly.dev`, `_fly-ownership` TXT, `@` CAA -> `0 issue "letsencrypt.org"`) with Cloudflare Proxy set to **DNS Only (Grey Cloud)** until `fly certs check hvaccodecheck.com` reports `Issued`.

### Phase 5: Wire Zero-Monthly-Fee Monetization & Search Console
1. **Stripe ($0/mo base fee):**
   - In Stripe Dashboard -> Developers -> Webhooks, add endpoint `https://hvaccodecheck.com/api/webhooks/stripe` listening to `checkout.session.completed`.
   - Store `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in your active host (`npx wrangler secret put ...` or `fly secrets set ...`).
2. **Marketcall Pay-Per-Call ($0/mo native DNI):**
   - In Marketcall Publisher Dashboard, join a US Residential HVAC inbound call offer, add `hvaccodecheck.com` under *Call Tracking -> Sites* (DOM selector: `a.hvac-dni-phone`), and set Server Postback URL to:
     `https://hvaccodecheck.com/api/webhooks/call-postback?token=<CALL_POSTBACK_SECRET>&subid={subid}&payout={payout}&status={status}`
   - Update `NEXT_PUBLIC_MC_SITE_ID` and `NEXT_PUBLIC_MC_CAMPAIGN_ID` and redeploy once.
3. **Google Search Console ($0/mo):**
   - Add domain property `hvaccodecheck.com` in Google Search Console (1-click auto-verified via Cloudflare DNS) and submit `https://hvaccodecheck.com/sitemap.xml`.

### Phase 6: Mandatory Post-Deploy Verification Suite
Run the automated 8-point smoke test against the live domain:
```bash
chmod +x scripts/verify_deployment.sh
./scripts/verify_deployment.sh https://hvaccodecheck.com
```
Do **not** report completion to the human until all 8 checks return `[PASS]`:
1. `GET /` returns HTTP `200` and contains `HVACCodeCheck`.
2. `GET /api/health` returns HTTP `200` and `"dbConnected":true`.
3. `GET /codes/carrier/code-33` returns HTTP `200` and contains `FAQPage` + `TechArticle` JSON-LD.
4. `GET /codes/trane/5-blinks` returns HTTP `200` and renders the `Critical Safety Lockout` banner (DIY repair steps hidden).
5. `GET /costs/ac-replacement/arizona/phoenix` returns HTTP `200` and `$7,800`.
6. `GET /sitemap.xml` returns HTTP `200` with >= 80 `<url>` entries pointing to `https://hvaccodecheck.com`.
7. `GET /privacy`, `/terms`, and `/disclosure` all return HTTP `200`.
8. `https://www.hvaccodecheck.com` returns HTTP `308` permanent redirect to `https://hvaccodecheck.com`.

---

## 5. Troubleshooting & Edge-Case Recovery for the AI Agent

- **Gemini Free Tier `429 RESOURCE_EXHAUSTED`:** Normal if >10–15 quote uploads occur within 60 seconds on the unpaid AI Studio tier. `/api/audit` catches 429s and returns a clean user-facing retry message (`status: 429`). Do NOT attach a GCP billing card to "fix" this unless the human explicitly instructs you to move to paid Tier 1.
- **Supabase Free 7-Day Pause Warning Email:** Verify `.github/workflows/supabase-keepalive.yml` is enabled in the GitHub Actions tab. It executes a real `SELECT` against `fault_codes` and archives JSON table snapshots every Monday and Thursday at 09:00 UTC.
- **Cloudflare Workers `1102` CPU Limit (10ms CPU cap on Workers Free):** On Workers Free, network wait time (waiting for Supabase REST or Gemini API) does **not** count toward the 10ms CPU limit—only active JS parsing/crypto counts. Avoid adding heavy synchronous PDF-rendering or image-resizing libraries inside Worker routes; pass raw uploaded bytes directly to Gemini as implemented in `src/app/api/audit/route.ts`.
