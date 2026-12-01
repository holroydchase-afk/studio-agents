# MVP-o-matic: revised plan (Dec 1)

Plan only. No pipeline code changes in this PR. It supersedes the "MVP-o-matic: the overnight shape" section of `docs/pipeline-plan.md` where the two differ (repo rule, preview, build order); everything else there stands (stages, stop rules, merge classes, no dollar caps, no engineer agent, stakeholder checkpoints).

Chase's goal: drop an idea at 2am, go back to sleep, wake up to an MVP. His rule for setup: **maximum automation after setup**. One tap up front is fine; after it, nothing may block the run.

## 1. The seven inputs, critiqued

| # | Input | Verdict | Why |
|---|---|---|---|
| 1 | Fixed component kit (gluestack v5 + a rules file) | **Provisional (Chase, Dec 1: "come back to gluestack"): gluestack v5 is the intended component base, to be revisited with Chase before anything is built on it. Still measured by the A/B.** | Layering: gluestack v5 (Uniwind) components, themed from Building Blocks tokens (tokens and themes stay the single source), with Building Blocks' Easy view contract (17 pt text, 48 pt targets, labels) as an opt-in layer for Hearth-style products. The spike runs in Expo Go (Chase verified on his phone; branch `claude/project-thread-mw11d4`, `spikes/gluestack-v5` in building-blocks). Known spike gaps to close in the kit: three dependencies installed by hand, a generated Modal type error, default sizes 32 to 40 pt and 14 pt text (below the Easy view rules). The rules file and `check-kit` are what constrain the agent, so they are written for gluestack (`docs/mvp-kit-rules.md`). The A/B can still compare with and without the kit; the result decides whether the kit stays the default, not whether it is the base. |
| 2 | Start every run from Building Blocks `create-app` | **Keep, and make it step 1. It exists.** | **Correction Dec 1:** my first read of the repo was of a side branch, and I wrongly wrote that `create-app` was unbuilt. It is on `main` (v0.1.0, tag cut Nov 30): `create-app/bin/create-app.mjs` and a template, with a pure `createApp(opts)` function, a smoke workflow, and a recorded check that a generated app installs from its lockfile, passes typecheck, lint and tests and renders in headless Chrome. Not done there: the phone boot proof for the generated app (CA-17), the `--supabase` option, the `/chat` layer (issue 42), and an MVP-o-matic hook (the spec says to call `createApp` as a library). What this plan still needs from it is section 7. |
| 3 | Expo Go phone proof as a done-gate | **Split it into two gates.** | A phone proof can't be fully unattended: someone has to open the app. So Gate A is automated and decides "done" overnight (typecheck, tests green 3x, web export loads in headless Chromium with no red error screen, `check-expo-go.sh` passes so the SDK matches the App Store's Expo Go). Gate B is the phone: the run publishes to an EAS Update preview channel (Hearth's route is assumed, not read: only its `check-expo-go.sh` is known, from Hearth's CLAUDE.md) and puts the link on the card as "phone proof pending, tap to open". Gate B never blocks the run. The card says "runs on a phone" only after Chase opens it. |
| 4 | The `/chat` block | **Unclear, held for Chase.** | I haven't seen a spec. If it is a reusable chat screen, it is one more kit component with a story, not a pipeline stage. Not sized below until Chase says what it is. |
| 5 | Blind-graded scored runs, A/B (old way vs MVP-o-matic) as baseline | **Move first.** | Without a baseline we can't tell which input helped, and every later item becomes a guess. Build the harness and run the old-way arm before adding features. |
| 6 | Run receipts (time, tokens, gates) | **Keep, cheapest, do early.** | A receipt per run is the data the A/B and the cost story need. It extends the ledger (`pipeline-run status --json`) and the stamp-run step. |
| 7 | Zero-tap repo provisioning | **Keep: sandbox repo as the default, pool as the fallback, name card optional.** | See section 3. |

**Hidden decision in inputs 1 to 3 (added in review).** `docs/pipeline-plan.md` decision 6 limits v1 to **static, on-device web MVPs previewed as a private Artifact**. Gluestack, Expo Go and EAS move v1 to **native React Native apps**, which is a bigger scope (SDK pinning, phone proof, an Expo token) and not a detail of the kit. **Resolved Dec 1:** Chase listed the component kit and the Expo Go phone proof, then said "Build all of this", so v1 is native Expo apps and this plan supersedes decision 6 on stack. The web export stays as the fallback preview and the Gate A load check. Whether the kit helps is still measured, not assumed (step 11).

## 2. What's missing

