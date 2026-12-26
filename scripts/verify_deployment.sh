#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node --input-type=module - "${1:-https://hvaccodecheck.com}" <<'JS'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import http from 'node:http'
import * as nodeUtil from 'node:util'

const base = new URL(process.argv[2]).origin
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)
const canonical = local ? 'https://hvaccodecheck.com' : base
const headers = { 'User-Agent': 'HVACCodeCheck-Verify/1.4 (+https://hvaccodecheck.com)' }
const pages = new Map()
const pageHeaders = new Map()
const catalog = JSON.parse(readFileSync('src/lib/seed-fallback.json', 'utf8'))
const brands = new Set(catalog.fault_codes.map(code => code.brand))
const expectedPaths = new Set([
  '/', '/codes', '/costs', '/quote-check',
  ...Array.from(brands, brand => '/codes/' + brand),
  ...catalog.fault_codes.map(c => '/codes/' + c.brand + '/' + c.code_slug),
  ...catalog.city_cost_benchmarks.map(c => '/costs/' + c.service_type + '/' + c.state_slug + '/' + c.city_slug),
])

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

async function mapLimit(items, limit, worker) {
  let nextIndex = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++
      await worker(items[idx], idx)
    }
  })
  await Promise.all(runners)
}

async function get(path) {
  if (pages.has(path)) return pages.get(path)
  const response = await fetch(base + path, { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) })
  assert.equal(response.status, 200, path + ' returned ' + response.status)
  pageHeaders.set(path, response.headers)
  const body = await response.text()
  pages.set(path, body)
  return body
}
function checkCanonical(html, path, expected) {
  const markup = html.replace(/<script\b[^>]*>.*?<\/script>/gis, '')
  const links = markup.match(/<link\b[^>]*\srel=["']canonical["'][^>]*>/gi) || []
  assert.equal(links.length, expected === null ? 0 : 1, path + ' unexpected canonical count')
  if (expected !== null) {
    const href = links[0].match(/\shref=["']([^"']+)["']/i)?.[1]
    assert.equal(href && new URL(href).href, expected, path + ' wrong canonical link')
  }
}
async function sitemapPaths() {
  const xml = await get('/sitemap.xml')
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]))
  assert.equal(urls.length, (xml.match(/<url\b/g) || []).length, 'Missing sitemap locations')
  assert(urls.every(url => url.href === canonical + url.pathname && expectedPaths.has(url.pathname)), 'Unexpected sitemap URL')
  // Fetch paths against the test server, even though local sitemaps use the public origin.
  const paths = [...new Set(urls.map(url => url.pathname))]
  assert.equal(paths.length, urls.length, 'Duplicate sitemap URL')
  assert.equal(brands.size, 10, 'Unexpected brand count')
  assert.equal(expectedPaths.size, 4 + brands.size + catalog.fault_codes.length + catalog.city_cost_benchmarks.length, 'Duplicate catalog URL')
  assert.equal(paths.length, expectedPaths.size, 'Sitemap does not include every public catalog page')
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
    // Wait for the checklist update to propagate before checking all city pages.
    let main = await quoteContent('/')
    for (let attempt = 0; !local && !(await get('/quote-check')).includes('quote-score') && attempt < 6; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5000))
      pages.delete('/quote-check')
      pages.delete('/')
      main = await quoteContent('/')
    }
    assert.match(main, /<form\b[^>]*role="search".*type="search".*Filter by brand.*Find code/is, 'Missing homepage search')
    assert.match(main, /<details\b[^>]*id="quote".*?href="\/quote-check".*?<\/details>/is, 'Missing grouped checklist')
    assert.match(main, /href="\/costs"/, 'Missing replacement costs link')
    assert.doesNotMatch(main, /type="checkbox"/, 'Checklist should open on the comparison page')
    const html = await get('/')
    assert.match(html, /HVACCodeCheck/)
    assert.match(html, /favicon\.ico/, '/ missing favicon.ico link')
    assert.match(html, /og-card\.png/, '/ missing og-card.png OpenGraph image')
    const h = pageHeaders.get('/')
    assert.equal(h.get('x-content-type-options'), 'nosniff', '/ missing X-Content-Type-Options: nosniff')
    assert.equal(h.get('x-frame-options'), 'DENY', '/ missing X-Frame-Options: DENY')
  },
  async brandAssetsAnd404() {
    for (const [asset, expectedType] of [
      ['/favicon.ico', /icon/i],
      ['/icon.svg', /image\/svg\+xml/i],
      ['/apple-touch-icon.png', /image\/png/i],
      ['/og-card.png', /image\/png/i],
    ]) {
      const res = await fetch(base + asset, { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) })
      assert.equal(res.status, 200, asset + ' returned ' + res.status)
      assert.match(res.headers.get('content-type') || '', expectedType, asset + ' unexpected content-type')
      const bytes = await res.arrayBuffer()
      assert(bytes.byteLength > 200, asset + ' unexpectedly empty')
    }
    const miss = await fetch(base + '/codes/unlisted-oem-404-check', { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) })
    assert.equal(miss.status, 404, 'Unknown route returned ' + miss.status + ' instead of 404')
    const missHtml = await miss.text()
    checkCanonical(missHtml, '/codes/unlisted-oem-404-check', null)
    assert.match(missHtml, /Page or Fault Code Not Found/i, 'Custom 404 heading missing')
    assert.match(missHtml, /href="\/codes\/carrier"/, 'Custom 404 brand recovery links missing')
    assert.doesNotMatch(missHtml, /rel="canonical"/i, '404 page must not emit a canonical tag')
  },
  async directories() {
    const codesMain = await quoteContent('/codes')
    assert.match(codesMain, /<h1[^>]*>[^<]*error code/i, '/codes missing directory heading')
    assert.match(codesMain, /role="search".*type="search".*Brand.*Equipment/is, 'Missing code filters')
    const costsMain = await quoteContent('/costs')
    assert.match(costsMain, /Regional HVAC Replacement Cost Examples/i, '/costs missing directory heading')
    assert.match(costsMain, /role="search".*type="search".*Job type.*Find costs/is, 'Missing cost filters')
    // A directory that only emits links after a search would orphan catalog pages.
    const anchors = (codesMain + costsMain).matchAll(/<a\b[^>]*\shref="([^"]+)"/gi)
    const links = new Set([...anchors].map(m => m[1]))
    for (const path of expectedPaths) {
      if (/^\/(codes|costs)\//.test(path)) assert(links.has(path), 'Missing directory link to ' + path)
    }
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
    await mapLimit(paths, 8, async path => {
      const html = await get(path)
      checkCanonical(html, path, canonical + path)
      assert.match(html, /<main\b/i, path + ' missing main content')
      assert.doesNotMatch(html, /<meta\b[^>]*name="robots"[^>]*noindex/i, path + ' blocked from indexing')
    })
    console.log('Verified all ' + paths.length + ' sitemap URLs and canonical links.')
  },
  async legal() {
    for (const path of ['/privacy', '/terms']) checkCanonical(await get(path), path, canonical + path)
  },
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
    if (base === 'https://hvaccodecheck.com') {
      for (const path of ['/', '/sitemap.xml', '/codes/goodman/h1?from=http']) {
        const res = await fetch('http://hvaccodecheck.com' + path, { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) })
        assert([301, 308].includes(res.status), path + ' missing permanent HTTPS redirect: ' + res.status)
        assert.equal(res.headers.get('location'), base + path)
      }
    }
    const www = new URL(base)
    www.hostname = 'www.' + www.hostname
    const response = await fetch(www, { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) })
    assert.equal(response.status, 308)
    assert.equal(new URL(response.headers.get('location'), www).href, base + '/')
  },
  async checklists() {
    const compare = await quoteContent('/quote-check')
    assert.match(compare, /<a\b[^>]*\shref="\/hvac-quote-comparison\.pdf"[^>]*>[^<]*worksheet/i, 'Missing blank comparison worksheet')
    assert.match(compare, /href="\/costs"/, 'Missing regional examples link')
    const pdf = await fetch(base + '/hvac-quote-comparison.pdf', { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) })
    assert.equal(pdf.status, 200, 'Worksheet unavailable')
    assert.match(pdf.headers.get('content-type') || '', /^application\/pdf\b/i)
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-', 'Worksheet is not a PDF')
    const cities = (await sitemapPaths()).filter(path => /^\/costs\/[^/]+\/[^/]+\/[^/]+$/.test(path))
    assert(cities.length >= 160, 'Expected at least 160 city cost pages, got ' + cities.length)
    await mapLimit(['/quote-check', ...cities], 8, async (path) => {
      const main = await quoteContent(path)
      if (path !== '/quote-check') assert.match(main, /href="\/quote-check"/, path + ' missing comparison link')
      const boxes = main.match(/<input\b[^>]*\stype\s*=\s*["']?checkbox\b/gi) || []
      assert.equal(boxes.length, 9, path + ' expected nine checklist items')
      assert.doesNotMatch(main, /<input\b[^>]*\schecked\b/i, path + ' preselected a checklist answer')
      assert.match(main, /class="quote-score"/, path + ' missing review panel')
      if (expectTypedReports) {
        assert.match(main, /<button\b[^>]*>Use my answers/i, path + ' missing checklist handoff')
        assert.doesNotMatch(main, /<form\b/i, path + ' report form should wait for review')
        if (expectStripeSales) {
          const cents = Number(cfg.STRIPE_AUDIT_PRICE_CENTS || 1500)
          const price = '$' + (cents / 100).toFixed(cents % 100 ? 2 : 0)
          assert(main.replaceAll('<!-- -->', '').includes('optional full report costs ' + price + ' once'), path + ' wrong report price')
        }
      }
      assert.match(main, /<progress\b[^>]*aria-label="Scope score"/i, path + ' missing scope score')
      assert.match(main, /<button\b[^>]*>Clear answers<\/button>/i, path + ' missing clear button')
      assert.match(main, /<button\b[^>]*\sdisabled\b[^>]*>Print checklist<\/button>/i, path + ' print must start disabled')
      assert(main.includes('Check at least one item to print.'), path + ' missing print instructions')
      assert.doesNotMatch(await get(path), /<article\b[^>]*\bquote-print-sheet\b/i, path + ' has an empty printable sheet')
    })
  },
  async faultChecklists() {
    const codes = (await sitemapPaths()).filter(path => /^\/codes\/[^/]+\/[^/]+$/.test(path))
    assert(codes.length >= 240, 'Expected at least 240 fault detail pages, got ' + codes.length)
    await mapLimit(codes, 8, async (path) => {
      const main = await quoteContent(path)
      assert.match(main, /<a\b[^>]*\shref="\/quote-check"[^>]*>[^<]*checklist/i, path + ' missing checklist link')
    })
  }
}

