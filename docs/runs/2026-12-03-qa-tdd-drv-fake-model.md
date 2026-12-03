# qa-tdd run, 2026-12-03: decision 30, `--fake-model-if-present FILE` (pre-build, red)

Findings:
QA-R1 | P1 | tools/mvp-driver.mjs fake path, spec 13.6 decision 30 | the spec does not say whether a fake-model dry run must still require --confine-prefix-file; the dry run exists to test the isolation, so skipping the fail-closed prefix on the fake path would make DRV-31 less meaningful; tests do not pin it either way | none (open question for privacy-security)
QA-R2 | P2 | docs/product/SPEC-MVP-DRIVER.md | DRV-67..73 are not in the spec criteria list yet and the FILE format, the refusal exit code and the receipt field are pinned only in the test header | tests/mvp-driver-fakemodel.test.mjs
QA-R3 | P2 | tests/mvp-driver-fakemodel.test.mjs | "key never read" is proven by behavior (works with the key unset, key in no output or file), not by an env access trap: the held-set scan legitimately enumerates env values, so a trap would be red for the wrong reason | none
QA-R4 | P2 | hosts/github-actions.yml | the writer step's file is checked as text only; that the code user (uid 65534) cannot rewrite or replace $RUNNER_TEMP/fake.json is not tested, a real runner is needed (DRV-31 manual) | none

Boundaries covered: FILE absent, missing folder, dangling symlink, symlink, FIFO, folder, device, empty, not JSON, wrong shapes, 8 MiB exactly (accepted) and 8 MiB + 1 (refused), inside the sandbox by path, by symlinked folder and by hard link. Not covered: a FILE on a different time zone is n/a; a hard link from outside to a file outside the sandbox is accepted (not a risk); the real transport with a prefix (needs sudo and a key).

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for decision 30, --fake-model-if-present FILE (DRV-67..73)
tool: agent-memory | ok | checked for past findings on the fake model dry run (QA-R3 of DRV-PR6 is this one)
tool: agent-guard | ok | kill qa-tdd, no off file
tool: Bash | ok | ran the new fakemodel suite and the host suite 3x each with qa-run3 (red as pinned), driver commit, low and rereview suites 3x (green)
verdict: red
findings: 4
p0: 0
artifact: tests/mvp-driver-fakemodel.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
