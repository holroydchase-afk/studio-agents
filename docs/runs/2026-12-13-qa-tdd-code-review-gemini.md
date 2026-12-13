# qa-tdd run: PRG-12 caps and PRG-13 code mode (failing tests first)

Spec: docs/product/SPEC-PLAN-REVIEW-GEMINI.md gained PRG-12 and PRG-13 (passes check-spec); PRG-4 and PRG-6 text updated for the new $5.00 cap and $25.00 ceiling. Tests: tests/code-review-gemini.test.mjs (new, 40 tests, all red: tools/code-review-gemini.mjs does not exist, ERR_MODULE_NOT_FOUND) and tests/plan-review-gemini.test.mjs (71 tests: 8 red, 63 green; two old tests changed on purpose for the new defaults: the $0.05 default cap and the 0.6 over-ceiling case). Same result on 3 runs. tests/model-call.test.mjs stays 74/74 green. No network, no real key, fake secrets assembled at runtime.

The 8 red plan-tool tests fail for the right reason: output cap still 8192, default cap prints $0.05, ceiling still 0.50, 402 and 429 reasons lack `provider cut off`. The 25.01 ceiling test was made non-vacuous by asserting the message names $25.00.

QA-R1 | P1 | PRG-13 | spec silent on a generated review file inside the reviewed folder (`--dir .` or an --out under it): the next run would bundle the old review, its footer and findings, and spend tokens on them; now pinned (own outputs gemini-code-review-*.md, *.gemini-code-review*.md, *.gemini-review*.md are skipped and listed) | tests/code-review-gemini.test.mjs
QA-R2 | P1 | PRG-13 | secret scan is pattern based: a secret in an unusual shape, a split or encoded string, or a short password passes and goes to Google's free tier (which may use prompts to improve products); private repos are now allowed, so the privacy note is the only guard for that residue | tests/code-review-gemini.test.mjs
QA-R3 | P2 | PRG-13 | false positives: reusing the generic key=value pattern in tools/secret-patterns.mjs would refuse a whole run on code like `token = req.headers.token`; only prose is pinned as accepted | tests/code-review-gemini.test.mjs
QA-R4 | P2 | PRG-12 | the ceiling is only a runaway guard on paid routes; on the free Google route the estimate is $0 so $25.00 never binds, and no token or request count guards a 4-attempt retry loop at 32768 output tokens | none
QA-R5 | P2 | PRG-13 | pinned by tests, not given in the ask: result shape (fileCount, bytes, skipped), skipped-folder entries with a trailing slash, `.gemini-skip` skips its whole folder, `--out` must stay inside cwd, no includable file is exit 1, 300 KB means 307200 bytes, bundle size counts content bytes only, `--plan .` reviewing the cwd itself is untested | tests/code-review-gemini.test.mjs
QA-R6 | P2 | PRG-13 | not covered: hard links, non-UTF-8 text, a path with a newline, CRLF content, a TOCTOU swap between scan and send, 100k-file folders (walk time), the 3.5 MB limit versus real token count (about 1M tokens is an estimate), case variants beyond .PEM and .JPG | none
QA-R7 | P2 | PRG-12 | the "model-call defaults unchanged" rule is tested only through exported constants and one callModel refusal; how the higher ceiling reaches callModel is left to the engineer | tests/plan-review-gemini.test.mjs

Boundaries covered: maxUsd 0, 0.6, 5, 25, 25.01, -1, NaN, "5"; file size 307200 vs 307201; bundle 3,500,000 vs 3,500,001; plan size unchanged; date either side of UTC midnight; `privateer/` vs `private/`; upper-case key and image extensions. Not covered: see QA-R6.

QA-R1 test added on the coordinator's ask: 2 tests, both red (module missing, 40 of 40 red for the suite; same on 3 runs).

Guard note: only-tests --base 2ed8933 flags docs/product/SPEC-PLAN-REVIEW-GEMINI.md, which the caller asked me to update; no source file was edited.

```agentrun
date: 2026-12-13
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for PRG-12 caps and PRG-13 code mode (Gemini code review)
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched gemini code review, only prior PRG plan-review findings
tool: agent-guard | failed | only-tests flagged the spec doc the caller asked for; no source edited
verdict: red
findings: 7
p0: 0
artifact: tests/code-review-gemini.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
