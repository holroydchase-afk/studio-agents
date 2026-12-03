# qa-tdd run: DRV-PR4b-4 commit list, verify-list, path rules, .gitignore, host rules (DRV-51 to DRV-54, PS-R4)

Pinned API: header of tests/mvp-driver-commit.test.mjs. New: `--commit-list FILE` (+ FILE.sha256, one `<sha256>  <path>` line per listed path), `verify-list FILE --root DIR` (exit 0/1/2), export `badPathName(rel)`, stop reason `bad-path-name` (CLI exit 1), `.gitignore` of node_modules/ dist/ run/, host-rules checker `hostRuleViolations(text)` in tests/fixtures/host-rules.mjs.
Red on main 85c6be1: 79 tests, 52 fail, 26 pass, 1 todo (about 19 s). Reds read: unknown flag --commit-list (exit 2) for every CLI test; verify-list, badPathName and bad-path-name not built; the idea .gitignore holds only run/ (naive `git add ideas/SLUG` stages node_modules); a REAL confined generated test reads the fake repo token from root/.git/config (reproduced, PS-R4).
Already green on purpose: the DRV-54 checker tests (23; the rule lives in the fixture and is proven against 21 mutations), bad names under node_modules/ and dist/ are not a stop (v2 scan skips them already), and the positive control that a config with no credential is readable by the confined child. The hosts/github-actions.yml test is `todo` until DRV-PR6 writes the file (absent file = todo, present file = strict).
Validation: because one missing flag turns most tests red at once, I built a throwaway reference in a scratch copy (not committed) and ran the file against it: 78 of 78 green (plus the todo), including the closed-file branch of the token test with a chmod 600. That found and fixed 3 test bugs before commit (a premise that already held run/, "/" treated as a bad character, `undefined` vs `false` for an unreadable config).

QA-R1 | P1 | SPEC 13.3 PS-R4 host rule | "assert git diff --cached --name-only equals the list" fails closed on every real run: a file git already tracks and the run left unchanged (INTAKE.json, README.md, any file queue add committed) is in the list but never in the staged diff, so the host commits nothing. DRV-PR6 must compare against the changed subset (or the baseline must not track the idea folder); decide before PR6 | tests/mvp-driver-commit.test.mjs "stub host: a MISSING path"
QA-R2 | P1 | PS-R4 token in .git/config | the spec only says "persist-credentials: false" (a host rule). Nothing in the driver stops a misconfigured host from leaving the repo token world-readable where confined generated code can read it (reproduced). Pinned: the driver refuses before request 1 or closes the file to the code user | tests/mvp-driver-commit.test.mjs "a checkout that left the repo token in .git/config"
QA-R3 | P2 | SPEC 13.3 path rules | the charset [A-Za-z0-9._/-] refuses real Expo names ((tabs)/, [id].tsx, +not-found.tsx, @scope dirs) outside node_modules: a run that builds with expo-router stops bad-path-name. Pinned as the spec says (fail closed); Chase to confirm | tests/mvp-driver-commit.test.mjs "(tabs)/index.tsx"
QA-R4 | P2 | SPEC 13.3 path rules | silent on a ".git" component (a nested repo makes git add record a gitlink or fail); pinned as bad in a run and in verify-list | tests/mvp-driver-commit.test.mjs "QA-R (spec silent)"
QA-R5 | P2 | SPEC DRV-51 | "FILE.sha256 verifies" is ambiguous (hash of FILE, or of the listed files); pinned as one line per listed path so `cd ROOT && sha256sum -c` checks the files, which is what verify-list needs | tests/mvp-driver-commit.test.mjs "FILE.sha256 is in sha256sum -c format"
QA-R6 | P2 | DRV-54 | hosts/github-actions.yml does not exist yet, so the DRV-54 file test is a todo, not a pass; the rule is proven only on the fixture until PR6 | tests/mvp-driver-commit.test.mjs "hosts/github-actions.yml"

Boundaries covered: every ASCII character inside a name (0 to 127), 255-character name, empty path, "." and ".." components, leading ":" and "-", NUL, newline, bidi override, non-ASCII; list of 0 (empty file) and the sibling folder ideas/SLUG-2 (prefix confusion) for --commit-list; one stale list removed on exit 1 (three stop kinds, not-confined) and exit 2. Not covered: exact 60 s style limits (none here), a 4096-character path, a list with 10000 paths, a FILE on another filesystem, Windows paths, SIGKILL of the driver mid-run (the stale list is removed at the start of the next run, tested), the confined tests on a non-root runner with Yama (root with sudo here).

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR4b-4, DRV-51 to DRV-54 and PS-R4
tool: agent-memory | ok | checked commit-list pathspec, only older eval findings
tool: agent-guard | ok | kill qa-tdd, only-tests --base 85c6be1
verdict: red
findings: 6
p0: 0
artifact: tests/mvp-driver-commit.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
