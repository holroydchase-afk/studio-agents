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
import { hostRuleViolations, hostPrivacyViolations, parseJobs, KEY_NAMES } from "./fixtures/host-rules.mjs";
import { CLAUDE_IDS } from "./fixtures/anthropic-kit.mjs";

const HOSTS = join(import.meta.dirname, "..", "hosts");
const HOST_FILE = process.env.HOST_FILE_UNDER_TEST || join(HOSTS, "github-actions.yml"); // the env seam lets QA run these on a candidate host text before it is copied in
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
  const keyName = loadStageConfig(join(HOSTS, "stages.anthropic.json")).providers[Object.keys(loadStageConfig(join(HOSTS, "stages.anthropic.json")).providers)[0]].api_key_env;
  assert.ok(KEY_NAMES.includes(keyName));
  assert.deepEqual(hostPrivacyViolations(text, { keyName }), [], "the host's one key slot is the stages file's api_key_env");
});

// ---------- QA-R3: spend reaches the ledger branch even when the driver fails; the idea is pushed only on driver success ----------
const SUCCESS = /needs\.driver\.result\s*==\s*'success'/;
test("QA-R3 the push job runs on always() and pushes the IDEA only on driver success: the download of the bundle and the git push step both carry needs.driver.result == 'success'", () => {
  const { push } = jobs();
  assert.match(push.header, ALWAYS);
  const gitPush = push.steps.filter((s) => /\bgit\s+push\b/.test(s));
  assert.equal(gitPush.length, 1, "one git push step");
  assert.match(gitPush[0], new RegExp(`^\\s*(?:-\\s*)?if:.*${SUCCESS.source}`, "m"), "the push step runs only on driver success");
  assert.doesNotMatch(gitPush[0], /always\(\)|failure\(\)|cancelled\(\)/, "and not on always()");
  const bundle = push.steps.find((s) => /idea-bundle/.test(s));
  assert.ok(bundle, "a step downloads the idea bundle");
  assert.match(bundle, SUCCESS, "a failed driver never made a bundle, so the download is success-only too");
});
test("QA-R3 the ledger is written in an always() step of the push job that runs no git at all (it never touches generated output) and the idea push is not that step", () => {
  const { push } = jobs();
  const led = push.steps.find((s) => /spend-ledger/.test(s) && /always\(\)/.test(s) && !/download-artifact/.test(s));
  assert.ok(led, "an always() step writes the spend-ledger branch");
  assert.doesNotMatch(led, /\bgit\s+(add|commit|push|fetch|checkout|merge|apply|am)\b/, "no git command in the ledger step");
  assert.doesNotMatch(led, /\bnode\b|\bnpm\b|\bnpx\b|mvp-driver|mvp-gates|pipeline-run/, "no generated or driver code in the ledger step");
  assert.ok(!/\bgit\s+push\b/.test(led) && led !== push.steps.find((s) => /\bgit\s+push\b/.test(s)));
  assert.doesNotMatch(led, /idea\.bundle|idea-bundle|ideas\//, "the ledger step names no idea path");
});
test("QA-R3 the ledger fetch in the push job is tolerant (always(), continue-on-error) so a driver that died before writing a ledger does not fail the push job's own steps", () => {
  const { push } = jobs();
  const dl = push.steps.find((s) => /download-artifact/.test(s) && /name:\s*spend-ledger/.test(s));
  assert.ok(dl, "the push job downloads the ledger artifact");
  assert.match(dl, ALWAYS);
  assert.match(dl, /continue-on-error:\s*true/);
});
test("QA-R3 the ledger step writes ONLY the week file of the spend-ledger branch (a <week>.json path), never a path from the idea", () => {
  const { push } = jobs();
  const led = push.steps.find((s) => /spend-ledger/.test(s) && /always\(\)/.test(s) && !/download-artifact/.test(s)) || "";
  assert.match(led, /createOrUpdateFileContents/);
  assert.match(led, /path\s*=\s*led\.week\s*\+\s*'\.json'/);
  assert.match(led, /\^\\d\{4\}-W\\d\{2\}\$/, "the week is validated before it becomes a path");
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
