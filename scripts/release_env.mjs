// Release guard shared by the deploy scripts. It decides which .env.local settings
// may leave this machine and proves the Cloudflare bundle carries nothing else.
//
//   prepare <file>  validate .env.local and write the runtime secrets as JSON
//   dotenv          print the same runtime secrets as KEY=value lines
//   seal            strip non-public settings from the OpenNext bundle, then scan it
//
// Messages name settings and files only. Values are never printed.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as nodeUtil from 'node:util'

// The base settings sent to the host as secrets (AGENTS.md section 3).
const RUNTIME = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'CRON_SECRET']
// Public build-time settings that may stay in the bundle's env module.
const PUBLIC = ['NEXT_PUBLIC_SITE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_FALLBACK_PHONE', 'NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY']
// `next build` inlines these into browser code, which would switch call tracking on.
const OFF_THIS_RELEASE = ['NEXT_PUBLIC_MC_SITE_ID', 'NEXT_PUBLIC_MC_CAMPAIGN_ID']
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

function typedReportsRequested(env) {
  const raw = env.ENABLE_TYPED_REPORTS ?? ''
  if (raw === '' || raw.trim() === '') return false
  if (raw !== 'true') fail('ENABLE_TYPED_REPORTS must be empty (off) or exactly true')
  return true
}

function runtimeSettings(env) {
  const typedOn = typedReportsRequested(env)
  const required = typedOn ? [...RUNTIME, 'SUPABASE_SERVICE_ROLE_KEY'] : RUNTIME
  const missing = required.filter(name => !env[name]?.trim())
  if (missing.length) fail('Missing settings: ' + missing.join(', '))
  if (env.NEXT_PUBLIC_SITE_URL !== 'https://hvaccodecheck.com') fail('Wrong site URL')
  const switchedOn = OFF_THIS_RELEASE.filter(name => env[name]?.trim())
  if (switchedOn.length) fail('Off in this release. Remove from .env.local before building: ' + switchedOn.join(', '))
  let database
  try {
    database = new URL(env.NEXT_PUBLIC_SUPABASE_URL)
  } catch {
    fail('NEXT_PUBLIC_SUPABASE_URL is not a URL')
  }
  if (database.protocol !== 'https:') fail('NEXT_PUBLIC_SUPABASE_URL must use https')
  const cron = env.CRON_SECRET.trim()
  if (cron.length < 32 || /^auto-generate/i.test(cron)) {
    fail('CRON_SECRET must be a generated secret of at least 32 characters: openssl rand -hex 32')
  }
  const out = Object.fromEntries(RUNTIME.map(name => [name, env[name]]))
  if (typedOn) {
    out.ENABLE_TYPED_REPORTS = 'true'
    out.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY
  }
  return out
}

// OpenNext writes every value from the .env files into this module and the Worker
// loads it into process.env. Keep only the public allow-list (plus ENABLE_TYPED_REPORTS
// when explicitly enabled) in every mode.
async function sealEnvModule(allowTypedFlag) {
  const file = resolve(ENV_MODULE)
  let modes
  try {
    modes = await import(pathToFileURL(file).href)
  } catch {
    fail(ENV_MODULE + ' is missing or unreadable. The OpenNext output changed: review it before deploying.')
  }
  const allowed = allowTypedFlag ? [...PUBLIC, 'ENABLE_TYPED_REPORTS'] : PUBLIC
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
function scanBundle(settings) {
  const needles = new Map()
  for (const [name, value] of settings) {
    if (PUBLIC.includes(name) || !SECRET_NAME.test(name) || typeof value !== 'string' || value.trim().length < 8) continue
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
    const allowTypedFlag = typedReportsRequested(env)
    const local = Object.entries(env)
    const removed = await sealEnvModule(allowTypedFlag)
    // OpenNext also compiles .env and .env.<mode> files, so scan for what it removed as well.
    scanBundle([...local, ...removed])
    const names = [...new Set(removed.map(([name]) => name))].sort()
    console.log('Sealed bundle env. Removed: ' + (names.join(', ') || 'nothing') + '.')
  } else {
    fail('usage: release_env.mjs prepare <file> | dotenv | seal')
  }
} catch (error) {
  console.error('Release check failed: ' + error.message)
  process.exit(1)
}
