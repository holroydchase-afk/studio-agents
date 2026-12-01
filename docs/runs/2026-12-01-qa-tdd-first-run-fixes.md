# qa-tdd run: MVP first-run fixes (FIRSTRUN-1..34)

Start commit 4ec5135c8508f7e91d10c3fd8d7dc7a390ef5dc3; local branch local/first-run-fixes, never pushed. Product code not touched. New file: tests/first-run-fixes.test.mjs (plus one `check` line in tests/check.sh). Findings source: docs/evals/mvp-first-run/findings.md (read from the local/first-run-docs worktree, it is not on origin/main yet).

## Tests and rules decided
- EF-MV-1: FIRSTRUN-1..5 (0, 1, 3 deps and no --deps on the blind card; JSON count and non-blind list kept as guards).
- EF-MV-3: FIRSTRUN-6..11. Rule: total tokens 0 across all five stages = not measured; any total above 0 = measured (a lone stage at 0 inside a measured run still prints "0 tokens"). Not measured: card says "not measured" for tokens, JSON has `tokens_measured: false`, `totals.tokens: null`, per-stage `tokens: null`; rounds stay numbers. Model: kept when the ledger records one, `on <model>` omitted when null. `--blind` output is identical whether or not tokens were measured. Field names `tokens_measured` and null are my assumption (QA-R1).
- EF-MV-4: FIRSTRUN-12..17. run-receipt `--gates` also reads `{runs, gates:[{name,status,detail}]}` (BOM and CRLF ok, detail never printed, malformed = exit 2), line format kept, and an end-to-end mvp-gates `--json --out` into run-receipt.
- EF-MV-6: FIRSTRUN-18..22. Blank, `#` lines, table header, separator (with colons) skipped; leading/trailing pipes stripped like mvp-gates; name without reason still exits 2 with `dependency line N needs "name | reason" with both filled in`.
- EF-MV-2: FIRSTRUN-23..26. Loader reports its env through a file; PLAYWRIGHT_BROWSERS_PATH must arrive, must not be invented when unset, secrets (GITHUB_TOKEN, EXPO_TOKEN, API keys, PLAYWRIGHT-named secrets) must not arrive; npm children stay token-free.
- EF-MV-7: FIRSTRUN-27..33. init creates single-level and nested missing roots, refuses a file root (exit 2), never follows a symlink root (live or dangling) or a symlinked parent, creates nothing when --private-confirmed is missing, and new/status still refuse a missing root.
- EF-MV-5: FIRSTRUN-34 pins a line in the pipeline skill's Gates step (DEPS.md, every dependency incl. dev, `name | reason`). Engineer writes the doc line.
- EF-MV-8 and 9 not in scope.

## Existing tests changed: none
Checked: SANDBOX-5 (accepts create or refuse; its sibling check ignores `does-not-exist`, so it stays green after the fix), SANDBOX-7/30/60 (new/status on a missing root, unaffected), RECEIPT-1..58 (no all-zero-token ledger is asserted to print "0 tokens"; zero-token stages sit inside measured totals). Baseline before the fix: `node --test tests/run-receipt.test.mjs tests/mvp-gates.test.mjs tests/mvp-sandbox.test.mjs tests/runbook-skill.test.mjs` = 229 pass, 0 fail.

## Red result (3 runs, stable)
`node --test tests/first-run-fixes.test.mjs`: 10 pass, 24 fail, each of 3 runs. Fail for the right reason: blind card prints "- none recorded"/"-  added" (the array is interpolated); no `tokens_measured`, zero tokens print as "0 tokens"; JSON gates file exits 2; `#`/table lines break --deps; loader env lacks PLAYWRIGHT_BROWSERS_PATH; init on a missing root exits 2 and a symlink root is followed (exit 0, marker written in the target); skill step has no DEPS.md line.
Pass already, as guards: FIRSTRUN-5, 10 (model rule), 11 (blind unchanged), 15 (line format), 16 (malformed JSON already exits 2, though by the line parser), 24, 26 (no token leak), 29 (file root), 31 (symlinked parent), 33.
Full `bash tests/check.sh` not run (about 2 min; not needed for a red run).

## Boundaries
Covered: dependency counts 0, 1, 3 and none; total tokens 0, exactly 1, and a lone 0 stage; model null and recorded; BOM and CRLF in JSON gates; missing root single and nested. Not covered: a real Chromium run (no browser here; the loader env is proven with a marker module), PLAYWRIGHT vars other than the browsers path, Windows paths, thousands of dependency lines.

QA-R1 | P2 | tools/run-receipt.mjs --json | spec silent on the JSON shape for "not measured"; tests assume tokens_measured plus null totals and per-stage tokens | tests/first-run-fixes.test.mjs FIRSTRUN-7
QA-R2 | P2 | tools/mvp-sandbox.mjs init | creating a missing root also creates any parents, so a typo in a nested path silently makes folders; tests only forbid going through symlinks | tests/first-run-fixes.test.mjs FIRSTRUN-28, 31
QA-R3 | P2 | tools/mvp-gates.mjs web-load | the in-process Playwright path was never exercised against a real Chromium in CI; the loader env is only proven with a marker module | none

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for first-run findings EF-MV-1,2,3,4,5,6,7
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched receipt gates sandbox; found earlier receipt-gates and mvp-gates findings, none cover these
verdict: red
findings: 3
p0: 0
artifact: tests/first-run-fixes.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
