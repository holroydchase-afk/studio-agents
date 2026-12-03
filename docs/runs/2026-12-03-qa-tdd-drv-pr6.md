# qa-tdd run: DRV-PR6 host entry tests (PS-R17, DRV-54 strict, DRV-31 input)

Pre-build run (red first). New `tests/mvp-driver-host.test.mjs`: 80 tests, 64 pass, 14 fail, 1 todo. Green part: the checker (reference two-job host passes both checkers, 54 mutations each flagged by its own id, so no rule is vacuous). Red part: 14 tests read `hosts/github-actions.yml`, which does not exist; each fails `hosts/github-actions.yml must exist (DRV-PR6)`. The red tests, one per PS-R17 condition group: DRV-54 rules, key only in the driver step env, read-only permissions plus separate push job, workflow_dispatch and actor check, concurrency of one, timeouts, confine prefix and code user, trimmed env, deny rules, DRV-31 canary in the key slot, pinned actions, no secret-shaped text, CLI-only import, whole-file catch-all. `tests/mvp-driver-commit.test.mjs` DRV-54 file test changed from todo to strict (now red, 1 fail, 85 pass). The one remaining todo is DRV-31 manual (sandbox repo, Chase's go).

Fixture change: `hostRuleViolations` now flattens a multi-job file into one ordered step list (a single-job text is unchanged; its 28 existing tests still pass), because the PS-R17 push job is a second job and the old checker saw only the first job's steps.

Runs: host suite 3x identical (64 pass, 14 fail, 1 todo), no flake. Boundaries covered: --max-minutes equal to the timeout, absent, timeout 360 and absent. Not covered: --max-minutes zero, negative or not a number (the host text only passes a literal); time zones do not apply.

QA-R1 | P1 | hosts/github-actions.yml | the host entry does not exist, the driver's isolation depends on it (PS-R17) | tests/mvp-driver-host.test.mjs
QA-R2 | P2 | spec section 1, host seam | "a thin script of at most about 60 lines" conflicts with the PS-R17 conditions (actor check, deny rules, prefix, env -i, two jobs, artifact hop); no test pins a line count, spec needs one wording | none
QA-R3 | P1 | DRV-31 dry run | the spec does not say how a fake model is reached on a runner: the CLI has no fake transport and egressGuard allows https port 443 to the stages file's provider host only; a local http fake would be refused, so the dry run needs a decided mechanism (a stages file pointing at a local https fake, or a CLI flag) | none
QA-R4 | P2 | push job design | spec silent on how the commit crosses to the separate push job; tests pin an artifact hop (upload-artifact in the driver job, download-artifact in the push job, push job needs the driver job); a different hop (git bundle in the cache) would need the tests changed | tests/mvp-driver-host.test.mjs
QA-R5 | P2 | DRV-31 canary recon | text tests prove the canary sits in the key's slot but not that the runner's real permissions hide it; only the sandbox run shows that (manual, labeled todo) | tests/mvp-driver-host.test.mjs

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR6, hosts/github-actions.yml (PS-R17 conditions, DRV-54 strict, DRV-31 canary input)
tool: agent-memory | ok | checked past findings on host rules and the actor guard (DRV-30, DRV-PR4b-4 QA-R6)
tool: agent-guard | ok | kill qa-tdd, only-tests --base ab958a0678553bbaeff71b4e91a0313456de27c8
verdict: red
findings: 5
p0: 0
artifact: tests/mvp-driver-host.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
