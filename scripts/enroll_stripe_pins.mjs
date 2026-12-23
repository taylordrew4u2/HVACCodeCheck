// Local, offline HMAC-SHA256 pin enrollment helper for Stripe direct-account settings
// (see tests/checkout.md). Reads .env.local, never makes network calls, and never prints
// STRIPE_WEBHOOK_SECRET or STRIPE_SECRET_KEY.
//
//   node scripts/enroll_stripe_pins.mjs          print non-secret pin lines
//   node scripts/enroll_stripe_pins.mjs --write  upsert pins into .env.local (mode 0600)
import { createHmac } from 'node:crypto'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import * as nodeUtil from 'node:util'

function fail(message) {
  console.error('Stripe pin enrollment failed: ' + message)
  process.exit(1)
}

function fallbackParseEnv(text) {
  const out = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const clean = line.startsWith('export ') ? line.slice(7).trim() : line
    const eq = clean.indexOf('=')
    if (eq === -1) continue
    const key = clean.slice(0, eq).trim()
    let val = clean.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    } else {
      const hash = val.indexOf(' #')
      if (hash !== -1) val = val.slice(0, hash).trim()
    }
    if (key) out[key] = val
  }
  return out
}

const envFile = process.env.HVAC_ENV_FILE || '.env.local'
let rawText
try {
  rawText = readFileSync(envFile, 'utf8')
} catch {
  fail(`${envFile} not found`)
}

const env = typeof nodeUtil.parseEnv === 'function' ? nodeUtil.parseEnv(rawText) : fallbackParseEnv(rawText)
const account = (env.STRIPE_EXPECTED_ACCOUNT_ID ?? '').trim()
const mode = (env.STRIPE_EXPECTED_MODE ?? '').trim()

if (!/^acct_[A-Za-z0-9]+$/.test(account)) {
  fail('STRIPE_EXPECTED_ACCOUNT_ID must match ^acct_[A-Za-z0-9]+$')
}
if (mode !== 'test' && mode !== 'live') {
  fail('STRIPE_EXPECTED_MODE must be exactly test or live')
}

const webhookSecret = (env.STRIPE_WEBHOOK_SECRET ?? '').trim()
const apiKey = (env.STRIPE_SECRET_KEY ?? '').trim()
if (!webhookSecret && !apiKey) {
  fail('Set STRIPE_WEBHOOK_SECRET (and optionally STRIPE_SECRET_KEY) in ' + envFile + ' first')
}

const computed = []
if (webhookSecret) {
  const pin = createHmac('sha256', webhookSecret)
    .update(`hvac-stripe-v1:webhook:${account}:${mode}`)
    .digest('hex')
  computed.push(['STRIPE_WEBHOOK_PIN', pin])
}
if (apiKey) {
  const keyPattern = mode === 'live' ? /^(sk|rk)_live_\S+$/ : /^(sk|rk)_test_\S+$/
  if (!keyPattern.test(apiKey)) {
    fail(`STRIPE_SECRET_KEY prefix does not match STRIPE_EXPECTED_MODE=${mode}`)
  }
  const pin = createHmac('sha256', apiKey)
    .update(`hvac-stripe-v1:api:${account}:${mode}`)
    .digest('hex')
  computed.push(['STRIPE_API_PIN', pin])
}

function upsertLine(content, key, value) {
  const pattern = new RegExp(`^(\\s*(?:export\\s+)?${key}\\s*=).*$`, 'm')
  if (pattern.test(content)) {
    return content.replace(pattern, `${key}=${value}`)
  }
  const suffix = content.endsWith('\n') ? '' : '\n'
  return `${content}${suffix}${key}=${value}\n`
}

if (process.argv.includes('--write')) {
  let updated = rawText
  for (const [key, pin] of computed) {
    updated = upsertLine(updated, key, pin)
  }
  writeFileSync(envFile, updated, { mode: 0o600 })
  try { chmodSync(envFile, 0o600) } catch { /* ignore on filesystems without chmod */ }
  console.log(`Updated ${computed.map(([k]) => k).join(', ')} in ${envFile} for ${account} (${mode}).`)
} else {
  for (const [key, pin] of computed) {
    process.stdout.write(`${key}=${pin}\n`)
  }
}
