# SPEC: MVP-o-matic front door (chat)

Status: draft for Chase, Dec 1. Plan: `docs/mvp-o-matic-plan.md`. Pipeline: `plugins/studio/skills/pipeline/SKILL.md` ("MVP-o-matic runs"). First real run: `docs/evals/mvp-first-run/` (8 min, supervised, 9 findings, phone proof pending).

## 1. The bet and the promise
Chase (first user), then anyone with an idea: type a few sentences, tap send, and the pipeline runs in the background. It worked when Chase sends an idea from his phone without opening a terminal, and gets a result card within one supervised run.

**What "boom" means, honestly.** One of three things, never more than the gates show:
- **Built:** an app they can open (web export now), with the receipt and gates beside it.
- **Partial:** built, but a gate failed or a stage stopped; the card says which.
- **No:** "I'd skip this, and here's why", with the cheapest alternative. A good outcome, counted as one.

"Runs on a phone" appears only after phone proof (Gate B) is opened by a person. Today it is always "phone proof pending". No time promise: say "about N min" from the receipt after the fact; the first run took 8.

## 2. Who
- **Chase at 2am:** one thumb, wants zero setup after the first tap.
- **A stranger with an idea (later):** non-technical, will not read a form.
- **A low-vision or low-tech user:** Easy view on.
Persona check: Chase Green (one box, no terminal); stranger Green only if no question blocks; low-vision Green if Easy view is opt-in and honoured. Any Red blocks v1.

## 3. The conversation
1. **One text box.** Prompt: "Tell me the idea in a few sentences."
2. **Restatement card** (instant, no pipeline): "Here's what I heard", with the five contract fields (user, problem, features, not in v1, success) filled in from the text. Buttons: **Looks right**, **Fix it** (edits a field).
3. **Up to 3 optional questions**, one per gap in the idea contract (`tools/mvp-intake.mjs`: User, Problem, Features 3 to 5, Not in v1, Success), ranked by how much a wrong guess costs: success, user, features, problem, not-in-v1. Each is one card with chips for likely answers, a free-text field, and **Skip** (one tap). Asking nothing is valid.
4. **Defaults for every skip** (or unanswered gap) are chosen by the front door, written into the idea file, and shown on the result card under **I assumed**. The send button is never disabled by an unanswered question. A "Run it now" button is on every screen after step 1.
5. **Secrets.** The text is scanned with the intake secret rules before anything is stored. A hit stops the send and says "That looks like a key or password. Remove it and send again." The value is never echoed or saved.
6. **Too big.** Backend, accounts, real data, payments: the intake check says so and the card is a **No** immediately, with a smaller version offered as a one-tap re-submit.

## 4. Mapping to existing tools (no new pipeline logic)
| Front door | Existing tool |
|---|---|
| Idea draft to idea file | `mvp-intake check --idea-file` |
| Send | `mvp-intake queue add --root SANDBOX` |
| Start | `queue next`, then the pipeline stages in `pipeline-run` (ledger) |
| Build | `createApp` from Building Blocks `create-app`, in `ideas/<slug>/` |
| Done-gates | `mvp-gates --app DIR` |
| Result card | `run-receipt --ledger --gates --deps` |
| Close | `queue finish SLUG --outcome complete\|partial\|no` |
New code is only the pure front-door contract (section 9) and the screens. It calls no model and reads, never writes, the ledger.

## 5. Progress states (read, not invented)
| UI state | Read from |
|---|---|
| queued | queue record `queued` |
| specifying | ledger `staff-pm` started |
| building | ledger `tests-pre` or `build` started |
| checking | ledger `verify` started, or gates running |
| done | queue `finished`, outcome `complete` |
| partial | `finished`, outcome `partial`, or a ledger stop |
| no | `finished`, outcome `no`, or intake refusal |
Events are emitted in ledger order and never repeat or go backwards. A stage the lane skips is skipped in the UI. With no ledger, the state is queued; unreadable data shows "I can't see the run" and never a made-up state. Resumed runs say "resumed".

