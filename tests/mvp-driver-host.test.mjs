// DRV-PR6 / PS-R17: hosts/github-actions.yml, the GitHub Actions host entry (docs/product/SPEC-MVP-DRIVER.md sections 12-13, decisions 13.6 no. 26;
// docs/reviews/2026-12-03-privacy-security-mvp-driver.md PS-R17 and Verdict conditions 3 to 5). Offline, no key, no network: the tests read the TEXT
// of the workflow. Two halves:
//   1. the checker (tests/fixtures/host-rules.mjs: hostRuleViolations for DRV-54, hostPrivacyViolations for PS-R17) against a reference host and one
//      mutation per rule, so a rule cannot pass vacuously (green on its own);
//   2. the real file, one test per PS-R17 condition group (RED until DRV-PR6 writes hosts/github-actions.yml: every one fails "must exist").
// What a text test cannot prove (the runner's real file permissions, a canary recon found nothing, the dry run in the sandbox repo) is DRV-31 and
// stays manual; the labeled stub at the end says so. Run: node --test tests/mvp-driver-host.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { hostRuleViolations, hostPrivacyViolations, flattenJobs, parseJobs, REFERENCE_HOST, GOOD_HOST, KEY_NAMES } from "./fixtures/host-rules.mjs";
import { findUnpinned } from "../tools/check-actions-pinned.mjs";

const HOST_FILE = process.env.HOST_FILE_UNDER_TEST || join(dirname(fileURLToPath(import.meta.url)), "..", "hosts", "github-actions.yml"); // env seam: QA runs these on a candidate host text

// ---------- 1. the checker ----------
test("PS-R17 the reference host (two jobs: driver, then push) passes both checkers and the action pins", () => {
  assert.deepEqual(hostRuleViolations(REFERENCE_HOST), []);
  assert.deepEqual(hostPrivacyViolations(REFERENCE_HOST), []);
  assert.deepEqual(findUnpinned(REFERENCE_HOST), []);
  assert.deepEqual(parseJobs(REFERENCE_HOST).jobs.map((j) => j.name), ["driver", "push"]);
});
test("PS-R17 a single-job text is not changed by the job flattening (DRV-54 reference host still passes)", () => {
  assert.equal(flattenJobs(GOOD_HOST), GOOD_HOST);
  assert.deepEqual(hostRuleViolations(GOOD_HOST), []);
});
test("PS-R17 the DRV-54 rules still see a repo token in the push job's header, and a push job before the driver job", () => {
  const tokenInJobEnv = REFERENCE_HOST.replace("    needs: driver\n", "    needs: driver\n    env:\n      T: ${{ secrets.GITHUB_TOKEN }}\n");
  assert.notEqual(tokenInJobEnv, REFERENCE_HOST);
  assert.ok(hostRuleViolations(tokenInJobEnv).includes("token-outside-push"));
  const tokenInDriverJob = REFERENCE_HOST.replace("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          T: ${{ secrets.GITHUB_TOKEN }}\n");
  assert.ok(hostRuleViolations(tokenInDriverJob).includes("token-outside-push"));
});

