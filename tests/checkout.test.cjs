// Node 22.13+; no Next bootstrap, dotenv, remote clients, or disk database.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { readFileSync } = require("node:fs");
const ts = require("typescript");
const Stripe = require("stripe");
const { NextResponse } = require("next/server");

const id = "11111111-1111-4111-8111-111111111111";
const other = "21111111-1111-4111-8111-111111111111";
const token = "a".repeat(48);
const secret = "synthetic-signature";
const directAccount = "acct_SyntheticOnly";
function syntheticConfig(mode = "test") {
  const key = "sk_" + mode + "_synthetic";
  const pin = (kind, value) => require("node:crypto").createHmac("sha256",value)
    .update(["hvac-stripe-v1",kind,directAccount,mode].join(":")).digest("hex");
  return { ENABLE_STRIPE_PAYMENTS:"true", STRIPE_SECRET_KEY:key, STRIPE_WEBHOOK_SECRET:secret,
    STRIPE_EXPECTED_MODE:mode, STRIPE_EXPECTED_ACCOUNT_ID:directAccount,
    STRIPE_WEBHOOK_PIN:pin("webhook",secret), STRIPE_API_PIN:pin("api",key) };
}
const migration = readFileSync("supabase/migrations/20261222_checkout_isolation.sql", "utf8");
const schema = readFileSync("supabase/schema.sql", "utf8");
let createSignal;
let ledger, db, failure, calls, sessions, writes, env, cookie, logs, replay;


function query(table) {
  assert.equal(table,"quote_audits");
  const where=[],args=[];
  return {
    select(){return this;},limit(){return this;},
    eq(k,v){where.push(k+"=?");args.push(v);return this;},
    neq(k,v){where.push(k+"<>?");args.push(v);return this;},
    async maybeSingle(){
      if(failure==="throw") throw Error(token);
      if(failure===(where.includes("id<>?")?"binding_check":"lookup")) return {error:Error(token)};
      const data=db.prepare("SELECT * FROM quote_audits WHERE "+where.join(" AND ")).get(...args);
      if(data)data.is_paid=Boolean(data.is_paid);
      return {data};
    },
  };
}
const client = {
  from: query,
  rpc(name, params) {
    if(name==="lookup_private_audit")return query("quote_audits").eq("access_token", params.report_token);
    if(name==="hvac_payment_candidates"){
      const data=db.prepare(`SELECT b.session AS session_id,a.amount,'usd' AS currency FROM bindings b
        JOIN attempts a USING(attempt) WHERE a.audit=? AND a.account=? AND a.live=?
        AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.session=b.session)
        ORDER BY b.rowid DESC LIMIT 5`).all(params.p_audit,params.p_account,+params.p_live);
      return {data};
    }
    assert.ok(["hvac_checkout_step","hvac_checkout_read","hvac_payment_event","hvac_settle_checkout_read"].includes(name));
    const stage=name==="hvac_settle_checkout_read"?"pay":name==="hvac_checkout_read"?params.p_action:({reserve:"reserve",rotate:"reserve",bind:"save",bind_paid:"save",bind_pending:"save",release:"release",paid:"pay",failed:"save"})[params.p_action??params.p_kind];
    if(failure==="unique_race" && stage==="save")return {error:{code:"23505"}};
    if(failure==="throw" || failure==="lookup" || failure===stage)return {error:Error(token)};
    const before=row().is_paid;
    const data=ledger.execute(name,params,failure);
    if(!before && row().is_paid)writes++;
    if(stage==="save" && failure==="save_lost_no_read"){failure="lookup";throw Error(token);}
    if(failure===stage+"_lost")throw Error(token);
    if(failure===stage+"_error_after_commit")return {error:Error(token)};
    return {data};
  },
};

class MockStripe {
  static webhooks = Stripe.webhooks;
  static createFetchHttpClient = Stripe.createFetchHttpClient;
  static clients = [];
  constructor(_key, config) {
    if (config) MockStripe.clients.push(config);
  }
  checkout = { sessions: {
    retrieve: async (sid, options) => {
      if (failure === "retrieve") throw new Error(token);
      const session = sessions.get(sid);
      if (session.payment_intent && typeof session.payment_intent==="object" && !options?.expand?.includes("payment_intent"))
        return {...session, payment_intent: session.payment_intent.id};
      return session;
    },
    create: async (params, options) => {
      calls.push({ params, options });
      if (failure === "stripe") throw new Error(token);
      if (failure === "busy") throw Object.assign(new Error(token),{code:"idempotency_key_in_use"});
      if (replay) return replay;
      const sid = "cs_" + options.idempotencyKey.split(":")[1];
      if (!sessions.has(sid)) sessions.set(sid, {
        object:"checkout.session", livemode:env.STRIPE_EXPECTED_MODE==="live", id: sid, mode: params.mode, metadata: params.metadata, amount_total: params.line_items[0].price_data.unit_amount,
        currency: params.line_items[0].price_data.currency, url: "https://checkout.stripe.com/" + sid,
        status: "open", payment_status: "unpaid", payment_intent:null,
      });
      const stored=sessions.get(sid);
      return createSignal ? {...stored,...createSignal} : stored;
    },
  }};
}

// Run the actual handlers with a closed module map and a synthetic environment.
const imports = {
  "next/navigation": { notFound: () => { throw new Error("NOT_FOUND"); } },
  "@/components/ReportActions": {ReportActions: () => null},
  "@/components/EditQuote": { EditQuote: () => null },
  "./PaymentStatus": {PaymentStatus: () => "synthetic status button"},
  "./UnlockButton": { UnlockButton: () => "synthetic buy button" },
  crypto: require("node:crypto"), "@/lib/gemini": {}, "@/lib/scorer": {}, "@/lib/quote-input": {},
  "node:crypto": require("node:crypto"), "next/server": { NextResponse },
  stripe: MockStripe, "@/lib/supabase": { getSupabaseAdmin: () => client },
  "next/headers": { cookies: async () => ({ get: name => cookie?.name === name ? cookie : undefined }) },
  "react/jsx-runtime": require("react/jsx-runtime"), "../report/[token]/Report": { Report: () => null },
};
function load(path) {
  const source = readFileSync("src/" + path, "utf8");
  const { outputText } = ts.transpileModule(source, { fileName: path, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
  }});
  const exports = {};
  new Function("exports","require","process","console",outputText)(exports, name => {
    assert.ok(Object.hasOwn(imports,name), name);
    return imports[name];
  }, { get env() { return env; } }, { error: (...args) => logs.push(args) });
  return exports;
}
const utils = imports["@/lib/checkout"] = load("lib/checkout.ts");
const checkout = load("app/api/checkout/route.ts").POST;
const reconcile = load("app/quote-check/return/status/route.ts").POST;
const webhook = load("app/api/webhooks/stripe/route.ts").POST;
imports["./Report"] = load("app/quote-check/report/[token]/Report.tsx");
const report = load("app/quote-check/report/[token]/page.tsx").default;
const back = load("app/quote-check/return/page.tsx").default;
const start = (value = token, expectedCents = 1500) => checkout(new Request("https://untrusted.invalid", { method:"POST", body: JSON.stringify({token:value,expectedCents}) }));
const resume = (overrides = {}) => checkout(new Request("https://hvaccodecheck.com/api/checkout", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ resumeToken: token, expectedCents: 1500, ...overrides }),
}));
const row = () => db.prepare("SELECT * FROM quote_audits WHERE id=?").get(id);
const paid = () => ({ ...sessions.get(row().stripe_session_id), status:"complete", payment_status:"paid",
  payment_intent:"pi_"+row().stripe_session_id.replace(/[^a-z0-9]/gi,"") });
function send(object, type = "checkout.session.completed", invalid = false, envelope = {}) {
  const payload = JSON.stringify({object:"event",livemode:false,type, data:{object},...envelope});
  const signature = Stripe.webhooks.generateTestHeaderString({payload, secret});
  return webhook(new Request("https://example.invalid", {
    method:"POST", body: payload, headers: {"stripe-signature": invalid ? "bad" : signature},
  }));
}

beforeEach(() => {
  MockStripe.clients.length = 0;
  env = syntheticConfig();
  createSignal=null; replay=null; calls=[]; sessions=new Map(); failure=null; writes=0; cookie=null; logs=[];
  db = new DatabaseSync(":memory:");
  // Independent fixture only. Never run migration SQL in this suite.
  db.exec(`CREATE TABLE reviews(audit_id text,observed_session_id text,bound_attempt text not null,bound_session_id text,
    observed_amount integer,bound_amount integer,live_mode integer,resolved_at text,
    primary key(audit_id,observed_session_id,bound_attempt))`);
  db.exec(`CREATE TABLE quote_audits(
    id text primary key, access_token text unique, is_paid integer default 0,
    stripe_session_id text, checkout_attempt text unique, checkout_reserved_at text, checkout_failed_intent text,
    checkout_amount integer, checkout_currency text, expires_at text
  )`);
  db.prepare("INSERT INTO quote_audits(id,access_token,expires_at) VALUES(?,?,?)")
    .run(id,token,new Date(Date.now()+86400000).toISOString());
  db.prepare("INSERT INTO quote_audits(id,access_token,is_paid,stripe_session_id) VALUES(?,?,1,'legacy')")
    .run(other,"b".repeat(48));
  ledger=require("./ledger-fixture.cjs").ledgerFixture(db);
});
afterEach(() => {
  db.close();
  for (const entry of logs) {
    assert.equal(entry.length,3);
    assert.equal(entry[0],"hvac_checkout");
    assert.match(entry[1],/^[a-z_]{1,32}$/);
    assert.match(entry[2],/^(?:-|[0-9a-f]{20})$/);
    assert.ok(!JSON.stringify(entry).includes(token));
  }
});

test("static schema parity only and legacy paid re-entry", async () => {
  const timing = readFileSync("supabase/migrations/20261223_checkout_reservation_time.sql","utf8");
  const asyncFailure = readFileSync("supabase/migrations/20261224_checkout_async_failure.sql","utf8");
  const review=readFileSync("supabase/migrations/20261225_checkout_review.sql","utf8");
  const unique = readFileSync("supabase/migrations/20261226_checkout_session_uniqueness.sql","utf8");
  const history=readFileSync("supabase/migrations/20261227_checkout_ledger.sql","utf8");
  const upgrade=readFileSync("supabase/migrations/20261228_review_shape_upgrade.sql","utf8");
  const recovery = readFileSync("supabase/migrations/20261229_checkout_reconciliation.sql","utf8");
  const pending=readFileSync("supabase/migrations/20261230_checkout_pending.sql","utf8");
  const paidRead=readFileSync("supabase/migrations/20261231_checkout_paid_read.sql","utf8");
  assert.ok(schema.endsWith(migration + timing + asyncFailure + review + unique + history + upgrade + recovery + pending + paidRead));
  for (const text of [migration,timing,asyncFailure,review,unique,history,upgrade,recovery,pending,paidRead]) assert.match(text,/^BEGIN;[\s\S]*COMMIT;\s*$/);
  assert.deepEqual(await (await start("b".repeat(48))).json(),{paid:true});
  assert.equal(calls.length,0);
});

test("disabled by default even with keys; no upload activation", async () => {
  delete env.ENABLE_STRIPE_PAYMENTS;
  assert.equal((await start()).status,503);
  assert.equal((await send({})).status,200);
  assert.equal(writes,0);
  assert.equal(calls.length,0);
  env.GEMINI_API_KEY = env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  assert.equal((await load("app/api/audit/route.ts").POST({})).status,503);
});

