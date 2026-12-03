# qa-tdd run: DRV-PR4b-5 small ones (DRV-60 to DRV-62, PS-R10, PS-R11, PS-R12)

Pinned API: header of tests/mvp-driver-low.test.mjs (no new exports). egressGuard passes only https, port absent or 443, and a host equal after case and fullwidth normalising; userinfo, `%` in the authority and a trailing dot stay refused. Resume of a stopped run prints a fixed "stopped" and none of the ledger's stop_reason. A cut whose WHY held the key reads "the staff PM cut this idea" on receipt, queue record and card. The stage cap is min(own cap, maxTotalUsd - spent).
Red on main 9ebd945: 12 tests, 8 fail, 4 pass, 3 runs identical (qa-run3: 4/8 4/8 4/8). Reds read: http:// and :80/:8443/:444/:0 and ftp/wss pass the guard; `%2e` forms pass (the URL parser decodes them to the allowed host); upper-case HTTP:// passes; a stages file with an http:// or :8443 base_url sends 8 requests; a ledger stop_reason holding the WHY is printed in the refusal; the cut-with-key card reads "use the key [redacted] to sync"; the 0.30 spent / cap 0.40 / 0.15 per request case sends 3 requests, not 2 (and 3, not 2, at 0.16 left).
Already green on purpose: DRV-61 first half as written (see QA-R1), the clean-WHY-shown-as-written control, plan-limit and kill-switch resumes still refused with "stopped" and the plan-limit way out, and the boundary that with room to spare the stage's own cap still rules (3 requests, also with no --max-total-usd).

QA-R1 | P2 | SPEC DRV-61 / PS-R11 | the real cut path never puts the WHY in the ledger (pipeline-run writes "staff-pm verdict cut: the run ends here"), so DRV-61's "stderr holds 0 characters of the WHY" is already true for a real cut; the review's claim does not reproduce. The leak is only reachable when a ledger stop_reason holds idea-derived text, so the test tampers the ledger and pins the fixed word for every stop reason | tests/mvp-driver-low.test.mjs "resume prints a fixed word"
QA-R2 | P2 | SPEC DRV-60 / PS-R10 | the task and spec say "%2e stays denied" but today it PASSES (host decodes to the allowed one). Pinned as refused: any "%" in the authority is refused, while case and fullwidth letters still normalise and pass. Chase or staff-pm to confirm | tests/mvp-driver-low.test.mjs "stay denied"
QA-R3 | P2 | SPEC DRV-62 / PS-R12 | the clamp bounds the overshoot to one request, not zero (the agent-runner stops when cost > cap, after the request): 0.30 spent plus a stage of 0.30 ends at 0.60 on a 0.50 total. Spec accepts it (2 requests sent); the provider-side cap stays the real limit | tests/mvp-driver-low.test.mjs "DRV-62 --max-total-usd 0.50"

Boundaries covered: ports 80, 443, 444, 0, 8443; no port; scheme case; host case; fullwidth letters and dot; 0.31, 0.46, 0.50 and 5 totals against one 0.40 cap; no total set. Not covered: IPv6 and IP-literal forms beyond the existing DRV-23 test, an explicit total of exactly the remaining cost (float edge, deliberately avoided), a resume that crosses the clamp (a stopped ledger is refused by design, DRV-10), the guard on adapters and children (PS-R5, scheduled Dec 15).

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR4b-5, DRV-60 to DRV-62 and PS-R10 to PS-R12
tool: agent-memory | ok | checked egressGuard resume cap, only DRV-PR4 findings
tool: agent-guard | ok | kill qa-tdd, only-tests --base 9ebd945
verdict: red
findings: 3
p0: 0
artifact: tests/mvp-driver-low.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