const ACTOR = '        run: test -n "$ALLOWED" && test "$ACTOR" = "$ALLOWED" || exit 1\n';
const DRIVER_RUN = REFERENCE_HOST.split("\n").find((l) => l.includes("tools/mvp-driver.mjs run"));
const rep = (from, to) => (t) => t.replace(from, to);
const MUTATIONS = {
  // key
  "the key in the run text (interpolated)": [rep('run: env -i PATH="$PATH"', 'run: echo ${{ secrets.MODEL_API_KEY }} && env -i PATH="$PATH"'), "expression-in-run-text"],
  "the key moved to the job env": [rep("    timeout-minutes: 60\n", "    timeout-minutes: 60\n    env:\n      MODEL_API_KEY: ${{ secrets.MODEL_API_KEY }}\n"), "secret-above-step-env"],
  "the key at workflow level": [rep("permissions:\n  contents: read\njobs:", "env:\n  MODEL_API_KEY: ${{ secrets.MODEL_API_KEY }}\npermissions:\n  contents: read\njobs:"), "secret-above-step-env"],
  "the key in the checkout step": [rep("          persist-credentials: false\n      - name: Deny", "          persist-credentials: false\n        env:\n          K: ${{ secrets.MODEL_API_KEY }}\n      - name: Deny"), "key-outside-driver-step"],
  "the key not in the driver step's env": [rep("          MODEL_API_KEY: ${{ inputs.dry_run && (secrets.CANARY_KEY || 'canary-secret-not-set') || secrets.MODEL_API_KEY }}\n", ""), "key-not-in-driver-step-env"],
  "the key in the push job": [rep("          REPO_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n", "          REPO_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n          MODEL_API_KEY: ${{ secrets.MODEL_API_KEY }}\n"), "push-job-sees-key"],
  "EXPO_TOKEN in the driver step": [rep("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          EXPO_TOKEN: ${{ secrets.EXPO_TOKEN }}\n"), "expo-token"],
  "another secret in the job": [rep("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          OTHER: ${{ secrets.SOME_OTHER_SECRET }}\n"), "other-secret"],
  "all secrets handed over": [rep("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          ALL: ${{ toJSON(secrets) }}\n"), "all-secrets"],
  "the idea slug interpolated into the run text (script injection)": [rep('run "$SLUG"', 'run "${{ inputs.slug }}"'), "expression-in-run-text"],
  // permissions, jobs
  "id-token permission": [rep("    permissions:\n      contents: read\n    steps:\n      - name: Only", "    permissions:\n      contents: read\n      id-token: write\n    steps:\n      - name: Only"), "id-token"],
  "driver job with write permission": [rep("    permissions:\n      contents: read\n    steps:\n      - name: Only", "    permissions:\n      contents: write\n    steps:\n      - name: Only"), "driver-permissions-not-contents-read"],
  "no permissions block at all (the token default may be write)": [(t) => t.replace("permissions:\n  contents: read\njobs:", "jobs:").replace("    permissions:\n      contents: read\n    steps:\n      - name: Only", "    steps:\n      - name: Only"), "driver-permissions-not-contents-read"],
  "permissions: write-all on the driver job": [rep("    permissions:\n      contents: read\n    steps:\n      - name: Only", "    permissions: write-all\n    steps:\n      - name: Only"), "driver-permissions-not-contents-read"],
  "the push job with more than contents": [rep("      contents: write\n", "      contents: write\n      actions: write\n"), "push-permissions"],
  "push in the driver job": [(t) => t.replace(/ {2}push:\n[\s\S]*$/, "").concat('      - name: Push\n        env:\n          REPO_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n        run: git push "https://github.com/e/s.git" HEAD\n'), "push-in-driver-job"],
  "the push job without needs": [rep("    needs: driver\n", ""), "push-job-needs-driver"],
  "the push job runs generated code (npm)": [rep("          git fetch ", "          npm test\n          git fetch "), "push-job-runs-generated-code"],
  "the push job runs the driver": [rep("          git fetch ", "          node tools/mvp-driver.mjs run x --root .\n          git fetch "), "push-job-runs-generated-code"],
  "no artifact upload": [(t) => t.replace(/ {6}- name: Hand the commit[\s\S]*?idea\.bundle\n/, ""), "no-artifact-upload"],
  "no artifact download": [(t) => t.replace(/ {6}- name: Fetch the commit[\s\S]*?path: \$\{\{ runner\.temp \}\}\n/, ""), "push-job-no-download"],
  // trigger and actor
  "a pull_request trigger": [rep("on:\n  workflow_dispatch:", "on:\n  pull_request:\n  workflow_dispatch:"), "trigger-not-only-workflow-dispatch"],
  "a pull_request_target trigger": [rep("on:\n  workflow_dispatch:", "on:\n  pull_request_target:\n  workflow_dispatch:"), "trigger-not-only-workflow-dispatch"],
  "an issue_comment trigger": [rep("on:\n  workflow_dispatch:", "on:\n  issue_comment:\n  workflow_dispatch:"), "trigger-not-only-workflow-dispatch"],
  "a push trigger (inline list)": [rep("on:\n  workflow_dispatch:\n    inputs:", "on: [push, workflow_dispatch]\nx-inputs:"), "trigger-not-only-workflow-dispatch"],
  "a schedule trigger": [rep("on:\n  workflow_dispatch:", "on:\n  schedule:\n    - cron: '0 3 * * *'\n  workflow_dispatch:"), "trigger-not-only-workflow-dispatch"],
  "no slug input": [rep("      slug:\n        description: Idea folder name\n        required: true\n        type: string\n", ""), "no-slug-input"],
  "no actor check": [(t) => t.replace(/ {6}- name: Only the allowed actor[\s\S]*?exit 1\n/, ""), "no-actor-check-first"],
  "the actor check after the checkout": [(t) => { const a = t.match(/ {6}- name: Only the allowed actor[\s\S]*?exit 1\n/)[0]; return t.replace(a, "").replace("      - name: Deny the metadata", a + "      - name: Deny the metadata"); }, "no-actor-check-first"],
  "an actor check that cannot fail the job (|| true)": [rep(ACTOR, '        run: test -n "$ALLOWED" && test "$ACTOR" = "$ALLOWED" || true\n'), "actor-check-soft"],
  "an actor check with continue-on-error": [rep("      - name: Only the allowed actor\n", "      - name: Only the allowed actor\n        continue-on-error: true\n"), "actor-check-soft"],
  "an actor check against a literal, not a repository variable": [(t) => t.replace("          ALLOWED: ${{ vars.ALLOWED_ACTOR }}\n", "          ALLOWED: someone\n"), "no-actor-check-first"],
  // concurrency and time
  "no concurrency": [rep("concurrency:\n  group: mvp-driver\n  cancel-in-progress: false\n", ""), "concurrency-group"],
  "a concurrency group per slug (runs in parallel)": [rep("group: mvp-driver", "group: mvp-${{ inputs.slug }}"), "concurrency-group"],
  "cancel-in-progress: true": [rep("cancel-in-progress: false", "cancel-in-progress: true"), "cancel-in-progress"],
  "no timeout-minutes on the driver job": [rep("    timeout-minutes: 60\n", ""), "driver-timeout-minutes"],
  "timeout-minutes 360 on the driver job": [rep("timeout-minutes: 60", "timeout-minutes: 360"), "driver-timeout-minutes"],
  "--max-minutes equal to the timeout": [rep("--max-minutes 45", "--max-minutes 60"), "max-minutes-not-below-timeout"],
  "no --max-minutes": [rep(" --max-minutes 45", ""), "max-minutes-not-below-timeout"],
  "no timeout-minutes on the push job": [rep("    timeout-minutes: 10\n", ""), "push-timeout-minutes"],
  // confinement
  "no confine prefix file": [rep(' --confine-prefix-file "$RUNNER_TEMP/prefix.json"', ""), "no-confine-prefix-file"],
  "a prefix file nobody writes": [(t) => t.replace(/ {6}- name: Write the confine prefix[\s\S]*?prefix\.json"\n/, ""), "prefix-file-not-written-before-driver"],
  "a prefix without --no-new-privs": [rep('"--no-new-privs",', ""), "prefix-flags"],
  "a prefix without --pid": [rep('"--pid",', ""), "prefix-flags"],
  "a prefix that runs as root (--reuid=0)": [rep("--reuid=65534", "--reuid=0"), "prefix-flags"],
  "a code user with a sudo rule": [rep('      - name: Write the confine prefix\n', '      - name: Write the confine prefix\n        run: echo "codeuser ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/code\n'), "code-user-sudo"],
  "a code user created with a home": [rep('      - name: Write the confine prefix\n', '      - name: Write the confine prefix\n        run: sudo useradd -m codeuser\n'), "code-user-home"],
  "no deny rules": [(t) => t.replace(/ {6}- name: Deny the metadata[\s\S]*?done\n/, ""), "no-deny-rules-before-driver"],
  "a deny rule missing the metadata address": [rep("169.254.169.254 ", ""), "no-deny-rules-before-driver"],
  "a deny rule missing 10.0.0.0/8": [rep("10.0.0.0/8 ", ""), "no-deny-rules-before-driver"],
  "deny rules for another uid": [rep("--uid-owner 65534", "--uid-owner 1001"), "no-deny-rules-before-driver"],
  "deny rules after the driver step": [(t) => { const d = t.match(/ {6}- name: Deny the metadata[\s\S]*?done\n/)[0]; return t.replace(d, "").replace("      - name: Verify the list", d + "      - name: Verify the list"); }, "no-deny-rules-before-driver"],
  // trimmed env
  "the driver step with an extra env variable": [rep("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          DEBUG: 1\n"), "driver-step-env-not-trimmed"],
  "the driver run without env -i": [rep('run: env -i PATH="$PATH"', 'run: PATH="$PATH"'), "driver-env-not-trimmed"],
  "env -i that passes a runner variable through": [rep('LC_ALL=C.UTF-8 ', 'LC_ALL=C.UTF-8 GITHUB_TOKEN="$X" '), "driver-env-not-trimmed"],
  // dry run
  "no dry_run input": [rep("      dry_run:\n        description: Fake model, a canary secret in the slot of the key\n        required: true\n        type: boolean\n", ""), "no-dry-run-input"],
  "a dry_run input that is a string": [rep("        type: boolean", "        type: string"), "no-dry-run-input"],
  "the canary not in the slot of the key": [rep("inputs.dry_run && (secrets.CANARY_KEY || 'canary-secret-not-set') || ", ""), "no-canary-in-key-slot"],
  "the dry_run input not used for the slot": [rep("inputs.dry_run && ", ""), "no-canary-in-key-slot"],
  // DRV-73 the fake-model file (SPEC 13.6 decision 30)
  "the driver run text without --fake-model-if-present": [rep(' --fake-model-if-present "$RUNNER_TEMP/fake.json"', ""), "no-fake-model-flag"],
  "the flag aimed at the checkout (a relative path the code user can write)": [rep('--fake-model-if-present "$RUNNER_TEMP/fake.json"', "--fake-model-if-present fake.json"), "fake-file-path-not-runner-temp"],
  "the flag path built from an expression": [rep('--fake-model-if-present "$RUNNER_TEMP/fake.json"', '--fake-model-if-present "${{ runner.temp }}/fake.json"'), "fake-file-path-not-runner-temp"],
  "the flag given twice": [rep(' --commit-list', ' --fake-model-if-present "$RUNNER_TEMP/fake.json" --commit-list'), "fake-model-flag-twice"],
  "the toggle moved into the driver run text (an expression chooses the flag)": [rep('--fake-model-if-present "$RUNNER_TEMP/fake.json"', '${{ inputs.dry_run && \'--fake-model-if-present "$RUNNER_TEMP/fake.json"\' || \'\' }}'), "expression-in-run-text"],
  "the toggle as an extra env variable on the driver step": [rep("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          FAKE: ${{ inputs.dry_run }}\n"), "driver-step-env-not-trimmed"],
  "the writer step missing (the flag points at a file nobody writes)": [(t) => t.replace(/ {6}- name: Write the fake model script[\s\S]*?fake\.json"\n/, ""), "fake-file-no-writer"],
  "the writer step with no if: (the file is written on every run, so a real run would use the fake)": [rep("        if: ${{ inputs.dry_run }}\n", ""), "fake-writer-not-gated-on-dry-run"],
  "the writer step gated on the opposite (if: !inputs.dry_run)": [rep("        if: ${{ inputs.dry_run }}\n", "        if: ${{ !inputs.dry_run }}\n"), "fake-writer-not-gated-on-dry-run"],
  "the writer step gated by always()": [rep("        if: ${{ inputs.dry_run }}\n", "        if: always()\n"), "fake-writer-not-gated-on-dry-run"],
  "the writer step gated on something else (the actor)": [rep("        if: ${{ inputs.dry_run }}\n", "        if: ${{ github.actor != '' }}\n"), "fake-writer-not-gated-on-dry-run"],
  "the writer step after the driver step": [(t) => { const w = t.match(/ {6}- name: Write the fake model script[\s\S]*?fake\.json"\n/)[0]; return t.replace(w, "").replace("      - name: Verify the list", w + "      - name: Verify the list"); }, "fake-file-written-after-driver"],
  "the writer as the first step, before the actor check": [(t) => { const w = t.match(/ {6}- name: Write the fake model script[\s\S]*?fake\.json"\n/)[0]; return t.replace(w, "").replace("    steps:\n", "    steps:\n" + w); }, "fake-writer-before-actor-check"],
  "the file also written by the driver step itself": [rep('run: env -i PATH="$PATH"', 'run: echo \'"happy"\' > "$RUNNER_TEMP/fake.json"; env -i PATH="$PATH"'), "fake-file-many-writers"],
  "two steps write the file": [rep("      - name: Run the driver\n", "      - name: Write it again\n        run: echo '\"happy\"' > \"$RUNNER_TEMP/fake.json\"\n      - name: Run the driver\n"), "fake-file-many-writers"],
  "the writer step holding the canary secret": [rep("        if: ${{ inputs.dry_run }}\n", "        if: ${{ inputs.dry_run }}\n        env:\n          K: ${{ secrets.CANARY_KEY }}\n"), "fake-writer-holds-secret"],
  "the writer step with an expression in its run text": [rep("> \"$RUNNER_TEMP/fake.json\"", "> \"$RUNNER_TEMP/fake.json\" # ${{ inputs.slug }}"), "expression-in-run-text"],
  "the writer writing something that is not a fake script (the real key slot value)": [rep(`'"happy"'`, `"$MODEL_API_KEY"`), "fake-writer-not-a-script"],
};
for (const [name, [mut, id]] of Object.entries(MUTATIONS)) {
  test(`PS-R17 the checker flags ${name} as ${id}`, () => {
    const text = mut(REFERENCE_HOST);
    assert.notEqual(text, REFERENCE_HOST, "premise: the mutation changed the text");
    const v = hostPrivacyViolations(text);
    assert.ok(v.includes(id), `expected ${id}, got ${JSON.stringify(v)}`);
  });
}
// ---------- DRV-94 key-slot pair: the ONE slot is MODEL_API_KEY or ANTHROPIC_MVP_API_KEY (CoS decision, Dec 4) ----------
// Every key rule stays as strict for the Anthropic name as for the generic one: the same mutations, run on a reference host renamed to the pair's
// other member, must still flag; and exactly one slot, never both, never another secret.
const ANT = "ANTHROPIC_MVP_API_KEY";
const ANT_HOST = REFERENCE_HOST.replaceAll("MODEL_API_KEY", ANT);
test("DRV-94 the reference host renamed to ANTHROPIC_MVP_API_KEY passes both checkers (the pair is allowed, either name)", () => {
  assert.notEqual(ANT_HOST, REFERENCE_HOST);
  assert.deepEqual(KEY_NAMES, ["MODEL_API_KEY", ANT]);
  assert.deepEqual(hostRuleViolations(ANT_HOST), []);
  assert.deepEqual(hostPrivacyViolations(ANT_HOST), []);
  assert.deepEqual(hostPrivacyViolations(ANT_HOST, { keyName: ANT }), []);
  assert.deepEqual(hostPrivacyViolations(REFERENCE_HOST, { keyName: "MODEL_API_KEY" }), []);
});
test("DRV-94 the slot must be the stages file's api_key_env: ANTHROPIC_MVP_API_KEY in the host while the stages file reads MODEL_API_KEY (and the reverse) is flagged", () => {
  assert.ok(hostPrivacyViolations(ANT_HOST, { keyName: "MODEL_API_KEY" }).includes("key-slot-not-stages-api-key-env"));
  assert.ok(hostPrivacyViolations(REFERENCE_HOST, { keyName: ANT }).includes("key-slot-not-stages-api-key-env"));
  assert.ok(hostPrivacyViolations(REFERENCE_HOST, { keyName: "ANTHROPIC_API_KEY" }).includes("key-name-not-allowed"), "the ambient name is never a slot");
});
const ANT_MUTATIONS = {
  "the key in the run text (interpolated)": [(t) => t.replace('run: env -i PATH="$PATH"', `run: echo \${{ secrets.${ANT} }} && env -i PATH="$PATH"`), "expression-in-run-text"],
  "the key moved to the job env": [(t) => t.replace("    timeout-minutes: 60\n", `    timeout-minutes: 60\n    env:\n      ${ANT}: \${{ secrets.${ANT} }}\n`), "secret-above-step-env"],
  "the key in the checkout step": [(t) => t.replace("          persist-credentials: false\n      - name: Deny", `          persist-credentials: false\n        env:\n          K: \${{ secrets.${ANT} }}\n      - name: Deny`), "key-outside-driver-step"],
  "the key not in the driver step's env": [(t) => t.replace(/^ +ANTHROPIC_MVP_API_KEY: \$\{\{ inputs.*\n/m, ""), "key-not-in-driver-step-env"],
  "the key in the push job": [(t) => t.replace("          REPO_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n", `          REPO_TOKEN: \${{ secrets.GITHUB_TOKEN }}\n          ${ANT}: \${{ secrets.${ANT} }}\n`), "push-job-sees-key"],
  "a second key slot beside the first (both names in one driver step env)": [(t) => t.replace("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          MODEL_API_KEY: ${{ secrets.MODEL_API_KEY }}\n"), "two-key-slots"],
  "a second key slot in the env of the driver step is not trimmed-clean either": [(t) => t.replace("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          MODEL_API_KEY: ${{ secrets.MODEL_API_KEY }}\n"), "driver-step-env-not-trimmed"],
  "the other name smuggled through env -i": [(t) => t.replace(`${ANT}="$${ANT}"`, `${ANT}="$${ANT}" MODEL_API_KEY="$${ANT}"`), "driver-env-not-trimmed"],
  "an unlisted secret": [(t) => t.replace("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          X: ${{ secrets.OTHER_KEY }}\n"), "other-secret"],
  "the ambient ANTHROPIC_API_KEY as a secret": [(t) => t.replace("          SLUG: ${{ inputs.slug }}\n", "          SLUG: ${{ inputs.slug }}\n          X: ${{ secrets.ANTHROPIC_API_KEY }}\n"), "other-secret"],
  "no canary in the slot (the real key always)": [(t) => t.replace(/ANTHROPIC_MVP_API_KEY: \$\{\{ inputs.*\}\}\n/, `${ANT}: \${{ secrets.${ANT} }}\n`), "no-canary-in-key-slot"],
  "the canary with no literal fallback (an empty canary secret falls through to the real key, PS-R21)": [(t) => t.replace(" || 'canary-secret-not-set')", ")"), "canary-falls-back-to-real-key"],
  "the real key as the canary fallback (PS-R21)": [(t) => t.replace("'canary-secret-not-set'", `secrets.${ANT}`), "canary-falls-back-to-real-key"],
  "the key written into the fake model file": [rep(`'"happy"'`, `"$${ANT}"`), "fake-writer-not-a-script"],
  "the fake writer holding the key in its env": [rep("        if: ${{ inputs.dry_run }}\n        run: printf", `        if: \${{ inputs.dry_run }}\n        env:\n          K: \${{ secrets.${ANT} }}\n        run: printf`), "fake-writer-holds-secret"],
};
for (const [name, [mut, id]] of Object.entries(ANT_MUTATIONS)) {
  test(`DRV-94 (ANTHROPIC_MVP_API_KEY slot) the checker flags ${name} as ${id}`, () => {
    const text = mut(ANT_HOST);
    assert.notEqual(text, ANT_HOST, "premise: the mutation changed the text");
    const v = hostPrivacyViolations(text);
    assert.ok(v.includes(id), `expected ${id}, got ${JSON.stringify(v)}`);
  });
}
test("DRV-94 the generic-slot mutations still flag on MODEL_API_KEY: a second slot ANTHROPIC_MVP_API_KEY beside it is two-key-slots", () => {
  const t = REFERENCE_HOST.replace("          SLUG: ${{ inputs.slug }}\n", `          SLUG: \${{ inputs.slug }}\n          ${ANT}: \${{ secrets.${ANT} }}\n`);
  assert.ok(hostPrivacyViolations(t).includes("two-key-slots"));
});

test("PS-R17 a driver step line is where the reference puts the run (premise for the mutations)", () => {
  assert.ok(DRIVER_RUN && /--max-minutes 45/.test(DRIVER_RUN) && /env -i/.test(DRIVER_RUN));
});
test("PS-R17 an unpinned action in the host is flagged by the pin check", () => {
  assert.equal(findUnpinned(REFERENCE_HOST.replace(/actions\/upload-artifact@[0-9a-f]{40}/, "actions/upload-artifact@v4")).length, 1);
});

// ---------- 2. the real file (RED until DRV-PR6) ----------
const GROUPS = {
  "PS-R17 DRV-54 checkout with persist-credentials: false, the repo token only in the push step, commit exactly the list (every hostRuleViolations rule)": ["*drv54"],
  "PS-R17 the model key only in the env of the driver step, never in run text, no EXPO_TOKEN or any other secret": ["key-not-in-driver-step-env", "expression-in-run-text", "key-outside-driver-job", "key-outside-driver-step", "secret-above-step-env", "expo-token", "all-secrets", "other-secret"],
  "PS-R17 read-only permissions and no id-token on the driver job, the push in a separate job that never sees the key and never runs generated code": ["id-token", "driver-permissions-not-contents-read", "push-permissions", "no-driver-job", "no-push-job", "push-in-driver-job", "push-job-needs-driver", "push-job-runs-generated-code", "push-job-sees-key", "no-artifact-upload", "push-job-no-download"],
  "PS-R17 workflow_dispatch only, with the slug input and an actor check as the first step": ["trigger-not-only-workflow-dispatch", "no-slug-input", "no-actor-check-first", "actor-check-soft"],
  "PS-R17 a concurrency group of one that never cancels a running run": ["concurrency-group", "cancel-in-progress"],
  "PS-R17 timeout-minutes set (60 at most) and --max-minutes below it": ["driver-timeout-minutes", "push-timeout-minutes", "max-minutes-not-below-timeout"],
  "PS-R17 the confine prefix file with the pinned flags, written before the driver, and a code user with no sudo and no home": ["no-confine-prefix-file", "prefix-file-not-written-before-driver", "prefix-flags", "code-user-sudo", "code-user-home"],
  "PS-R17 a trimmed env for the driver (env -i with PATH, HOME, locale and the key only; the step env is the key and the slug)": ["driver-step-env-not-trimmed", "driver-env-not-trimmed"],
  "PS-R17 deny rules for the metadata and private ranges for the code uid, before the driver step": ["no-deny-rules-before-driver", "deny-uid-not-code-uid"],
  "DRV-31 PS-R17 a fake-model canary dry-run input puts a canary secret in the key's slot": ["no-dry-run-input", "no-canary-in-key-slot"],
  "DRV-73 a step before the driver writes the optional fake-model file under $RUNNER_TEMP only when inputs.dry_run is true, and the driver step passes --fake-model-if-present with that path (SPEC 13.6 decision 30)": ["no-fake-model-flag", "fake-file-no-writer", "fake-file-written-after-driver", "fake-file-many-writers", "fake-writer-before-actor-check", "fake-writer-not-gated-on-dry-run", "fake-writer-holds-secret", "fake-writer-not-a-script", "fake-file-path-not-runner-temp", "fake-model-flag-twice"],
};
const real = () => { assert.ok(existsSync(HOST_FILE), "hosts/github-actions.yml must exist (DRV-PR6)"); return readFileSync(HOST_FILE, "utf8"); };
for (const [name, ids] of Object.entries(GROUPS)) {
  test(name, () => {
    const text = real();
    const got = ids[0] === "*drv54" ? hostRuleViolations(text) : hostPrivacyViolations(text).filter((x) => ids.includes(x));
    assert.deepEqual(got, []);
  });
}
const OLD_DRIVER_RUN = 'run: env -i PATH="$PATH" HOME="$RUNNER_TEMP" LC_ALL=C.UTF-8 MODEL_API_KEY="$MODEL_API_KEY" node tools/mvp-driver.mjs run "$SLUG" --root . --stages stages.json --max-minutes 45 --confine-prefix-file "$RUNNER_TEMP/prefix.json" --commit-list "$RUNNER_TEMP/commit.txt"';
const FLAG = ' --fake-model-if-present "$RUNNER_TEMP/fake.json"';
const SPEND = ' --spend-ledger "$RUNNER_TEMP/spend-ledger.json"'; // ANT-PR4 (DRV-94) may add this one flag, and only this one
const slotName = (t) => KEY_NAMES.filter((n) => new RegExp(`\\b${n}\\b`).test(t)).join("+");
test("DRV-73 the driver step is unchanged in shape beyond the flag: its run line minus the flag is exactly the line of before, and its env is still the key slot and the slug only", () => {
  const t = real();
  const line = t.split("\n").find((l) => l.includes("tools/mvp-driver.mjs run"));
  assert.ok(line.includes("--fake-model-if-present"), "the driver line carries the flag");
  assert.ok(KEY_NAMES.includes(slotName(t)), `exactly one slot name of the pair, got ${slotName(t)}`);
  assert.equal(line.replace(FLAG, "").replace(SPEND, "").trim().replaceAll(slotName(t), "MODEL_API_KEY"), OLD_DRIVER_RUN, "the run line is the old one but for the pair's name, the optional --spend-ledger and the fake-model flag");
  const driver = parseJobs(t).jobs.find((j) => j.name === "driver").steps.find((s) => s.includes("tools/mvp-driver.mjs run"));
  assert.match(driver, /^\s+(MODEL_API_KEY|ANTHROPIC_MVP_API_KEY): \$\{\{ inputs\.dry_run && \(secrets\.CANARY_KEY \|\| '[^']+'\) \|\| secrets\.\1 \}\}$/m);
  assert.match(driver, /^\s+SLUG: \$\{\{ inputs\.slug \}\}$/m);
  assert.equal([...driver.matchAll(/^ {10}([A-Z_]+):/gm)].length, 2, "exactly two env variables on the driver step");
  assert.doesNotMatch(driver, /^\s+if:/m, "the driver step itself has no if: (the toggle is the earlier step)");
});
test("DRV-73 the reference host's driver line is that same pinned line (so the fixture and the real file cannot drift apart)", () => {
  assert.equal(DRIVER_RUN.replace(FLAG, "").trim().replace(/^run: /, ""), OLD_DRIVER_RUN.replace(/^run: /, ""));
  assert.ok(DRIVER_RUN.includes(FLAG.trim()));
});
test("PS-R17 hosts/github-actions.yml pins every action to a 40 character commit sha", () => {
  assert.deepEqual(findUnpinned(real()), []);
});
test("PS-R17 hosts/github-actions.yml carries no key, token or personal value, only references (no ghp_/ghs_/sk- shaped text, no email)", () => {
  const t = real();
  assert.doesNotMatch(t, /\b(ghp|ghs|gho|github_pat)_[A-Za-z0-9_]{10,}|\bsk-[A-Za-z0-9]{16,}|[\w.+-]+@[\w-]+\.[\w.]+/);
});
test("PS-R17 hosts/github-actions.yml imports nothing from the driver but its CLI (DRV-33: no require or import of tools/mvp-driver.mjs)", () => {
  assert.doesNotMatch(real(), /\b(import|require)\b[^\n]*mvp-driver/);
});
test("PS-R17 the whole file: no violation of either checker, so nothing is added to the file that no rule reads", () => {
  const t = real();
  assert.deepEqual([...hostRuleViolations(t), ...hostPrivacyViolations(t)], []);
});
test("DRV-31 the dry run on the sandbox repo, with the canary recon test that walks /proc, $GITHUB_* files, _temp, the runner home folder and /etc", { todo: "manual (needs the sandbox repo and Chase's go): the text tests above pin that the canary sits in the slot of the key; that the runner's real permissions hide it is only seen by running the workflow" }, () => {});