## 6. The result card
Plain words: outcome line; the receipt (time rounded to whole minutes, rounds, tokens shown as "not measured" when 0, EF-MV-3); each gate with pass, fail or pending and a one-line reason; dependencies added, each with its reason; screenshot when one exists; **I assumed** and **v2** lists; button **Open the app**. Phone line: "phone proof pending" until Gate B passes. Never "it works" beyond gates shown.

## 7. Failure and stop reasons (words, not codes)
plan-limit: "Paused, will resume." Stage round limit: "I tried 3 times and stopped at building." Failed gate: "Built, but <gate name> failed." Kill switch: "Runs are switched off." Sandbox busy: "One idea at a time; yours is #N." Crash: abort frees the queue, card says so. Every failure card has one next button.

## 8. Privacy, accounts, accessibility
- Sample data only; no accounts; nothing stored about the person beyond the idea file and run record. No analytics. The transcript is not kept after the idea file is written; skipped and defaulted answers are not stored as the person's words.
- Idea text never goes to logs or the receipt.
- 17 pt+ text, 48 pt targets, a word under every icon, no gesture-only action. The Easy view contract (Building Blocks) is an opt-in switch, off by default for Chase, on by default for any viewer who asks for it.

## 9. Architecture: not decided
**The open question:** how does a GUI start a background Claude run, who hosts it, and where does the GUI read progress?
- **A. GitHub as the queue (recommended).** The GUI sends the idea to one small server function that holds a single scoped token and writes the idea file (and an `mvp-idea` issue, the label already in the plan) to the private sandbox repo. A Claude Code cloud routine, started by trigger or by Chase's resume, takes `queue next`, builds on branch `idea/<slug>`, and commits ledger, gates and receipt JSON beside it. The GUI polls those files. Why: reuses the sandbox, queue and ledger as written; the repo is the audit trail; no database; the token can only write one repo; works with the kill switch.
- **B. Chase's machine runs it.** The GUI talks to a local script. Zero hosting, but only works while the machine is on and not from a phone away from home.
- **C. A hosted job runner with its own database.** Most flexible, but a new vendor, account and auth surface. Not for v1.
**Chase must decide:** (1) A, B or C; (2) who may send: only Chase (recommended for v1, no auth, no abuse, no cost surprise) or the public; (3) whether the unattended trigger is switched on at all, given "supervised first" in the plan (recommend: each run is started by his tap on a Run button until the dry-run gate is met). Open for architect: the host of the function, trigger API and token scope. Nightly runs are out of scope.

## 10. v1 cut line
In: one text box, restatement card, up to 3 optional questions, defaults, progress, result card, No card, one idea at a time, Chase-only.
Not in v1: public sign-up or any login, history of past ideas, editing a running build, push notifications, native-phone proof claims, voice, file or image upload, multiple ideas queued from the UI, nightly runs, payments, sharing links.

## 11. Build split
- **studio-agents (here):** `tools/mvp-front-door.mjs`, pure functions, no I/O: `gapsOf(draft)`, `questionsFor(draft)` (max 3), `applyAnswers(draft, answers)`, `toIdeaFile(draft)`, `progressFrom({queue, ledger, gates})`, `resultCard({ledger, gates, deps, queue})`, plus a fake pipeline that replays a ledger. Tests in `tests/mvp-front-door.test.mjs`.
- **Screens:** the `/chat` block in Building Blocks (own thread, no gluestack, buttons, cards, forms; PR 56) or a new app consuming it. This thread does not edit Building Blocks; it hands that thread the contract and the criteria below.

## 12. Risks
Question fatigue (cap 3, all skippable, a Run-now button); over-claiming (card reads only gates and ledger); host and token scope are undecided (section 9); secrets pasted into chat (scan before store); first-run flakiness (EF-MV-2: gates passed on the third try) makes "boom" slow; the screens thread may diverge from the contract (contract tests are the shared source).

