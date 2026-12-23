// Black-box tests for the deploy scripts. Each test runs the real script inside a
// throwaway git repository with a synthetic .env.local. npm, npx, wrangler, fly and
// the live verification are stubs that record what they were given, so nothing is
// built, uploaded or fetched. The fake build calls OpenNext's own env compiler.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const repo = path.resolve(__dirname, "..");
const RUNTIME = {
  NEXT_PUBLIC_SUPABASE_URL: "https://synthetic.supabase.invalid",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon-0123456789abcdef",
  CRON_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
};
const PRIVATE = {
  SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-0123456789abcdef",
  GEMINI_API_KEY: "synthetic-gemini-0123456789abcdef",
  CALL_POSTBACK_SECRET: "synthetic-postback-0123456789abcdef",
};
const STRIPE_ACCOUNT = "acct_SyntheticPhase2";
const STRIPE_WEBHOOK_SECRET = "whsec_synthetic_0123456789abcdef";
const STRIPE_TEST_KEY = "sk_test_synthetic_0123456789abcdef";
const stripePin = (kind, secret, account = STRIPE_ACCOUNT, mode = "test") =>
  createHmac("sha256", secret).update(`hvac-stripe-v1:${kind}:${account}:${mode}`).digest("hex");

const logLine = name => `#!/usr/bin/env bash\necho "${name} $*" >> "$FIXTURE/calls.log"\n`;
const stubs = {
  "scripts/verify_deployment.sh": logLine("verify"),
  "bin/npx": logLine("npx") + `case "$*" in
  *"opennextjs-cloudflare populateCache"*) node "$FIXTURE/fake-populate.mjs" || exit 1 ;;
esac
`,
  "bin/npm": logLine("npm") + `case "$*" in
  test) if [[ "\${FIXTURE_TESTS_FAIL:-}" == 1 ]]; then exit 1; fi ;;
  "run build:cf") node "$FIXTURE/fake-opennext.mjs" || exit 1 ;;
esac
`,
  // Records what a real upload would carry: the secrets file and the bundled env module.
  "node_modules/.bin/wrangler": logLine("wrangler") + `previous=""
for arg in "$@"; do
  if [[ "$previous" == "--secrets-file" ]]; then cp "$arg" "$FIXTURE/sent-secrets.json"; fi
  previous="$arg"
done
cp "$FIXTURE/.open-next/cloudflare/next-env.mjs" "$FIXTURE/uploaded-env.mjs"
(cd "$FIXTURE/.open-next/assets" && find . -type f) > "$FIXTURE/uploaded-assets.txt"
`,
  "bin/fly": logLine("fly") + `if [[ "\${1:-} \${2:-}" == "secrets import" ]]; then cat > "$FIXTURE/fly-secrets.txt"; fi
`,
};
const fakeOpenNext = `import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const { FIXTURE: root, REPO_ROOT: repo, FIXTURE_LEAK: leak } = process.env;
// If this import fails after an OpenNext upgrade, re-check where the build puts
// env values and update scripts/release_env.mjs before trusting these tests again.
const { compileEnvFiles } = await import(pathToFileURL(repo + "/node_modules/@opennextjs/cloudflare/dist/cli/build/open-next/compile-env-files.js"));
compileEnvFiles({ monorepoRoot: root, appPath: root, outputDir: root + "/.open-next" });
writeFileSync(root + "/.open-next/worker.js", "export default {};\\n");
mkdirSync(root + "/.open-next/assets", { recursive: true });
mkdirSync(root + "/.open-next/cache/build-1", { recursive: true });
writeFileSync(root + "/.open-next/cache/build-1/index.cache", JSON.stringify({ type: "app", html: "<html>prerendered</html>" }));
if (leak) {
  mkdirSync(root + "/.open-next/server-functions/default", { recursive: true });
  writeFileSync(root + "/.open-next/server-functions/default/handler.mjs", "const inlined = " + JSON.stringify(leak) + ";\\n");
}
`;

