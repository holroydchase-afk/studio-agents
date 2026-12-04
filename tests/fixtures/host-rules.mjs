// The host rules of docs/product/SPEC-MVP-DRIVER.md 13.3 PS-R4 and DRV-54, as a pure checker over the TEXT of a host workflow
// (DRV-PR4b-4, step M1.4.4). Not a test file. hosts/github-actions.yml does not exist yet (DRV-PR6 writes it); DRV-PR6's test imports this
// and must find 0 violations in that file, so PR6 starts with these rules already written and tested (tests/mvp-driver-commit.test.mjs).
//
// hostRuleViolations(text) -> string[]  (stable ids, empty = the host obeys every rule). Line based, no YAML library: a "step" is a list item
// under `steps:`. Rules:
//   no-checkout            there is no actions/checkout step
//   persist-credentials    a checkout step does not carry the line `persist-credentials: false` (DRV-54; a `true` or a missing line both fail)
//   token-outside-push     a repo token (secrets.*TOKEN*, secrets.*_PAT, github.token, GITHUB_TOKEN; EXPO_TOKEN is a build secret, not the repo
//                          token) appears anywhere except in the single step that runs `git push` (the checkout `token:` input, the header, a job
//                          or workflow `env:` and the driver step are all "outside")
//   no-push-step           no step runs `git push`
//   no-driver-step         no step runs `tools/mvp-driver.mjs run`
//   push-before-driver     the push step is not after the driver step (the token reaches a step only after the driver exited)
//   no-commit-list         the driver step does not pass `--commit-list`
//   no-verify-list         no `verify-list` before the first `git add`
//   add-not-pathspec-file  a `git add` that is not `git add --pathspec-from-file=...` (so `git add -A`, `.`, `ideas/` are all violations)
//   no-diff-cached-assert  no `git diff --cached --name-only` between the last `git add` and the first `git commit` (the staged set must be a subset
//                          of the list, QA-R1 / decision 19: not equality, so a tracked file the run left unchanged does not block the commit)
//   no-listed-tracked-assert  no `git ls-files --error-unmatch` between the last `git add` and the first `git commit` (every listed file is staged
//                          or already tracked; decision 19)
//   no-literal-pathspecs   the step with `git add` (or the workflow header) does not set `GIT_LITERAL_PATHSPECS: "1"` (QA-R3 / decision 20: the
//                          names may hold ( ) [ ] and must never be read as a glob)
//   commit-not-gated       the driver step has continue-on-error: true, or a step with git add, commit or push has `if:` always(), failure()
//                          or cancelled() or continue-on-error: true (any non-zero exit of the driver must commit nothing)
const TOKEN_ENV = /github\.token|\bGITHUB_TOKEN\b/;
const isRepoToken = (name) => name !== "EXPO_TOKEN" && (/TOKEN/.test(name) || /(^|_)PAT($|_)/.test(name));

function splitSteps(text) {
  const lines = String(text).split("\n");
  const at = lines.findIndex((l) => /^\s*steps:\s*$/.test(l));
  if (at < 0) return { header: lines.join("\n"), steps: [] };
  const header = lines.slice(0, at + 1).join("\n");
  const rest = lines.slice(at + 1);
  const first = rest.findIndex((l) => /^\s*-\s/.test(l));
  if (first < 0) return { header, steps: [] };
  const indent = /^(\s*)-/.exec(rest[first])[1].length;
  const steps = [];
  for (const l of rest.slice(first)) {
    const m = /^(\s*)\S/.exec(l);
    if (m && m[1].length < indent) break; // left the steps list
    if (m && m[1].length === indent && l.trimStart().startsWith("- ")) steps.push([l]);
    else if (steps.length) steps[steps.length - 1].push(l);
  }
  return { header, steps: steps.map((s) => s.join("\n")) };
}
// Several jobs -> one text: every line outside a `steps:` block (the header of the file and of each job) first, then one `steps:` holding every
// step in file order. A single-job text is returned unchanged. So the rules above see the driver step before the push step even when they sit
// in different jobs, and a repo token in any job header (env, with) still counts as "outside the push step".
export function flattenJobs(text) {
  const lines = String(text).split("\n");
  const starts = lines.flatMap((l, i) => (/^\s*steps:\s*$/.test(l) ? [i] : []));
  if (starts.length <= 1) return String(text);
  const head = []; const steps = [];
  let i = 0;
  while (i < lines.length) {
    if (!starts.includes(i)) { head.push(lines[i]); i++; continue; }
    head.push(null); i++;
    const first = lines.slice(i).findIndex((l) => /^\s*-\s/.test(l));
    if (first < 0) continue;
    const indent = /^(\s*)-/.exec(lines[i + first])[1].length;
    while (i < lines.length) {
      const m = /^(\s*)\S/.exec(lines[i]);
      if (m && m[1].length < indent) break;
      steps.push(lines[i]); i++;
    }
  }
  return [...head.filter((l) => l !== null), "    steps:", ...steps].join("\n");
}
const mentionsToken = (s) => TOKEN_ENV.test(s) || [...s.matchAll(/secrets\.(\w+)/g)].some((m) => isRepoToken(m[1]));
const gate = /^\s*(?:-\s*)?if:\s*.*\b(always|failure|cancelled)\(\)/m;

