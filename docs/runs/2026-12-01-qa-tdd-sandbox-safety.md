# qa-tdd run: sandbox safety (reserved device names, init parents)

Start commit 297217b60ec4ce0dfa58feb0f580f14fd6b07a51. Pre-build run: tests only, tools/ untouched.

Wrote `tests/sandbox-safety.test.mjs` (SAFETY-1..15, 65 subtests, registered in `tests/check.sh`). Updated FIRSTRUN-28 to the new rule (deliberate spec change: a missing parent is refused). FIRSTRUN-27, 29-33 stay green.

Red, for the right reasons: SAFETY-1.4..1.7 and 3.4..3.7 (conin, conout, com0, lpt0 accepted by `new` and by a title through `queue add`); SAFETY-6 (finish/abort with com0 etc. exit 1 "no idea named", not 2); SAFETY-7 (graduate with com0 etc. not refused as bad input); SAFETY-8, 9 and FIRSTRUN-28 (init creates a/b/c). Whole suite: `bash tests/check.sh` 1016 passed, 2 failed (only the SAFETY and FIRSTRUN lines). Green guards that already hold: the old names in every case, extensions (dots fail the slug pattern; title CON.txt becomes con-txt), non-reserved neighbours, parent that is a file, symlinks, no --private-confirmed.

Boundaries covered: COM0-9, LPT0-9, lower/UPPER/Mixed, .txt/.md/.TXT, trailing dot and spaces in titles, com10, lpt10. Not covered: Windows itself (case-insensitive filesystems, trailing-dot or colon streams like `con:`), Unicode lookalikes, a root given as a relative path with `..`.

tool: agent-memory | ok | searched slug reserved sandbox; found QA-R22 (the gap names), extended it
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | ok | only-tests --base 297217b
tool: log-agent-run | ok | qa-tdd logged

QA-R23 | P2 | slug reserved names | com0, lpt0, conin, conout accepted by sandbox new, intake queue add title, finish/abort and graduate (closes QA-R22 as tests) | tests/sandbox-safety.test.mjs SAFETY-1, 3, 6, 7
QA-R24 | P2 | mvp-sandbox init | init creates missing parent folders of --root; spec now says it must refuse | tests/sandbox-safety.test.mjs SAFETY-8, 9; tests/first-run-fixes.test.mjs FIRSTRUN-28
QA-R25 | P2 | spec | a title like "CON.txt" becomes slug con-txt (safe) rather than being refused; spec says "with extensions too", tests accept refuse-or-safe-slug; Chase to confirm | tests/sandbox-safety.test.mjs SAFETY-4

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for reserved device-name slugs and init not creating parents
tool: Bash | ok | ran new tests and tests/check.sh
verdict: red
findings: 3
p0: 0
artifact: tests/sandbox-safety.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
