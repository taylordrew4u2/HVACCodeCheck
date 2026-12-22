#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${CONFIRMED_WORKERS_FREE:-}" == "1" ]] || {
  echo "Verify the target account uses Workers Free and set CONFIRMED_WORKERS_FREE=1."
  exit 1
}
umask 077
tmp="$(mktemp -d)"
trap 'rm -f "$tmp/runtime.json"; rmdir "$tmp"' EXIT
node --input-type=module - "$tmp/runtime.json" <<'JS'
import { parseEnv } from 'node:util'
import { readFileSync, writeFileSync } from 'node:fs'
const env = parseEnv(readFileSync('.env.local','utf8'))
const required = ['NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'CRON_SECRET']
const missing = required.filter(key => !env[key]?.trim())
if (missing.length) throw Error('Missing settings: ' + missing.join(', '))
if (env.NEXT_PUBLIC_SITE_URL !== 'https://hvaccodecheck.com') throw Error('Wrong site URL')
writeFileSync(process.argv[2], JSON.stringify(Object.fromEntries(required.map(k => [k,env[k]]))))
JS
npx --no-install tsc --noEmit
npm run build
npm run build:cf
node_modules/.bin/wrangler deploy --profile hvaccodecheck --dry-run --minify
node_modules/.bin/wrangler deploy --profile hvaccodecheck --minify --secrets-file "$tmp/runtime.json"
bash scripts/verify_deployment.sh https://hvaccodecheck.com
