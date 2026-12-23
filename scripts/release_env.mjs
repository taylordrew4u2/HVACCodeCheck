// Release guard shared by the deploy scripts. It decides which .env.local settings
// may leave this machine and proves the Cloudflare bundle carries nothing else.
//
//   prepare <file>  validate .env.local and write the runtime secrets as JSON
//   dotenv          print the same runtime secrets as KEY=value lines
//   seal            strip non-public settings from the OpenNext bundle, then scan it
//
// Messages name settings and files only. Values are never printed.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as nodeUtil from 'node:util'

// The base settings sent to the host as secrets (AGENTS.md section 3).
const RUNTIME = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'CRON_SECRET']
// Public build-time settings that may stay in the bundle's env module.
const PUBLIC = ['NEXT_PUBLIC_SITE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_FALLBACK_PHONE', 'NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY']
const MARKETCALL_PUBLIC = ['NEXT_PUBLIC_MC_SITE_ID', 'NEXT_PUBLIC_MC_CAMPAIGN_ID']
const STRIPE_TRIGGER_KEYS = [
  'ENABLE_STRIPE_PAYMENTS',
  'STRIPE_EXPECTED_ACCOUNT_ID',
  'STRIPE_EXPECTED_MODE',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_WEBHOOK_PIN',
  'STRIPE_SECRET_KEY',
  'STRIPE_API_PIN',
]
const SECRET_NAME = /SECRET|KEY|TOKEN|PIN|PASSWORD/
const BUNDLE = '.open-next'
const ENV_MODULE = BUNDLE + '/cloudflare/next-env.mjs'