for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded"]) {
  test("sales paused: outstanding session settles exactly once via " + type, async () => {
    assert.equal((await start()).status,200);
    const session = paid();
    env.ENABLE_STRIPE_PAYMENTS = "false";
    assert.equal((await start()).status,503);
    assert.equal(calls.length,1);
    delete env.ENABLE_STRIPE_PAYMENTS;
    delete env.STRIPE_SECRET_KEY;
    assert.equal((await send(session,type,true)).status,400);
    assert.equal((await send({...session,id:"cs_wrong_binding"},type)).status,503);
    assert.equal((await send({...session,payment_status:"unpaid"},type)).status,type==="checkout.session.completed"?200:503);
    assert.equal((await send({...session,metadata:{site_id:"other"}},type)).status,200);
    delete env.STRIPE_WEBHOOK_SECRET;
    assert.equal((await send(session,type)).status,503);
    env.STRIPE_WEBHOOK_SECRET = secret;
    failure = "pay";
    assert.equal((await send(session,type)).status,503);
    assert.equal(row().is_paid,0);
    failure = null;
    const results = await Promise.all([send(session,type),send(session,type)]);
    assert.ok(results.every(r => r.status === 200));
    assert.equal(row().is_paid,1);
    assert.equal(writes,1);
  });
}

test("checkout creation and status use bounded fetch requests on Workers", async () => {
  assert.equal((await start()).status, 200);
  await statusRequest();
  assert.equal(MockStripe.clients.length, 2);
  for (const [index, config] of MockStripe.clients.entries()) {
    assert.equal(config.httpClient.getClientName(), "fetch");
    assert.equal(config.maxNetworkRetries, 0);
    assert.equal(config.timeout, [10000, 5000][index]);
  }
});

test("resume rejects mixed requests and cannot reserve or retry an unbound checkout", async () => {
  assert.equal((await resume({ token })).status, 400);
  assert.equal((await resume({ resumeToken: "invalid" })).status, 400);
  assert.equal((await resume()).status, 409);
  assert.equal(row().checkout_attempt, null);
  assert.equal(calls.length, 0);

  failure = "stripe";
  assert.equal((await start()).status, 503);
  failure = null;
  const reserved = row();
  assert.ok(reserved.checkout_attempt);
  assert.equal(reserved.stripe_session_id, null);
  const result = await resume();
  assert.equal(result.status, 409);
  assert.equal((await result.json()).url, undefined);
  assert.equal(result.headers.get("set-cookie"), null);
  assert.deepEqual(row(), reserved);
  assert.equal(calls.length, 1);
});

test("resume recovers a lost response only after rechecking the bound Stripe session and price", async () => {
  const original = await start();
  assert.equal(original.status, 200);
  const { url } = await original.json();
  assert.equal((await resume({ expectedCents: 1 })).status, 409);
  failure = "retrieve";
  assert.equal((await resume()).status, 503);
  failure = null;
  const recovered = await resume();
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), { url });
  assert.match(recovered.headers.get("cache-control"), /no-store/);
  const returned = recovered.cookies.get(utils.RETURN_COOKIE + id);
  assert.ok(returned.secure && returned.httpOnly && utils.validReturn(returned.value, token));
  assert.equal(calls.length, 1);
  assert.equal(records("facts").filter(f => f.kind === "issued").length, 1);
});

test("resume refuses attached intents, expired sessions and existing holds without rotating", async () => {
  await start();
  const original = row();
  const session = sessions.get(original.stripe_session_id);
  for (const patch of [
    { payment_intent: "pi_waiting" },
    { status: "expired", payment_intent: null },
    { status: "complete", payment_intent: null },
    { status: "open", payment_intent: null }, // pending fact survives a contradictory read
  ]) {
    Object.assign(session, patch);
    const result = await resume();
    assert.equal(result.status, 409);
    assert.equal((await result.json()).url, undefined);
    assert.equal(result.headers.get("set-cookie"), null);
    assert.deepEqual(row(), original);
  }
  assert.ok(records("facts").some(f => f.kind === "pending"));
  assert.equal(calls.length, 1);
  assert.equal(records("attempts").length, 1);
});

test("resume cannot grant access from an unverified paid snapshot or discard its read hold", async () => {
  await start();
  const session = sessions.get(row().stripe_session_id);
  Object.assign(session, paid());
  const observed = await resume();
  assert.equal(observed.status, 409);
  assert.equal((await observed.json()).url, undefined);
  const holds = records("checkout_reads");
  assert.equal(holds.length, 1);
  Object.assign(session, { status: "open", payment_status: "unpaid", payment_intent: null });
  assert.equal((await resume()).status, 409);
  assert.deepEqual(records("checkout_reads"), holds);
  assert.equal(writes, 0);
  assert.equal(calls.length, 1);
});

test("resume recognizes a confirmed payment without issuing another URL or checkout", async () => {
  await start();
  assert.equal((await send(paid())).status, 200);
  const result = await resume();
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { paid: true });
  assert.equal(result.headers.get("set-cookie"), null);
  assert.equal(calls.length, 1);
  assert.equal(writes, 1);
});

test("Stripe describes the report without promising a document audit or a fixed question count", async () => {
  assert.equal((await start()).status, 200);
  const product = calls[0].params.line_items[0].price_data.product_data;
  assert.match(product.name, /HVACCodeCheck.*Report/);
  assert.match(product.description, /questions to ask your contractor/);
  assert.doesNotMatch(product.name + " " + product.description, /audit|line-by-line|\d/i);
});

test("trusted return URL, signed expiring browser reference and no report token sent to Stripe", async () => {
  const res = await start();
  assert.equal(res.status,200);
  const {params} = calls[0];
  assert.deepEqual(params.metadata,{site_id:"hvaccodecheck.com",audit_id:id});
  assert.equal(params.success_url,"https://hvaccodecheck.com/quote-check/return?ref="+id);
  assert.equal(params.cancel_url,params.success_url);
  assert.ok(!JSON.stringify(calls).includes(token));
  assert.ok(!JSON.stringify(await res.json()).includes(token));
  assert.equal(row().checkout_amount,1500);
  cookie = res.cookies.get(utils.RETURN_COOKIE+id);
  assert.ok(cookie.secure && cookie.httpOnly && cookie.sameSite==="lax" && !cookie.value.includes(token));
  const render = ref => back({searchParams:Promise.resolve({ref})});
  assert.equal((await render(id)).props.children[1].props.readOnly,true);
  assert.equal((await render(other)).type,"p");
  cookie.value = utils.signReturn(id,token,Date.now()-1);
  assert.equal((await render(id)).type,"p");
  cookie.value = utils.signReturn(id,"wrong",Date.now()+10000);
  assert.equal((await render(id)).type,"p");
});

test("foreign, legacy, mismatched, incomplete and unpaid events cannot unlock", async () => {
  await start();
  const good = paid();
  for (const patch of [
    {metadata:null}, {metadata:{access_token:token}}, {metadata:{...good.metadata,site_id:"other"}},
    {payment_status:"unpaid"},
  ]) assert.equal((await send({...good,...patch})).status,200);
  assert.equal(logs.length,0);
  for (const patch of [
    {metadata:{...good.metadata,audit_id:other}}, {metadata:{site_id:"hvaccodecheck.com"}},
    {id:"cs_other"}, {amount_total:1}, {amount_total:null}, {currency:"eur"}, {mode:"subscription"},
    {status:"open"}, {payment_status:"no_payment_required"},
  ]) assert.equal((await send({...good,...patch})).status,503);
  assert.equal((await send(good,"payment_intent.succeeded")).status,200);
  assert.equal((await send(good,undefined,true)).status,400);
  db.exec("UPDATE quote_audits SET checkout_attempt=NULL");
  await send(good);
  assert.equal(writes,0);
  assert.equal(row().is_paid,0);
  assert.equal(row().stripe_session_id,good.id);
});

test("concurrent start, open reuse, simultaneous deliveries, price snapshot and paid re-entry", async () => {
  const results = await Promise.all([start(),start()]);
  assert.ok(results.some(r => r.status===200));
  assert.equal((await start()).status,200);
  assert.equal(sessions.size,1);
  env.STRIPE_AUDIT_PRICE_CENTS="2500";
  const good=paid();
  const responses = await Promise.all([send(good),send(good),send(good,"checkout.session.async_payment_succeeded")]);
  assert.ok(responses.every(r => r.status===200));
  assert.equal(writes,1);
  assert.equal(row().is_paid,1);
  assert.deepEqual(await (await start()).json(),{paid:true});
  assert.equal(sessions.size,1);
});

for(const intent of [null,"pi_waiting"]){
  test("checkout observes complete/unpaid before apparent expiry, intent="+intent, async () => {
    await start();
    const old=paid();
    const session=sessions.get(old.id);
    Object.assign(session,{status:"complete",payment_intent:intent});
    const result=await start();
    assert.equal(result.status,409);
    assert.equal((await result.json()).url,undefined);
    assert.equal(result.headers.get("set-cookie"),null);
    assert.equal(records("facts").filter(f=>f.kind==="pending").length,1);
    assert.equal(records("checkout_reads").length,0);
    for(const status of ["expired","open"]){
      Object.assign(session,{status,payment_intent:null});
      assert.equal((await start()).status,409);
      assert.equal(row().stripe_session_id,old.id);
    }
    assert.equal(calls.length,1);
    assert.equal(records("payments").length,0);
    delete env.ENABLE_STRIPE_PAYMENTS;
    assert.equal((await send(old,successType)).status,200);
    assert.equal(writes,1);
    assert.ok(records("facts").some(f=>f.kind==="pending"));
  });
}

for(const fault of ["pending","pending_rollback","pending_lost","pending_error_after_commit"]){
  test("failed pending observation holds retries after "+fault,async()=>{
    await start();
    const old=paid();
    const session=sessions.get(old.id);
    session.status="complete";
    failure=fault;
    const response=await start();
    assert.equal(response.status,503);
    assert.equal((await response.json()).url,undefined);
    assert.equal(response.headers.get("set-cookie"),null);
    const committed=fault==="pending_lost" || fault==="pending_error_after_commit";
    assert.equal(records("checkout_reads").length,committed?0:1);
    assert.equal(records("facts").some(f=>f.kind==="pending"),committed);
    failure=null;
    session.status="expired";
    assert.equal((await start()).status,409);
    assert.equal(calls.length,1);
    assert.equal(row().stripe_session_id,old.id);
    assert.equal((await send(old)).status,200);
    assert.equal(writes,1);
  });
}

test("failed read reservation cannot issue a URL or replace a session",async()=>{
  await start();
  const old=row().stripe_session_id;
  failure="begin";
  for(const status of ["open","expired"]){
    sessions.get(old).status=status;
    const response=await start();
    assert.equal(response.status,503);
    assert.equal((await response.json()).url,undefined);
  }
  assert.equal(calls.length,1);
  assert.equal(row().stripe_session_id,old);
});

test("retryable errors, safe responses and stable idempotency across failed persistence", async () => {
  assert.equal((await start("bad")).status,400);
  assert.equal((await start("c".repeat(48))).status,404);
  for (failure of ["lookup","reserve","stripe","save"]) {
    const res = await start();
    assert.equal(res.status,503);
    assert.ok(!(await res.text()).includes(token));
    assert.equal(row().stripe_session_id,null);
  }
  failure=null;
  const results=await Promise.all([start(),start()]);
  assert.ok(results.some(r => r.status===200));
  assert.equal(new Set(calls.map(c => c.options.idempotencyKey)).size,1);
  assert.equal(sessions.size,1);
  for (failure of ["pay","throw"]) {
    assert.equal((await send(paid())).status,503);
    assert.equal((await send({metadata:{site_id:"other"}})).status,200);
    assert.equal(row().is_paid,0);
  }
  failure=null;
  assert.equal((await send(paid())).status,200);
  assert.equal(writes,1);
});

