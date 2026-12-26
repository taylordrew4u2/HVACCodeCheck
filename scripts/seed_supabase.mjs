// Idempotent catalog bulk-seeder for Supabase Free (`fault_codes` + `city_cost_benchmarks`).
// Reads `src/lib/seed-fallback.json` and upserts both public catalog tables using
// `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from `.env.local` (or process.env),
// then verifies public read counts with `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
// Never prints secret keys, tokens, or raw database error payloads.
import { existsSync, readFileSync } from 'node:fs'
import * as nodeUtil from 'node:util'
import { createClient } from '@supabase/supabase-js'

function fail(message) {
  console.error('Catalog seed failed: ' + message)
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

const localEnv = existsSync('.env.local')
  ? (typeof nodeUtil.parseEnv === 'function'
      ? nodeUtil.parseEnv(readFileSync('.env.local', 'utf8'))
      : fallbackParseEnv(readFileSync('.env.local', 'utf8')))
  : {}

const cfg = { ...localEnv, ...process.env }
const supabaseUrl = (cfg.NEXT_PUBLIC_SUPABASE_URL ?? '').trim()
const anonKey = (cfg.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '').trim()
const serviceKey = (cfg.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()

if (!supabaseUrl || !serviceKey || !anonKey || anonKey === serviceKey) {
  fail('A Supabase URL and distinct service and public keys are required')
}

let parsedUrl
try {
  parsedUrl = new URL(supabaseUrl)
} catch {
  fail('NEXT_PUBLIC_SUPABASE_URL is not a valid URL')
}
if (parsedUrl.protocol !== 'https:') {
  fail('NEXT_PUBLIC_SUPABASE_URL must use https:')
}

const catalog = JSON.parse(readFileSync('src/lib/seed-fallback.json', 'utf8'))
const codeRows = catalog.fault_codes.map(({ id: _omit, ...rest }) => rest)
const cityRows = catalog.city_cost_benchmarks.map(({ id: _omit, ...rest }) => rest)
const faultKey = c => [c.brand, c.code_slug].join('/')
const cityKey = c => [c.service_type, c.state_slug, c.city_slug].join('/')

if (codeRows.length < 240 || cityRows.length < 160 ||
    new Set(codeRows.map(faultKey)).size !== codeRows.length ||
    new Set(cityRows.map(cityKey)).size !== cityRows.length) {
  fail('Incomplete or duplicate catalog routes in the seed file')
}

const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

async function upsertInBatches(table, rows, onConflict, batchSize = 100) {
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize)
    const { error } = await admin.from(table).upsert(chunk, { onConflict })
    if (error) {
      fail(`Upsert into ${table} failed at batch ${Math.floor(i / batchSize) + 1} (code ${error.code || 'unknown'})`)
    }
  }
}

const reader = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } })

async function verifyPublicRows(table, expected, key) {
  // IDs and timestamps belong to PostgreSQL. Compare every authored field,
  // including nested JSON, independently of the order returned by PostgREST.
  const { data, count, error } = await reader.from(table)
    .select(Object.keys(expected[0]).join(','), { count: 'exact' })
  if (error || count !== expected.length || data?.length !== expected.length) {
    fail(`Expected exactly ${expected.length} readable ${table} rows, observed ${count ?? 'error'}`)
  }
  const byRoute = new Map(data.map(row => [key(row), row]))
  if (byRoute.size !== expected.length || expected.some(row => !nodeUtil.isDeepStrictEqual(row, byRoute.get(key(row))))) {
    fail(`Public ${table} content differs from the bundled catalog`)
  }
  return count
}

await upsertInBatches('fault_codes', codeRows, 'brand,equipment_type,code_slug')
const now = new Date().toISOString()
await upsertInBatches('city_cost_benchmarks', cityRows.map(row => ({ ...row, updated_at: now })), 'service_type,state_slug,city_slug')
const faultCount = await verifyPublicRows('fault_codes', codeRows, faultKey)
const cityCount = await verifyPublicRows('city_cost_benchmarks', cityRows, cityKey)

console.log(`[PASS] Seeded and verified Supabase catalog: ${faultCount} fault_codes, ${cityCount} city_cost_benchmarks.`)
