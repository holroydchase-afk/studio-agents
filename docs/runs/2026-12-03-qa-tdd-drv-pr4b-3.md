# qa-tdd run: DRV-PR4b-3 scan v2, held set, minimal build env (DRV-45 to DRV-50, DRV-55, DRV-56)

Pinned API: header of tests/mvp-driver-scan.test.mjs. No new export: everything is runDriver behaviour (stop reasons secret-in-output, escape-detected and the new scan-too-large, commit [], README restore, scan order, held set, minimal entry env).
Red on main 6e6be0d, one run of 53 tests (about 75 s): 45 fail, 8 pass; plus DRV-36 in tests/mvp-driver-settings.test.mjs now red on purpose (see QA-R1). Every red was read: the failing assertion is the missing behaviour (not stopped, key in commit, entry reached, extra env names), none is a setup error.
Already green on purpose (guards, not gaps): the control test of the special value, raw key at a chunk boundary (v1 reads the whole first 4 MB at once), raw and whitespace-stripped forms (v1), near-misses (no false positive), the benign-names test (v1 holds only model keys), the real native stub needs-expo-token.
Reproduced PS-R2 cases with real files from a real generated test on the real defaultExec: 1 README with key (DRV-45), 2 key after 4 MB (DRV-46), 3 base64 and the other forms (DRV-47), 4 split across files and dist (DRV-47, DRV-50), 5 names (DRV-48), 6 late write after the receipt by a detached process (DRV-49), node_modules not scanned and not listed (DRV-50).

QA-R1 | P1 | tests/mvp-driver-settings.test.mjs DRV-36 | it asserted the old contract (an added build entry reads its host secret from env); spec 13.3 PS-R8 says build entries get a minimal env, so the assertion was changed in this commit to "undefined" with a comment. A real desktop entry that needs a signing secret now has no way to get it: product decision (an allow-list per entry?) not made | tests/mvp-driver-settings.test.mjs
QA-R2 | P2 | SPEC 13.3 | silent on the stop reason and commit list when a gzip expands past 64 MiB and when scan-too-large fires; pinned as scan-too-large with commit [] (fail closed) | tests/mvp-driver-scan.test.mjs
QA-R3 | P2 | SPEC 13.3 | "URL-encoded" is identical to the raw key for any key made of letters, digits and - _ . ~ (encodeURIComponent changes nothing); the test uses a second held value with / + = & @ ? so the form is not vacuous. For a plain key the engineer needs no extra variant, but should still percent-encode every byte if the held value is later found in that form | tests/mvp-driver-scan.test.mjs
QA-R4 | P1 | tools/mvp-driver.mjs unconfined | a detached same-uid process (own session) is not killed by the group kill; only the last scan before the commit list can catch its late write (DRV-49 asserts no committed file holds the key). A write after that scan is not covered: the confine prefix (PID namespace) is the control, as spec 13.1 says | tests/mvp-driver-scan.test.mjs
QA-R5 | P2 | tests/mvp-driver-scan.test.mjs | runtime about 75 s (50 full driver runs at about 1.2 s); sparse files keep the big-file cases cheap. Not covered: a 256 MiB tree at exactly the cap, a key split with unrelated bytes between (declared residual), a name of 8 or more characters under a secret-looking name with a value under 8 characters (spec ambiguous), confined runs, macOS.
Not covered: time-zone or date inputs (none here); number boundaries covered: 32 MiB and 32 MiB + 1, 7 and 8 character values, 0 and 1 byte at the chunk boundary.

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR4b-3, DRV-45 to DRV-50, DRV-55, DRV-56
tool: agent-memory | ok | checked scan secret blind spot, only older eval findings
tool: agent-guard | ok | kill qa-tdd, only-tests --base 6e6be0d
verdict: red
findings: 5
p0: 0
artifact: tests/mvp-driver-scan.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
