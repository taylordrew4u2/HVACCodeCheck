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
import { parseEnv } from 'node:util'

// The only settings sent to the host as secrets (AGENTS.md section 3).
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

function readSettings() {
  let text
  try {
    text = readFileSync('.env.local', 'utf8')
  } catch {
    fail('.env.local not found')
  }
  return parseEnv(text)
}

function runtimeSettings(env) {
  const missing = RUNTIME.filter(name => !env[name]?.trim())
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
  return Object.fromEntries(RUNTIME.map(name => [name, env[name]]))
}

// OpenNext writes every value from the .env files into this module and the Worker
// loads it into process.env. Keep only the public allow-list in every mode.
async function sealEnvModule() {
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
      if (PUBLIC.includes(name)) kept[name] = value
      else removed.push([name, value])
    }
    sealed += `export const ${mode} = ${JSON.stringify(kept)};\n`
  }
  writeFileSync(file, sealed)
  return removed
}

// A second, layout-independent check: no private value may appear anywhere in the bundle.
function scanBundle(settings) {
  const needles = new Map()
  for (const [name, value] of settings) {
    if (PUBLIC.includes(name) || !SECRET_NAME.test(name) || typeof value !== 'string' || value.trim().length < 8) continue
    needles.set(name + '=' + value.trim(), [name, Buffer.from(value.trim())])
  }
  const found = new Set()
  for (const entry of readdirSync(BUNDLE, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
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
    const local = Object.entries(readSettings())
    const removed = await sealEnvModule()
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