// The CLI's populateCache command first starts a local Miniflare proxy to read env vars.
// This calls the function behind it directly, with the cache this project configures.
const fakePopulate = `import { pathToFileURL } from "node:url";
const { FIXTURE: root, REPO_ROOT: repo } = process.env;
const adapter = pathToFileURL(repo + "/node_modules/@opennextjs/cloudflare/dist/").href;
const { populateCache } = await import(adapter + "cli/commands/populate-cache.js");
const { defineCloudflareConfig } = await import(adapter + "api/config.js");
const { default: incrementalCache } = await import(adapter + "api/overrides/incremental-cache/static-assets-incremental-cache.js");
// Same settings as open-next.config.ts.
const config = defineCloudflareConfig({ incrementalCache, enableCacheInterception: true });
await populateCache({ outputDir: root + "/.open-next" }, config, {}, { target: "remote" }, {});
`;

function git(cwd, ...args) {
  const result = spawnSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd + "-home", GIT_CONFIG_NOSYSTEM: "1" },
  });
  assert.equal(result.status, 0, result.stderr);
}

function fixture(t, { settings = {}, flyToml } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hvac-release-"));
  fs.mkdirSync(root + "-home");
  t.after(() => { for (const dir of [root, root + "-home"]) fs.rmSync(dir, { recursive: true, force: true }); });
  const write = (file, text, mode = 0o644) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text, { mode });
  };
  for (const name of ["deploy_cloudflare_free.sh", "deploy_fly_free.sh", "release_env.mjs", "enroll_stripe_pins.mjs"]) {
    const source = path.join(repo, "scripts", name);
    // Keep each script's real mode: npm runs ./scripts/<name> directly, so it must be executable.
    if (fs.existsSync(source)) write("scripts/" + name, fs.readFileSync(source, "utf8"), fs.statSync(source).mode & 0o777);
  }
  for (const [file, text] of Object.entries(stubs)) write(file, text, 0o755);
  write("fake-opennext.mjs", fakeOpenNext);
  write("fake-populate.mjs", fakePopulate);
  write("fly.toml", flyToml ?? fs.readFileSync(path.join(repo, "fly.toml"), "utf8"));
  write(".gitignore", [".env.local", ".env.production", ".open-next", "node_modules", "calls.log", "sent-secrets.json", "uploaded-env.mjs", "uploaded-assets.txt", "fly-secrets.txt", ""].join("\n"));
  const all = { NEXT_PUBLIC_SITE_URL: "https://hvaccodecheck.com", ...RUNTIME, ...PRIVATE, ...settings };
  write(".env.local", Object.entries(all).map(([name, value]) => `${name}=${value}\n`).join(""));
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "fixture");
  return root;
}

