#!/usr/bin/env bash
set -euo pipefail

DOMAIN="hvaccodecheck.com"
REPO_NAME="${1:-hvaccodecheck}"
FLY_APP_NAME="${2:-hvaccodecheck}"

echo "==> [Path B: Fly.io Free Plan] Running Permanent-Free Guardrail Checks..."
command -v fly >/dev/null 2>&1 || { echo "Install Fly CLI: brew install flyctl && fly auth login"; exit 1; }

if grep -q "\[mounts\]" fly.toml; then
  echo "ABORT: Persistent volume detected in fly.toml ($0.15/GB/mo). Remove [mounts] to keep stopped Machine near $0."
  exit 1
fi

if ! grep -q 'min_machines_running = 0' fly.toml; then
  echo "ABORT: min_machines_running must be 0 in fly.toml to stay safely inside Fly Free $5/mo allowance."
  exit 1
fi

echo "==> Auditing existing apps in your Fly.io organization (remember $5/mo Free allowance is shared across org):"
fly apps list || true

sed -i.bak "s/^app = .*/app = \"$FLY_APP_NAME\"/" fly.toml && rm -f fly.toml.bak
if ! fly status -a "$FLY_APP_NAME" >/dev/null 2>&1; then
  fly apps create "$FLY_APP_NAME"
fi

echo "==> Allocating ONLY free --shared IPv4 and free Anycast IPv6 (NEVER paid $2/mo dedicated IPv4)..."
fly ips allocate-v4 --shared -a "$FLY_APP_NAME" || true
fly ips allocate-v6 -a "$FLY_APP_NAME" || true

if [ -f .env.local ]; then
  grep -v '^#' .env.local | grep -v '^$' | fly secrets import -a "$FLY_APP_NAME"
fi

echo "==> Building remotely with DOCKER_BUILD=1 and deploying..."
fly deploy --remote-only -a "$FLY_APP_NAME"

echo "==> Provisioning free Let's Encrypt single-hostname certs (first 10 free on Fly Free plan)..."
fly certs add "$DOMAIN" -a "$FLY_APP_NAME" || true
fly certs add "www.$DOMAIN" -a "$FLY_APP_NAME" || true

fly ips list -a "$FLY_APP_NAME"
fly certs setup "$DOMAIN" -a "$FLY_APP_NAME" || fly certs check "$DOMAIN" -a "$FLY_APP_NAME"
