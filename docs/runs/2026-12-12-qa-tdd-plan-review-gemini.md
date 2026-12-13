# qa-tdd run: PRG-1..PRG-8 failing tests (Gemini plan review)

Spec written to docs/product/SPEC-PLAN-REVIEW-GEMINI.md (passes check-spec). 40 tests in tests/plan-review-gemini.test.mjs: 39 red, 1 pass (a regression guard), same on 3 runs. Red reason: tools/plan-review-gemini.mjs does not exist (ERR_MODULE_NOT_FOUND) and the alias gemini-hydrogen is unknown to model-call (exit 2). tests/model-call.test.mjs still 73/73 green. No network, no real key, fake key built at runtime.

QA-R1 | P1 | PRG-5 | spec silent on a plan that contains a secret: the plan is sent to Google's free tier, which may train on it; only the run's own key value is refused, other secret shapes are not scanned | tests/plan-review-gemini.test.mjs
QA-R2 | P2 | PRG-1 | gemini-4-hydrogen is verified:false until a live generateContent check; nothing flips the flag, so --plan and review headers say UNVERIFIED indefinitely | tests/plan-review-gemini.test.mjs
QA-R3 | P2 | PRG-2 | module path, reviewPlan option names (cwd added for testability), result shape and exit codes (2 for extension and empty plan, 1 for other refusals) are pinned in the test header, not given in the ask | tests/plan-review-gemini.test.mjs
QA-R4 | P2 | PRG-8 | the test requires the footer to appear exactly once, so the engineer must strip a copy the model writes in its reply (an author-chosen reading of the spec) | tests/plan-review-gemini.test.mjs
QA-R5 | P2 | PRG-6 | not covered: hard links, case variants of .md (plan.MD), a plan path with a newline, a TOCTOU swap between check and read; time-zone boundary covered only as 2026-12-12 vs 2027-01-01 UTC | none
QA-R6 | P2 | test bug | two tests (PRG-2 max-usd, PRG-5 CLI) passed vacuously before the build because a missing module also gives exit 1 and no key in output; fixed in the same run by asserting the hard-ceiling message, the stub call count and exit codes | tests/plan-review-gemini.test.mjs

Boundaries covered: 204800 vs 204801 bytes, empty and whitespace plan, missing key blank and spaces, --max-usd 0.6 over the 0.50 ceiling, non-numeric --max-usd, date on both sides of UTC midnight. Not covered: negative and zero --max-usd (model-call tests own them), a plan with non-UTF-8 bytes.

Guard note: only-tests --base 914bac0 trips on docs/product/SPEC-PLAN-REVIEW-GEMINI.md because the caller asked for the spec in this run; no source file was edited.

```agentrun
date: 2026-12-12
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for PRG-1 to PRG-8, Gemini peer review of a plan
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched model-call gemini, no prior finding on plan review
tool: agent-guard | failed | only-tests --base 914bac0 flagged the new spec doc, which the caller asked for; no source edited
verdict: red
findings: 6
p0: 0
artifact: tests/plan-review-gemini.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
