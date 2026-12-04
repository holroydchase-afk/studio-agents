// DRV-94 and DRV-95 (ANT-PR4) plus the shipped-defaults half of DRV-80: hosts/github-actions.yml wires the spend ledger and the dedicated key, and
// hosts/stages.anthropic.json + hosts/prices.anthropic.json ship the defaults of docs/product/SPEC-MVP-ANTHROPIC.md sections 3.3, 3.4, 5.
// RED until ANT-PR4 (the host entry and the shipped files; they touch the sandbox repo and wait for Chase's go). Offline, text and JSON only.
// PINNED: the shipped files live in hosts/ (the spec says "shipped" without a folder). The 54 existing host mutations are in
// tests/mvp-driver-host.test.mjs and are NOT repeated here; this file only asserts the real file still passes both checkers.
// Run: node --test tests/mvp-anthropic-ship.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hostRuleViolations, hostPrivacyViolations, parseJobs } from "./fixtures/host-rules.mjs";
import { CLAUDE_IDS } from "./fixtures/anthropic-kit.mjs";

const HOSTS = join(import.meta.dirname, "..", "hosts");
const HOST_FILE = join(HOSTS, "github-actions.yml");
const { loadStageConfig } = await import(pathToFileURL(join(import.meta.dirname, "..", "tools", "agent-runner.mjs")).href);
const hostText = () => { assert.ok(existsSync(HOST_FILE), "hosts/github-actions.yml must exist"); return readFileSync(HOST_FILE, "utf8"); };
const jobs = () => { const j = parseJobs(hostText()).jobs; return { driver: j.find((x) => x.name === "driver"), push: j.find((x) => x.name === "push") }; };
const ALWAYS = /if:\s*(\$\{\{\s*)?always\(\)/;
const driverStepIndex = (steps) => steps.findIndex((s) => /mvp-driver\.mjs run/.test(s));

// ---------- DRV-94 the host ----------
test("DRV-94 the driver job fetches the branch spend-ledger in a step BEFORE the driver step, with no repo token in the driver job", () => {
  const { driver } = jobs();
  assert.ok(driver, "a driver job");
  const at = driverStepIndex(driver.steps);
  assert.ok(at > 0, "the driver step exists");
  assert.ok(driver.steps.slice(0, at).some((s) => /spend-ledger/.test(s)), "a step before the driver names the spend-ledger branch");
  assert.doesNotMatch(driver.text, /secrets\.GITHUB_TOKEN|REPO_TOKEN|git push/, "no repo token and no push in the driver job");
});

test("DRV-94 the driver step passes --spend-ledger with a path OUTSIDE the checkout (under RUNNER_TEMP), so the file is never in the sandbox tree", () => {
  const { driver } = jobs();
  const run = driver.steps[driverStepIndex(driver.steps)] || "";
  assert.match(run, /--spend-ledger\s+"?(\$RUNNER_TEMP|\$\{RUNNER_TEMP\}|\$\{\{\s*runner\.temp\s*\}\})/);
});

test("DRV-94 the ledger is pushed in a step with if: always() in the push job, and the driver job never pushes it", () => {
  const { push, driver } = jobs();
  assert.ok(push, "a push job");
  const step = push.steps.find((s) => /spend-ledger/.test(s));
  assert.ok(step, "a push-job step names the spend-ledger branch");
  assert.match(step, ALWAYS, "that step has if: always()");
  assert.ok(!driver.steps.some((s) => /git push|spend-ledger.*push|push.*spend-ledger/.test(s)));
});

test("DRV-94 (QA-added) the ledger still reaches the push job when the driver fails or is cancelled: the driver uploads it in an always() step and the push JOB runs on always()", () => {
  const { push, driver } = jobs();
  const up = driver.steps.find((s) => /upload-artifact/.test(s) && /ledger/i.test(s));
  assert.ok(up, "the driver job uploads the ledger file as an artifact");
  assert.match(up, ALWAYS, "the upload runs even when the driver step failed");
  assert.match(push.header, ALWAYS, "a job that needs a failed job is skipped unless its own if: has always()");
});

test("DRV-94 the key slot maps the secret ANTHROPIC_MVP_API_KEY, in the driver step only, falling back to the canary in a dry run, and the run line hands it to the driver under that name", () => {
  const text = hostText();
  const { driver, push } = jobs();
  const step = driver.steps[driverStepIndex(driver.steps)] || "";
  assert.equal((text.match(/secrets\.ANTHROPIC_MVP_API_KEY/g) || []).length, 1, "the secret is named once in the whole file");
  assert.match(step, /ANTHROPIC_MVP_API_KEY:\s*\$\{\{[^}]*inputs\.dry_run[^}]*CANARY_KEY[^}]*\|\|\s*secrets\.ANTHROPIC_MVP_API_KEY\s*\}\}/, "dry run never uses the real key");
  assert.match(step, /env -i [^\n]*ANTHROPIC_MVP_API_KEY="\$ANTHROPIC_MVP_API_KEY"/, "the scrubbed env passes the key under the name the stages file reads");
  assert.doesNotMatch(push.text, /ANTHROPIC_MVP_API_KEY/);
  assert.doesNotMatch(text, /secrets\.ANTHROPIC_API_KEY/, "the ambient name is never a secret slot");
});

