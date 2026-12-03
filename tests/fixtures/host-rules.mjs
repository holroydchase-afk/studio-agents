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
const mentionsToken = (s) => TOKEN_ENV.test(s) || [...s.matchAll(/secrets\.(\w+)/g)].some((m) => isRepoToken(m[1]));
const gate = /^\s*(?:-\s*)?if:\s*.*\b(always|failure|cancelled)\(\)/m;

export function hostRuleViolations(text) {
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
