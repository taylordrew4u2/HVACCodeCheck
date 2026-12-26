import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

// Remote releases can briefly serve the preceding Worker or asset. Only retry
// release-sensitive, read-only checks; a persistent mismatch is still fatal.
export async function verifyWithRolloutRetry(path, check, {
  local = false, wait = sleep, log = console.log,
} = {}) {
  const retries = local ? 0 : 6
  for (let attempt = 0; ; attempt++) {
    try {
      return await check()
    } catch (error) {
      if (attempt === retries) throw error
      const reason = String(error?.message || error).split("\n")[0].slice(0, 160)
      log(`[WAIT] ${path}: ${reason} (retry ${attempt + 1}/${retries} in 5s)`)
      await wait(5000)
    }
  }
}

export function assertCostsHeading(main) {
  assert.match(main, /<h1\b[^>]*>\s*Regional HVAC Replacement Cost Examples\s*<\/h1>/i, '/costs missing directory heading')
}

export function assertComparisonWorksheet(main) {
  assert.match(main, /<a\b[^>]*\shref="\/hvac-quote-comparison\.pdf"[^>]*>[^<]*worksheet/i, 'Missing blank comparison worksheet')
  assert.match(main, /href="\/costs"/, 'Missing regional examples link')
  assert.match(main, /class="quote-score"/, '/quote-check missing review panel')
}

export async function assertWorksheetPdf(pdf) {
  assert.equal(pdf.status, 200, 'Worksheet unavailable')
  assert.match(pdf.headers.get('content-type') || '', /^application\/pdf\b/i)
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-', 'Worksheet is not a PDF')
}
