# qa-tdd 2026-12-01: web-load gate over loopback HTTP (pre-build)

QA-R1 | P1 | tools/mvp-gates.mjs web-load | Expo export uses absolute /_expo/static/... paths; file:// loading 404s, so every fresh Expo app fails Gate A | tests/mvp-web-load-http.test.mjs
QA-R2 | P1 | tools/mvp-gates.mjs injected loader | loader gets only {file}; no url, and no server whose traversal, symlink, method, listing and loopback rules are tested | tests/mvp-web-load-http.test.mjs
QA-R3 | P2 | tools/mvp-gates.mjs | server shutdown after the real Playwright path is untested (the port is not visible to the test); only the injected-loader path proves close, incl. loader throw and hang | none
QA-R4 | P2 | tests/mvp-web-load-http.test.mjs | WLH-2, WLH-3, WLH-12, WLH-14 pass today (404 on file:// also fails; other origins already aborted): guards, not red | none
QA-R5 | P2 | design | refusal is pinned as an HTTP 4xx (non-GET/HEAD: 4xx or 501); a dropped connection would fail the tests; spec is silent | tests/mvp-web-load-http.test.mjs

Red: WLH-1 (Expo page does not load over file://), WLH-4..11, 13 (loader gets no url). Existing tests/mvp-gates.test.mjs and mvp-gates-hardening: no test pins file:// (GATES-18 pins that `file` is the dist/index.html path, which the design keeps). Existing suites not rerun 3x (pre-build run); full check.sh not run.
Guard: only-tests --base 22ee908 ok.

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for the web-load gate serving dist over loopback HTTP
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | ok | only-tests --base 22ee908
tool: agent-memory | ok | web-load loader, QA-R3 of first-run-fixes and QA-R2 of mvp-gates cover real-path only
verdict: red
findings: 5
p0: 0
artifact: tests/mvp-web-load-http.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