test("installed Supabase client puts capability in POST body only and emits guarded update", async () => {
  const requests = [];
  const {createClient} = require("@supabase/supabase-js");
  const sb = createClient("https://example.invalid","synthetic", {
    auth: {persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global: {fetch: async (url, init) => {
      requests.push({url:new URL(url),method:init.method,body:init.body && JSON.parse(init.body)});
      return Response.json([]);
    }},
  });
  const original = imports["@/lib/supabase"].getSupabaseAdmin;
  imports["@/lib/supabase"].getSupabaseAdmin = () => sb;
  try {
    assert.equal((await start()).status,404);
    const lookup = requests[0];
    assert.equal(lookup.method,"POST");
    assert.equal(lookup.url.pathname,"/rest/v1/rpc/lookup_private_audit");
    assert.ok(!lookup.url.href.includes(token));
    assert.deepEqual(lookup.body,{report_token:token});
    await send({object:"checkout.session",livemode:false,id:"cs_test",metadata:{site_id:utils.SITE,audit_id:id},mode:"payment",
      status:"complete",payment_status:"paid",payment_intent:"pi_sample",currency:"usd",amount_total:1500});
    assert.equal(requests[1].method,"GET");
    assert.deepEqual(Object.fromEntries(requests[1].url.searchParams),{
      select:"id",stripe_session_id:"eq.cs_test",id:"neq."+id,limit:"1",
    });
    assert.equal(requests[2].method,"POST");
    assert.equal(requests[2].url.pathname,"/rest/v1/rpc/hvac_payment_event");
    assert.deepEqual(requests[2].body,{p_kind:"paid",p_audit:id,p_account:directAccount,p_live:false,
      p_amount:1500,p_currency:"usd",p_session:"cs_test",p_intent:"pi_sample"});
  } finally {
    imports["@/lib/supabase"].getSupabaseAdmin = original;
  }
});

test("legacy review never treats metadata alone as authorization", async () => {
  const {reviewLegacy} = require("./legacy-review.cjs");
  const legacy = {id:"cs_old",metadata:{audit_id:id,access_token:token},account:"shared",
    livemode:false,amount_total:1500,currency:"usd",mode:"payment",status:"complete",
    payment_status:"paid",refunded:false,disputed:false};
  const evidence = {source:"independent HVAC checkout record",sessionId:legacy.id,
    auditId:id,account:"shared",live:false,amount:1500,currency:"usd",uniqueMapping:true};
  const audit = {id,is_paid:false};
  assert.equal(reviewLegacy(null,null,null),"no candidate");
  assert.equal(reviewLegacy(null,legacy,audit),"hold");
  for (const patch of [{sessionId:"cs_wrong"},{amount:1},{account:"foreign"},{live:true},
    {auditId:other},{uniqueMapping:false},{source:"webhook"}])
    assert.equal(reviewLegacy({...evidence,...patch},legacy,audit),"hold");
  assert.equal(reviewLegacy(evidence,{...legacy,refunded:true},audit),"hold");
  assert.equal(reviewLegacy(evidence,{...legacy,status:"open"},audit),"monitor");
  assert.equal(reviewLegacy(evidence,legacy,audit),"manual approval required");
  assert.equal(reviewLegacy(evidence,legacy,{...audit,is_paid:true,stripe_session_id:legacy.id}),"existing access only");
  assert.equal((await send(legacy)).status,200);
  assert.equal(writes,0);
  assert.equal(logs.length,0);
});

test("a newly written database timestamp just ahead of the Worker can finish on the first click", async () => {
  const rpc = client.rpc;
  let stamp = 0;
  client.rpc = (name, params) => {
    const result = rpc(name, params);
    if (params.p_action === "reserve") {
      stamp = Date.now() + 50;
      db.prepare("UPDATE quote_audits SET checkout_reserved_at=? WHERE id=?").run(new Date(stamp).toISOString(), id);
      db.prepare("UPDATE attempts SET stamp=? WHERE audit=?").run(stamp, id);
    }
    return result;
  };
  try {
    assert.equal((await start()).status, 200);
    assert.ok(stamp > 0 && Date.now() >= stamp);
    assert.equal(calls.length, 1);
    assert.equal(Date.parse(row().checkout_reserved_at), stamp);
  } finally { client.rpc = rpc; }
});

test("stale, undated and future reservations never reach create after failed save", async () => {
  failure="save";
  assert.equal((await start()).status,503);
  const attempt=row().checkout_attempt;
  failure=null;
  sessions.clear(); // simulate loss of any provider idempotency history
  for (const stamp of [null,"bad",new Date(Date.now()+60000).toISOString(),
    new Date(Date.now()-utils.RETRY_WINDOW_MS).toISOString(),new Date(Date.now()-172800000).toISOString()]) {
    db.prepare("UPDATE quote_audits SET checkout_reserved_at=? WHERE id=?").run(stamp,id);
    assert.equal((await start()).status,409);
    assert.equal(row().checkout_attempt,attempt);
    assert.equal(logs.at(-1)[1],"reservation_review");
  }
  assert.equal(calls.length,1);
});

test("owned zero-row anomalies retry, exact duplicates are quiet", async () => {
  await start();
  const session=paid();
  for (const [patch,reason] of [
    [{id:"cs_conflict"},"payment_review"],[{amount_total:42},"price_conflict"],
    [{id:"cs_no_owner",metadata:{...session.metadata,audit_id:"31111111-1111-4111-8111-111111111111"}},"missing_report"],
  ]) {
    assert.equal((await send({...session,...patch})).status,503);
    assert.equal(logs.at(-1)[1],reason);
  }
  failure="lookup";
  assert.equal((await send({...session,id:"cs_wrong"})).status,503);
  assert.equal(logs.at(-1)[1],"database_error");
  failure=null;
  db.exec("CREATE TRIGGER ignore_pay BEFORE UPDATE ON quote_audits BEGIN SELECT RAISE(IGNORE); END");
  assert.equal((await send(session)).status,503);
  assert.equal(logs.at(-1)[1],"database_error");
  db.exec("DROP TRIGGER ignore_pay");
  const count=logs.length;
  assert.equal((await send(session)).status,200);
  assert.equal((await send(session)).status,200);
  assert.equal(writes,1);
  assert.equal(logs.length,count);
});

test("expired reports preserve access and settlement but cannot start or resume checkout", async () => {
  await start();
  const session=paid();
  for (const stamp of [null,"bad",new Date(Date.now()-1000).toISOString()]) {
    db.prepare("UPDATE quote_audits SET expires_at=? WHERE id=?").run(stamp,id);
    assert.equal((await start()).status,410);
    assert.equal((await report({params:{token}})).props.audit.is_paid,false);
  }
  assert.equal(calls.length,1);
  assert.equal((await send(session)).status,200);
  assert.equal((await report({params:{token}})).props.audit.is_paid,true);
  assert.deepEqual(await (await start()).json(),{paid:true});
});

test("missing report uses 404, lookup errors show retry on both pages", async () => {
  cookie=(await start()).cookies.get(utils.RETURN_COOKIE+id);
  await assert.rejects(report({params:{token:"f".repeat(48)}}),/NOT_FOUND/);
  for (failure of ["lookup","throw"]) {
    assert.match((await report({params:{token}})).props.children,/temporarily unavailable/);
    assert.match((await back({searchParams:{ref:id}})).props.children,/temporarily unavailable/);
    assert.equal((await start()).status,503);
  }
});

test("report UI keeps paid access and hides purchase controls after expiry", () => {
  const {renderToStaticMarkup} = require("react-dom/server");
  const audit = {scope_score:90,score_deductions:[],extracted_quote:{},audit_result:{
    free_preview:{top_2_gaps:[],headline_verdict:"sample summary"},
    paid_report:{full_scope_gaps:[], contractor_questions:[],warranty_and_fine_print_notes:[],apples_to_apples_checklist:[]}
  }};
  const render = () => renderToStaticMarkup(imports["./Report"].Report({audit}));
  audit.expires_at=new Date(Date.now()+3600000).toISOString();
  assert.match(render(),/synthetic buy button/);
  delete env.ENABLE_STRIPE_PAYMENTS;
  assert.doesNotMatch(render(),/synthetic buy button/);
  env.ENABLE_STRIPE_PAYMENTS="true";
  audit.expires_at=new Date(0).toISOString();
  assert.match(render(),/sample summary/);
  assert.doesNotMatch(render(),/synthetic buy button/);
  audit.is_paid=true;
  assert.match(render(),/Unlocked Full Audit/);
});

test("an old unbound checkout offers only payment status while a bound session remains resumable", () => {
  const audit = {id,access_token:token,is_paid:false,checkout_attempt:other,stripe_session_id:null,
    checkout_reserved_at:new Date(Date.now()-7200000).toISOString(),expires_at:new Date(Date.now()+3600000).toISOString(),
    scope_score:70,score_deductions:[],extracted_quote:{},audit_result:{free_preview:{top_2_gaps:[]}}};
  const render = () => require("react-dom/server").renderToStaticMarkup(imports["./Report"].Report({audit}));
  assert.match(render(),/synthetic status button/);
  assert.match(render(),/couldn’t confirm the earlier checkout/);
  assert.doesNotMatch(render(),/synthetic buy button/);
  audit.stripe_session_id="cs_sample";
  assert.match(render(),/synthetic buy button/);
});

test("early paid claim holds unbound reservation until binding is independently established", async () => {
  failure="save";
  assert.equal((await start()).status,503);
  failure=null;
  const stamp=row().checkout_reserved_at;
  const session={...[...sessions.values()][0],status:"complete",payment_status:"paid",payment_intent:"pi_early"};
  assert.equal((await send(session)).status,503);
  assert.equal(writes,0);
  assert.equal((await start()).status,409);
  assert.equal(row().checkout_reserved_at,stamp);
  assert.equal(row().stripe_session_id,null);
  assert.equal(reviewRows()[0].bound_attempt,row().checkout_attempt);
  assert.equal(reviewRows()[0].bound_session_id,null);
  assert.equal(calls.length,1);
  // Simulate completion of the original verified save, never a webhook rebind.
  db.prepare("UPDATE quote_audits SET stripe_session_id=? WHERE id=?").run(session.id,id);
  db.prepare("INSERT INTO bindings VALUES(?,?)").run(session.id,row().checkout_attempt);
  assert.equal((await send(session)).status,200);
  assert.equal(writes,1);
});

const failedType = "checkout.session.async_payment_failed";
async function delayedSession() {
  assert.equal((await start()).status,200);
  const session = sessions.get(row().stripe_session_id);
  const intent = {object:"payment_intent",id:"pi_sample",amount:1500,currency:"usd",amount_received:0,livemode:false,
    status:"requires_payment_method",last_payment_error:{code:"synthetic"}};
  Object.assign(session,{status:"complete",livemode:false,payment_intent:intent});
  return {session,intent,event:{...session,payment_intent:intent.id}};
}

test("signed async failure stays bound through duplicate notices and eventual success", async () => {
  const {event,intent}=await delayedSession();
  const original=row();
  delete env.ENABLE_STRIPE_PAYMENTS;
  const results=await Promise.all([send(event,failedType),send(event,failedType)]);
  assert.ok(results.every(r=>r.status===200));
  assert.deepEqual({...row()},{...original,checkout_failed_intent:intent.id});
  env.ENABLE_STRIPE_PAYMENTS="true";
  for (const status of ["requires_payment_method","canceled","processing","succeeded"]) {
    intent.status=status;
    const result=await start();
    assert.equal(result.status,409);
    assert.match((await result.json()).error,/do not pay again/i);
  }
  assert.equal(calls.length,1);
  delete env.ENABLE_STRIPE_PAYMENTS;
  delete env.STRIPE_SECRET_KEY;
  const success={...event,payment_status:"paid"};
  assert.equal((await send(success,"checkout.session.async_payment_succeeded")).status,200);
  assert.equal(writes,1);
  assert.equal((await send(event,failedType)).status,503);
  assert.equal(logs.at(-1)[1],"terminal_conflict");
  assert.equal(row().is_paid,1);
});

test("async failure rejects invalid signatures and cannot mark unrelated or mismatched records", async () => {
  const {event} = await delayedSession();
  const original = row();
  assert.equal((await send(event,failedType,true)).status,400);
  for (const patch of [{metadata:null},{metadata:{...event.metadata,site_id:"other"}},
    {metadata:{...event.metadata,audit_id:other}},{id:"cs_other"},{amount_total:42},
    {currency:"eur"},{mode:"subscription"},{status:"open"},{payment_status:"paid"},
    {payment_intent:null}]) {
    await send({...event,...patch},failedType);
    assert.deepEqual(row(),original);
  }
  failure="save";
  assert.equal((await send(event,failedType)).status,503);
  failure=null;
  assert.deepEqual(row(),original);
  db.prepare("UPDATE quote_audits SET checkout_attempt=NULL WHERE id=?").run(id);
  assert.equal((await send(event,failedType)).status,503);
  assert.equal(row().checkout_failed_intent,null);
});

test("ambiguous expired checkouts cannot rotate with present or unknown intent",async()=>{
  await start();
  const original=row();
  const session=sessions.get(original.stripe_session_id);
  session.status="expired";
  for(const intent of ["pi_old",undefined,{id:"pi_pending"}]){
    session.payment_intent=intent;
    assert.equal((await start()).status,409);
    assert.deepEqual(row(),original);
  }
  assert.equal(calls.length,1);
});

test("stale first quote and client price manipulation cannot start a checkout", async () => {
  env.STRIPE_AUDIT_PRICE_CENTS="2400";
  for (const value of [1500,1,null,"2400"]) {
    const result=await start(token,value);
    assert.equal(result.status,409);
    assert.match((await result.json()).error,/refresh/i);
  }
  assert.equal(calls.length,0);
  assert.equal(row().checkout_attempt,null);
  assert.equal((await start(token,2400)).status,200);
  assert.equal(row().checkout_amount,2400);
  assert.equal((await start(token,1500)).status,409);
});

test("expired replacement keeps the displayed price after configuration changes", async () => {
    await start();
    sessions.get(row().stripe_session_id).status="expired";
    env.STRIPE_AUDIT_PRICE_CENTS="2900";
    const audit={...row(),scope_score:80,score_deductions:[],extracted_quote:{},
      audit_result:{free_preview:{top_2_gaps:[]}}};
    const tree=imports["./Report"].Report({audit});
    assert.match(require("react-dom/server").renderToStaticMarkup(tree),/\$15\.00/);
    const button=tree.props.children.at(-1).props.children.at(-1);
    assert.equal(button.props.expectedCents,1500);
    assert.equal((await start(token,2900)).status,409);
    assert.equal((await start(token,button.props.expectedCents)).status,200);
    assert.equal(calls[1].params.line_items[0].price_data.unit_amount,1500);
    assert.equal(row().checkout_amount,1500);
    assert.equal((await send(paid())).status,200);
    assert.equal(writes,1);
});

for (const stage of ["reserve","save"]) {
  for (const fault of ["_lost","_error_after_commit"]) {
    test(stage+fault+" recovers a committed write without issuing a second session", async () => {
      failure=stage+fault;
      const res=await start();
      assert.equal(res.status,200);
      const url=(await res.json()).url;
      assert.equal(url,sessions.get(row().stripe_session_id).url);
      assert.ok(res.cookies.get(utils.RETURN_COOKIE+id));
      assert.equal((await (await start()).json()).url,url);
      assert.equal(calls.length,1);
      assert.deepEqual(logs,[]);
    });
  }
}

test("concurrent reservation losers get progress or the bound URL, never a generic failure", async () => {
  const responses=await Promise.all([start(),start(),start()]);
  const url=sessions.get(row().stripe_session_id).url;
  for (const res of responses) {
    const data=await res.json();
    if (res.status===409) assert.match(data.error,/already in progress/);
    else {
      assert.equal(res.status,200);
      assert.equal(data.url,url);
    }
  }
  assert.equal(calls.length,1);
  assert.deepEqual(logs,[]);
});

test("concurrent saves of the same idempotent session both recover the bound URL", async () => {
  failure="stripe";
  assert.equal((await start()).status,503);
  failure=null;
  logs=[];
  const responses=await Promise.all([start(),start()]);
  assert.equal(sessions.size,1);
  for (const res of responses) {
    assert.equal(res.status,200);
    assert.equal((await res.json()).url,sessions.get(row().stripe_session_id).url);
  }
  assert.deepEqual(logs,[]);
});

test("provider reports a concurrent create without releasing an unbound URL", async () => {
  failure="busy";
  const res=await start();
  assert.equal(res.status,409);
  assert.match((await res.json()).error,/already in progress/);
  assert.equal(row().stripe_session_id,null);
  assert.deepEqual(logs,[]);
  failure=null;
  assert.equal((await start()).status,200);
  assert.equal(calls[0].options.idempotencyKey,calls[1].options.idempotencyKey);
  assert.equal(sessions.size,1);
});

test("lost save acknowledgement and unavailable readback withhold URL until verified", async () => {
  failure="save_lost_no_read";
  const res=await start();
  assert.equal(res.status,503);
  assert.equal((await res.json()).url,undefined);
  assert.equal(logs.at(-1)[1],"save_uncertain");
  failure=null;
  assert.equal((await (await start()).json()).url,sessions.get(row().stripe_session_id).url);
  assert.equal(calls.length,1);
});

for (const mode of ["test","live"]) {
  test(mode+" direct snapshot without account fulfills while sales and API key are absent", async () => {
    env=syntheticConfig(mode);
    assert.equal((await start()).status,200);
    const event=paid();
    delete env.ENABLE_STRIPE_PAYMENTS;
    delete env.STRIPE_SECRET_KEY;
    delete env.STRIPE_API_PIN;
    const envelope={livemode:mode==="live"};
    assert.equal((await send(event,"checkout.session.async_payment_succeeded",false,envelope)).status,200);
    assert.equal((await send(event,"checkout.session.completed",false,envelope)).status,200);
    assert.equal(writes,1);
    assert.equal((await start()).status,503);
  });
}

test("missing, malformed or changed direct account, mode and webhook bindings fail closed", async () => {
  await start();
  const session=paid();
  const original=row();
  for (const patch of [
    {STRIPE_EXPECTED_ACCOUNT_ID:undefined},{STRIPE_EXPECTED_ACCOUNT_ID:"not-an-account"},
    {STRIPE_EXPECTED_ACCOUNT_ID:"acct_Different"},{STRIPE_EXPECTED_MODE:undefined},
    {STRIPE_EXPECTED_MODE:"false"},{STRIPE_EXPECTED_MODE:"live"},
    {STRIPE_WEBHOOK_PIN:undefined},{STRIPE_WEBHOOK_PIN:"0".repeat(64)},
    {STRIPE_WEBHOOK_SECRET:"rotated-synthetic"},
  ]) {
    env={...syntheticConfig(),...patch};
    assert.equal(utils.newCheckoutsEnabled(),false);
    assert.equal((await start()).status,503);
    assert.equal((await send(session)).status,503);
    assert.deepEqual(row(),original);
  }
  env=syntheticConfig();
  assert.equal((await send(session)).status,200);
  assert.equal(writes,1);
});

test("API pin or key mismatch blocks new checkout but leaves verification independent", async () => {
  const original=row();
  for (const patch of [{STRIPE_API_PIN:undefined},{STRIPE_API_PIN:"1".repeat(64)},
    {STRIPE_SECRET_KEY:"sk_live_synthetic"},{STRIPE_SECRET_KEY:"sk_test_changed"}]) {
    env={...syntheticConfig(),...patch};
    assert.equal((await start()).status,503);
    assert.deepEqual(row(),original);
  }
  assert.equal(calls.length,0);
  env=syntheticConfig();
  await start();
  env.STRIPE_API_PIN="bad";
  assert.equal((await send(paid())).status,200);
  assert.equal(writes,1);
});

for (const type of ["checkout.session.completed","checkout.session.async_payment_succeeded",failedType]) {
  test(type+" rejects Connect, organization and ambiguous or wrong modes", async () => {
    const {event}=await delayedSession();
    const session=type===failedType ? event : {...event,payment_status:"paid"};
    const original=row();
    for (const envelope of [{account:directAccount},{account:"acct_Foreign"},{account:null},
      {account:""},{context:"acct_other"},{context:null},{livemode:true},{livemode:undefined},
      {livemode:null},{livemode:"false"},{object:undefined}]) {
      assert.equal((await send(session,type,false,envelope)).status,503);
      assert.deepEqual(row(),original);
    }
    for (const patch of [{livemode:true},{livemode:undefined},{livemode:null},{livemode:0},
      {object:undefined},{payment_intent:{object:"payment_intent",id:"pi_sample",livemode:true}},
      {payment_intent:{object:"payment_intent",id:"pi_sample"}}]) {
      assert.equal((await send({...session,...patch},type)).status,503);
      assert.deepEqual(row(),original);
    }
    assert.equal((await send({...session,livemode:true},type,false,{livemode:true})).status,503);
    assert.equal((await send({...session,metadata:{site_id:"other"}},type,false,{account:"acct_Foreign"})).status,200);
    assert.deepEqual(row(),original);
    assert.equal((await send(session,type)).status,200);
    if (type===failedType) assert.equal(row().checkout_failed_intent,"pi_sample");
    else assert.equal(writes,1);
  });
}

test("wrong or absent provider mode cannot bind, resume or recover a checkout URL",async () => {
  const previous=imports.stripe;
  imports.stripe=class extends MockStripe {
    constructor() {
      super();
      const create=this.checkout.sessions.create;
      this.checkout.sessions.create=async (...args)=>({...await create(...args),livemode:true});
    }
  };
  try {
    const create=load("app/api/checkout/route.ts").POST;
    const result=await create(new Request("https://example.invalid",{
      method:"POST",body:JSON.stringify({token,expectedCents:1500}),
    }));
    assert.equal(result.status,503);
    assert.equal(row().stripe_session_id,null);
    assert.equal((await result.json()).url,undefined);
  } finally { imports.stripe=previous; }
  assert.equal((await start()).status,200);
  const bound=sessions.get(row().stripe_session_id);
  for (const mode of [undefined,true,"false"]) {
    bound.livemode=mode;
    assert.equal((await start()).status,503);
  }
  assert.equal(sessions.size,1);
});

test("failed checkout with consistently wrong Session and intent mode stays bound",async () => {
  const {event,session,intent}=await delayedSession();
  await send(event,failedType);
  const original=row();
  session.livemode=intent.livemode=true;
  assert.equal((await start()).status,409);
  assert.deepEqual(row(),original);
  assert.equal(calls.length,1);
});

test("readback after lost acknowledgement rechecks the retrieved session mode", async () => {
  const previous=imports.stripe;
  imports.stripe=class extends MockStripe {
    constructor() {
      super();
      const retrieve=this.checkout.sessions.retrieve;
      this.checkout.sessions.retrieve=async (...args)=>({...await retrieve(...args),livemode:true});
    }
  };
  try {
    failure="save_lost";
    const handler=load("app/api/checkout/route.ts").POST;
    const result=await handler(new Request("https://example.invalid",{
      method:"POST",body:JSON.stringify({token,expectedCents:1500}),
    }));
    assert.equal(result.status,503);
    assert.equal((await result.json()).url,undefined);
    assert.ok(row().stripe_session_id);
    assert.equal(calls.length,1);
  } finally { imports.stripe=previous; }
});

const reviewRows=()=>db.prepare("SELECT * FROM reviews").all();
const successType="checkout.session.async_payment_succeeded";
async function simulatePriorRotation() {
  const {event}=await delayedSession();
  assert.equal((await send(event,failedType)).status,200);
  // Model an already overwritten binding from an older release, not a new
  // rotation allowed by the current handler.
  const replacement={...event,id:"cs_replacement",status:"open",payment_intent:null};
  sessions.set(replacement.id,replacement);
  db.prepare("UPDATE quote_audits SET stripe_session_id=?,checkout_attempt=?,checkout_failed_intent=NULL WHERE id=?")
    .run(replacement.id,"41111111-1111-4111-8111-111111111111",id);
  // This historical session was never imported. The current one has independent evidence.
  db.exec("DELETE FROM bindings; DELETE FROM attempts; DELETE FROM facts");
  ledger.adopt(row(),directAccount,false,"new");
  return {old:{...event,payment_status:"paid"},current:paid()};
}

for (const first of ["original","replacement"]) {
  test("previously rotated payments, first success is "+first+" and both eventually succeed",async()=>{
    const {old,current}=await simulatePriorRotation();
    if (first==="replacement") assert.equal((await send(current,successType)).status,200);
    const before=row();
    for (let i=0;i<2;i++) assert.equal((await send(old,successType)).status,503);
    assert.deepEqual(row(),before);
    assert.equal(reviewRows().length,1);
    const record=reviewRows()[0];
    assert.equal(record.observed_session_id,old.id);
    assert.equal(record.bound_session_id,current.id);
    assert.equal(record.resolved_at,null);
    assert.ok(!JSON.stringify(record).includes(token));
    if(first==="original"){
      assert.equal(writes,0);
      const blocked=await start();
      assert.equal(blocked.status,409);
      assert.equal((await blocked.json()).url,undefined);
      assert.equal(logs.at(-1)[1],"payment_review");
    }
    delete env.ENABLE_STRIPE_PAYMENTS;
    delete env.STRIPE_SECRET_KEY;
    assert.equal((await send(current,successType)).status,200);
    assert.equal((await send(old,successType)).status,503);
    assert.equal(logs.at(-1)[1],"possible_double_payment");
    assert.equal(writes,1);
    assert.equal(row().stripe_session_id,current.id);
    assert.deepEqual(reviewRows(),[record]);
    assert.equal(calls.length,1);
  });
}

test("unrelated claims cannot create a review, and failed review writes must retry", async()=>{
  const {old}=await simulatePriorRotation();
  await send({...old,metadata:{...old.metadata,site_id:"elsewhere"}},successType);
  await send({...old,livemode:true},successType);
  await send(old,successType,true);
  await send(old,successType,false,{account:directAccount});
  assert.deepEqual(reviewRows(),[]);
  failure="review_write";
  assert.equal((await send(old,successType)).status,503);
  assert.equal(logs.at(-1)[1],"database_error");
  assert.deepEqual(reviewRows(),[]);
  failure=null;
  assert.equal((await send(old,successType)).status,503);
  assert.equal(reviewRows().length,1);
  failure="review_read";
  assert.equal((await start()).status,503);
  assert.equal(writes,0);
});

for(const outcome of ["complete","pending","pending_rollback","expired","fresh_url","retrieve","lost","lost_read","wrong_owner"]) {
  test("stale open create replay after failed save: "+outcome,async()=>{
    failure="save";
    assert.equal((await start()).status,503);
    const current=[...sessions.values()][0];
    replay={...current};
    current.url="https://checkout.stripe.com/synthetic-current";
    failure=null;
    if (["complete","lost","lost_read"].includes(outcome)) {
      current.status="complete";
      current.payment_status="paid";
      current.payment_intent="pi_replay";
      current.url=null;
    }
    if(outcome.startsWith("pending")){
      Object.assign(current,{status:"complete",payment_status:"unpaid",payment_intent:"pi_wait"});
      if(outcome==="pending_rollback") failure=outcome;
    }
    if(outcome==="expired") current.status="expired";
    if(outcome==="retrieve") failure="retrieve";
    if(outcome==="lost") failure="save_lost";
    if(outcome==="lost_read") failure="save_lost_no_read";
    if(outcome==="wrong_owner") current.metadata={site_id:"elsewhere"};
    const response=await start();
    assert.equal(row().stripe_session_id,replay.id);
    assert.equal(row().is_paid,0);
    assert.equal(calls[0].options.idempotencyKey,calls[1].options.idempotencyKey);
    assert.equal(sessions.size,1);
    const data=await response.json();
    if(outcome==="fresh_url"){
      assert.equal(response.status,200);
      assert.equal(data.url,current.url);
      assert.notEqual(data.url,replay.url);
    } else {
      assert.equal(response.status,["complete","pending","expired","lost"].includes(outcome)?409:503);
      assert.equal(data.url,undefined);
      assert.equal(response.cookies.get(utils.RETURN_COOKIE+id),undefined);
    }
    failure=null;
    if(outcome.startsWith("pending")){
      Object.assign(current,{status:"expired",payment_intent:null});
      assert.equal((await start()).status,409);
      assert.equal(calls.length,2);
      assert.equal(records("attempts").length,1);
      assert.equal(records("facts").some(f=>f.kind==="pending"),outcome==="pending");
      assert.equal((await send(paid(),successType)).status,200);
      assert.equal(writes,1);
    }
    if(current.payment_status==="paid") {
      assert.equal((await send(current,successType)).status,200);
      assert.equal(writes,1);
    }
    if(outcome==="retrieve"){
      assert.equal((await (await start()).json()).url,current.url);
      assert.equal(calls.length,2);
    }
  });
}

test("only completed unpaid is pending, contradictory terminal statuses retry with sanitized diagnostics",async()=>{
  const {event}=await delayedSession();
  const original=row();
  assert.equal((await send(event)).status,200);
  assert.deepEqual(logs,[]);
  for (const [type,status] of [[successType,"unpaid"],[successType,undefined],
    [failedType,"paid"],[failedType,"no_payment_required"],[failedType,null],
    ["checkout.session.completed","no_payment_required"]]) {
    const response=await send({...event,payment_status:status},type);
    assert.equal(response.status,503);
    assert.equal(logs.at(-1)[1],"terminal_conflict");
    assert.ok(!JSON.stringify(logs).includes(event.id));
    assert.deepEqual(row(),original);
  }
  assert.deepEqual(reviewRows(),[]);
});

test("expanded intent contradicting terminal session payment cannot mutate a report",async()=>{
  const {session,intent}=await delayedSession();
  const original=row();
  assert.equal((await send({...session,payment_status:"paid"},successType)).status,503);
  intent.status="succeeded";
  assert.equal((await send(session,failedType)).status,503);
  assert.deepEqual(row(),original);
  assert.deepEqual(logs.map(entry=>entry[1]),["terminal_conflict","terminal_conflict"]);
});

test("failure arriving during provider retrieval prevents an open URL escaping",async()=>{
  await start();
  const event={...sessions.get(row().stripe_session_id),status:"complete",payment_intent:"pi_pending"};
  const original=imports.stripe;
  imports.stripe=class extends MockStripe {
    constructor() {
      super();
      const retrieve=this.checkout.sessions.retrieve;
      this.checkout.sessions.retrieve=async sid=>{
        const old=await retrieve(sid);
        await send(event,failedType);
        return old;
      };
    }
  };
  try {
    const handler=load("app/api/checkout/route.ts").POST;
    const res=await handler(new Request("https://example.invalid",{
      method:"POST",body:JSON.stringify({token,expectedCents:1500}),
    }));
    assert.equal(res.status,409);
    assert.equal((await res.json()).url,undefined);
    assert.equal(row().checkout_failed_intent,event.payment_intent);
  } finally { imports.stripe=original; }
});

test("replacement reservation wins before late original success and before replacement save",async()=>{
  const {old,current}=await simulatePriorRotation();
  db.prepare("UPDATE quote_audits SET stripe_session_id=NULL WHERE id=?").run(id);
  db.exec("DELETE FROM bindings");
  const reservation=row();
  const deliveries=await Promise.all([send(old,successType),send(old,successType)]);
  assert.ok(deliveries.every(res=>res.status===503));
  assert.equal(writes,0);
  assert.deepEqual(row(),reservation);
  const [evidence]=reviewRows();
  assert.equal(reviewRows().length,1);
  assert.equal(evidence.observed_session_id,old.id);
  assert.equal(evidence.bound_session_id,null);
  assert.equal(evidence.bound_attempt,reservation.checkout_attempt);
  assert.equal((await start()).status,409);
  // The replacement creator was already in flight and can finish its own save.
  db.prepare("UPDATE quote_audits SET stripe_session_id=? WHERE checkout_attempt=?")
    .run(current.id,reservation.checkout_attempt);
  db.prepare("INSERT INTO bindings VALUES(?,?)").run(current.id,reservation.checkout_attempt);
  assert.equal((await send(old,successType)).status,503);
  const blocked=await start();
  assert.equal(blocked.status,409);
  assert.equal((await blocked.json()).url,undefined);
  assert.equal(calls.length,1);
  delete env.ENABLE_STRIPE_PAYMENTS;
  assert.equal((await send(current,successType)).status,200);
  assert.equal((await send(old,successType)).status,503);
  assert.equal(logs.at(-1)[1],"possible_double_payment");
  assert.equal(writes,1);
  assert.deepEqual(reviewRows(),[evidence]);
});

test("a resolved claim for one reservation cannot suppress a conflict on a later attempt",async()=>{
  const {old}=await simulatePriorRotation();
  assert.equal((await send(old,successType)).status,503);
  db.exec("UPDATE reviews SET resolved_at='synthetic-decision'");
  assert.equal((await send(old,successType)).status,200);
  db.prepare("UPDATE quote_audits SET checkout_attempt=?,stripe_session_id=NULL WHERE id=?")
    .run("51111111-1111-4111-8111-111111111111",id);
  ledger.adopt(row(),directAccount,false,"new");
  assert.equal((await send(old,successType)).status,503);
  assert.equal(reviewRows().length,2);
  assert.equal(reviewRows().filter(r=>r.resolved_at===null).length,1);
  assert.equal((await start()).status,409);
  assert.equal(writes,0);
});

// Independent synthetic fixtures only. The PostgreSQL migrations are never run.
test("legacy partial uniqueness allows a collision, full uniqueness covers both insertion orders",()=>{
  db.exec("CREATE UNIQUE INDEX fixture_partial ON quote_audits(stripe_session_id) WHERE checkout_attempt IS NOT NULL");
  const bindModern=db.prepare("UPDATE quote_audits SET checkout_attempt=?,stripe_session_id=? WHERE id=?");
  bindModern.run("attempt","legacy",id);
  assert.equal(db.prepare("SELECT count(*) AS n FROM quote_audits WHERE stripe_session_id='legacy'").get().n,2);
  const full=()=>db.exec("CREATE UNIQUE INDEX fixture_all ON quote_audits(stripe_session_id)");
  assert.throws(full,/UNIQUE/);
  assert.equal(row().stripe_session_id,"legacy");
  const legacy=()=>db.prepare("SELECT is_paid,stripe_session_id FROM quote_audits WHERE id=?").get(other);
  assert.equal(legacy().is_paid,1);
  // New collision-free fixture for the expected post-transition behavior.
  bindModern.run("attempt","cs_distinct",id);
  full();
  assert.throws(()=>bindModern.run("attempt","legacy",id),/UNIQUE/);
  assert.throws(()=>db.prepare("UPDATE quote_audits SET stripe_session_id=? WHERE id=?").run("cs_distinct",other),/UNIQUE/);
  assert.throws(()=>db.prepare("INSERT INTO quote_audits(id,stripe_session_id) VALUES(?,?)").run("older","legacy"),/UNIQUE/);
  db.exec("INSERT INTO quote_audits(id) VALUES('unbound1'),('unbound2')");
  assert.equal(legacy().stripe_session_id,"legacy");
  assert.equal(row().stripe_session_id,"cs_distinct");
});

for(const legacyPaid of [0,1]){
  test("mixed session ownership holds checkout, success and failure while preserving legacy access, paid="+legacyPaid,async()=>{
    assert.equal((await start()).status,200);
    const original=row();
    const session=paid();
    db.prepare("UPDATE quote_audits SET stripe_session_id=?,is_paid=? WHERE id=?").run(session.id,legacyPaid,other);
    const legacy=()=>db.prepare("SELECT * FROM quote_audits WHERE id=?").get(other);
    const before=legacy();
    assert.equal((await start()).status,409);
    sessions.get(session.id).status="expired";
    assert.equal((await start()).status,409);
    assert.equal(calls.length,1);
    delete env.ENABLE_STRIPE_PAYMENTS;
    delete env.STRIPE_SECRET_KEY;
    for (const type of ["checkout.session.completed",successType,failedType]){
      const payload=type===failedType ? {...session,payment_status:"unpaid",payment_intent:"pi_conflict"} : session;
      assert.equal((await send(payload,type)).status,503);
      assert.equal(logs.at(-1)[1],"duplicate_binding");
    }
    assert.equal((await send({...session,metadata:{access_token:token}})).status,200);
    assert.equal((await send({...session,metadata:{site_id:"other"}})).status,200);
    assert.equal((await report({params:{token:"b".repeat(48)}})).props.audit.is_paid,Boolean(legacyPaid));
    assert.deepEqual(row(),original);
    assert.deepEqual(legacy(),before);
    assert.deepEqual(reviewRows(),[]);
    assert.equal(writes,0);
    assert.ok(!JSON.stringify(logs).includes(session.id));
  });
}

test("provider create replay cannot bind a legacy ID to a modern reservation",async()=>{
  failure="save";
  assert.equal((await start()).status,503);
  failure=null;
  const returned=[...sessions.values()][0];
  db.prepare("UPDATE quote_audits SET stripe_session_id=? WHERE id=?").run(returned.id,other);
  const original=row();
  const response=await start();
  assert.equal(response.status,409);
  assert.equal((await response.json()).url,undefined);
  assert.equal(response.cookies.get(utils.RETURN_COOKIE+id),undefined);
  assert.deepEqual(row(),original);
  assert.equal(logs.at(-1)[1],"duplicate_binding");
});

test("unique violation after the advisory lookup never releases a checkout URL",async()=>{
  failure="unique_race";
  const result=await start();
  assert.equal(result.status,409);
  assert.equal((await result.json()).url,undefined);
  assert.equal(row().stripe_session_id,null);
  assert.equal(logs.at(-1)[1],"duplicate_binding");
});

test("cross-report lookup errors fail closed and valid outstanding delivery still retries",async()=>{
  await start();
  const event=paid();
  failure="binding_check";
  assert.equal((await start()).status,503);
  assert.equal((await send(event,successType)).status,503);
  assert.equal(writes,0);
  failure=null;
  delete env.ENABLE_STRIPE_PAYMENTS;
  delete env.STRIPE_SECRET_KEY;
  assert.equal((await send(event,successType)).status,200);
  assert.equal(writes,1);
});

// Post-migration rotations retain both immutable bindings. Earlier tests
// separately model overwritten, unverified sessions from older releases.
const records=table=>db.prepare("SELECT * FROM "+table).all();
async function rotateVerified(){
  assert.equal((await start()).status,200);
  const old=paid();
  const first=row().checkout_attempt;
  sessions.get(old.id).status="expired";
  assert.equal((await start()).status,200);
  assert.notEqual(row().checkout_attempt,first);
  return {old,current:paid(),first};
}

for(const order of ["old","current","simultaneous"]){
  test("verified "+order+" settlement first preserves both payments and one entitlement",async()=>{
    const {old,current,first}=await rotateVerified();
    const second=row().checkout_attempt;
    assert.equal(records("bindings").length,2);
    assert.equal(records("attempts").length,2);
    assert.equal(records("bindings").find(b=>b.attempt===first).session,old.id);
    const firstPayment=order==="current"?current:old;
    const next=order==="current"?old:current;
    if(order==="simultaneous"){
      const results=await Promise.all([send(old,successType),send(current,successType),send(old)]);
      assert.ok(results.every(r=>r.status===200));
    } else {
      assert.equal((await send(firstPayment,successType)).status,200);
      assert.deepEqual(await (await start()).json(),{paid:true});
      assert.equal(records("payments").length,1);
      assert.equal((await send(next,successType)).status,200);
    }
    delete env.ENABLE_STRIPE_PAYMENTS;
    delete env.STRIPE_SECRET_KEY;
    for(const session of [old,current])assert.equal((await send(session)).status,200);
    assert.equal(row().checkout_attempt,second);
    assert.equal(row().stripe_session_id,current.id);
    assert.equal(row().is_paid,1);
    assert.equal(writes,1);
    assert.equal(records("payments").length,2);
    const grants=records("entitlements").filter(g=>g.audit===id);
    assert.equal(grants.length,1);
    if(order!=="simultaneous")assert.equal(grants[0].session,firstPayment.id);
    assert.equal(records("exceptions").filter(e=>e.reason==="additional_payment").length,1);
    if(order==="old")assert.ok(records("exceptions").some(e=>e.reason==="superseded_paid"));
    assert.equal(calls.length,2);
  });
}

test("resolved null snapshot accepts a later binding only on the same verified attempt",async()=>{
  const {old,current}=await simulatePriorRotation();
  const attempt=row().checkout_attempt;
  db.exec("DELETE FROM bindings");
  db.prepare("UPDATE quote_audits SET stripe_session_id=NULL WHERE id=?").run(id);
  assert.equal((await send(old,successType)).status,503);
  assert.equal(reviewRows()[0].bound_session_id,null);
  db.exec("UPDATE reviews SET resolved_at='synthetic-decision'");
  db.prepare("INSERT INTO bindings VALUES(?,?)").run(current.id,attempt);
  db.prepare("UPDATE quote_audits SET stripe_session_id=? WHERE id=?").run(current.id,id);
  assert.equal((await send(old,successType)).status,200);
  assert.equal((await send({...old,amount_total:1510},successType)).status,503);
  assert.equal(reviewRows()[0].bound_session_id,null);
  assert.equal(records("payments").length,0);
  assert.equal(row().is_paid,0);
  db.prepare("UPDATE quote_audits SET stripe_session_id='cs_wrong' WHERE id=?").run(id);
  assert.equal((await send(old,successType)).status,503);
});

test("rollback between payment and projection leaves no partial entitlement",async()=>{
  await start();
  failure="after_entitlement";
  assert.equal((await send(paid())).status,503);
  assert.equal(row().is_paid,0);
  assert.equal(records("payments").length,0);
  assert.equal(records("entitlements").some(g=>g.audit===id),false);
  failure=null;
  assert.equal((await send(paid())).status,200);
  assert.equal(writes,1);
});

test("a different enrolled mode cannot settle or resume the existing binding",async()=>{
  await start();
  env=syntheticConfig("live");
  assert.equal((await start()).status,409);
  assert.equal((await send({...paid(),livemode:true},successType,false,{livemode:true})).status,503);
  assert.equal(records("payments").length,0);
  env=syntheticConfig();
  assert.equal((await send(paid())).status,200);
});

test("account repinning cannot change immutable ownership",async()=>{
  await start();
  const account="acct_Different";
  env.STRIPE_EXPECTED_ACCOUNT_ID=account;
  for(const [kind,credential,target] of [["api",env.STRIPE_SECRET_KEY,"STRIPE_API_PIN"],["webhook",secret,"STRIPE_WEBHOOK_PIN"]]){
    env[target]=require("node:crypto").createHmac("sha256",credential).update("hvac-stripe-v1:"+kind+":"+account+":test").digest("hex");
  }
  assert.equal((await start()).status,409);
  assert.equal((await send(paid())).status,503);
  assert.equal(logs.at(-1)[1],"stripe_identity");
  assert.equal(records("attempts")[0].account,directAccount);
  assert.equal(writes,0);
});

test("lost payment acknowledgement is an idempotent replay, changed intent is not",async()=>{
  await start();
  failure="pay_lost";
  assert.equal((await send(paid())).status,503);
  failure=null;
  assert.equal((await send(paid())).status,200);
  assert.equal((await send({...paid(),payment_intent:"pi_other"})).status,503);
  assert.equal((await send({...paid(),payment_intent:null})).status,503);
  assert.equal(records("payments").length,1);
  assert.equal(writes,1);
});

test("same PaymentIntent cannot fund two sessions",async()=>{
  const {old,current}=await rotateVerified();
  assert.equal((await send(old)).status,200);
  assert.equal((await send({...current,payment_intent:old.payment_intent})).status,503);
  assert.equal(records("payments").length,1);
  assert.equal(writes,1);
});

test("uncertain creation stays on the original attempt and is never proof of payment",async()=>{
  failure="stripe";
  assert.equal((await start()).status,503);
  const attempt=row().checkout_attempt;
  assert.deepEqual(records("facts").map(f=>f.kind).sort(),["dispatched","uncertain"]);
  assert.equal(records("bindings").length,0);
  failure=null;
  assert.equal((await start()).status,200);
  assert.equal(row().checkout_attempt,attempt);
  assert.equal(records("payments").length,0);
  assert.equal(calls[0].options.idempotencyKey,calls[1].options.idempotencyKey);
});

test("existing pointer is held until verified import and imported links only settle",async()=>{
  await start();
  const existing=paid();
  db.exec("DELETE FROM attempts;DELETE FROM bindings;DELETE FROM facts");
  assert.equal((await start()).status,409);
  assert.equal((await send(existing)).status,503);
  ledger.adopt(row(),directAccount,false);
  assert.equal((await start()).status,409);
  delete env.ENABLE_STRIPE_PAYMENTS;
  delete env.STRIPE_SECRET_KEY;
  assert.equal((await send(existing,successType)).status,200);
  assert.equal(records("payments").length,1);
  assert.equal(records("entitlements").find(e=>e.audit===other).session,null);
  assert.equal(calls.length,1);
});

test("late original payment while a replacement is being created permits binding but stops release",async()=>{
  await start();
  const old=paid();
  sessions.get(old.id).status="expired";
  const original=imports.stripe;
  imports.stripe=class extends MockStripe{
    constructor(){
      super();
      const create=this.checkout.sessions.create;
      this.checkout.sessions.create=async (...args)=>{
        const result=await create(...args);
        await send(old,successType);
        return result;
      };
    }
  };
  try{
    const handler=load("app/api/checkout/route.ts").POST;
    const res=await handler(new Request("https://example.invalid",{
      method:"POST",body:JSON.stringify({token,expectedCents:1500}),
    }));
    assert.deepEqual(await res.json(),{paid:true});
    assert.equal(records("bindings").length,2);
    assert.equal(records("facts").filter(f=>f.kind==="issued").length,1);
    assert.equal(records("payments")[0].session,old.id);
    assert.equal(records("exceptions")[0].reason,"superseded_paid");
  }finally{imports.stripe=original;}
});

test("pending evidence blocks apparent expiry and a late paid snapshot still settles",async()=>{
  await start();
  const session=paid();
  assert.equal((await send({...session,payment_status:"unpaid"})).status,200);
  sessions.get(session.id).status="expired";
  assert.equal((await start()).status,409);
  assert.equal(records("attempts").length,1);
  assert.equal(records("payments").length,0);
  assert.equal((await send(session,successType)).status,200);
  assert.equal(writes,1);
});

test("resolution after a later binding preserves the prior null observation",async()=>{
  const {old,current}=await simulatePriorRotation();
  const attempt=row().checkout_attempt;
  db.exec("DELETE FROM bindings");
  db.prepare("UPDATE quote_audits SET stripe_session_id=NULL WHERE id=?").run(id);
  assert.equal((await send(old,successType)).status,503);
  db.prepare("INSERT INTO bindings VALUES(?,?)").run(current.id,attempt);
  db.prepare("UPDATE quote_audits SET stripe_session_id=? WHERE id=?").run(current.id,id);
  assert.equal((await send(old,successType)).status,503);
  db.exec("UPDATE reviews SET resolved_at='synthetic-decision'");
  assert.equal((await send(old,successType)).status,200);
  assert.equal(reviewRows()[0].bound_session_id,null);
  assert.equal(writes,0);
  assert.equal((await send(current,successType)).status,200);
  assert.equal(writes,1);
});

test("superseded session remains unavailable to another report even after current pointer moves",async()=>{
  const {old}=await rotateVerified();
  const third="31111111-1111-4111-8111-111111111111";
  db.prepare("INSERT INTO quote_audits(id,access_token,expires_at) VALUES(?,?,?)")
    .run(third,"c".repeat(48),new Date(Date.now()+86400000).toISOString());
  const claim={...old,metadata:{...old.metadata,audit_id:third}};
  assert.equal((await send(claim,successType)).status,503);
  assert.equal(logs.at(-1)[1],"duplicate_binding");
  assert.equal(records("payments").length,0);
  assert.equal(records("entitlements").some(e=>e.audit===third),false);
  assert.equal((await send(old,successType)).status,200);
  assert.equal(records("payments")[0].audit,id);
});

test("known review drafts have independent fingerprints and a forward upgrade",()=>{
  const hash=value=>require("node:crypto").createHash("sha256").update(value).digest("hex");
  const old=readFileSync("tests/fixtures/review-v1.sql","utf8");
  const current=readFileSync("supabase/migrations/20261225_checkout_review.sql","utf8");
  const upgrade=readFileSync("supabase/migrations/20261228_review_shape_upgrade.sql","utf8");
  assert.equal(hash(old),"7a95fbfa642edc317b09ea5254992c9671d80d180689b4261d954bdfec15179d");
  assert.equal(hash(current),"b013556332dab59efa4636e1612b5549bf3942964944bb3b0e8a51351ccf1dff");
  assert.doesNotMatch(old,/bound_attempt/);
  assert.match(current,/bound_attempt uuid NOT NULL/);
  assert.match(upgrade,/a\.origin='verified_import'/);
  assert.match(upgrade,/mapped_count<>before_count/);
  assert.doesNotMatch(upgrade,/gen_random_uuid|INSERT INTO hvac_payments\.(payments|entitlements)|UPDATE public\.quote_audits/i);
});

test("one settlement across lost acknowledgment, exact retry and distinct Stripe events",async()=>{
  const {old}=await rotateVerified();
  const deliver=(eventId,type)=>send(old,type,false,{id:eventId});
  failure="pay_lost";
  assert.equal((await deliver("evt_first",successType)).status,503);
  failure=null;
  assert.equal((await deliver("evt_first",successType)).status,200);
  assert.equal((await deliver("evt_second","checkout.session.completed")).status,200);
  assert.equal(records("payments").length,1);
  assert.equal(records("entitlements").filter(e=>e.audit===id).length,1);
  assert.deepEqual(records("exceptions").map(e=>e.reason),["superseded_paid"]);
  assert.equal(writes,1);
});

test("distinct paid claims across resolution and late binding never grant access",async()=>{
  const {old,current}=await simulatePriorRotation();
  const attempt=row().checkout_attempt;
  db.exec("DELETE FROM bindings");
  db.prepare("UPDATE quote_audits SET stripe_session_id=NULL WHERE id=?").run(id);
  const claim=n=>send(old,successType,false,{id:"evt_claim"+n});
  assert.equal((await claim(1)).status,503);
  assert.equal((await claim(2)).status,503);
  assert.equal(reviewRows().length,1);
  db.prepare("INSERT INTO bindings VALUES(?,?)").run(current.id,attempt);
  db.prepare("UPDATE quote_audits SET stripe_session_id=? WHERE id=?").run(current.id,id);
  assert.equal((await claim(3)).status,503);
  db.exec("UPDATE reviews SET resolved_at='synthetic-decision'");
  assert.equal((await claim(4)).status,200);
  assert.equal(reviewRows().length,1);
  assert.equal(reviewRows()[0].bound_session_id,null);
  assert.equal(records("payments").length,0);
  assert.equal(records("entitlements").some(e=>e.audit===id),false);
  assert.equal(row().is_paid,0);
});

for(const when of ["before","after"]){
  test("payment commits "+when+" Checkout URL authorization",async()=>{
    const rpc=client.rpc;
    let settled;
    client.rpc=(name,p)=>p.p_action==="release" ? authorize(name,p) : rpc(name,p);
    async function authorize(name,p){
      const settle=async()=>{settled=(await send(paid())).status;};
      if(when==="before")await settle();
      const decision=rpc(name,p);
      if(when==="after")await settle();
      return decision;
    };
    let response;
    try { response=await start(); } finally { client.rpc=rpc; }
    assert.equal(settled,200);
    const body=await response.json();
    if(when==="before"){
      assert.deepEqual(body,{paid:true});
      assert.equal(response.headers.get("set-cookie"),null);
    }else{
      // The authorization has committed. HTTP delivery cannot share that lock.
      assert.equal(body.url,sessions.get(row().stripe_session_id).url);
    }
    assert.deepEqual(await (await start()).json(),{paid:true});
    assert.equal(calls.length,1);
    assert.equal(records("facts").filter(f=>f.kind==="issued").length,when==="before"?0:1);
  });
}

test("lost release acknowledgment withholds URL and cookie, rechecks same session",async()=>{
  failure="release_lost";
  const lost=await start();
  assert.equal(lost.status,503);
  assert.equal((await lost.json()).url,undefined);
  assert.equal(lost.headers.get("set-cookie"),null);
  failure=null;
  const session=sessions.get(row().stripe_session_id);
  session.payment_intent={id:"pi_processing"};
  assert.equal((await start()).status,409);
  delete session.payment_intent;
  assert.equal((await start()).status,409);
  assert.equal(calls.length,1);
  assert.equal(records("facts").filter(f=>f.kind==="issued").length,1);
});

test("fresh retrieval with an attached intent holds even the first URL and retains ownership",async()=>{
  const rpc=client.rpc;
  client.rpc=(name,p)=>{
    const result=rpc(name,p);
    if(p.p_action==="bind")sessions.get(p.p_session).payment_intent={id:"pi_pending"};
    return result;
  };
  let response;
  try { response=await start(); } finally { client.rpc=rpc; }
  assert.equal(response.status,409);
  assert.equal((await response.json()).url,undefined);
  assert.equal(response.headers.get("set-cookie"),null);
  assert.equal(records("bindings").length,1);
  assert.equal(records("facts").some(f=>f.kind==="issued"),false);
  assert.equal((await start()).status,409);
  assert.equal(calls.length,1);
  delete env.ENABLE_STRIPE_PAYMENTS;
  assert.equal((await send({...paid(),payment_intent:"pi_pending"},successType)).status,200);
  assert.equal(writes,1);
});

// The status action is distinct from checkout. Use the cookie path the real
// browser will send, or the original capability in the private POST body.
const statusRequest = (body={token},origin="https://hvaccodecheck.com") => reconcile({
  headers:new Headers({origin,"content-type":"application/json"}),
  cookies:{get:name=>cookie?.name===name?cookie:undefined},json:async()=>body,
});
function confirmSession(sid=row().stripe_session_id,patch={}) {
  const session=sessions.get(sid);
  const intent={id:"pi_"+sid.replace(/[^a-z0-9]/gi,""),object:"payment_intent",livemode:false,
    status:"succeeded",currency:"usd",amount:1500,amount_received:1500,...patch};
  Object.assign(session,{status:"complete",payment_status:"paid",payment_intent:intent});
  return {...session,payment_intent:intent.id};
}

test("return cookie authorizes status with sales off, expired purchase and no webhook config",async()=>{
  const res=await start();
  cookie=res.cookies.get(utils.RETURN_COOKIE+id);
  assert.equal(cookie.path,"/quote-check/return");
  const session=confirmSession();
  db.exec("UPDATE quote_audits SET expires_at=NULL");
  env.ENABLE_STRIPE_PAYMENTS="false";
  const original=env.STRIPE_WEBHOOK_SECRET;
  delete env.STRIPE_WEBHOOK_SECRET;
  const response=await statusRequest({ref:id});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("set-cookie"),null);
  assert.deepEqual(await response.json(),{paid:true});
  assert.equal(writes,1);
  assert.equal(calls.length,1);
  env.STRIPE_WEBHOOK_SECRET=original;
  assert.equal((await send(session)).status,200);
  assert.equal(writes,1);
});