if (expectTypedReports) {
  checks.typedReports = async () => {
    const path = '/quote-check/audit'
    const auditMain = await quoteContent(path)
    checkCanonical(await get(path), path, canonical + path)
    assert.match(auditMain, /HVAC Quote Scope Report/i, '/quote-check/audit missing heading')
    assert.match(auditMain, /<form\b/i, '/quote-check/audit missing form')
    assert.match(auditMain, /See my free summary/, 'Missing free report action')
    const auditHref = (await get('/quote-check/audit')).match(/<link\b[^>]*\brel="canonical"[^>]*>/i)?.[0]?.match(/\bhref="([^"]+)"/i)?.[1]
    assert(auditHref && new URL(auditHref).href === canonical + '/quote-check/audit', '/quote-check/audit wrong canonical link')
    const checkHtml = await get('/quote-check')
    assert.match(checkHtml, /href="\/quote-check\/audit"/, '/quote-check missing typed report CTA')
    const quote = (await quoteContent('/')).match(/<details\b[^>]*id="quote"[^>]*>(.*?)<\/details>/is)?.[1] || ''
    assert.match(quote, /href="\/quote-check\/audit"/, 'Missing private report link in homepage quote tools')
    if (expectStripeSales) assert.match(quote, /paid option/, 'Missing paid report notice')
    const directoryHeader = (await get('/codes')).match(/<header\b[^>]*>(.*?)<\/header>/is)?.[1] || ''
    assert.match(directoryHeader, /href="\/quote-check\/audit"/, 'Directory header missing Scope Report link')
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
      headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' },
      redirect: 'error',
      body: '{}',
      signal: AbortSignal.timeout(20000),
    })
    assert.equal(res.status, 400, '/api/checkout returned ' + res.status + ' (expected 400 when Stripe sales are active)')
    assert.match(res.headers.get('content-type') || '', /^application\/json(?:;|$)/i, 'Checkout did not return JSON')
    const validation = await res.json().catch(() => null)
    assert(validation?.error === 'Invalid report token', 'Checkout validation response was unexpected')
  }
}

for (const [name, check] of Object.entries(checks)) {
  try { await check(); console.log('[PASS]', name) }
  catch (error) { console.error('[FAIL]', name, error.message.slice(0,160)); process.exitCode = 1 }
}
JS