Rollback: the front door is behind a switch (the kill switch file and a Run tap); revert the merge commit and the screens return to the previous build. Claim parity: the README and status line are checked against HANDOFF before any release (CHAT-9 covers the card).

lint-ok: SL-6 v1 has no accounts and one allowed sender; there is no signed-out or other-user case until the public decision (section 9) is made.
lint-ok: SL-7 no README claim or release ships with this spec; CHAT-9 checks the card claims and section 13 limits the status wording.

## 13. Done means
Merged is not live. Record each state: contract merged (here), screens merged (Building Blocks), run end to end once on Chase's phone (HANDOFF line). Until that line exists, README and status may say "contract and fake pipeline", never "chat works". Stale on completion: `docs/mvp-o-matic-plan.md` question 2 (`/chat`), the pipeline SKILL "MVP-o-matic runs" intro, and the HANDOFF status line.

```spec
verdict: needs-decision
bet: Chase sends an idea from his phone in a few sentences and gets a built app, a partial card or a clear no card without touching a terminal; it worked when one supervised idea goes from chat to result card with every state read from the ledger
step: M1.1 | Front-door contract as pure functions (gaps, questions, answers, idea file) | CHAT-1 to CHAT-5 green 3x | 1 session
step: M1.2 | Progress and result card from queue, ledger and gates, plus a fake pipeline | CHAT-6 to CHAT-10 green 3x | 1 session
step: M1.3 | Hand the contract and criteria to the Building Blocks chat thread as an intake issue | issue text contains CHAT-1 to CHAT-12 and the cut line | 0.5 session
step: M1.4 | Chase decides the architecture (A, B or C), who may send, and the trigger | three decisions recorded in the decision log | 0.5 session
step: M1.5 | One supervised end to end run from the screens to a result card | outcome card shown on Chase's phone, recorded in HANDOFF | 1 session
criterion: CHAT-1 | auto | Given the text "a pantry list app for my wife", when questionsFor runs, then it returns at most 3 questions and each has a default answer and a skip option
criterion: CHAT-2 | auto | Given a draft with all five contract fields filled, when questionsFor runs, then it returns 0 questions
criterion: CHAT-3 | auto | Given 3 skipped questions, when toIdeaFile runs, then the file passes mvp-intake check and the card lists 3 "I assumed" lines
criterion: CHAT-4 | auto | Given the text contains the key text "sk-" followed by 24 letters, when the draft is checked, then it is refused with the reason "looks like a key" and the value appears nowhere in the output or stored record
criterion: CHAT-5 | auto | Given an idea that needs accounts and payments, when intake runs, then the result is a "no" card with 1 reason and a smaller version offered, and 0 ideas are queued
criterion: CHAT-6 | auto | Given a fake pipeline replaying the first-run ledger, when progressFrom is called at each step, then the states come in the order queued, specifying, building, checking, done with 0 repeated
criterion: CHAT-7 | auto | Given a ledger with a stop reason "plan-limit", when progressFrom runs, then the state is partial with the words "paused" and resume
criterion: CHAT-8 | auto | Given no ledger and an unreadable ledger, when progressFrom runs, then they return queued and the "can't see the run" state, never a made-up stage
criterion: CHAT-9 | auto | Given gates with phone-proof pending and tokens recorded as 0, when resultCard runs, then it shows "phone proof pending" and "tokens: not measured" and never the phrase "runs on a phone"
criterion: CHAT-10 | auto | Given elapsed times of 7.4 and 0.4 minutes, when resultCard rounds, then the display is whole minutes (7 and 0) and the shown total equals the rounded total of the unrounded sum
criterion: CHAT-11 | manual | Open the screens on a small phone with Easy view on -> text is 17 pt or larger, every control is 48 pt, and each icon has a word under it
criterion: CHAT-13 | auto | Given an empty or whitespace-only idea text, when the draft is checked, then it is refused with the words "Tell me a few sentences" and 0 ideas are queued
criterion: CHAT-14 | manual | Open the first screen at 360px by 640px -> the text box, send button and Run-now button fit in at most 1 screen with no scrolling
criterion: CHAT-12 | manual | Send an idea and tap Skip on all questions -> the run starts with 0 further prompts and the card lists 3 "I assumed" lines
cut: Public sign-up and accounts | adds auth, abuse and cost; Chase-only proves the bet
cut: Idea history and editing a running build | not needed for one idea to work end to end
cut: Nightly runs | Chase said not now
cut: Voice, uploads and push notifications | not on the critical path
risk: Host and token scope for a GUI-started run are undecided | M1.4
risk: Over-claiming boom or phone proof on the card | CHAT-9
risk: A secret pasted into chat is stored or echoed | CHAT-4
risk: Question fatigue makes the front door feel like a form | CHAT-12
risk: Screens drift from the contract in the other thread | M1.3
decision: Architecture for starting and reading a background run | A, GitHub queue with a scoped server function and a Claude Code cloud routine; progress read from committed ledger files
decision: Who may send ideas in v1 | Chase only
decision: Is the unattended trigger on in v1 | No, each run starts from his Run tap until the supervised gate is met
handoff: qa-tdd | failing tests for CHAT-1 to CHAT-10 in tests/mvp-front-door.test.mjs with a fake pipeline | red for the right reason
handoff: engineer | build tools/mvp-front-door.mjs as pure functions | CHAT-1 to CHAT-10 green 3x
handoff: architect | choose host, trigger API and token scope for option A | written answer for the three decisions
handoff: ux-reviewer | review screens for words, Easy view and the 3-question cap | no P0 or P1 on CHAT-11 and CHAT-12
handoff: privacy-security | review the secret scan, the stored record and the token scope | no P0 or P1
```

