#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Usage: deploy_fly_free.sh [repository-name] [fly-app-name]. The first argument is unused.
DOMAIN="hvaccodecheck.com"
FLY_APP_NAME="${2:-hvaccodecheck}"

[[ "${CONFIRMED_FLY_FREE:-}" == "1" ]] || {
  echo "Path B is off by default. Confirm the Fly org is card-verified, not on a trial and has unused monthly credit (AGENTS.md section 2), then set CONFIRMED_FLY_FREE=1."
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

echo "==> [Path B: Fly.io Free Plan] Running Permanent-Free Guardrail Checks..."
command -v fly >/dev/null 2>&1 || { echo "Install Fly CLI: brew install flyctl && fly auth login"; exit 1; }

if grep -q '\[mounts\]' fly.toml; then
  echo 'ABORT: Persistent volume detected in fly.toml ($0.15/GB/mo). Remove [mounts] to keep a stopped Machine near $0.'
  exit 1
fi
# Compare values, not text: flyctl and the Fly dashboard rewrite fly.toml with single quotes.
# Every place that sets one of these must carry the free-allowance value. Comments do not count.
# This is a line scan, not a TOML parser; a setting it cannot find is refused.
active="$(sed -E 's/[[:space:]]*#.*$//' fly.toml)"
for rule in 'min_machines_running=0' 'auto_stop_machines=stop' 'memory=512mb'; do
  key="${rule%%=*}"
  want="${rule#*=}"
  values="$(grep -oE "(^|[[:space:]{,.])[\"']?$key[\"']?[[:space:]]*=[[:space:]]*(\"[^\"]*\"|'[^']*'|[^[:space:],}]+)" <<< "$active" | sed -E "s/^[^=]*=[[:space:]]*//; s/^[\"'](.*)[\"']\$/\1/" || true)"
  if [[ -z "$values" ]] || grep -qvxF "$want" <<< "$values"; then
    echo "ABORT: fly.toml must set $key to $want everywhere it appears, to stay inside the Fly free allowance."
    exit 1
  fi
done

# Only the current release's runtime settings leave this machine. Validate them before changing anything on Fly.
secrets="$(node scripts/release_env.mjs dotenv)"

echo '==> Auditing existing apps in your Fly.io organization (the $5/mo allowance is shared across the org):'
fly apps list || true

if ! fly status -a "$FLY_APP_NAME" >/dev/null 2>&1; then
  fly apps create "$FLY_APP_NAME"
fi

echo '==> Allocating ONLY free --shared IPv4 and free Anycast IPv6 (NEVER paid $2/mo dedicated IPv4)...'
fly ips allocate-v4 --shared -a "$FLY_APP_NAME" || true
fly ips allocate-v6 -a "$FLY_APP_NAME" || true

printf '%s\n' "$secrets" | fly secrets import -a "$FLY_APP_NAME"

# The image prerenders the catalog, so the build needs the public Supabase settings. Secrets never become build args.
build_args=()
while IFS= read -r line; do
  case "$line" in NEXT_PUBLIC_*) build_args+=(--build-arg "$line") ;; esac
done <<< "$secrets"

echo "==> Building remotely with DOCKER_BUILD=1 and deploying..."
fly deploy --remote-only -a "$FLY_APP_NAME" "${build_args[@]}"

echo "==> Provisioning free Let's Encrypt single-hostname certs (first 10 free on Fly Free plan)..."
fly certs add "$DOMAIN" -a "$FLY_APP_NAME" || true
fly certs add "www.$DOMAIN" -a "$FLY_APP_NAME" || true

fly ips list -a "$FLY_APP_NAME"
fly certs setup "$DOMAIN" -a "$FLY_APP_NAME" || fly certs check "$DOMAIN" -a "$FLY_APP_NAME"