test("status refuses forged or expired cookies, client sessions, mixed authorization and foreign origin",async()=>{
  const res=await start();
  confirmSession();
  for(const data of [{ref:id},{token:"c".repeat(48)},{token,ref:id},{token,session:row().stripe_session_id},{}])
    assert.equal((await statusRequest(data)).status,403);
  cookie=res.cookies.get(utils.RETURN_COOKIE+id);
  assert.equal((await statusRequest({ref:other})).status,403);
  assert.equal((await statusRequest({ref:id},"https://untrusted.invalid")).status,403);
  cookie.value=utils.signReturn(id,"forged",Date.now()+10000);
  assert.equal((await statusRequest({ref:id})).status,403);
  cookie.value=utils.signReturn(id,token,Date.now()-1);
  assert.equal((await statusRequest({ref:id})).status,403);
  assert.equal(writes,0);
});

test("failed and pending checkout can recover on the original link with no second purchase",async()=>{
  const {session,event,intent}=await delayedSession();
  assert.equal((await statusRequest()).status,409);
  assert.ok(records("facts").some(f=>f.kind==="pending"));
  await send(event,failedType);
  delete env.ENABLE_STRIPE_PAYMENTS;
  assert.equal((await statusRequest()).status,409);
  Object.assign(intent,{status:"succeeded",amount_received:1500});
  session.payment_status="paid";
  assert.equal((await statusRequest()).status,200);
  assert.equal(writes,1);
  assert.equal(calls.length,1);
});