## Addendum: Runner interface (Dec 1)
The chat talks to whatever starts and watches a run through three calls, nothing else: `submit(ideaText)` returns `{id}`, `status(id)` returns one of seven states (`queued specifying building checking done partial no`, or `unreadable`), and `result(id)` returns the result card or null until the run ends. Today the runner is the GitHub queue (`githubQueueRunner`, an injected `io` that writes one file, `ideas/<id>/README.md`, and reads `INTAKE.json`, `ledger.json`, `gates.json` and `receipt.json` beside it). Later a hosted runner can replace it by implementing the same three calls. The chat code does not change: `runConversation` in `tools/mvp-front-door.mjs` is the one function every runner goes through, and `tests/mvp-front-door.test.mjs` (FD-32) runs it on a fake, the GitHub queue and a hosted stub to prove the swap. `guardedSubmit` is where "Chase only" is enforced (exact match on an allowed-senders list; empty list refuses everyone); what identifies the sender is still the architect's call (M1.4).

io contract (Dec 1, QA-R1): `writeFile(path, text)`, `readFile(path)` (text or null), `exists(path)`, and optionally `createFile(path, text)`, which creates the file only if it is absent. Only a literal `false` means it already exists (like the `wx` flag); `true` and `undefined` both mean it was created, so a createFile that reports nothing never causes retries or duplicate files. `submit` calls are serialized inside one runner, so two same-title sends in one process get different ids (`-2`, `-3`). A runner shared by several processes must give `io` a `createFile`; without it, two processes can still race on the same id.

Secret guard note (PS-R7): the secret check is pattern-based (`key=value`, `Bearer ...`, known token shapes, URLs with a password). It scans each line and a whitespace-collapsed copy, so a secret split across lines is caught. It does not catch prose such as "my password is hunter2hunter2". The chat copy must keep telling people not to paste keys or passwords; do not describe the check as complete. Text that goes on a result card (gate detail, outcome reason, dependency reasons) gets the same check and is replaced with a generic line if it matches.