1. **Idea intake contract.** What counts as one idea (a sentence plus a persona), what is too big (needs a backend, accounts, real data, payments: out of v1 scope), and what the run does with it (cut or stop at the seed, never guess). Without it, night one gets a vague idea and burns the budget.
2. **A written definition of "MVP done."** One list of gates, same every run: Gate A above, privacy gate clean, README from the claims register, 3 to 5 features, "I assumed" and "v2" lists present, preview link loads. A run that fails a gate is a partial result, not a broken link.
3. **Least-privilege for unattended access.** An overnight run holds a GitHub write path to one repo and possibly an Expo token. Scope both: the run can write only to the sandbox repo, cannot touch any product repo, Hearth is never reachable, and no token is printed, logged or committed (privacy-security gate checks the diff and the log). Name the Expo token's blast radius in the morning card.
4. **Pinned, reproducible builds.** create-app emits a lockfile and exact versions; the run may add dependencies only with a one-line reason (architect rule), and the card lists them. Check licences of anything added (Hearth's messenger is AGPL; a stray AGPL dependency in a private MVP becomes a problem on graduation).
5. **Resume across a plan-limit stop.** Already in the ledger; the plan needs one more rule: a resumed run restarts at the stopped stage with the same receipt, and the card says it was resumed.
6. **A "no" path.** If staff-pm's cut says the idea fails the buy-vs-build or the risk check, the card is a short "I'd skip this, and here's why" with the cheapest alternative. That is a good outcome, and the eval should count it.
7. **Idea queue.** One run per night, so ideas dropped at 2am pile up. A `mvp-idea` label gives an ordered queue; the run takes the oldest, the card lists what is still waiting.
8. **Graduation.** A sandbox folder becomes its own repo with history intact. A script (git subtree split into a new private repo, README and CI carried over) so promotion is one command, run by Chase's go, not the pipeline.
9. **Learning loop.** Each receipt plus the blind grade feeds `docs/eval-findings.md`-style findings, so a failed gate becomes a test or a kit rule, not just a note. (Now step 12.)
10. **Kill switch and the supervised-first rule apply to eval runs too.** Every pipeline-arm run in the A/B is a daytime, watched run until the dry run (step 9) passes; the eval must not be a back door to unattended runs.

## 3. Repo provisioning (zero tap by default)

**Default: one private sandbox repo, a folder per idea.** It exists before the first idea, is already added to the project, and gets a standing OK once. A run builds in `ideas/<literal-name>/`, with its own CI job scoped to that folder and its own EAS project. Promotion is `graduate <name>` (item 8 above).

**Fallback: a small pool of pre-made empty private repos**, renamed when used. Cleaner per idea (separate CI, secrets and history from day one) but needs topping up and a rename step that may need a tap. Use it only for ideas Chase already knows he will keep.

**Optional front door:** an immediate reply "Great idea, let's create a repo. How about we name it X?" with a one-tap name card. It is a convenience, never a gate. If no tap arrives, the run uses the sandbox folder with the literal name Staff PM picks.

Risks to plan for: one repo's CI and secrets are shared (mitigate: per-folder CI, no secrets in the sandbox except the scoped Expo token); repo growth (mitigate: graduate or archive after 14 days); a bad run could break the sandbox's default branch (mitigate: each run works on its own branch `idea/<name>`, merged to the sandbox's main only by the thread on green, class A).

## 4. Revised order, with sizes

Sizes are sessions of agent work, one PR each unless noted. S is under one session, M is one to three, L is more.

| # | Step | Size | Why here | Needs |
|---|---|---|---|---|
| 0 | Read `building-blocks` `create-app`, confirm the contract, and write the stack answer (Expo vs static) into question 1 | S, **done Dec 1** | Found: `create-app` exists on `main`; the kit decision is gluestack (Chase). | none |
| 1 | Run receipts: fields (stage times, tokens by stage, gates passed, rounds, dependencies added, resumed yes/no), written from the ledger (`pipeline-run done --tokens` already records tokens) | S | Cheapest data; unblocks the eval | none |
| 2 | Idea intake contract plus the `mvp-idea` queue (what is too big, the "no" path) | S | The eval ideas must pass it, so it comes before the harness | none |
| 3 | Eval harness, old-way arm first: 6 ideas (2 dev, 4 held-out is the minimum that lets us tune and still score once), plain Claude, 2 runs per idea, blind Opus grader, rubric fixed before scoring | M | Baseline before any feature | 6 ideas from Chase's list |
| 4 | Sandbox repo convention, branch-per-idea, per-folder CI, `graduate` script, and least-privilege (write only to the sandbox, no product repo, no token in logs) | M | Zero-tap provisioning and the safe access it needs | Sandbox repo created once |
| 5 | Call `createApp` as a library from the run; add the gluestack kit layer and the `build` block (`check-build`) | M | The pinned start; `create-app` is built, so this is wiring, not building | step 0 |
| 6 | Done-gates: Gate A automated (headless web load, typecheck, tests 3x, SDK check); privacy gate with token and licence checks; the resume rule (restart at the stopped stage, same receipt) | M | Defines "done" overnight | step 5 |
| 7 | Staff PM MVP-cut mode (one persona, one job, 3 to 5 features, v2 list, the "no" path) and the stakeholder cut checkpoint | M | Scope control | none |
| 8 | Preview and morning card: private Artifact from the web export, EAS preview link (Gate B), receipt, screenshots, assumed and v2 lists | L | The only output Chase sees; touches Artifact, EAS and the token | EAS token present (question 4) |
| 9 | **Supervised daytime dry run** on a throwaway idea, Chase watching | M | The first real run, before any more pipeline runs | steps 1 to 8 |
| 10 | **On hold until revisited with Chase.** Kit v0: the gluestack layer themed from Building Blocks tokens with the opt-in Easy view layer, `docs/mvp-kit-rules.md` as the shipped rules file, `check-kit` lint, example screens | M to L | The base is settled, so this is built, then measured by the A/B | spike result, step 5 |
| 11 | Full A/B (old way vs MVP-o-matic vs MVP-o-matic plus kit), daytime and watched | L | Proof | steps 3, 9, 10 |
| 12 | Learning loop: receipts plus grades become findings, tests or kit rules | S | Closes the loop | step 11 |
| 13 | Nightly door opens, one run a night, only on Chase's resume | S | Last | step 11 and Chase's go |

Changes from the draft: the dry run now precedes any pipeline-arm run (the draft ran the kit A/B in step 8 before the dry run in step 10); intake moves ahead of the harness; least-privilege and the resume rule get a step; the learning loop gets a step; the preview step is L, not M.

Reordered from the Dec 1 inputs: the eval and receipts move to the front; the kit moves after the baseline, because a kit tested before a baseline exists can't be told apart from a better build.

## 5. How we'll know it works

Three arms on the same ideas (2 runs per idea per arm, since one run per cell can't separate B from C), blind Opus grader, order shuffled, agent blocks and receipts stripped before grading:
- **A:** the old way (plain Claude, one long session).
- **B:** MVP-o-matic with create-app and the gates.
- **C:** B plus the kit.

Question per pair: "would Chase open this in the morning and keep going, or start over?" Plus counts from the receipt: Gate A passed, Gate B opened, privacy gate clean, tokens, time, rounds, dependencies added. Chase spot-checks 3 pairs as the answer key. Time and token budget for arm A is matched to B (rounds and stage tokens, not dollars; the old "same $ cap" in `docs/pipeline-plan.md` is stale). A "no" card from the pipeline is counted separately, not graded against a built app. Report wins out of N and say if the pipeline loses. No lift claim without it (AGENT BAR).

## 6. Questions for Chase (hold until morning)

1. **Stack (decided Dec 1 by "Build all of this"):** v1 is native Expo apps. Say so if you meant static web first; the web export keeps that path alive.
2. What is the `/chat` block?
3. `create-app --kit gluestack` and `check-kit` belong in Building Blocks. I have read-only access, so either I build them in a studio-agents layer first, or Building Blocks' thread builds them from section 7. Recommend the thread, with an intake issue.
4. Create the one private sandbox repo and give the one-time standing OK for it (recommended), or prefer the pre-made pool.
5. Is an Expo token available to the unattended run for the EAS preview, or should Gate B stay a manual "publish from Hearth's route" step for now?
6. Which 6 ideas from your side-ideas list should the eval use (2 dev, 4 held-out)?

Read Dec 1: `building-blocks` main (README, HANDOFF, native-layer and create-app specs, the create-app template) and the gluestack spike's README. Still unread: the `/chat` block and Hearth's EAS route; claims about them stay marked unverified. Nothing here changes tonight's code, and the first MVP run stays a supervised daytime dry run until Chase says resume.

## 7. What MVP-o-matic still needs from `create-app` and the kit

The gluestack parts are provisional and nothing is built on them tonight (Chase, Dec 1). `/chat` is Building Blocks' own block with no gluestack and is unaffected.

`create-app` is built (see row 2). What it lacks for an unattended run, as a contract to hand to Building Blocks or build in a studio-agents layer:
- **Library entry.** `createApp(opts)` is pure and already importable; the run calls it, not the bin. Pin the library to the tag (`v0.1.0` or a full commit), never `main`.
- **`--kit gluestack`.** Emits the gluestack v5 (Uniwind) components, a Uniwind config themed from Building Blocks tokens, the three dependencies the spike needed by hand, a fixed Modal, and the Easy view layer as an opt-in switch (17 pt text, 48 pt targets, labels) so default sizes don't break Hearth-style products.
- **The rules file** (`docs/mvp-kit-rules.md`) copied in as the agent's constraint, plus `check-kit`, which fails on an off-list component, a raw hex colour or off-token spacing, or a control without a label.
- **Gate A scripts.** A web export script and a headless load check; the generated CI already runs `expo-doctor`.
- **Gate B script.** An EAS preview script that only runs when an Expo token is present.
- **Open on its side:** CA-17 phone proof of the generated app (separate from the spike Chase verified).