test("status checks exact site, report, mode, USD price and expanded received amount",async()=>{
  await start();
  const sid=row().stripe_session_id;
  confirmSession();
  const session=sessions.get(sid);
  for (const patch of [{id:"wrong"},{livemode:true},{currency:"eur"},{amount_total:1},
    {metadata:{audit_id:other,site_id:utils.SITE}},{metadata:{audit_id:id,site_id:"other"}},
    {mode:"subscription"},{payment_intent:null},{payment_intent:"pi_only"}]) {
    sessions.set(sid,{...session,...patch});
    assert.equal((await statusRequest()).status,503);
  }
  sessions.set(sid,session);
  for (const patch of [{amount_received:0},{amount_received:undefined},{amount_received:1499},
    {amount:99},{status:"processing"},{id:"bad"},{currency:"eur"},{livemode:true}]) {
    confirmSession(sid,patch);
    assert.equal((await statusRequest()).status,503);
  }
  confirmSession(sid,{amount_received:5});
  assert.equal((await send(sessions.get(sid))).status,503);
  assert.equal(writes,0);
  assert.equal(records("payments").length,0);
  assert.equal(calls.length,1);
});

test("historical settlement is independent of current open attempt and does not release its link",async()=>{
  const {old,current}=await rotateVerified();
  confirmSession(old.id);
  const res=await statusRequest();
  assert.deepEqual(await res.json(),{paid:true});
  assert.equal(row().stripe_session_id,current.id);
  assert.equal(records("payments")[0].session,old.id);
  assert.equal(records("exceptions")[0].reason,"superseded_paid");
  assert.equal(calls.length,2);
  assert.equal((await send(current)).status,200);
  assert.equal(records("payments").length,2);
  assert.equal(writes,1);
});