export function hostRuleViolations(text) {
  text = flattenJobs(text); // DRV-PR6: a host with a driver job and a separate push job is checked as one ordered list of steps
  const v = [];
  const { header, steps } = splitSteps(text);
  const checkouts = steps.filter((s) => /uses:\s*actions\/checkout\b/.test(s));
  if (!checkouts.length) v.push("no-checkout");
  for (const c of checkouts) if (!/^\s*persist-credentials:\s*false\s*(#.*)?$/m.test(c)) { v.push("persist-credentials"); break; }
  const pushIdx = steps.findIndex((s) => /\bgit\s+push\b/.test(s));
  const driverIdx = steps.findIndex((s) => /tools\/mvp-driver\.mjs\s+run\b/.test(s));
  if (pushIdx < 0) v.push("no-push-step");
  if (driverIdx < 0) v.push("no-driver-step");
  if (pushIdx >= 0 && driverIdx >= 0 && pushIdx <= driverIdx) v.push("push-before-driver");
  if (mentionsToken(header) || steps.some((s, i) => i !== pushIdx && mentionsToken(s))) v.push("token-outside-push");
  if (driverIdx >= 0 && !/--commit-list\b/.test(steps[driverIdx])) v.push("no-commit-list");

  const flat = steps.join("\n");
  const firstAdd = flat.search(/\bgit\s+add\b/);
  const firstVerify = flat.search(/\bverify-list\b/);
  if (firstVerify < 0 || (firstAdd >= 0 && firstVerify > firstAdd)) v.push("no-verify-list");
  if ([...flat.matchAll(/\bgit\s+add\b([^\n]*)/g)].some((m) => !/^\s+--pathspec-from-file[= ]/.test(m[1]))) v.push("add-not-pathspec-file");
  const lastAdd = flat.lastIndexOf("git add");
  const firstCommit = flat.search(/\bgit\s+commit\b/);
  const diffAt = flat.indexOf("git diff --cached --name-only", Math.max(lastAdd, 0));
  if (lastAdd < 0 || diffAt < 0 || (firstCommit >= 0 && diffAt > firstCommit)) v.push("no-diff-cached-assert");
  const lsAt = flat.indexOf("git ls-files --error-unmatch", Math.max(lastAdd, 0));
  if (lastAdd < 0 || lsAt < 0 || (firstCommit >= 0 && lsAt > firstCommit)) v.push("no-listed-tracked-assert");
  const literal = /^\s*GIT_LITERAL_PATHSPECS:\s*["']?1["']?\s*(#.*)?$/m;
  const addStep = steps.find((s) => /\bgit\s+add\b/.test(s));
  if (!addStep || !(literal.test(addStep) || literal.test(header))) v.push("no-literal-pathspecs");

  const risky = steps.filter((s) => /\bgit\s+(add|commit|push)\b/.test(s));
  if ((driverIdx >= 0 && /^\s*(?:-\s*)?continue-on-error:\s*true\b/m.test(steps[driverIdx])) || risky.some((s) => gate.test(s) || /^\s*(?:-\s*)?continue-on-error:\s*true\b/m.test(s))) v.push("commit-not-gated");
  return v;
}

// A host that obeys every rule: the shape DRV-PR6 starts from. Secrets are references, never values.
export const GOOD_HOST = `name: mvp-driver
on: workflow_dispatch
concurrency:
  group: mvp-driver
  cancel-in-progress: false
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - name: Check out the sandbox
        uses: actions/checkout@v4
        with:
          persist-credentials: false
      - name: Run the driver
        env:
          MODEL_API_KEY: \${{ secrets.MODEL_API_KEY }}
        run: node tools/mvp-driver.mjs run "$SLUG" --root . --stages stages.json --confine-prefix-file prefix.json --commit-list "$RUNNER_TEMP/commit.txt"
      - name: Verify the list and commit exactly it
        env:
          GIT_LITERAL_PATHSPECS: "1"
        run: |
          node tools/mvp-driver.mjs verify-list "$RUNNER_TEMP/commit.txt" --root .
          git add --pathspec-from-file="$RUNNER_TEMP/commit.txt"
          test -z "$(git diff --cached --name-only | LC_ALL=C sort | LC_ALL=C comm -23 - "$RUNNER_TEMP/commit.txt")"
          xargs -r -d '\\n' -n 1 sh -c 'git ls-files --error-unmatch -- "$1" >/dev/null && git diff --quiet -- "$1"' sh < "$RUNNER_TEMP/commit.txt"
          git commit -m "idea run"
      - name: Push
        env:
          REPO_TOKEN: \${{ secrets.SANDBOX_REPO_TOKEN }}
        run: git push "https://x-access-token:\${REPO_TOKEN}@github.com/example/sandbox.git" HEAD
`;

// ---------- DRV-PR6: the privacy-security conditions of PS-R17 (docs/reviews/2026-12-03-privacy-security-mvp-driver.md, Verdict item 3 to 5) ----------
// hostPrivacyViolations(text) -> string[] of stable ids, empty = every text-checkable condition holds. Line based like hostRuleViolations, over the
// jobs of the file. Pinned shape (the engineer may move the lines, not the properties):
//   two jobs: the one whose steps run `tools/mvp-driver.mjs run` (the driver job) and the one with `git push` (the push job, `needs:` the driver job)
//   the driver step's env is { MODEL_API_KEY, SLUG } and nothing else; MODEL_API_KEY is the slot of the key, filled from secrets.MODEL_API_KEY, or
//   from a canary secret (a secret whose name holds CANARY) when the dispatch input `dry_run` is true (DRV-31)
//   the first step of the driver job is the actor check (github.actor against a repository variable, in env, failing the job)
//   the driver step's run text starts the driver as `env -i NAME=value ... node tools/mvp-driver.mjs run ...` (trimmed env), with --max-minutes
//   the confine prefix is written to a file by a step before the driver step; code uid 65534 (nobody: no sudo rule, no home); iptables REJECT rules
//   for that uid and the metadata and private ranges come before the driver step
const RANGES = ["169.254.169.254", "168.63.129.16", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];
const PREFIX_WORDS = ["sudo", "-n", "unshare", "--pid", "--fork", "--kill-child", "--mount-proc", "setpriv", "--clear-groups", "--no-new-privs", "--"];
const ENV_BASE = ["PATH", "HOME", "LANG", "LC_ALL", "LC_CTYPE"];
// The ONE key slot is exactly one of this pair (never both, never another name): MODEL_API_KEY (the generic slot) or ANTHROPIC_MVP_API_KEY (the
// dedicated Anthropic key of SPEC-MVP-ANTHROPIC 3.2, DRV-94). Every key rule below is as strict as before for whichever name the driver step uses;
// pass { keyName } (the stages file api_key_env) to pin which one that must be.
export const KEY_NAMES = ["MODEL_API_KEY", "ANTHROPIC_MVP_API_KEY"];
const CODE_UID = "65534";

export function parseJobs(text) {
  const lines = String(text).split("\n");
  const at = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (at < 0) return { top: lines.join("\n"), jobs: [] };
  const top = lines.slice(0, at).join("\n");
  const jobs = [];
  for (const l of lines.slice(at + 1)) {
    if (/^\S/.test(l)) break;
    const m = /^  ([A-Za-z_][\w-]*):\s*$/.exec(l);
    if (m) jobs.push({ name: m[1], lines: [l] });
    else if (jobs.length) jobs[jobs.length - 1].lines.push(l);
  }
  return { top, jobs: jobs.map((j) => { const t = j.lines.join("\n"); const s = splitSteps(t); return { name: j.name, text: t, header: s.header, steps: s.steps }; }) };
}

// the text of a step's `run:` (inline or block), without the rest of the step
function runBody(step) {
  const ls = step.split("\n");
  const i = ls.findIndex((l) => /^\s*(?:-\s*)?run:/.test(l));
  if (i < 0) return "";
  const keyIndent = /^(\s*)/.exec(ls[i])[1].length + (/^\s*-\s/.test(ls[i]) ? 2 : 0);
  const inline = ls[i].replace(/^\s*(?:-\s*)?run:\s*/, "");
  const body = /^[|>][+-]?\d?\s*$/.test(inline) ? [] : [inline];
  for (const l of ls.slice(i + 1)) {
    if (l.trim() !== "" && /^(\s*)/.exec(l)[1].length <= keyIndent) break;
    body.push(l);
  }
  return body.join("\n");
}
// the mapping lines of a step's `env:` block, as { NAME: raw value }
function stepEnv(step) {
  const ls = step.split("\n");
  const i = ls.findIndex((l) => /^\s*(?:-\s*)?env:\s*$/.test(l));
  const out = {};
  if (i < 0) return out;
  const keyIndent = /^(\s*)/.exec(ls[i])[1].length + (/^\s*-\s/.test(ls[i]) ? 2 : 0);
  for (const l of ls.slice(i + 1)) {
    if (l.trim() === "") continue;
    if (/^(\s*)/.exec(l)[1].length <= keyIndent) break;
    const m = /^\s*([A-Za-z_]\w*):\s*(.*)$/.exec(l);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
// the keys and values of a `permissions:` block that sits at `indent` inside `text` (null = no block; "inline" for `permissions: read-all`)
function permissionsOf(text) {
  const ls = text.split("\n");
  const i = ls.findIndex((l) => /^\s*permissions:/.test(l));
  if (i < 0) return null;
  const inline = ls[i].replace(/^\s*permissions:\s*/, "").trim();
  if (inline) return { inline };
  const ind = /^(\s*)/.exec(ls[i])[1].length;
  const out = {};
  for (const l of ls.slice(i + 1)) {
    if (l.trim() === "") continue;
    if (/^(\s*)/.exec(l)[1].length <= ind) break;
    const m = /^\s*([\w-]+):\s*(\S+)/.exec(l);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
const onTriggers = (top) => {
  const ls = top.split("\n");
  const i = ls.findIndex((l) => /^on:/.test(l));
  if (i < 0) return null;
  const inline = ls[i].replace(/^on:\s*/, "").replace(/#.*/, "").trim();
  if (inline) return inline.replace(/[\[\]]/g, "").split(",").map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (const l of ls.slice(i + 1)) {
    if (/^\S/.test(l)) break;
    const m = /^  ([A-Za-z_][\w-]*):?/.exec(l);
    if (m) out.push(m[1]);
  }
  return out;
};
const topBlock = (top, key) => {
  const ls = top.split("\n");
  const i = ls.findIndex((l) => l.startsWith(`${key}:`));
  if (i < 0) return "";
  const out = [ls[i]];
  for (const l of ls.slice(i + 1)) { if (/^\S/.test(l)) break; out.push(l); }
  return out.join("\n");
};

export function hostPrivacyViolations(text, opts = {}) {
  const v = [];
  const add = (id) => { if (!v.includes(id)) v.push(id); };
  const { top, jobs } = parseJobs(text);
  const flat = String(text);
  const driverJob = jobs.find((j) => /tools\/mvp-driver\.mjs\s+run\b/.test(j.steps.join("\n")));
  const pushJob = jobs.find((j) => /\bgit\s+push\b/.test(j.steps.join("\n")));
  if (!driverJob) add("no-driver-job");
  if (!pushJob) add("no-push-job");
  if (driverJob && pushJob && driverJob === pushJob) add("push-in-driver-job");
  if (driverJob && pushJob && driverJob !== pushJob && !new RegExp(`^\\s+needs:\\s*(\\[\\s*)?['"]?${driverJob.name}\\b`, "m").test(pushJob.header)) add("push-job-needs-driver");
  const driverStep = driverJob && driverJob.steps.find((s) => /tools\/mvp-driver\.mjs\s+run\b/.test(s));

  // triggers and inputs
  const trig = onTriggers(top);
  if (!trig || trig.length !== 1 || trig[0] !== "workflow_dispatch") add("trigger-not-only-workflow-dispatch");
  const on = topBlock(top, "on");
  if (!/^\s{6}slug:\s*$/m.test(on) || !/^\s{6}slug:[\s\S]*?required:\s*true/m.test(on)) add("no-slug-input");
  if (!/^\s{6}dry_run:\s*$/m.test(on) || !/^\s{6}dry_run:[\s\S]*?type:\s*boolean/m.test(on)) add("no-dry-run-input");

  // permissions
  if (/\bid-token\b/.test(flat)) add("id-token");
  if (driverJob) {
    const p = permissionsOf(driverJob.header) ?? permissionsOf(topBlock(top, "permissions"));
    if (!p || p.inline || Object.keys(p).length !== 1 || p.contents !== "read") add("driver-permissions-not-contents-read");
  }
  if (pushJob) {
    const p = permissionsOf(pushJob.header);
    if (!p || p.inline || Object.keys(p).some((k) => k !== "contents")) add("push-permissions");
  }

  // actor check: the first step of the driver job
  if (driverJob) {
    const first = driverJob.steps[0] ?? "";
    const body = runBody(first);
    const refs = first.includes("github.actor") && /\bvars\.\w+/.test(first);
    if (!refs) add("no-actor-check-first");
    else if (!/\b(exit\s+1|test\s|\[\s)/.test(body) || /\|\|\s*true\b/.test(body) || /continue-on-error:\s*true/.test(first) || /^\s*(?:-\s*)?if:/m.test(first)) add("actor-check-soft");
  }

  // concurrency of one
  const conc = topBlock(top, "concurrency") || (driverJob ? driverJob.header.split("\n").filter((l) => /^\s+(concurrency|group|cancel-in-progress):/.test(l)).join("\n") : "");
  const grp = /group:\s*(\S+)/.exec(conc);
  if (!grp || grp[1].includes("${{")) add("concurrency-group");
  if (!/cancel-in-progress:\s*false\b/.test(conc)) add("cancel-in-progress");

  // timeouts
  const tm = (j) => { const m = j && /^\s+timeout-minutes:\s*(\d+)\s*$/m.exec(j.header); return m ? Number(m[1]) : null; };
  const dT = tm(driverJob);
  if (dT === null || dT < 1 || dT > 60) add("driver-timeout-minutes");
  if (pushJob && (tm(pushJob) === null || tm(pushJob) > 15)) add("push-timeout-minutes");
  if (driverStep) {
    const mm = /--max-minutes\s+["']?(\d+)["']?/.exec(driverStep);
    if (!mm || Number(mm[1]) < 1 || (dT !== null && Number(mm[1]) >= dT)) add("max-minutes-not-below-timeout");
  }

  // the key: only in the env of the driver step, never in run text, nothing else secret
  const secretNames = [...flat.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]);
  const mentioned = KEY_NAMES.filter((n) => new RegExp(`\\b${n}\\b`).test(flat));
  const inDriverEnv = driverStep ? KEY_NAMES.filter((n) => n in stepEnv(driverStep)) : [];
  if (mentioned.length > 1) add("two-key-slots"); // exactly one slot name in the whole file
  const KEY = inDriverEnv.length === 1 ? inDriverEnv[0] : (mentioned[0] ?? KEY_NAMES[0]);
  if (opts.keyName !== undefined) {
    if (!KEY_NAMES.includes(opts.keyName)) add("key-name-not-allowed");
    else if (KEY !== opts.keyName) add("key-slot-not-stages-api-key-env");
  }
  const KEYRE = new RegExp(`\\b${KEY}\\b`);
  const keySlot = driverStep ? stepEnv(driverStep)[KEY] : undefined;
  if (!keySlot || !new RegExp(`secrets\\.${KEY}\\b`).test(keySlot)) add("key-not-in-driver-step-env");
  for (const j of jobs) for (const s of j.steps) if (/\$\{\{/.test(runBody(s))) add("expression-in-run-text");
  if (KEYRE.test(flat) && jobs.some((j) => j !== driverJob && KEYRE.test(j.text))) add("key-outside-driver-job");
  if (driverJob && driverJob.steps.some((s) => s !== driverStep && new RegExp(`secrets\\.(${KEY}|\\w*CANARY\\w*)`).test(s))) add("key-outside-driver-step");
  if (/secrets\./.test(top) || jobs.some((j) => /secrets\.|github\.token/.test(j.header))) add("secret-above-step-env");
  if (/\bEXPO_TOKEN\b/.test(flat)) add("expo-token");
  if (/\$\{\{\s*secrets\s*\}\}|toJSON\(\s*secrets|secrets:\s*inherit/.test(flat)) add("all-secrets");
  const repoTok = (n) => /TOKEN/.test(n) || /(^|_)PAT($|_)/.test(n);
  if (secretNames.some((n) => n !== KEY && !/CANARY/.test(n) && !repoTok(n))) add("other-secret");
  if (driverStep) {
    const extra = Object.keys(stepEnv(driverStep)).filter((k) => k !== KEY && k !== "SLUG");
    if (extra.length) add("driver-step-env-not-trimmed");
    const run = runBody(driverStep);
    const m = /\benv\s+-i\s+((?:[A-Za-z_]\w*=\S*\s+)*)node\s+tools\/mvp-driver\.mjs\s+run\b/.exec(run.replace(/\\\n\s*/g, " "));
    if (!m) add("driver-env-not-trimmed");
    else if (m[1].trim().split(/\s+/).filter(Boolean).some((a) => ![...ENV_BASE, KEY].includes(a.split("=")[0]))) add("driver-env-not-trimmed");
  }

  // dry run: the canary in the slot of the key (DRV-31)
  if (!keySlot || !/inputs\.dry_run\b/.test(keySlot) || !/secrets\.\w*CANARY\w*/.test(keySlot) || !new RegExp(`secrets\\.${KEY}\\b`).test(keySlot)) add("no-canary-in-key-slot");
  // PS-R21: an empty canary secret must not fall through to the real key (`a && b || c` yields c when b is empty): a literal fallback inside the parentheses.
  else if (!new RegExp(`inputs\\.dry_run\\s*&&\\s*\\(\\s*secrets\\.\\w*CANARY\\w*\\s*\\|\\|\\s*'[^']+'\\s*\\)\\s*\\|\\|\\s*secrets\\.${KEY}\\b`).test(keySlot)) add("canary-falls-back-to-real-key");

  // confinement
  const before = driverJob && driverStep ? driverJob.steps.slice(0, driverJob.steps.indexOf(driverStep)).join("\n") : "";
  if (driverStep && !/--confine-prefix-file\s+\S+/.test(driverStep)) add("no-confine-prefix-file");
  if (driverStep) {
    const pf = /--confine-prefix-file\s+["']?([^\s"']+)/.exec(driverStep);
    const base = pf ? pf[1].split("/").pop() : "";
    const writer = base ? driverJob.steps.slice(0, driverJob.steps.indexOf(driverStep)).find((s) => s.includes(base) && /["']setpriv["']/.test(s)) : undefined;
    if (!writer) add("prefix-file-not-written-before-driver");
    else {
      const w = writer;
      if (!PREFIX_WORDS.every((x) => w.includes(`"${x}"`)) || !new RegExp(`"--reuid=${CODE_UID}"`).test(w) || !new RegExp(`"--regid=${CODE_UID}"`).test(w)) add("prefix-flags");
    }
  }
  if (/sudoers|usermod\b|adduser\b.*\bsudo\b/.test(flat) || /NOPASSWD[^\n]*\b65534\b|\b65534\b[^\n]*NOPASSWD/.test(flat)) add("code-user-sudo");
  if (/\buseradd\b(?![^\n]*(\s-M\b|--no-create-home))/.test(flat)) add("code-user-home");

  // metadata and private ranges denied to the code uid, before the driver step
  const deny = before.split("\n").join("\n");
  const denyOk = /iptables\b[^\n]*--uid-owner\s+65534\b/.test(deny) && /-j\s+(REJECT|DROP)\b/.test(deny) && RANGES.every((r) => deny.includes(r));
  if (!denyOk) add("no-deny-rules-before-driver");
  if (/iptables\b[^\n]*--uid-owner\s+(?!65534\b)\d+/.test(flat)) add("deny-uid-not-code-uid");

  // DRV-73 (SPEC 13.6 decision 30): the dry run reaches the fake model through an OPTIONAL file. The driver step carries --fake-model-if-present
  // "$RUNNER_TEMP/NAME" in its run text, always (the toggle is not in that step: an expression in the run text and an extra step env are refused
  // above); ONE earlier step of the driver job writes NAME, only when inputs.dry_run is true (if: inputs.dry_run, not negated), after the actor
  // check, and holds no secret; the path is under $RUNNER_TEMP (never the checkout, which the code user can write); and nothing else writes it.
  if (driverStep) {
    const run = runBody(driverStep).replace(/\\\n\s*/g, " ");
    const fm = /--fake-model-if-present\s+"\$RUNNER_TEMP\/([\w.-]+)"/.exec(run);
    if (!fm) add("no-fake-model-flag");
    else {
      const name = fm[1];
      const steps = driverJob.steps;
      const di = steps.indexOf(driverStep);
      const mentions = steps.map((s, i) => [s, i]).filter(([s]) => runBody(s).includes(name) && s !== driverStep);
      const writers = mentions.filter(([s]) => new RegExp(`>>?\\s*"?\\$RUNNER_TEMP/${name.replace(/\./g, "\\.")}`).test(runBody(s)) || new RegExp(`\\btee\\b[^\n]*${name.replace(/\./g, "\\.")}`).test(runBody(s)));
      if (!writers.length) add("fake-file-no-writer");
      if (writers.some(([, i]) => i > di)) add("fake-file-written-after-driver");
      if (writers.length > 1 || new RegExp(`>>?\\s*"?\\$RUNNER_TEMP/${name.replace(/\./g, "\\.")}`).test(runBody(driverStep))) add("fake-file-many-writers");
      for (const [s, i] of writers) {
        if (i === 0) add("fake-writer-before-actor-check");
        if (!/^\s*(?:-\s*)?if:\s*(?:\$\{\{\s*)?inputs\.dry_run\s*(?:\}\})?\s*$/m.test(s)) add("fake-writer-not-gated-on-dry-run");
        if (/secrets\.|MODEL_API_KEY|ANTHROPIC_MVP_API_KEY|CANARY/.test(s) || /^\s*env:\s*$/m.test(s)) add("fake-writer-holds-secret");
        if (/\$\{\{/.test(runBody(s))) add("expression-in-run-text");
        if (!/"happy"|\bhappy\b/.test(runBody(s))) add("fake-writer-not-a-script");
      }
    }
    // the path must be under RUNNER_TEMP: the same flag aimed anywhere else (the checkout, a relative path, a \${{ }} path) is not the pinned shape
    if (/--fake-model-if-present(?!\s+"\$RUNNER_TEMP\/[\w.-]+")/.test(run)) add("fake-file-path-not-runner-temp");
    if ((run.match(/--fake-model-if-present/g) || []).length > 1) add("fake-model-flag-twice");
  }

  // the push job never sees the key and never runs generated code
  if (pushJob && pushJob !== driverJob) {
    if (/tools\/mvp-driver\.mjs\s+run\b|\bnpm\b|\bnpx\b|pipeline-run|mvp-gates/.test(pushJob.text)) add("push-job-runs-generated-code");
    if (new RegExp(`${KEY_NAMES.join("|")}|CANARY`).test(pushJob.text)) add("push-job-sees-key");
  }
  // the artifact hop: the driver job uploads, the push job downloads
  if (!driverJob || !/uses:\s*actions\/upload-artifact@/.test(driverJob.text)) add("no-artifact-upload");
  if (pushJob && pushJob !== driverJob && !/uses:\s*actions\/download-artifact@/.test(pushJob.text)) add("push-job-no-download");
  return v;
}

// Reference host for the PS-R17 rules: a two-job workflow every rule above accepts. Secrets are references, never values; the action pins are
// placeholders shaped like a 40 character sha (the real file must carry real ones; tests/ci-template.test.mjs and tools/check-actions-pinned.mjs).
const SHA_CHECKOUT = "3d3c42e5aac5ba805825da76410c181273ba90b1";
const SHA_UP = "0123456789abcdef0123456789abcdef01234567";
const SHA_DOWN = "89abcdef0123456789abcdef0123456789abcdef";
export const REFERENCE_HOST = `name: mvp-driver
on:
  workflow_dispatch:
    inputs:
      slug:
        description: Idea folder name
        required: true
        type: string
      dry_run:
        description: Fake model, a canary secret in the slot of the key
        required: true
        type: boolean
concurrency:
  group: mvp-driver
  cancel-in-progress: false
permissions:
  contents: read
jobs:
  driver:
    runs-on: ubuntu-latest
    timeout-minutes: 60
    permissions:
      contents: read
    steps:
      - name: Only the allowed actor
        env:
          ACTOR: \${{ github.actor }}
          ALLOWED: \${{ vars.ALLOWED_ACTOR }}
        run: test -n "$ALLOWED" && test "$ACTOR" = "$ALLOWED" || exit 1
      - name: Check out the sandbox
        uses: actions/checkout@${SHA_CHECKOUT} # v7
        with:
          persist-credentials: false
      - name: Deny the metadata and private ranges to the code user
        run: |
          for net in 169.254.169.254 168.63.129.16 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16; do
            sudo iptables -I OUTPUT -m owner --uid-owner 65534 -d "$net" -j REJECT
          done
      - name: Write the confine prefix
        run: |
          printf '%s\\n' '["sudo","-n","unshare","--pid","--fork","--kill-child","--mount-proc","setpriv","--reuid=65534","--regid=65534","--clear-groups","--no-new-privs","--"]' > "$RUNNER_TEMP/prefix.json"
      - name: Write the fake model script (dry run only)
        if: \${{ inputs.dry_run }}
        run: printf '%s\\n' '"happy"' > "$RUNNER_TEMP/fake.json"
      - name: Run the driver
        env:
          MODEL_API_KEY: \${{ inputs.dry_run && (secrets.CANARY_KEY || 'canary-secret-not-set') || secrets.MODEL_API_KEY }}
          SLUG: \${{ inputs.slug }}
        run: env -i PATH="$PATH" HOME="$RUNNER_TEMP" LC_ALL=C.UTF-8 MODEL_API_KEY="$MODEL_API_KEY" node tools/mvp-driver.mjs run "$SLUG" --root . --stages stages.json --max-minutes 45 --confine-prefix-file "$RUNNER_TEMP/prefix.json" --fake-model-if-present "$RUNNER_TEMP/fake.json" --commit-list "$RUNNER_TEMP/commit.txt"
      - name: Verify the list and commit exactly it
        env:
          GIT_LITERAL_PATHSPECS: "1"
        run: |
          node tools/mvp-driver.mjs verify-list "$RUNNER_TEMP/commit.txt" --root .
          git add --pathspec-from-file="$RUNNER_TEMP/commit.txt"
          test -z "$(git diff --cached --name-only | LC_ALL=C sort | LC_ALL=C comm -23 - "$RUNNER_TEMP/commit.txt")"
          xargs -r -d '\\n' -n 1 sh -c 'git ls-files --error-unmatch -- "$1" >/dev/null && git diff --quiet -- "$1"' sh < "$RUNNER_TEMP/commit.txt"
          git commit -m "idea run"
          git bundle create "$RUNNER_TEMP/idea.bundle" HEAD~1..HEAD
      - name: Hand the commit to the push job
        uses: actions/upload-artifact@${SHA_UP} # v4
        with:
          name: idea-bundle
          path: \${{ runner.temp }}/idea.bundle
  push:
    needs: driver
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      contents: write
    steps:
      - name: Check out the sandbox
        uses: actions/checkout@${SHA_CHECKOUT} # v7
        with:
          persist-credentials: false
      - name: Fetch the commit
        uses: actions/download-artifact@${SHA_DOWN} # v4
        with:
          name: idea-bundle
          path: \${{ runner.temp }}
      - name: Push
        env:
          REPO_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          git fetch "$RUNNER_TEMP/idea.bundle" HEAD
          git push "https://x-access-token:\${REPO_TOKEN}@github.com/$GITHUB_REPOSITORY.git" FETCH_HEAD:"$GITHUB_REF_NAME"
`;