function run(root, script, env = {}, args = []) {
  const result = spawnSync(path.join(root, "scripts", script), args, {
    cwd: root, encoding: "utf8",
    env: {
      PATH: [path.join(root, "bin"), path.dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
      HOME: root + "-home", TMPDIR: os.tmpdir(), FIXTURE: root, REPO_ROOT: repo, ...env,
    },
  });
  const log = path.join(root, "calls.log");
  const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  if (result.error) return { status: null, output: String(result.error), calls };
  return { status: result.status, output: result.stdout + result.stderr, calls };
}
const read = (root, file) => fs.readFileSync(path.join(root, file), "utf8");
const cloudflare = (root, env = {}) => run(root, "deploy_cloudflare_free.sh", { CONFIRMED_WORKERS_FREE: "1", ...env });
const fly = (root, env = {}, app = "hvaccodecheck") => run(root, "deploy_fly_free.sh", { CONFIRMED_FLY_FREE: "1", ...env }, ["hvaccodecheck", app]);
const started = (calls, prefix) => calls.filter(call => call.startsWith(prefix));

test("cloudflare deploy sends three runtime secrets and keeps private settings out of the bundle", t => {
  const root = fixture(t);
  const result = cloudflare(root);
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(JSON.parse(read(root, "sent-secrets.json")), RUNTIME);
  const uploaded = read(root, "uploaded-env.mjs");
  for (const [name, value] of Object.entries({ ...PRIVATE, CRON_SECRET: RUNTIME.CRON_SECRET })) {
    assert.ok(!uploaded.includes(value), name + " reached the Worker bundle");
  }
  assert.ok(uploaded.includes(RUNTIME.NEXT_PUBLIC_SUPABASE_URL), "public settings must stay available to the Worker");
  const deploys = started(result.calls, "wrangler deploy");
  assert.equal(deploys.length, 2, result.calls.join("\n"));
  assert.match(deploys[0], /--dry-run/);
  assert.doesNotMatch(deploys[1], /--dry-run/);
  assert.equal(result.calls.at(-1), "verify https://hvaccodecheck.com");
});

test("cloudflare deploy ignores default STRIPE_AUDIT_PRICE_CENTS=1500 when Stripe is otherwise unconfigured", t => {
  const root = fixture(t, { settings: { STRIPE_AUDIT_PRICE_CENTS: "1500" } });
  const result = cloudflare(root);
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(JSON.parse(read(root, "sent-secrets.json")), RUNTIME);
});

test("cloudflare deploy forwards typed report runtime secrets when ENABLE_TYPED_REPORTS=true while keeping service key out of bundle", t => {
  const root = fixture(t, { settings: { ENABLE_TYPED_REPORTS: "true" } });
  const result = cloudflare(root);
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(JSON.parse(read(root, "sent-secrets.json")), {
    ...RUNTIME,
    ENABLE_TYPED_REPORTS: "true",
    SUPABASE_SERVICE_ROLE_KEY: PRIVATE.SUPABASE_SERVICE_ROLE_KEY,
  });
  const uploaded = read(root, "uploaded-env.mjs");
  assert.ok(!uploaded.includes(PRIVATE.SUPABASE_SERVICE_ROLE_KEY), "service role key leaked into bundle");
  assert.ok(uploaded.includes('"ENABLE_TYPED_REPORTS":"true"'), "ENABLE_TYPED_REPORTS flag kept in env module");
});

test("cloudflare deploy refuses ENABLE_TYPED_REPORTS when non-boolean or missing service role key", t => {
  for (const bad of ["1", "TRUE", "yes"]) {
    const res = cloudflare(fixture(t, { settings: { ENABLE_TYPED_REPORTS: bad } }));
    assert.notEqual(res.status, 0, bad);
    assert.match(res.output, /ENABLE_TYPED_REPORTS/);
  }
  const missingKey = cloudflare(fixture(t, { settings: { ENABLE_TYPED_REPORTS: "true", SUPABASE_SERVICE_ROLE_KEY: "" } }));
  assert.notEqual(missingKey.status, 0);
  assert.match(missingKey.output, /SUPABASE_SERVICE_ROLE_KEY/);
});

test("cloudflare deploy supports Stripe webhook-only mode (ENABLE_STRIPE_PAYMENTS off) and seals secrets", t => {
  const webhookPin = stripePin("webhook", STRIPE_WEBHOOK_SECRET);
  const root = fixture(t, {
    settings: {
      ENABLE_TYPED_REPORTS: "true",
      STRIPE_EXPECTED_ACCOUNT_ID: STRIPE_ACCOUNT,
      STRIPE_EXPECTED_MODE: "test",
      STRIPE_WEBHOOK_SECRET,
      STRIPE_WEBHOOK_PIN: webhookPin,
    },
  });
  const result = cloudflare(root);
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(JSON.parse(read(root, "sent-secrets.json")), {
    ...RUNTIME,
    ENABLE_TYPED_REPORTS: "true",
    SUPABASE_SERVICE_ROLE_KEY: PRIVATE.SUPABASE_SERVICE_ROLE_KEY,
    ENABLE_STRIPE_PAYMENTS: "false",
    STRIPE_EXPECTED_ACCOUNT_ID: STRIPE_ACCOUNT,
    STRIPE_EXPECTED_MODE: "test",
    STRIPE_WEBHOOK_SECRET,
    STRIPE_WEBHOOK_PIN: webhookPin,
  });
  const uploaded = read(root, "uploaded-env.mjs");
  assert.ok(!uploaded.includes(STRIPE_WEBHOOK_SECRET), "webhook secret leaked into bundle");
  assert.ok(!uploaded.includes(webhookPin), "webhook pin leaked into bundle");
});

test("cloudflare deploy supports full Stripe sales mode and refuses invalid pins or mode-mismatched API keys", t => {
  const webhookPin = stripePin("webhook", STRIPE_WEBHOOK_SECRET);
  const apiPin = stripePin("api", STRIPE_TEST_KEY);
  const validRoot = fixture(t, {
    settings: {
      ENABLE_TYPED_REPORTS: "true",
      ENABLE_STRIPE_PAYMENTS: "true",
      STRIPE_EXPECTED_ACCOUNT_ID: STRIPE_ACCOUNT,
      STRIPE_EXPECTED_MODE: "test",
      STRIPE_WEBHOOK_SECRET,
      STRIPE_WEBHOOK_PIN: webhookPin,
      STRIPE_SECRET_KEY: STRIPE_TEST_KEY,
      STRIPE_API_PIN: apiPin,
      STRIPE_AUDIT_PRICE_CENTS: "1500",
    },
  });
  const ok = cloudflare(validRoot);
  assert.equal(ok.status, 0, ok.output);
  assert.deepEqual(JSON.parse(read(validRoot, "sent-secrets.json")), {
    ...RUNTIME,
    ENABLE_TYPED_REPORTS: "true",
    SUPABASE_SERVICE_ROLE_KEY: PRIVATE.SUPABASE_SERVICE_ROLE_KEY,
    ENABLE_STRIPE_PAYMENTS: "true",
    STRIPE_EXPECTED_ACCOUNT_ID: STRIPE_ACCOUNT,
    STRIPE_EXPECTED_MODE: "test",
    STRIPE_WEBHOOK_SECRET,
    STRIPE_WEBHOOK_PIN: webhookPin,
    STRIPE_SECRET_KEY: STRIPE_TEST_KEY,
    STRIPE_API_PIN: apiPin,
    STRIPE_AUDIT_PRICE_CENTS: "1500",
  });
  const uploaded = read(validRoot, "uploaded-env.mjs");
  for (const val of [STRIPE_WEBHOOK_SECRET, webhookPin, STRIPE_TEST_KEY, apiPin]) {
    assert.ok(!uploaded.includes(val), "Stripe credential leaked into bundle");
  }

  // Wrong webhook pin rejected before build without printing secret
  const badPin = cloudflare(fixture(t, {
    settings: {
      STRIPE_EXPECTED_ACCOUNT_ID: STRIPE_ACCOUNT,
      STRIPE_EXPECTED_MODE: "test",
      STRIPE_WEBHOOK_SECRET,
      STRIPE_WEBHOOK_PIN: "0".repeat(64),
    },
  }));
  assert.notEqual(badPin.status, 0);
  assert.match(badPin.output, /STRIPE_WEBHOOK_PIN/);
  assert.ok(!badPin.output.includes(STRIPE_WEBHOOK_SECRET));

  // sk_live_ key with STRIPE_EXPECTED_MODE=test rejected
  const liveKey = "sk_live_synthetic_0123456789abcdef";
  const badMode = cloudflare(fixture(t, {
    settings: {
      ENABLE_STRIPE_PAYMENTS: "true",
      STRIPE_EXPECTED_ACCOUNT_ID: STRIPE_ACCOUNT,
      STRIPE_EXPECTED_MODE: "test",
      STRIPE_WEBHOOK_SECRET,
      STRIPE_WEBHOOK_PIN: webhookPin,
      STRIPE_SECRET_KEY: liveKey,
      STRIPE_API_PIN: stripePin("api", liveKey, STRIPE_ACCOUNT, "test"),
    },
  }));
  assert.notEqual(badMode.status, 0);
  assert.match(badMode.output, /STRIPE_SECRET_KEY/);
  assert.ok(!badMode.output.includes(liveKey));
});

test("enroll_stripe_pins.mjs computes exact HMAC pins and writes them to .env.local without printing secrets", t => {
  const root = fixture(t, {
    settings: {
      STRIPE_EXPECTED_ACCOUNT_ID: STRIPE_ACCOUNT,
      STRIPE_EXPECTED_MODE: "test",
      STRIPE_WEBHOOK_SECRET,
      STRIPE_SECRET_KEY: STRIPE_TEST_KEY,
    },
  });
  const enroll = spawnSync(process.execPath, [path.join(root, "scripts", "enroll_stripe_pins.mjs"), "--write"], {
    cwd: root, encoding: "utf8",
  });
  assert.equal(enroll.status, 0, enroll.stderr);
  assert.ok(!enroll.stdout.includes(STRIPE_WEBHOOK_SECRET));
  assert.ok(!enroll.stdout.includes(STRIPE_TEST_KEY));
  const envAfter = read(root, ".env.local");
  assert.ok(envAfter.includes(`STRIPE_WEBHOOK_PIN=${stripePin("webhook", STRIPE_WEBHOOK_SECRET)}`));
  assert.ok(envAfter.includes(`STRIPE_API_PIN=${stripePin("api", STRIPE_TEST_KEY)}`));
});

test("cloudflare deploy supports Marketcall when ENABLE_MARKETCALL=true and rejects placeholder fallback phone", t => {
  const validMc = fixture(t, {
    settings: {
      ENABLE_MARKETCALL: "true",
      NEXT_PUBLIC_MC_SITE_ID: "4123",
      NEXT_PUBLIC_MC_CAMPAIGN_ID: "9876",
      NEXT_PUBLIC_FALLBACK_PHONE: "+18445550142",
      NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY: "(844) 555-0142",
    },
  });
  const ok = cloudflare(validMc);
  assert.equal(ok.status, 0, ok.output);
  const sent = JSON.parse(read(validMc, "sent-secrets.json"));
  assert.equal(sent.ENABLE_MARKETCALL, "true");
  assert.equal(sent.NEXT_PUBLIC_MC_SITE_ID, "4123");
  assert.equal(sent.NEXT_PUBLIC_MC_CAMPAIGN_ID, "9876");
  assert.equal(sent.CALL_POSTBACK_SECRET, PRIVATE.CALL_POSTBACK_SECRET);
  assert.equal(sent.SUPABASE_SERVICE_ROLE_KEY, PRIVATE.SUPABASE_SERVICE_ROLE_KEY);
  const uploaded = read(validMc, "uploaded-env.mjs");
  assert.ok(uploaded.includes('"NEXT_PUBLIC_MC_SITE_ID":"4123"'), "Marketcall site ID kept in bundle when enabled");
  assert.ok(!uploaded.includes(PRIVATE.CALL_POSTBACK_SECRET), "postback secret must never enter bundle");
  assert.ok(!uploaded.includes(PRIVATE.SUPABASE_SERVICE_ROLE_KEY), "service role key must never enter bundle");

  // Placeholder 8005550199 fallback phone rejected when ENABLE_MARKETCALL=true
  const dummyPhone = cloudflare(fixture(t, {
    settings: {
      ENABLE_MARKETCALL: "true",
      NEXT_PUBLIC_MC_SITE_ID: "4123",
      NEXT_PUBLIC_MC_CAMPAIGN_ID: "9876",
      NEXT_PUBLIC_FALLBACK_PHONE: "+18005550199",
    },
  }));
  assert.notEqual(dummyPhone.status, 0);
  assert.match(dummyPhone.output, /NEXT_PUBLIC_FALLBACK_PHONE/);
});

test("cloudflare deploy uploads the prerendered pages with the Worker", t => {
  const root = fixture(t);
  const result = cloudflare(root);
  assert.equal(result.status, 0, result.output);
  const assets = read(root, "uploaded-assets.txt").split("\n").filter(Boolean);
  assert.ok(assets.some(file => file.endsWith("/build-1/index.cache")), "prerendered page missing from uploaded assets: " + assets.join(", "));
});

test("cloudflare deploy stops when a private value is inlined elsewhere in the bundle", t => {
  const root = fixture(t);
  const result = cloudflare(root, { FIXTURE_LEAK: PRIVATE.SUPABASE_SERVICE_ROLE_KEY });
  assert.notEqual(result.status, 0);
  assert.deepEqual(started(result.calls, "wrangler"), []);
  assert.match(result.output, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.ok(!result.output.includes(PRIVATE.SUPABASE_SERVICE_ROLE_KEY), "the value itself must never be printed");
});

test("cloudflare deploy stops when a private value from another env file is inlined in the bundle", t => {
  const root = fixture(t);
  const value = "synthetic-stripe-0123456789abcdef";
  fs.writeFileSync(path.join(root, ".env.production"), `STRIPE_SECRET_KEY=${value}\n`);
  const result = cloudflare(root, { FIXTURE_LEAK: value });
  assert.notEqual(result.status, 0);
  assert.deepEqual(started(result.calls, "wrangler"), []);
  assert.match(result.output, /STRIPE_SECRET_KEY/);
  assert.ok(!result.output.includes(value), "the value itself must never be printed");
});

test("cloudflare deploy refuses an uncommitted tree", t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, "stray.txt"), "uncommitted\n");
  const result = cloudflare(root);
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.calls, []);
});

