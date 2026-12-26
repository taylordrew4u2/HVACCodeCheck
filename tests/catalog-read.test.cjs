// Exercise the reader without a database or any external requests.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("typescript");
const seed = require("../src/lib/seed-fallback.json");
const { outputText } = ts.transpileModule(readFileSync("src/lib/supabase.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
});

function reader(query) {
  const env = { NEXT_PUBLIC_SUPABASE_URL: "https://catalog.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "public" };
  const sdk = {
    createClient: () => ({
      from(table) {
        return {
          select() { return this; }, order() { return this; },
          then(resolve, reject) { return Promise.resolve(query(table)).then(resolve, reject); },
        };
      },
    }),
  };
  const imports = { "@supabase/supabase-js": sdk, "./seed-fallback.json": seed };
  const lib = {};
  let now = 1000;
  new Function("exports", "require", "process", "Date", outputText)(lib,
    name => imports[name], { env }, { now: () => now });
  return { lib, env, advance: ms => { now += ms; } };
}

for (const [table, load] of [["fault_codes", "listAllFaultCodes"], ["city_cost_benchmarks", "listAllCityBenchmarks"]]) {
  test(table + " rejects a missing, duplicate or substituted public route even if row count matches", async () => {
    const rows = seed[table];
    const changed = { ...rows[0], ...(table === "fault_codes" ? { code_slug: "wrong" } : { city_slug: "wrong" }) };
    for (const data of [rows.slice(1), [rows[1], ...rows.slice(1)], [changed, ...rows.slice(1)]]) {
      const { lib } = reader(() => ({ data, error: null }));
      assert.equal(await lib[load](), rows);
    }
  });

  test(table + " caches a completed catalog by project and limits retries during an outage", async () => {
    let reads = 0;
    const remote = [...seed[table]].reverse();
    const { lib, env, advance } = reader(() => {
      if (++reads === 1) throw new Error("offline");
      return { data: remote, error: null };
    });
    assert.equal(await lib[load](), seed[table]);
    assert.equal(await lib[load](), seed[table]);
    assert.equal(reads, 1);
    advance(15001);
    assert.equal(await lib[load](), remote);
    assert.equal(await lib[load](), remote);
    assert.equal(reads, 2);
    env.NEXT_PUBLIC_SUPABASE_URL = "https://other.invalid";
    assert.equal(await lib[load](), remote);
    assert.equal(reads, 3);
  });
}

test("overlapping requests share only completed public rows, never another request's pending I/O", async () => {
  const pending = [];
  const { lib } = reader(() => new Promise(resolve => pending.push(resolve)));
  const first = lib.listAllFaultCodes();
  const second = lib.listAllFaultCodes();
  await Promise.resolve();
  assert.equal(pending.length, 2);
  const complete = [...seed.fault_codes].reverse();
  pending[1]({ data: complete, error: null });
  assert.equal(await second, complete);
  pending[0]({ data: [], error: null });
  assert.equal(await first, complete);
  assert.equal(await lib.listAllFaultCodes(), complete);
});

test("a seed build uses the reviewed bundle even if the old catalog has identical routes", async () => {
  let reads = 0;
  const { lib, env } = reader(() => { reads++; return { data: [], error: null }; });
  env.SEED_CATALOG = "true";
  assert.equal(await lib.listAllFaultCodes(), seed.fault_codes);
  assert.equal(await lib.listAllCityBenchmarks(), seed.city_cost_benchmarks);
  assert.equal(reads, 0);
});