test("DRV-94 the real host file still passes both existing checkers (the 54 mutations in tests/mvp-driver-host.test.mjs stay green on their own text)", () => {
  const text = hostText();
  assert.deepEqual(hostRuleViolations(text), []);
  assert.deepEqual(hostPrivacyViolations(text), []);
});

// ---------- DRV-95 the shipped defaults ----------
test("DRV-95 hosts/stages.anthropic.json loads with the real loader and holds the defaults: staff-pm opus, tests-pre sonnet, build sonnet, verify opus, pr sonnet, grader fable with the override; weekly 60, per-run 15", () => {
  const f = join(HOSTS, "stages.anthropic.json");
  assert.ok(existsSync(f), "hosts/stages.anthropic.json must exist");
  const sc = loadStageConfig(f);
  const model = Object.fromEntries(Object.entries(sc.stages).map(([k, v]) => [k, v.model]));
  assert.deepEqual(model, { "staff-pm": "claude-opus-5-5", "tests-pre": "claude-sonnet-5-5", build: "claude-sonnet-5-5", verify: "claude-opus-5-5", pr: "claude-sonnet-5-5", grader: "claude-fable-5-2" });
  assert.equal(sc.interim_same_family_grader, true);
  assert.equal(sc.spend.weekly_usd, 60);
  assert.equal(sc.spend.per_run_usd, 15);
});

test("DRV-95 the stage caps are the table of SPEC 3.3 (1.50, 3.00, 7.00, 2.50, 1.00, 1.50) and the provider is the dedicated-key Messages provider on the api host", () => {
  const sc = loadStageConfig(join(HOSTS, "stages.anthropic.json"));
  const caps = Object.fromEntries(Object.entries(sc.stages).map(([k, v]) => [k, v.max_cost_usd]));
  assert.deepEqual(caps, { "staff-pm": 1.5, "tests-pre": 3, build: 7, verify: 2.5, pr: 1, grader: 1.5 });
  const pv = sc.providers[sc.stages.build.provider];
  assert.equal(pv.protocol, "anthropic-messages");
  assert.equal(pv.api_key_env, "ANTHROPIC_MVP_API_KEY");
  assert.equal(pv.family, "anthropic");
  assert.equal(new URL(pv.base_url).hostname, "api.anthropic.com");
});

test("DRV-95 every shipped model has a price row, verified false, and the shipped file names no model id outside the four (no invented id)", () => {
  const sc = loadStageConfig(join(HOSTS, "stages.anthropic.json"));
  const ids = new Set(Object.values(sc.stages).map((s) => s.model));
  for (const id of ids) assert.ok(CLAUDE_IDS.includes(id), `${id} is one of the four given ids`);
  for (const pv of Object.values(sc.providers)) for (const [id, row] of Object.entries(pv.prices || {})) if (id.startsWith("claude-")) assert.equal(row.verified, false, `${id} unverified until DRV-96`);
});

test("DRV-96 (manual, labeled stub) Chase sets the workspace limit and the secret and taps Run on a small idea: needs a real key, the live pricing page and the console, none of which exist here", { todo: "manual: DRV-96 needs Chase, a real key, the live pricing page and console usage; see SPEC-MVP-ANTHROPIC section 6 DRV-PR7" }, () => {
  assert.fail("not run: manual criterion");
});