test("cloudflare deploy of an uncommitted tree proceeds once the owner approves it", t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, "stray.txt"), "uncommitted\n");
  const result = cloudflare(root, { ALLOW_UNCOMMITTED_DEPLOY: "1" });
  assert.equal(result.status, 0, result.output);
  assert.equal(started(result.calls, "wrangler deploy").length, 2);
});

test("cloudflare deploy refuses a placeholder or short cron secret", t => {
  for (const secret of ["auto-generate-with-openssl-rand-hex-32", "short-secret"]) {
    const root = fixture(t, { settings: { CRON_SECRET: secret } });
    const result = cloudflare(root);
    assert.notEqual(result.status, 0, secret);
    assert.deepEqual(started(result.calls, "npm run build"), [], secret);
    assert.ok(!result.output.includes(secret), "the rejected value must not be printed");
  }
});

test("cloudflare deploy refuses a Supabase URL that is not https", t => {
  for (const url of ["not a url", "http://db.example.invalid"]) {
    const result = cloudflare(fixture(t, { settings: { NEXT_PUBLIC_SUPABASE_URL: url } }));
    assert.notEqual(result.status, 0, url);
    assert.deepEqual(started(result.calls, "npm run build"), [], url);
  }
});

test("cloudflare deploy refuses a copy that is not a git checkout", t => {
  const root = fixture(t);
  fs.rmSync(path.join(root, ".git"), { recursive: true });
  const result = cloudflare(root);
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.calls, []);
});

