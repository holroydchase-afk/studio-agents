# qa-tdd run: PRG-9 retry and PRG-10 verified alias (failing tests first)

Spec: PRG-9 and PRG-10 added to docs/product/SPEC-PLAN-REVIEW-GEMINI.md (check-spec passes). Tests: tests/plan-review-gemini.test.mjs, 58 tests: 16 red, 42 pass, identical on 4 runs. No implementation touched.

Red for the right reasons: PRG-10 (4 tests: alias verified is false, UNVERIFIED still printed by model-call --plan, review header, plan-review --plan) and PRG-9 (12 tests: no retry yet, so a 503 or 429 returns not-run after one request; no attempts field, no `attempts: N` header line, no sleep or retryDelaysMs, CLI makes 1 request not 3 or 4). Guards that pass now and must stay green: non-transient statuses, empty or blocked reply, bad JSON, thrown fetch, timeout, missing key and bad plan get one request and no wait; key never leaks.

model-call: tests/model-call.test.mjs 73/73 green on 3 runs, untouched (MC-13 no-retries stays true for model-call).

QA-R1 | P2 | PRG-9 | timeoutMs pass-through on reviewPlan is a new option pinned only so the timeout path is testable; the spec now says so | tests/plan-review-gemini.test.mjs
QA-R2 | P2 | PRG-9 | worst case the tool waits 450 s (30+120+300) before giving up, with no progress line on the CLI; spec silent on telling the user it is waiting | none
QA-R3 | P2 | PRG-9 | reading chosen by QA, not given: fewer retryDelaysMs means fewer attempts, and a 503 followed by a 403 stops at the 403 | tests/plan-review-gemini.test.mjs
QA-R4 | P2 | PRG-9 | the not-retried timeout test takes about 60 s per run until the build passes timeoutMs through (default model-call timeout); it is slow while red, not flaky | tests/plan-review-gemini.test.mjs
QA-R5 | P2 | PRG-9 | not covered: Retry-After header (ignored by spec), 503 with a non-JSON body, a 429 that is a hard quota stop (daily limit) retried 3 times pointlessly | none

Boundaries covered: 1 attempt (first-try success), 2, 3, 4 attempts, a fifth never made, retryDelaysMs of [], 1 and 6 entries, statuses 400/401/403/404/500/502/504/302 vs 503/429. Not covered: negative or non-number delays, a real 450 s wait.

Guard note: only-tests flags docs/product/SPEC-PLAN-REVIEW-GEMINI.md and this run log because the caller asked for both; no source file was edited. Nothing committed or pushed.

```agentrun
date: 2026-12-13
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for PRG-9 retry on 503/429 and PRG-10 verified alias
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched plan review gemini retry, prior run 2026-12-12 only
tool: agent-guard | failed | only-tests flagged the spec doc and run log the caller asked for; no source edited
verdict: red
findings: 5
p0: 0
artifact: tests/plan-review-gemini.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
