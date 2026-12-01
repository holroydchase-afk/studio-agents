# qa-tdd run: MVP-o-matic front door red tests (FD-1..40)

Start commit 55840434c4fcaedc09b61350247f3bd6cbccb628 (origin/main), local branch `local/front-door` in /tmp/wt-fd, not pushed. Wrote `tests/mvp-front-door.test.mjs` (40 node:test cases) for the not-yet-built `tools/mvp-front-door.mjs` (SPEC-MVP-CHAT CHAT-1..10, 12, 13 plus Chase's calls: GitHub queue, Chase only, tap to run, swappable runner). The module is not built, as asked, and the test is not wired into `tests/check.sh` (red is expected). Line to add when it lands:
`check "FD-1..40 mvp-front-door: restate, questions, answers, runner swap, result card, demo CLI" node --test "$root/tests/mvp-front-door.test.mjs"`

Red: `node tools/qa-run3.mjs --runs 1 --name mvp-front-door -- node --test tests/mvp-front-door.test.mjs` gave 0 passed, 40 failed. 38 fail with "tools/mvp-front-door.mjs is not built (ERR_MODULE_NOT_FOUND)", FD-40 on the missing file, and FD-5 also on a real gap: `tools/mvp-intake.mjs` does not export `SECRET_LINE`, so "reuse the intake patterns by import" is impossible today (QA-R1). Right reason. The green path is unverified: a test bug is possible and the engineer should report any assertion that looks wrong.

Intake check exists as a real oracle: FD-15 runs `node tools/mvp-intake.mjs check` on the rendered idea file (all skipped, answered, unicode, hostile, heading and label injection). FD-29 feeds the real `run-receipt --json` output into resultCard. The mvp-gates JSON is hand-made in the documented `{runs, gates:[{name,status,detail}]}` shape (running gates needs a built app).

tool: agent-memory | ok | searched front door chat runner and mvp front door runner swap; only the known miss qa-tdd-miss-runner-list-form and mvp-eval QA-R1/R2 came back, nothing on this contract
tool: agent-guard | ok | kill qa-tdd

## Pinned contract (the brief left shapes open; change the tests if Chase decides differently)
- `restate` returns `{ok:true,title,user,problem,features,notIn,success,gaps,tooBig}` or `{ok:false,kind:"empty"|"secret"|"too-long",reason}`. Gap names success, user, features, problem, notIn; a field is null exactly when it is a gap; features is a gap below 3. Empty reason says "Tell me a few sentences"; secret reason says it looks like a key or password and to remove it and send again; value never in the result. Text over 20480 bytes is refused (20480 passes).
- `questions`: max 3, ranked success, user, features, problem, notIn; each `{id,text<=140,skippable:true,default}`; unknown or repeated gaps ignored.
- `applyAnswers(restated, [{id,value}|{id,skipped:true}])` returns `{ok,idea,assumed[]}`; ids not among the asked questions are ignored; last duplicate wins; one "I assumed ..." line per defaulted gap (including the 4th and 5th gap that were never asked); user cut to one sentence, features split on commas or lines, capped at 5, padded to 3 (listed as assumed), fields at most 200 characters, no newlines (heading and label injection).
- Runner: `{submit,status,result}`, seven states, sync or async. `fakeRunner({script,card})` rejects made-up, backwards or post-end scripts. `githubQueueRunner({io})` io = `writeFile/readFile/exists`; one write only (`ideas/<id>/README.md`); reads INTAKE.json, ledger.json, receipt.json, gates.json; unreadable data gives progress `{ok:false,state:null,label:"I can't see the run"}`; unknown state gives "something went wrong" and never shows the state text.
- `resultCard` gives outcome built|partial (complete maps to built; any failed gate is partial with "Built, but <gate> failed"), whole-minute time, "tokens: not measured" at 0, "runs on a phone" only on phone-proof pass; a receipt it cannot read throws "can't read". `noCard({reason})` has headline with "skip", reason, smallerVersion.
- `guardedSubmit({runner,allowedSenders})`: exact match only, empty or missing list refuses everyone, sender never echoed, nothing stored on refusal.
- `runConversation` is one exported function used for all runners; too-big ideas never reach the runner.
- Demo CLI: `demo --seed S` (1 to 40 plain characters) exit 0, deterministic; any other usage exit 2, one line, no stack.

## Covered
Boundaries: gaps 0, 1, 3, 4, 5 and the 2-gap case; text 0, whitespace, non-string, 20480 vs 20481 bytes, one 20481-char word, unicode, CJK, escape codes and RTL override, newline label injection; answers skipped, empty, null, missing, unknown ids, `__proto__`, duplicate, secret, 40 KB, one feature, 7 features; scripts with repeats, skips, backwards, post-terminal, empty; elapsed 0.4, 7.4, 7.5, null; tokens 0 and 1234; unknown gate status; ledger and record unreadable in 7 ways; both directions of the sender rule (Chase allowed, 9 others and 5 bad configs refused). Secrets built by concatenation.

Not covered: the real GitHub write path and token scope (undecided, architect), the Pages or screens (CHAT-11, 14 are manual and belong to the screens thread), resumed-run wording, "one idea at a time, yours is #N" (needs the real queue), the kill-switch card words, time zones (all times are minutes, none are dates), a hosted runner other than a stub, concurrent submits through one io (race on the free-slug check), slow or no network (the module has none by design).

QA-R1 | P1 | tools/mvp-intake.mjs | exports only `main`, so the front door cannot reuse the secret patterns by import; the brief and CHAT-4 both want one source, and a pasted copy would drift and leak a key class the intake refuses | tests/mvp-front-door.test.mjs FD-5
QA-R2 | P1 | SPEC-MVP-CHAT section 3 and the intake slug rule | an idea whose title has no ASCII letters or digits (Japanese, emoji only) gets no usable slug from `mvp-intake queue add` (exit 2), so a non-English user's idea would die at the queue with no card; tests pin that the runner falls back to a safe id | tests/mvp-front-door.test.mjs FD-20
QA-R3 | P2 | SPEC-MVP-CHAT section 3 | the spec is silent on maximum text length and on non-text input; tests pin 20480 bytes (the intake file limit) and "Tell me a few sentences" for non-strings | tests/mvp-front-door.test.mjs FD-3, FD-6
QA-R4 | P1 | SPEC-MVP-CHAT section 3 step 6 | "too big" is keyword guesswork (accounts, payments): saying "no accounts, no payments" or listing them under Not in v1 must not produce a No card, or the person's own scope-cutting is refused; the spec gives no rule | tests/mvp-front-door.test.mjs FD-8
QA-R5 | P2 | SPEC-MVP-CHAT section 5 | "unreadable shows I can't see the run" is not one of the seven states, and the spec does not say which state it is; tests pin `{ok:false,state:null}` from progress | tests/mvp-front-door.test.mjs FD-22
QA-R6 | P2 | SPEC-MVP-CHAT section 5 | an aborted queue record has no state in the table; tests pin partial (spec section 7 "abort frees the queue, card says so") | tests/mvp-front-door.test.mjs FD-21
QA-R7 | P2 | SPEC-MVP-CHAT section 9 | the allowedSenders config is a flag the caller supplies; the spec does not say what identifies Chase (a name string is spoofable); tests pin exact match only and fail closed, and the real check must be the server function's token | none (architect decision M1.4)
QA-R8 | P2 | SPEC-MVP-CHAT section 13 | CHAT-11 and CHAT-14 are manual and live in another thread; nothing here proves 17 pt, 48 pt or 360x640 | none (manual, screens thread)

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for tools/mvp-front-door.mjs (FD-1..40), module not built
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched front door chat runner and mvp front door runner swap
tool: log-agent-run | ok | hook mode
tool: agent-guard | ok | only-tests
verdict: red
findings: 8
p0: 0
artifact: tests/mvp-front-door.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
