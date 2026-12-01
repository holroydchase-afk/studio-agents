# qa-tdd 2026-12-01: web-load gate over loopback HTTP (pre-build)

QA-R1 | P1 | tools/mvp-gates.mjs web-load | Expo export uses absolute /_expo/static/... paths; file:// loading 404s, so every fresh Expo app fails Gate A | tests/mvp-web-load-http.test.mjs
QA-R2 | P1 | tools/mvp-gates.mjs injected loader | loader gets only {file}; no url, and no server whose traversal, symlink, method, listing and loopback rules are tested | tests/mvp-web-load-http.test.mjs
QA-R3 | P2 | tools/mvp-gates.mjs | server shutdown after the real Playwright path is untested (the port is not visible to the test); only the injected-loader path proves close, incl. loader throw and hang | none
QA-R4 | P2 | tests/mvp-web-load-http.test.mjs | WLH-2, WLH-3, WLH-12, WLH-14 pass today (404 on file:// also fails; other origins already aborted): guards, not red | none
QA-R5 | P2 | design | refusal is pinned as an HTTP 4xx (non-GET/HEAD: 4xx or 501); a dropped connection would fail the tests; spec is silent | tests/mvp-web-load-http.test.mjs

Red: WLH-1 (Expo page does not load over file://), WLH-4..11, 13 (loader gets no url). Existing tests/mvp-gates.test.mjs and mvp-gates-hardening: no test pins file:// (GATES-18 pins that `file` is the dist/index.html path, which the design keeps). Existing suites not rerun 3x (pre-build run); full check.sh not run.
Guard: only-tests --base 22ee908 ok.

## Post-build run (green 3x)

Engineer built the loopback HTTP web-load in tools/mvp-gates.mjs. The main session fixed a one-word test bug at tests/mvp-web-load-http.test.mjs line 123 (.replace -> .replaceAll for the OUT token, which only replaced the first match); that is a test bug fix, not a weakening: the assertion is unchanged and stricter coverage of the same behavior. I did not edit tools or tests.

Env: NODE_PATH=/opt/node-tools/node_modules PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers. All via `node tools/qa-run3.mjs --name <suite> -- node --test tests/<suite>.test.mjs`:
- suite: mvp-web-load-http | 14/0 14/0 14/0
- suite: mvp-gates | 68/0 68/0 68/0
- suite: mvp-gates-hardening | 27/0 27/0 27/0
- suite: mvp-split-secrets | 8/0 8/0 8/0
- suite: first-run-fixes | 34/0 34/0 34/0
- suite: mvp-intake | 90/0 90/0 90/0

Cleanup: after the runs no node or chromium process remained and no new listener appeared in /proc/net/tcp (3 pre-existing listeners, harness-owned: 0.0.0.0:2024 and two 127.0.0.1 ports). `ss` is not installed here and I did not snapshot ports before the runs, so the port check is an after-state check, not a before/after diff. QA-R3 (real-Playwright-path shutdown) stays open: no test sees the port.
Not run: full tests/check.sh.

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
tool: qa-run3 | ok | 6 suites 3x green
tool: agent-memory | ok | web-load loader, QA-R3 of first-run-fixes and QA-R2 of mvp-gates cover real-path only
verdict: green
findings: 5
p0: 0
artifact: tests/mvp-web-load-http.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