test("status with a concurrent delivery or lost payment acknowledgment grants one entitlement",async()=>{
  await start();
  const event=confirmSession();
  failure="pay_lost";
  assert.equal((await statusRequest()).status,200);
  failure=null;
  assert.equal((await send(event)).status,200);
  assert.equal(writes,1);
  assert.equal(records("payments").length,1);
});

test("simultaneous webhook and status checks converge without another sale",async()=>{
  await start();
  const event=confirmSession();
  const results=await Promise.all([statusRequest(),send(event),statusRequest()]);
  assert.ok(results.every(r=>r.status===200));
  assert.equal(writes,1);
  assert.equal(records("payments").length,1);
  assert.equal(calls.length,1);
});

test("unavailable credentials, provider or settlement never authorize status or return a link",async()=>{
  await start();
  confirmSession();
  for(failure of ["pay","retrieve","lookup","throw"]){
    const res=await statusRequest();
    assert.equal(res.status,503);
    assert.deepEqual(await res.json(),{paid:false});
  }
  failure=null;
  env=syntheticConfig("live");
  assert.equal((await statusRequest()).status,409);
  env=syntheticConfig();
  delete env.STRIPE_API_PIN;
  assert.equal((await statusRequest()).status,503);
  assert.equal(writes,0);
  assert.equal(calls.length,1);
});

