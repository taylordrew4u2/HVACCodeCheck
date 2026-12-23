#!/usr/bin/env bash
set -euo pipefail
node --input-type=module - "${1:-https://hvaccodecheck.com}" <<'JS'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import http from 'node:http'
import * as nodeUtil from 'node:util'

const base = new URL(process.argv[2]).origin
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)
const canonical = local ? 'https://hvaccodecheck.com' : base
const headers = { 'User-Agent': 'HVACCodeCheck-Verify/1.2 (+https://hvaccodecheck.com)' }
const pages = new Map()
const pageHeaders = new Map()

function readLocalFlags() {
  if (!existsSync('.env.local')) return {}
  const text = readFileSync('.env.local', 'utf8')
  if (typeof nodeUtil.parseEnv === 'function') return nodeUtil.parseEnv(text)
  const out = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq !== -1) out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
  }
  return out
}

const cfg = { ...readLocalFlags(), ...process.env }
const expectTypedReports = (cfg.ENABLE_TYPED_REPORTS ?? '').trim() === 'true'
const expectStripeSales = (cfg.ENABLE_STRIPE_PAYMENTS ?? '').trim() === 'true'
const expectStripeWebhook = expectStripeSales || [
  'STRIPE_EXPECTED_ACCOUNT_ID',
  'STRIPE_EXPECTED_MODE',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_WEBHOOK_PIN',
].some(k => (cfg[k] ?? '').trim() !== '')
const expectMarketcall = (cfg.ENABLE_MARKETCALL ?? '').trim() === 'true'

