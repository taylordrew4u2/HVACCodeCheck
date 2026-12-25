// Exercise the actual click handler against synthetic browser responses. No network.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("typescript");
const { outputText } = ts.transpileModule(
  readFileSync("src/app/quote-check/report/[token]/UnlockButton.tsx", "utf8"),
  { fileName: "UnlockButton.tsx", compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  }},
);
const token = "a".repeat(48);
const url = "https://checkout.stripe.com/c/pay/synthetic#continue";
const html = () => new Response("<!DOCTYPE html><title>Bad Gateway</title>", {
  status: 502, headers: { "content-type": "text/html" },
});

function screen(replies, hasStatus = false) {
  const requests = [], navigation = [], states = [];
  let next = 0;
  const modules = {
    react: {
      useState(initial) {
        const i = next++;
        states[i] ??= initial;
        return [states[i], value => { states[i] = value; }];
      },
      useRef(initial) { return states[next++] ??= { current: initial }; },
    },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "./PaymentStatus": { PaymentStatus: () => null },
  };
  const location = { assign: target => navigation.push(target), reload: () => navigation.push("reload") };
  const fetch = async (path, options) => {
    requests.push({ path, ...options, body: JSON.parse(options.body) });
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const exports = {};
  new Function("exports", "require", "window", "fetch", outputText)(exports, key => modules[key], { location }, fetch);
  const render = () => {
    next = 0;
    const view = exports.UnlockButton({ token, expectedCents: 1500, hasStatus });
    const [button, alert, status] = view.props.children;
    return { click: button.props.onClick, disabled: button.props.disabled, alert: alert?.props, status };
  };
  return { requests, navigation, render };
}

test("a 502 HTML page recovers the bound checkout once, even on a double click", async () => {
  const { render, requests, navigation } = screen([html(), Response.json({ url })]);
  const { click } = render();
  await Promise.all([click(), click()]);
  assert.deepEqual(requests.map(r => r.body), [{ token, expectedCents: 1500 }, { resumeToken: token, expectedCents: 1500 }]);
  for (const r of requests) {
    assert.equal(r.path, "/api/checkout");
    assert.equal(r.method, "POST");
    assert.equal(r.mode, "same-origin");
    assert.equal(r.redirect, "error");
    assert.equal(r.referrerPolicy, "no-referrer");
    assert.equal(r.cache, "no-store");
    assert.equal(r.headers.Accept, "application/json");
  }
  assert.deepEqual(navigation, [url]);
  assert.ok(!render().alert);
});

test("HTML, malformed JSON and network failures offer payment status without raw errors or a second create", async () => {
  for (const reply of [html(), new Response("<!DOCTYPE html>", { headers: { "content-type": "application/json" } }),
    new Response("redirected login page"), new Error("Unexpected token '<'"), Response.json({}), Response.json(null)]) {
    const { render, requests, navigation } = screen([reply, html()]);
    await render().click();
    assert.deepEqual(requests.map(r => r.body), [{ token, expectedCents: 1500 }, { resumeToken: token, expectedCents: 1500 }]);
    const { disabled, alert, status } = render();
    assert.equal(disabled, false);
    assert.equal(alert.role, "alert");
    assert.match(alert.children, /check payment status/i);
    assert.doesNotMatch(alert.children, /DOCTYPE|token|JSON|Gateway|login/i);
    assert.deepEqual(status.props.authorization, { token });
    assert.deepEqual(navigation, []);
  }
});

test("payment review, invalid destinations and rate limits never redirect or retry", async () => {
  const review = "This payment needs review. Please do not pay again.";
  for (const reply of [Response.json({ error: review }, { status: 409 }),
    Response.json({ url: "https://checkout.stripe.com.invalid/path" }),
    Response.json({ url: "http://checkout.stripe.com/path" }),
    new Response("<html>", { status: 403 }), new Response("slow down", { status: 429 })]) {
    const { render, requests, navigation } = screen([reply], true);
    await render().click();
    assert.equal(requests.length, 1);
    assert.deepEqual(navigation, []);
    assert.ok(render().alert);
    if (reply.status === 409) assert.equal(render().alert.children, review);
    assert.ok(!render().status);
  }
});

test("normal checkout goes straight to Stripe and a confirmed payment reloads the private report", async () => {
  for (const [replies, target] of [
    [[Response.json({ url })], url],
    [[Response.json({ paid: true })], "reload"],
    [[html(), Response.json({ paid: true })], "reload"],
  ]) {
    const { render, requests, navigation } = screen(replies);
    await render().click();
    assert.deepEqual(navigation, [target]);
    assert.equal(requests.filter(r => r.body.token).length, 1);
  }
});