test("changed PaymentIntent preserves the decision and holds sales until independently resolved",async()=>{
  const {old}=await simulatePriorRotation();
  await send(old,successType);
  db.exec("UPDATE reviews SET resolved_at='prior'");
  assert.equal((await send(old,successType)).status,200);
  const changed={...old,payment_intent:"pi_different"};
  assert.equal((await send(changed,successType)).status,503);
  assert.equal((await send(changed,successType)).status,503);
  assert.equal(reviewRows()[0].resolved_at,"prior");
  assert.equal(records("evidence").length,2);
  assert.equal((await start()).status,409);
  db.exec("INSERT INTO resolutions SELECT rowid FROM evidence WHERE intent='pi_different'");
  assert.equal((await send(changed,successType)).status,200);
  assert.equal((await send({...changed,payment_intent:"pi_third"},successType)).status,503);
  assert.equal((await start()).status,409);
  assert.equal(reviewRows()[0].resolved_at,"prior");
  assert.equal(records("evidence").length,3);
  assert.equal(writes,0);
});

test("one disposition cannot clear another outstanding renewal",async()=>{
  const {old}=await simulatePriorRotation();
  await send(old,successType);
  db.exec("UPDATE reviews SET resolved_at='historical'; DELETE FROM evidence");
  const original=reviewRows();
  for(const intent of ["pi_first","pi_later","pi_later"]){
    assert.equal((await send({...old,payment_intent:intent},successType)).status,503);
  }
  assert.equal(records("evidence").length,2);
  db.exec("INSERT INTO resolutions SELECT rowid FROM evidence WHERE intent='pi_first'");
  const held=await start();
  assert.equal(held.status,409);
  assert.equal((await held.json()).url,undefined);
  assert.equal(held.headers.get("set-cookie"),null);
  assert.deepEqual(reviewRows(),original);
  assert.equal(records("payments").length,0);
  assert.equal(row().is_paid,0);
});