test("cloudflare deploy refuses call-tracking IDs that the build would inline", t => {
  const root = fixture(t, { settings: { NEXT_PUBLIC_MC_SITE_ID: "123", NEXT_PUBLIC_MC_CAMPAIGN_ID: "456" } });
  const result = cloudflare(root);
  assert.notEqual(result.status, 0);
  assert.deepEqual(started(result.calls, "npm run build"), []);
  assert.match(result.output, /NEXT_PUBLIC_MC_SITE_ID/);
});

test("cloudflare deploy stops when the test suite fails", t => {
  const root = fixture(t);
  const result = cloudflare(root, { FIXTURE_TESTS_FAIL: "1" });
  assert.notEqual(result.status, 0);
  assert.deepEqual(started(result.calls, "wrangler"), []);
});

test("fly deploy stays off until it is explicitly confirmed", t => {
  const root = fixture(t);
  const result = fly(root, { CONFIRMED_FLY_FREE: "" });
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.calls, []);
});

test("fly deploy sends only the release runtime settings", t => {
  const root = fixture(t);
  const result = fly(root);
  assert.equal(result.status, 0, result.output);
  const sent = Object.fromEntries(read(root, "fly-secrets.txt").split("\n").filter(Boolean).map(line => {
    const at = line.indexOf("=");
    return [line.slice(0, at), line.slice(at + 1)];
  }));
  assert.deepEqual(sent, RUNTIME);
});

