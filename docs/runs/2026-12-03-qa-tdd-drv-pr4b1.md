# qa-tdd run: DRV-PR4b-1 confinement tests (DRV-37 to DRV-40)

Pinned API: see the header of tests/mvp-driver-confine.test.mjs (confinedExec, runDriver confinePrefix, --confine-prefix-file, probe exit 0 = clean, first prefixed exec call before request 1).
Red on main 64eeec4: 12 fail, 2 pass, identical 3 runs. Passing on purpose: DRV-37 control (the real defaultExec's probe finds the canary: environ, cmdline, mem, fd, more than 5 PIDs) and "an injected fake transport may run with no prefix". The confined tests were proven non-vacuous against a throwaway reference confinedExec (not committed): DRV-37, 38, 40 and the argv test passed with it.

QA-R1 | P1 | .github/workflows/checks.yml | CI must create a code user (sudo useradd, a uid that can read the checkout and node; MVP_CODE_UID/MVP_CODE_GID if not 65534) and allow passwordless sudo -n unshare/setpriv, or the confined tests fail (they never skip). Engineer owns the workflow; not edited here | tests/mvp-driver-confine.test.mjs
QA-R2 | P1 | tools/mvp-driver.mjs scratch dir and sandbox | the driver's scratch dir and sandbox are created 0700 by the driver uid, so a code uid cannot cd into the probe cwd or write app/ and test/ (spec 13.2 point 3, setgid + umask 002 not built); the real-prefix continue test (DRV-40) will expose it | tests/mvp-driver-confine.test.mjs
QA-R3 | P2 | SPEC 13.2 | spec says pipeline-run runs as the driver and never runs generated code, but `pipeline-run prove` spawns the test command; the tests pin the prefix after the "--" of prove | tests/mvp-driver-confine.test.mjs
QA-R4 | P2 | prefix on a real runner | sudo sets SUDO_COMMAND to the whole argv of the process it starts, so a secret must never be in argv; probe canaries are passed by file for that reason | none
QA-R5 | P2 | spec 13.2 | the probe's canary design (a holder process in the driver's uid) is not specified; tests pin only the observable result | none
Not covered: macOS, non-root driver uid on this box (CI), a kernel with yama, time-zone inputs (no number or date input here).

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR4b-1, DRV-37 to DRV-40
tool: agent-memory | ok | checked confine prefix probe, no matches
tool: agent-guard | ok | kill qa-tdd, only-tests --base 64eeec4
verdict: red
findings: 5
p0: 0
artifact: tests/mvp-driver-confine.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