async function get(path) {
  if (pages.has(path)) return pages.get(path)
  const response = await fetch(base + path, { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) })
  assert.equal(response.status, 200, path + ' returned ' + response.status)
  pageHeaders.set(path, response.headers)
  const body = await response.text()
  pages.set(path, body)
  return body
}
async function sitemapPaths() {
  const xml = await get('/sitemap.xml')
  const urls = [...xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]))
  assert(urls.every(url => url.origin === canonical), 'Unexpected sitemap origin')
  // Fetch paths against the test server, even though local sitemaps use the public origin.
  const paths = [...new Set(urls.map(url => url.pathname))]
  assert(paths.length >= 80, 'Expected at least 80 unique sitemap paths')
  return paths
}
async function quoteContent(path) {
  // Ignore Next.js hydration data and the shared navigation link to /quote-check.
  const html = (await get(path)).replace(/<script\b[^>]*>.*?<\/script>/gis, '')
  const main = html.match(/<main\b[^>]*>(.*?)<\/main>/is)?.[1]
  assert(main, path + ' missing main content')
  assert.doesNotMatch(html, /<input\b[^>]*\stype\s*=\s*["']?file\b/i, path + ' has a file input')
  const text = main.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
  assert.doesNotMatch(text, /\bupload (?:a|an|your|the|quote|pdf|photo)\b|click to select contractor/i, path + ' requests an upload')
  assert.doesNotMatch(text, /\bAI[- ](?:scope|quote|estimate|audit|analysis|powered)\b/i, path + ' advertises AI analysis')
  return main
}
const checks = {
  async homepage() {
    const html = await get('/')
    assert.match(html, /HVACCodeCheck/)
    const h = pageHeaders.get('/')
    assert.equal(h.get('x-content-type-options'), 'nosniff', '/ missing X-Content-Type-Options: nosniff')
    assert.equal(h.get('x-frame-options'), 'DENY', '/ missing X-Frame-Options: DENY')
  },
  async directories() {
    const codesMain = await quoteContent('/codes')
    assert.match(codesMain, /Error Codes/i, '/codes missing directory heading')
    const costsMain = await quoteContent('/costs')
    assert.match(costsMain, /Regional HVAC Replacement Cost Benchmarks/i, '/costs missing directory heading')
  },
  async database() { assert.equal(JSON.parse(await get('/api/health')).dbConnected, true) },
  async carrier() {
    const html = await get('/codes/carrier/code-33')
    const types = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)]
      .flatMap(m => JSON.parse(m[1])).map(item => item['@type'])
    assert(types.includes('FAQPage') && types.includes('TechArticle'))
  },
  async trane() {
    const html = await get('/codes/trane/5-blinks')
    assert(html.includes('Critical Safety Lockout') && html.includes('Immediate Precautions'))
    assert(!html.includes('Safe Homeowner Checks Before Calling Service'))
  },
  async phoenix() {
    const html = await get('/costs/ac-replacement/arizona/phoenix')
    assert(html.replaceAll('<!-- -->','').includes('$7,800'))
  },
  async sitemap() {
    const paths = await sitemapPaths()
    assert(paths.includes('/codes') && paths.includes('/costs'), 'Sitemap missing /codes or /costs')
  },
  async legal() { for (const path of ['/privacy','/terms','/disclosure']) await get(path) },
  async redirect() {
    if (local) {
      const response = await new Promise((resolve,reject) => {
        http.get(base, {headers:{...headers, Host:'www.hvaccodecheck.com'},signal:AbortSignal.timeout(20000)}, resolve).on('error',reject)
      })
      response.resume()
      assert.equal(response.statusCode, 308)
      assert.equal(response.headers.location, canonical + '/')
      return
    }
    const www = new URL(base)
    www.hostname = 'www.' + www.hostname
    const response = await fetch(www, { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) })
    assert.equal(response.status, 308)
    assert.equal(new URL(response.headers.get('location'), www).href, base + '/')
  },
  async checklists() {
    const cities = (await sitemapPaths()).filter(path => /^\/costs\/[^/]+\/[^/]+\/[^/]+$/.test(path))
    assert(cities.length >= 20, 'Expected at least 20 city cost pages')
    for (const path of ['/', '/quote-check', ...cities]) {
      const main = await quoteContent(path)
      const boxes = main.match(/<input\b[^>]*\stype\s*=\s*["']?checkbox\b/gi) || []
      assert.equal(boxes.length, 9, path + ' expected nine checklist items')
      assert.match(main, /<progress\b[^>]*aria-label="Scope score"/i, path + ' missing scope score')
      assert.match(main, /<button\b[^>]*>Clear answers<\/button>/i, path + ' missing clear button')
      assert.match(main, /<button\b[^>]*\sdisabled\b[^>]*>Print checklist<\/button>/i, path + ' print must start disabled')
      assert(main.includes('Check at least one item to print.'), path + ' missing print instructions')
      assert.doesNotMatch(await get(path), /<article\b[^>]*\bquote-print-sheet\b/i, path + ' has an empty printable sheet')
    }
  },
  async faultChecklists() {
    const codes = (await sitemapPaths()).filter(path => /^\/codes\/[^/]+\/[^/]+$/.test(path))
    assert(codes.length >= 60, 'Expected at least 60 fault detail pages')
    for (const path of codes) {
      const main = await quoteContent(path)
      assert.match(main, /<a\b[^>]*\shref="\/quote-check"[^>]*>[^<]*checklist/i, path + ' missing checklist link')
    }
  }
}

if (expectTypedReports) {
  checks.typedReports = async () => {
    const auditMain = await quoteContent('/quote-check/audit')
    assert.match(auditMain, /HVAC Quote Scope Report/i, '/quote-check/audit missing heading')
    assert.match(auditMain, /<form\b/i, '/quote-check/audit missing form')
    const checkHtml = await get('/quote-check')
    assert.match(checkHtml, /href="\/quote-check\/audit"/, '/quote-check missing typed report CTA')
  }
}

if (expectStripeWebhook) {
  checks.stripeWebhook = async () => {
    // An unsigned POST returns 400 only when webhookConfig() + HMAC pin verification succeeded
    // (a missing or mismatched secret/pin returns 503).
    const res = await fetch(base + '/api/webhooks/stripe', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(20000),
    })
    assert.equal(res.status, 400, '/api/webhooks/stripe returned ' + res.status + ' (expected 400 when webhook pin is active)')
  }
}

if (expectStripeSales) {
  checks.stripeCheckout = async () => {
    // An empty body returns 400 only when salesConfig() + API pin verification succeeded
    // (a disabled switch or mismatched API pin returns 503).
    const res = await fetch(base + '/api/checkout', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(20000),
    })
    assert.equal(res.status, 400, '/api/checkout returned ' + res.status + ' (expected 400 when Stripe sales are active)')
  }
}

if (expectMarketcall) {
  checks.marketcall = async () => {
    const carrierHtml = await get('/codes/carrier/code-33')
    assert.match(carrierHtml, /\bhvac-dni-phone\b/, '/codes/carrier/code-33 missing PayPerCallBanner hvac-dni-phone anchor')
    const phoenixHtml = await get('/costs/ac-replacement/arizona/phoenix')
    assert.match(phoenixHtml, /\bhvac-dni-phone\b/, 'Phoenix cost page missing PayPerCallBanner hvac-dni-phone anchor')
    const res = await fetch(base + '/api/webhooks/call-postback', {
      headers,
      signal: AbortSignal.timeout(20000),
    })
    assert.equal(res.status, 401, '/api/webhooks/call-postback returned ' + res.status + ' (expected 401 without token)')
  }
}

for (const [name, check] of Object.entries(checks)) {
  try { await check(); console.log('[PASS]', name) }
  catch (error) { console.error('[FAIL]', name, error.message.slice(0,160)); process.exitCode = 1 }
}
JS