function fail(message) {
  throw new Error(message)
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

function readSettings() {
  let text
  try {
    text = readFileSync('.env.local', 'utf8')
  } catch {
    fail('.env.local not found')
  }
  return typeof nodeUtil.parseEnv === 'function' ? nodeUtil.parseEnv(text) : fallbackParseEnv(text)
}

function triStateFlag(env, name) {
  const raw = (env[name] ?? '').trim()
  if (raw === '') return null
  if (raw === 'true') return true
  if (raw === 'false') return false
  fail(`${name} must be empty (off), false, or exactly true`)
}

function verifyStripePin(kind, secret, pin, account, mode, pinSettingName) {
  if (!/^[a-f0-9]{64}$/.test(pin)) {
    fail(`${pinSettingName} must be a 64-character lowercase hex HMAC-SHA256 pin (run: npm run stripe:pins)`)
  }
  const expected = createHmac('sha256', secret)
    .update(`hvac-stripe-v1:${kind}:${account}:${mode}`)
    .digest()
  if (!timingSafeEqual(expected, Buffer.from(pin, 'hex'))) {
    fail(`${pinSettingName} does not match STRIPE_EXPECTED_ACCOUNT_ID and STRIPE_EXPECTED_MODE`)
  }
}

function validateGeneratedSecret(value, name) {
  const trimmed = (value ?? '').trim()
  if (trimmed.length < 32 || /^auto-generate/i.test(trimmed)) {
    fail(`${name} must be a generated secret of at least 32 characters: openssl rand -hex 32`)
  }
  return trimmed
}

function runtimeSettings(env) {
  const typedFlag = triStateFlag(env, 'ENABLE_TYPED_REPORTS')
  const marketcallFlag = triStateFlag(env, 'ENABLE_MARKETCALL')
  const stripeFlag = triStateFlag(env, 'ENABLE_STRIPE_PAYMENTS')
  const stripeActive = STRIPE_TRIGGER_KEYS.some(name => (env[name] ?? '').trim() !== '')

  const needsServiceRole = typedFlag === true || marketcallFlag === true || stripeActive
  const required = needsServiceRole ? [...RUNTIME, 'SUPABASE_SERVICE_ROLE_KEY'] : [...RUNTIME]

  if (stripeActive) {
    required.push(
      'STRIPE_EXPECTED_ACCOUNT_ID',
      'STRIPE_EXPECTED_MODE',
      'STRIPE_WEBHOOK_SECRET',
      'STRIPE_WEBHOOK_PIN',
    )
    const hasApiCreds = Boolean((env.STRIPE_SECRET_KEY ?? '').trim() || (env.STRIPE_API_PIN ?? '').trim())
    if (stripeFlag === true || hasApiCreds) {
      required.push('STRIPE_SECRET_KEY', 'STRIPE_API_PIN')
    }
  }

  if (marketcallFlag === true) {
    required.push(
      'NEXT_PUBLIC_MC_SITE_ID',
      'NEXT_PUBLIC_MC_CAMPAIGN_ID',
      'NEXT_PUBLIC_FALLBACK_PHONE',
      'CALL_POSTBACK_SECRET',
    )
  }

  const missing = [...new Set(required)].filter(name => !env[name]?.trim())
  if (missing.length) fail('Missing settings: ' + missing.join(', '))
  if (env.NEXT_PUBLIC_SITE_URL !== 'https://hvaccodecheck.com') fail('Wrong site URL')

  if (marketcallFlag !== true) {
    const switchedOn = MARKETCALL_PUBLIC.filter(name => env[name]?.trim())
    if (switchedOn.length) {
      fail('Off unless ENABLE_MARKETCALL=true. Remove from .env.local before building: ' + switchedOn.join(', '))
    }
  }

  let database
  try {
    database = new URL(env.NEXT_PUBLIC_SUPABASE_URL)
  } catch {
    fail('NEXT_PUBLIC_SUPABASE_URL is not a URL')
  }
  if (database.protocol !== 'https:') fail('NEXT_PUBLIC_SUPABASE_URL must use https')
  validateGeneratedSecret(env.CRON_SECRET, 'CRON_SECRET')

  const out = Object.fromEntries(RUNTIME.map(name => [name, env[name].trim()]))

  if (typedFlag === true) {
    out.ENABLE_TYPED_REPORTS = 'true'
    out.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY.trim()
  } else if (typedFlag === false) {
    out.ENABLE_TYPED_REPORTS = 'false'
  }

  if (stripeActive) {
    const account = env.STRIPE_EXPECTED_ACCOUNT_ID.trim()
    const mode = env.STRIPE_EXPECTED_MODE.trim()
    if (!/^acct_[A-Za-z0-9]+$/.test(account)) {
      fail('STRIPE_EXPECTED_ACCOUNT_ID must match ^acct_[A-Za-z0-9]+$')
    }
    if (mode !== 'test' && mode !== 'live') {
      fail('STRIPE_EXPECTED_MODE must be exactly test or live')
    }
    const webhookSecret = env.STRIPE_WEBHOOK_SECRET.trim()
    const webhookPin = env.STRIPE_WEBHOOK_PIN.trim()
    verifyStripePin('webhook', webhookSecret, webhookPin, account, mode, 'STRIPE_WEBHOOK_PIN')

    out.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY.trim()
    out.ENABLE_STRIPE_PAYMENTS = stripeFlag === true ? 'true' : 'false'
    out.STRIPE_EXPECTED_ACCOUNT_ID = account
    out.STRIPE_EXPECTED_MODE = mode
    out.STRIPE_WEBHOOK_SECRET = webhookSecret
    out.STRIPE_WEBHOOK_PIN = webhookPin

    const apiKey = (env.STRIPE_SECRET_KEY ?? '').trim()
    const apiPin = (env.STRIPE_API_PIN ?? '').trim()
    if (stripeFlag === true || apiKey || apiPin) {
      const keyPattern = mode === 'live' ? /^(sk|rk)_live_\S+$/ : /^(sk|rk)_test_\S+$/
      if (!keyPattern.test(apiKey)) {
        fail(`STRIPE_SECRET_KEY prefix does not match STRIPE_EXPECTED_MODE=${mode}`)
      }
      verifyStripePin('api', apiKey, apiPin, account, mode, 'STRIPE_API_PIN')
      out.STRIPE_SECRET_KEY = apiKey
      out.STRIPE_API_PIN = apiPin
    }

    const rawPrice = (env.STRIPE_AUDIT_PRICE_CENTS ?? '').trim()
    if (rawPrice !== '') {
      const cents = Number(rawPrice)
      if (!/^\d+$/.test(rawPrice) || !Number.isSafeInteger(cents) || cents < 50 || cents > 99999999) {
        fail('STRIPE_AUDIT_PRICE_CENTS must be an integer between 50 and 99999999')
      }
      out.STRIPE_AUDIT_PRICE_CENTS = String(cents)
    }
  }

  if (marketcallFlag === true) {
    const siteId = env.NEXT_PUBLIC_MC_SITE_ID.trim()
    const campaignId = env.NEXT_PUBLIC_MC_CAMPAIGN_ID.trim()
    if (!/^[1-9]\d*$/.test(siteId)) fail('NEXT_PUBLIC_MC_SITE_ID must be a positive numeric Marketcall site ID')
    if (!/^[1-9]\d*$/.test(campaignId)) fail('NEXT_PUBLIC_MC_CAMPAIGN_ID must be a positive numeric Marketcall campaign ID')
    const phone = env.NEXT_PUBLIC_FALLBACK_PHONE.trim()
    const digits = phone.replace(/\D/g, '')
    if (digits.length < 10 || digits.endsWith('8005550199')) {
      fail('NEXT_PUBLIC_FALLBACK_PHONE must be a real phone number (not the 8005550199 placeholder) when ENABLE_MARKETCALL=true')
    }
    const postbackSecret = validateGeneratedSecret(env.CALL_POSTBACK_SECRET, 'CALL_POSTBACK_SECRET')

    out.ENABLE_MARKETCALL = 'true'
    out.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY.trim()
    out.CALL_POSTBACK_SECRET = postbackSecret
    out.NEXT_PUBLIC_MC_SITE_ID = siteId
    out.NEXT_PUBLIC_MC_CAMPAIGN_ID = campaignId
    out.NEXT_PUBLIC_FALLBACK_PHONE = phone
    if (env.NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY?.trim()) {
      out.NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY = env.NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY.trim()
    }
  } else if (marketcallFlag === false) {
    out.ENABLE_MARKETCALL = 'false'
  }

  return out
}

function bundleAllowedSettings(env) {
  const allowed = [...PUBLIC]
  if (triStateFlag(env, 'ENABLE_TYPED_REPORTS') === true) {
    allowed.push('ENABLE_TYPED_REPORTS')
  }
  if (triStateFlag(env, 'ENABLE_MARKETCALL') === true) {
    allowed.push(...MARKETCALL_PUBLIC)
  }
  return allowed
}

// OpenNext writes every value from the .env files into this module and the Worker
// loads it into process.env. Keep only the public allow-list (plus explicitly enabled
// public flags/IDs) in every mode.
async function sealEnvModule(allowed) {
  const file = resolve(ENV_MODULE)
  let modes
  try {
    modes = await import(pathToFileURL(file).href)
  } catch {
    fail(ENV_MODULE + ' is missing or unreadable. The OpenNext output changed: review it before deploying.')
  }
  const removed = []
  let sealed = ''
  for (const [mode, values] of Object.entries(modes)) {
    const kept = {}
    for (const [name, value] of Object.entries(values ?? {})) {
      if (allowed.includes(name)) kept[name] = value
      else removed.push([name, value])
    }
    sealed += `export const ${mode} = ${JSON.stringify(kept)};\n`
  }
  writeFileSync(file, sealed)
  return removed
}

function walkFiles(dir) {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) results.push(...walkFiles(full))
    else if (entry.isFile()) results.push(full)
  }
  return results
}

