// PS-R20 (privacy-security, 2026-12-03): a fake run must never be passed off as a real one, even when a later REAL run resumes it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEY, KEY_ENV, tool, stagesFile, addIdea, sandbox, IDEA } from "./fixtures/mvp-driver-kit.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "drv-ps20-"));
const go = (box, slug, extra, key = true) => spawnSync(process.execPath, [tool("mvp-driver.mjs"), "run", slug, "--root", box, "--stages", stagesFile(), ...extra],
  { encoding: "utf8", timeout: 120000, killSignal: "SIGKILL", env: { PATH: process.env.PATH, ...(key ? { [KEY_ENV]: KEY } : {}) } });

test("PS-R20 a fake run that stops partway leaves fake_model: true, and a later run WITHOUT the flag may not resume it (a resumed fake run is never labelled real)", () => {
  const box = sandbox();
  const slug = addIdea(box, IDEA());
  const f = join(tmp(), "fake.json");
  writeFileSync(f, JSON.stringify({ "tests-pre": [{ status: 500, content: "x" }] }));
  const a = go(box, slug, ["--fake-model-if-present", f]);
  const rcpt = join(box, "ideas", slug, "receipt.json");
  assert.ok(existsSync(rcpt), `premise: a fake run wrote a receipt (exit ${a.status}; ${a.stderr.slice(0, 200)})`);
  assert.equal(JSON.parse(readFileSync(rcpt, "utf8")).fake_model, true);
  const pf = join(tmp(), "prefix.json");
  writeFileSync(pf, JSON.stringify(["env", "--"]));
  const b = go(box, slug, ["--resume", "--confine-prefix-file", pf]);
  const after = JSON.parse(readFileSync(rcpt, "utf8"));
  assert.ok(after.fake_model === true || b.status !== 0, `a real resume of a fake run either keeps fake_model: true or refuses; exit ${b.status}, fake_model ${after.fake_model}`);
});

// PS-R21 (P1): `inputs.dry_run && secrets.CANARY_KEY || secrets.MODEL_API_KEY` hands the REAL key to the dry run when CANARY_KEY is unset or empty
// (GitHub expressions: `a && b || c` yields c when b is empty). The dry run must have no way to read the real key.
import { hostPrivacyViolations, hostRuleViolations, REFERENCE_HOST } from "./fixtures/host-rules.mjs";
import { join as pjoin, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const HOST_FILE = pjoin(dirname(fileURLToPath(import.meta.url)), "..", "hosts", "github-actions.yml");
const SLOT = "(?:MODEL|ANTHROPIC_MVP)_API_KEY"; // the host's one key slot is named MODEL_API_KEY in the reference host and ANTHROPIC_MVP_API_KEY in the shipped Anthropic host
const UNSAFE = "inputs.dry_run && secrets.CANARY_KEY || secrets.ANTHROPIC_MVP_API_KEY";
test("PS-R21 the host rules refuse a key slot where an empty canary falls back to the real key", () => {
  const bad = readFileSync(HOST_FILE, "utf8").replace(new RegExp(`inputs\\.dry_run && \\(secrets\\.CANARY_KEY \\|\\| '[^']+'\\) \\|\\| secrets\\.${SLOT}`), UNSAFE);
  assert.ok(bad.includes(UNSAFE), "premise: the unsafe form is built");
  assert.ok(hostPrivacyViolations(bad).includes("canary-falls-back-to-real-key"));
});
test("PS-R21 hosts/github-actions.yml and the reference host: on a dry run the slot can never resolve to secrets.MODEL_API_KEY", () => {
  for (const t of [readFileSync(HOST_FILE, "utf8"), REFERENCE_HOST]) {
    assert.ok(!t.includes(UNSAFE) && !t.includes(UNSAFE.replace("ANTHROPIC_MVP", "MODEL")), "the unsafe form is gone");
    assert.match(t, new RegExp(`${SLOT}: \\$\\{\\{ inputs\\.dry_run && \\(secrets\\.CANARY_KEY \\|\\| '[^']+'\\) \\|\\| secrets\\.${SLOT} \\}\\}`));
    assert.deepEqual(hostPrivacyViolations(t), []);
    assert.deepEqual(hostRuleViolations(t), []);
  }
});
