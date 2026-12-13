# qa-tdd run: PRG-14..17, the four fixes adopted from Gemini's live code review

Start commit 005b46fc928dca61639cbc79ce909a8c2dd5b79d. Pre-build run: failing tests and the spec only, no product code edited. Red: 14 of 18 new tests fail (3 pass: a no-false-positive guard, a `--plan` wording guard, the code tool's existing `--plan` ceiling; 1 skipped as root). Other suites unchanged: plan-review 145 pass with model-call, code-review 39 pass, 1 fail.

Two existing tests in tests/code-review-gemini.test.mjs were changed because the spec changed, not to pass: the `--out` test now creates its `reports/` folder first (PRG-16: no more silent mkdir), and the header test now expects `- cost: unmeasured` (PRG-17b). The second is the one red test in that file.

Not covered: the read-only-parent case (PRG-16) needs a non-root user; secrets split over files, dotfiles such as `.npmrc` and the file scan of split lines in the code tool (Gemini item 1, second half) are not in PRG-14 and have no test; a numeric non-null cost has no test (no route reports one in the Google path).

QA-R1 | P1 | tools/plan-review-gemini.mjs reviewPlan | only the run's own key is checked, so a plan with a token-shaped secret goes to Google's free tier | tests/gemini-review-fixes.test.mjs
QA-R2 | P1 | tools/code-review-gemini.mjs reviewCode | `--focus` is not scanned at all, so a secret typed there is sent | tests/gemini-review-fixes.test.mjs
QA-R3 | P2 | tools/model-call.mjs callModel | ok result drops finishReason, so a truncated review looks complete | tests/gemini-review-fixes.test.mjs
QA-R4 | P2 | tools/code-review-gemini.mjs resolveOut | `--out` at a directory writes `reports-2` beside it, a missing parent is created silently | tests/gemini-review-fixes.test.mjs
QA-R5 | P2 | tools/plan-review-gemini.mjs main | `--plan` accepts a --max-usd that `--run` refuses | tests/gemini-review-fixes.test.mjs
QA-R6 | P2 | both tools | cost_usd null is printed as `$0` and returned as 0 | tests/gemini-review-fixes.test.mjs
QA-R7 | P2 | PRG-14 spec | the file scan in the code tool ignores joinedViews and dotfile secrets (Gemini item 1, second half); spec silent | none

```agentrun
date: 2026-12-13
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: PRG-14..17 failing tests and spec for the four adopted Gemini review fixes
tool: agent-memory | ok | searched gemini review secret truncated
tool: agent-guard | ok | kill qa-tdd, not tripped
tool: agent-guard | failed | only-tests tripped on docs/product/SPEC-PLAN-REVIEW-GEMINI.md, which the caller asked for
verdict: red
findings: 7
p0: 0
artifact: tests/gemini-review-fixes.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
