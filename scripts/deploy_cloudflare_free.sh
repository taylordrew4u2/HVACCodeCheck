#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${CONFIRMED_WORKERS_FREE:-}" == "1" ]] || {
  echo "Verify the target account uses Workers Free and set CONFIRMED_WORKERS_FREE=1."
  exit 1
}
# AGENTS.md section 0: deploy a committed git checkout, never a zip or a dirty tree.
if [[ "${ALLOW_UNCOMMITTED_DEPLOY:-}" != "1" ]]; then
  changes="$(git status --porcelain)" || {
    echo "Not a git checkout. Deploy from a clone of the repository."
    exit 1
  }
  [[ -z "$changes" ]] || {
    echo "Uncommitted changes. Commit them first, or set ALLOW_UNCOMMITTED_DEPLOY=1 once the owner approves these exact changes."
    exit 1
  }
fi
umask 077
tmp="$(mktemp -d "${TMPDIR:-/tmp}/hvac-deploy.XXXXXX")"
trap 'rm -f "$tmp/runtime.json"; rmdir "$tmp"' EXIT
node scripts/release_env.mjs prepare "$tmp/runtime.json"
npx --no-install tsc --noEmit
npm test
npm run build
npm run build:cf
# The build leaves prerendered pages outside the Worker's assets. Without this copy the
# read-only cache ships empty and every page is rendered again on each request.
npx --no-install opennextjs-cloudflare populateCache remote
# OpenNext copies every .env.local value into the bundle. Keep only the public ones.
node scripts/release_env.mjs seal
wrangler_auth=()
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  wrangler_auth=(--profile hvaccodecheck)
fi
node_modules/.bin/wrangler deploy "${wrangler_auth[@]}" --dry-run --minify
# Seed only after the release has passed all build and bundle checks.
if [[ "${SEED_CATALOG:-}" == "true" ]]; then
  node scripts/seed_supabase.mjs
fi
node_modules/.bin/wrangler deploy "${wrangler_auth[@]}" --minify --secrets-file "$tmp/runtime.json"
bash scripts/verify_deployment.sh https://hvaccodecheck.com