test("both report views offer status when sales, failure or expiry hide the purchase button",()=>{
  const audit={id,access_token:token,is_paid:false,checkout_attempt:other,stripe_session_id:"cs_sample",
    scope_score:70,score_deductions:[],extracted_quote:{},audit_result:{free_preview:{top_2_gaps:[]}}};
  for(const readOnly of [false,true]){
    for(const state of ["off","failed","expired"]){
      env.ENABLE_STRIPE_PAYMENTS=state==="off"?"false":"true";
      audit.expires_at=new Date(state==="expired"?0:Date.now()+10000).toISOString();
      audit.checkout_failed_intent=state==="failed"?"pi_failed":null;
      const tree=imports["./Report"].Report({audit,readOnly});
      const action=tree.props.children.find(e=>e?.type===imports["./PaymentStatus"].PaymentStatus);
      assert.deepEqual(action.props.authorization,readOnly?{ref:id}:{token});
      const html=require("react-dom/server").renderToStaticMarkup(tree);
      assert.match(html,/synthetic status button/);
      assert.doesNotMatch(html,/synthetic buy button/);
    }
  }
});

test("status pending rollback blocks contradictory expiry and permits verified recovery",async()=>{
  const {session,intent}=await delayedSession();
  failure="pending_rollback";
  assert.equal((await statusRequest()).status,503);
  const holds=records("checkout_reads");
  assert.equal(holds.length,1);
  failure=null;
  Object.assign(session,{status:"expired",payment_intent:null});
  assert.equal((await statusRequest()).status,409);
  assert.deepEqual(records("checkout_reads"),holds);
  assert.equal((await start()).status,409);
  assert.equal(calls.length,1);
  delete env.ENABLE_STRIPE_PAYMENTS;
  Object.assign(intent,{status:"succeeded",amount_received:1500});
  Object.assign(session,{status:"complete",payment_status:"paid",payment_intent:intent});
  assert.equal((await statusRequest()).status,200);
  assert.equal(writes,1);
  assert.equal(records("bindings").length,1);
});

test("unavailable bound retrieval cannot rotate, then only a fresh expiry authorizes replacement",async()=>{
  await start();
  const previous=row();
  sessions.get(previous.stripe_session_id).status="expired";
  failure="retrieve";
  const response=await start();
  assert.equal(response.status,503);
  assert.equal((await response.json()).url,undefined);
  assert.equal(response.headers.get("set-cookie"),null);
  assert.equal(calls.length,1);
  assert.deepEqual(row(),previous);
  failure=null;
  assert.equal((await start()).status,200);
  assert.equal(records("bindings").length,2);
});

test("wrong site pending response cannot supply a pending fact",async()=>{
  await start();
  const session=sessions.get(row().stripe_session_id);
  Object.assign(session,{status:"complete",metadata:{site_id:"foreign",audit_id:id}});
  assert.equal((await start()).status,503);
  assert.equal(records("facts").some(f=>f.kind==="pending"),false);
  assert.equal(records("checkout_reads").length,0);
  assert.equal(row().is_paid,0);
});

test("historical paid read blocks competing checkout before fulfillment", async()=>{
  const {old,current}=await rotateVerified();
  confirmSession(old.id);
  const rpc=client.rpc;
  let competing, held;
  client.rpc=(name,p)=>{
    if(name!=="hvac_settle_checkout_read" && !(name==="hvac_payment_event" && p.p_kind==="paid"))
      return rpc(name,p);
    return (async()=>{
      held=records("checkout_reads").length;
      competing=await start();
      return rpc(name,p);
    })();
  };
  let recovered;
  try { recovered=await statusRequest(); } finally { client.rpc=rpc; }
  assert.equal(competing.status,409);
  assert.equal((await competing.json()).url,undefined);
  assert.equal(competing.headers.get("set-cookie"),null);
  assert.equal(held,1);
  assert.equal(recovered.status,200);
  assert.equal(records("checkout_reads").length,0);
  assert.equal(records("payments")[0].session,old.id);
  assert.equal(records("exceptions")[0].reason,"superseded_paid");
  assert.equal(row().stripe_session_id,current.id);
  assert.equal(writes,1);
});

for(const fault of ["pay","after_entitlement","before_read_cleanup"]){
  test("historical paid observation survives "+fault+" and later verified webhook",async()=>{
    const {old,current}=await rotateVerified();
    const event=confirmSession(old.id);
    failure=fault;
    const response=await statusRequest();
    assert.equal(response.status,503);
    assert.equal(records("payments").length,0);
    assert.equal(records("entitlements").filter(e=>e.audit===id).length,0);
    assert.equal(records("exceptions").length,0);
    assert.equal(row().is_paid,0);
    failure=null;
    for(const state of ["open","expired"]){
      sessions.get(current.id).status=state;
      const blocked=await start();
      assert.equal(blocked.status,409);
      assert.equal((await blocked.json()).url,undefined);
      assert.equal(blocked.headers.get("set-cookie"),null);
    }
    assert.equal(records("checkout_reads").length,1);
    assert.equal(calls.length,2);
    assert.equal((await send(event)).status,200);
    assert.deepEqual(await (await start()).json(),{paid:true});
    assert.equal(records("bindings").length,2);
    assert.equal(records("exceptions")[0].reason,"superseded_paid");
    assert.equal(writes,1);
  });
}


test("unverified historical paid signal holds the report without granting access",async()=>{
  const {old,current}=await rotateVerified();
  confirmSession(old.id,{amount_received:1499});
  assert.equal((await statusRequest()).status,503);
  assert.equal(records("payments").length,0);
  assert.equal(records("entitlements").filter(e=>e.audit===id).length,0);
  const abandoned=records("checkout_reads");
  assert.equal(abandoned.length,1);
  assert.equal((await start()).status,409);
  confirmSession(old.id);
  assert.equal((await statusRequest()).status,200);
  assert.deepEqual(records("checkout_reads"),abandoned);
  assert.equal(records("payments")[0].session,old.id);
  assert.equal(row().stripe_session_id,current.id);
});

test("unexpanded paid checkout snapshot holds even if a later read could look expired",async()=>{
  await start();
  const old=confirmSession();
  assert.equal((await start()).status,409);
  assert.equal(records("checkout_reads").length,1);
  assert.equal(writes,0);
  Object.assign(sessions.get(old.id),{status:"expired",payment_status:"unpaid",payment_intent:null});
  assert.equal((await start()).status,409);
  assert.equal(calls.length,1);
  assert.equal((await send(old)).status,200);
  assert.equal(writes,1);
});

test("historical paid commit with a lost response consumes its reader exactly once",async()=>{
  const {old}=await rotateVerified();
  const event=confirmSession(old.id);
  failure="pay_lost";
  assert.equal((await statusRequest()).status,200);
  failure=null;
  assert.equal(records("checkout_reads").length,0);
  assert.equal((await send(event)).status,200);
  assert.equal(records("exceptions").length,1);
  assert.equal(records("payments").length,1);
  assert.equal(writes,1);
});
for(const payment_status of ["paid","unpaid"]){
  for(const source of ["create","replay"]){
    for(const later of ["open","expired"]){
      test(source+" complete/"+payment_status+" cannot be erased by "+later,async()=>{
        const signal={status:"complete",payment_status,payment_intent:"pi_observed",url:null};
        if(source==="replay"){
          failure="save";
          assert.equal((await start()).status,503);
          failure=null;
          const stored=[...sessions.values()][0];
          replay={...stored,...signal};
          stored.status=later;
        }else createSignal=signal;
        const response=await start();
        assert.equal(response.status,409);
        assert.equal((await response.json()).url,undefined);
        assert.equal(response.headers.get("set-cookie"),null);
        const bound=row().stripe_session_id;
        assert.ok(bound);
        sessions.get(bound).status=later;
        createSignal=replay=null;
        assert.equal((await start()).status,409);
        assert.equal(records("attempts").length,1);
        assert.equal(records("payments").length,0);
        assert.equal(row().is_paid,0);
        assert.equal(records("create_checks")[0].signal,payment_status);
        assert.equal(records("facts").some(f=>f.kind==="issued"),false);
        assert.equal(calls.length,source==="create"?1:2);
        confirmSession(bound);
        assert.equal((await statusRequest()).status,200);
        assert.equal(writes,1);
        assert.equal(records("create_checks")[0].signal,payment_status);
      });
    }
  }
}

for(const payment_status of ["paid","unpaid"]){
  for(const fault of ["signal_rollback","save_lost"]){
    test("create "+payment_status+" hold survives "+fault,async()=>{
      createSignal={status:"complete",payment_status,payment_intent:"pi_observed",url:null};
      failure=fault;
      assert.equal((await start()).status,503);
      failure=createSignal=null;
      const [marker]=records("create_checks");
      assert.equal(marker.signal,fault==="save_lost"?payment_status:null);
      assert.equal(Boolean(row().stripe_session_id),fault==="save_lost");
      assert.equal((await start()).status,409);
      assert.deepEqual(records("create_checks"),[marker]);
      assert.equal(records("payments").length,0);
      assert.equal(records("facts").some(f=>f.kind==="issued"),false);
      assert.equal(writes,0);
    });
  }
}
