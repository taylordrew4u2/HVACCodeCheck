const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const readyCosts = '<h1 class="title">Regional HVAC Replacement Cost Examples</h1>'
const oldCosts = '<h1>Regional HVAC Replacement Cost Benchmarks</h1>'
const readyComparison = '<a href="/hvac-quote-comparison.pdf" download="">Download two-quote worksheet (PDF)</a><a href="/costs">Regional examples</a><div class="quote-score"></div>'
const oldComparison = '<div class="quote-score"></div><a href="/costs">Regional examples</a>'

async function simulate(path, responses, check, local = false) {
  const { verifyWithRolloutRetry } = await import('../scripts/verify-rollout.mjs')
  const result = { calls: 0, waits: [], logs: [] }
  try {
    result.value = await verifyWithRolloutRetry(path, async () => {
      const response = responses[Math.min(result.calls++, responses.length - 1)]
      await check(response)
      return response
    }, { local, wait: async ms => result.waits.push(ms), log: msg => result.logs.push(msg) })
  } catch (error) {
    result.error = error
  }
  return result
}

test('old costs heading is retried and the new actual heading passes', async () => {
  const { assertCostsHeading } = await import('../scripts/verify-rollout.mjs')
  const result = await simulate('/costs', [oldCosts, readyCosts], assertCostsHeading)
  assert.equal(result.value, readyCosts)
  assert.equal(result.calls, 2)
  assert.deepEqual(result.waits, [5000])
  assert.match(result.logs[0], /\/costs/)
})

test('existing quote-score alone cannot pass until the worksheet link is present', async () => {
  const { assertComparisonWorksheet } = await import('../scripts/verify-rollout.mjs')
  const result = await simulate('/quote-check', [oldComparison, oldComparison, readyComparison], assertComparisonWorksheet)
  assert.equal(result.value, readyComparison)
  assert.equal(result.calls, 3)
  assert.deepEqual(result.waits, [5000, 5000])
})

test('persistent missing heading and worksheet link still fail after six retries', async () => {
  const { assertCostsHeading, assertComparisonWorksheet } = await import('../scripts/verify-rollout.mjs')
  for (const [path, html, check, message] of [
    ['/costs', oldCosts, assertCostsHeading, /missing directory heading/],
    ['/quote-check', oldComparison, assertComparisonWorksheet, /Missing blank comparison worksheet/],
  ]) {
    const result = await simulate(path, [html], check)
    assert.match(result.error.message, message)
    assert.equal(result.calls, 7)
    assert.equal(result.waits.length, 6)
  }
})

test('local verification reports mismatches immediately and valid remote pages do not wait', async () => {
  const { assertCostsHeading } = await import('../scripts/verify-rollout.mjs')
  const bad = await simulate('/costs', [oldCosts, readyCosts], assertCostsHeading, true)
  assert.match(bad.error.message, /missing directory heading/)
  assert.equal(bad.calls, 1)
  assert.deepEqual(bad.waits, [])
  const good = await simulate('/costs', [readyCosts], assertCostsHeading)
  assert.equal(good.calls, 1)
  assert.deepEqual(good.waits, [])
})

test('PDF readiness validates status, MIME and bytes; a fake PDF never passes', async () => {
  const { verifyWithRolloutRetry, assertWorksheetPdf } = await import('../scripts/verify-rollout.mjs')
  const bytes = fs.readFileSync('public/hvac-quote-comparison.pdf')
  let requests = 0
  const responses = [
    () => new Response('Not found', { status: 404 }),
    () => new Response('<html/>', { headers: { 'Content-Type': 'text/html' } }),
    () => new Response('not a PDF', { headers: { 'Content-Type': 'application/pdf' } }),
    () => new Response(bytes, { headers: { 'Content-Type': 'application/pdf' } }),
  ]
  await verifyWithRolloutRetry('/hvac-quote-comparison.pdf', () => assertWorksheetPdf(responses[requests++]()), {
    wait: async () => {}, log: () => {},
  })
  assert.equal(requests, 4)
  requests = 0
  await assert.rejects(
    verifyWithRolloutRetry('/hvac-quote-comparison.pdf', () => {
      requests++
      return assertWorksheetPdf(responses[2]())
    }, { wait: async () => {}, log: () => {} }),
    /Worksheet is not a PDF/,
  )
  assert.equal(requests, 7)
})