test("fly deploy builds the image with the public catalog settings and no secret", t => {
  const result = fly(fixture(t));
  assert.equal(result.status, 0, result.output);
  const deploy = started(result.calls, "fly deploy")[0] ?? "";
  for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) {
    assert.ok(deploy.includes(`--build-arg ${name}=${RUNTIME[name]}`), deploy);
  }
  for (const [name, value] of Object.entries({ ...PRIVATE, CRON_SECRET: RUNTIME.CRON_SECRET })) {
    assert.ok(!result.calls.join("\n").includes(value), name + " was passed on a command line");
  }
});

test("fly deploy targets the named app without rewriting tracked files", t => {
  const root = fixture(t);
  const before = read(root, "fly.toml");
  const result = fly(root, {}, "other-app");
  assert.equal(result.status, 0, result.output);
  assert.equal(read(root, "fly.toml"), before);
  assert.match(started(result.calls, "fly deploy")[0] ?? "", /-a other-app/);
});

test("fly deploy refuses a config that keeps machines running or adds memory", t => {
  const original = fs.readFileSync(path.join(repo, "fly.toml"), "utf8");
  const variants = [
    original.replace('auto_stop_machines = "stop"', 'auto_stop_machines = "off"'),
    original.replace('memory = "512mb"', 'memory = "2gb"'),
  ];
  for (const flyToml of variants) {
    assert.notEqual(flyToml, original);
    const result = fly(fixture(t, { flyToml }));
    assert.notEqual(result.status, 0);
    assert.deepEqual(started(result.calls, "fly deploy"), []);
    assert.deepEqual(started(result.calls, "fly secrets"), []);
  }
});

