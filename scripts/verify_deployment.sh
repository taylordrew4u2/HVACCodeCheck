#!/usr/bin/env bash
set -euo pipefail
node --input-type=module - "${1:-https://hvaccodecheck.com}" <<'JS'
import assert from 'node:assert/strict'
import http from 'node:http'
const base = new URL(process.argv[2]).origin
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)
const canonical = local ? 'https://hvaccodecheck.com' : base
async function get(path) {
  const response = await fetch(base + path, {redirect:'manual', signal:AbortSignal.timeout(20000)})
  assert.equal(response.status, 200, path + ' returned ' + response.status)
  return response.text()
}
const checks = {
  async homepage() { assert.match(await get('/'), /HVACCodeCheck/) },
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
    const xml = await get('/sitemap.xml')
    const urls = [...xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>/g)].map(m => m[1])
    assert(new Set(urls).size >= 80 && urls.every(url => new URL(url).origin === canonical))
  },
  async legal() { for (const path of ['/privacy','/terms','/disclosure']) await get(path) },
  async redirect() {
    if (local) {
      const response = await new Promise((resolve,reject) => {
        http.get(base, {headers:{Host:'www.hvaccodecheck.com'},signal:AbortSignal.timeout(20000)}, resolve).on('error',reject)
      })
      response.resume()
      assert.equal(response.statusCode, 308)
      assert.equal(response.headers.location, canonical + '/')
      return
    }
    const www = new URL(base)
    www.hostname = 'www.' + www.hostname
    const response = await fetch(www, {redirect:'manual', signal:AbortSignal.timeout(20000)})
    assert.equal(response.status, 308)
    assert.equal(new URL(response.headers.get('location'), www).href, base + '/')
  }
}
for (const [name, check] of Object.entries(checks)) {
  try { await check(); console.log('[PASS]', name) }
  catch (error) { console.error('[FAIL]', name, error.message.slice(0,160)); process.exitCode = 1 }
}
JS