// A second, layout-independent check: no private value may appear anywhere in the bundle.
function scanBundle(settings, allowed) {
  const needles = new Map()
  for (const [name, value] of settings) {
    if (allowed.includes(name) || !SECRET_NAME.test(name) || typeof value !== 'string' || value.trim().length < 8) continue
    needles.set(name + '=' + value.trim(), [name, Buffer.from(value.trim())])
  }
  const found = new Set()
  for (const file of walkFiles(BUNDLE)) {
    const bytes = readFileSync(file)
    for (const [name, needle] of needles.values()) if (bytes.includes(needle)) found.add(name + ' in ' + file)
  }
  if (found.size) fail('Private settings found in the bundle: ' + [...found].join('; '))
}

try {
  const [command, target] = process.argv.slice(2)
  if (command === 'prepare' && target) {
    writeFileSync(target, JSON.stringify(runtimeSettings(readSettings())))
  } else if (command === 'dotenv') {
    for (const [name, value] of Object.entries(runtimeSettings(readSettings()))) process.stdout.write(`${name}=${value}\n`)
  } else if (command === 'seal') {
    const env = readSettings()
    // Re-validate settings so `seal` never runs against an invalid configuration.
    runtimeSettings(env)
    const allowed = bundleAllowedSettings(env)
    const local = Object.entries(env)
    const removed = await sealEnvModule(allowed)
    // OpenNext also compiles .env and .env.<mode> files, so scan for what it removed as well.
    scanBundle([...local, ...removed], allowed)
    const names = [...new Set(removed.map(([name]) => name))].sort()
    console.log('Sealed bundle env. Removed: ' + (names.join(', ') || 'nothing') + '.')
  } else {
    fail('usage: release_env.mjs prepare <file> | dotenv | seal')
  }
} catch (error) {
  console.error('Release check failed: ' + error.message)
  process.exit(1)
}