// flyctl and the Fly dashboard rewrite fly.toml with single-quoted strings.
const singleQuoted = text => text.replaceAll('"', "'");
const refusedNaming = (result, setting) => {
  assert.notEqual(result.status, 0);
  assert.deepEqual(started(result.calls, "fly deploy"), []);
  assert.deepEqual(started(result.calls, "fly secrets"), []);
  assert.match(result.output, new RegExp(setting), "the message should name " + setting + ": " + result.output);
};

test("fly deploy accepts a fly.toml that Fly's own tooling rewrote with single quotes", t => {
  const original = fs.readFileSync(path.join(repo, "fly.toml"), "utf8");
  const flyToml = singleQuoted(original);
  assert.notEqual(flyToml, original);
  const result = fly(fixture(t, { flyToml }));
  assert.equal(result.status, 0, result.output);
  assert.equal(started(result.calls, "fly deploy").length, 1);
});

test("fly deploy refuses costly values in a single-quoted fly.toml and names the setting", t => {
  const original = singleQuoted(fs.readFileSync(path.join(repo, "fly.toml"), "utf8"));
  const variants = {
    auto_stop_machines: original.replace("auto_stop_machines = 'stop'", "auto_stop_machines = 'off'"),
    memory: original.replace("memory = '512mb'", "memory = '2gb'"),
    min_machines_running: original.replace("min_machines_running = 0", "min_machines_running = 1"),
  };
  for (const [setting, flyToml] of Object.entries(variants)) {
    assert.notEqual(flyToml, original);
    refusedNaming(fly(fixture(t, { flyToml })), setting);
  }
});

test("fly deploy refuses a costly value even when the free one is also in the file", t => {
  const original = fs.readFileSync(path.join(repo, "fly.toml"), "utf8");
  const variants = [
    // The old line kept as a comment above the new value.
    ["memory", original.replace('memory = "512mb"', '# memory = "512mb"\n  memory = "2gb"')],
    // The old value mentioned in a trailing comment.
    ["min_machines_running", original.replace("min_machines_running = 0", "min_machines_running = 1 # was min_machines_running = 0")],
    // A second machine group with more memory than the first.
    ["memory", original + '\n[[vm]]\n  size = "shared-cpu-1x"\n  memory = "2gb"\n  processes = ["worker"]\n'],
    // The same, written as an inline table.
    ["memory", original + "\nvm = [{ size = 'shared-cpu-1x', memory = '2gb' }]\n"],
  ];
  for (const [setting, flyToml] of variants) {
    assert.notEqual(flyToml, original);
    refusedNaming(fly(fixture(t, { flyToml })), setting);
  }
});

test("fly deploy refuses an uncommitted tree", t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, "stray.txt"), "uncommitted\n");
  const result = fly(root);
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.calls, []);
});
