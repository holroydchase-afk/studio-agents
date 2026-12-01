# MVP-o-matic: revised plan (Dec 1)

Plan only. No pipeline code changes in this PR. It supersedes the "MVP-o-matic: the overnight shape" section of `docs/pipeline-plan.md` where the two differ (repo rule, preview, build order); everything else there stands (stages, stop rules, merge classes, no dollar caps, no engineer agent, stakeholder checkpoints).

Chase's goal: drop an idea at 2am, go back to sleep, wake up to an MVP. His rule for setup: **maximum automation after setup**. One tap up front is fine; after it, nothing may block the run.

## 1. The seven inputs, critiqued

| # | Input | Verdict | Why |
|---|---|---|---|
| 1 | Fixed component kit (gluestack v5 + a rules file) | **Keep, but as a swappable kit and behind an A/B.** | The claim "constrained components give better outputs" is a hypothesis nobody here has measured. The spike thread (relayed to me, not read here) says gluestack v5 is alpha and nothing has run on a screen yet. The rules file and a lint that enforces it are the real lever, not the library. Build the kit as an interface (list of allowed components, tokens, example screens, `check-kit`) so gluestack, Uniwind or NativeWind can be swapped. Don't convert existing products. **Read Dec 1:** the kit already exists. `building-blocks` (`@holroyd/building-blocks`) is the studio's React Native tokens, ten themes and 13 accessible components with Storybook, seeded from Hearth, and its own spec names it as what `create-app` imports. So the kit is Building Blocks plus a rules file; gluestack stays only as the spike arm to compare against. |
| 2 | Start every run from Building Blocks `create-app` | **Keep, and make it step 1.** | Everything else (kit, gates, receipts) hangs off the scaffold, and a pinned scaffold should cut version drift, which Hearth's LESSONS (Hearth's own doc, not read here) treats as a known failure; we have no overnight run logs yet to say it is the biggest cause. I couldn't read the `building-blocks` repo tonight (it isn't in this project's scope), so the exact contract is unverified. First task: read it and fit this plan to it. **Read Dec 1:** `create-app` does not exist yet. Building Blocks' HANDOFF lists it after `/app-kit` and `/chat` (its spec calls it the "MVP-o-matic hook"). So it is a build item here, and the contract below is what MVP-o-matic needs from it. |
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
| 0 | Read `building-blocks` `create-app`, confirm the contract, and write the stack answer (Expo vs static) into question 1; get the repo added to scope | S, done Dec 1 | Everything below assumes it; sizes of 5, 8, 9 are guesses until read | Chase adds the repo |
| 1 | Run receipts: fields (stage times, tokens by stage, gates passed, rounds, dependencies added, resumed yes/no), written from the ledger (`pipeline-run done --tokens` already records tokens) | S | Cheapest data; unblocks the eval | none |
| 2 | Idea intake contract plus the `mvp-idea` queue (what is too big, the "no" path) | S | The eval ideas must pass it, so it comes before the harness | none |
| 3 | Eval harness, old-way arm first: 6 ideas (2 dev, 4 held-out is the minimum that lets us tune and still score once), plain Claude, 2 runs per idea, blind Opus grader, rubric fixed before scoring | M | Baseline before any feature | 6 ideas from Chase's list |
| 4 | Sandbox repo convention, branch-per-idea, per-folder CI, `graduate` script, and least-privilege (write only to the sandbox, no product repo, no token in logs) | M | Zero-tap provisioning and the safe access it needs | Sandbox repo created once |
| 5 | create-app as the scaffold; `check-build` and qa-tdd's `build` block | M (re-size after step 0) | The pinned start | step 0, question 1 |
| 6 | Done-gates: Gate A automated (headless web load, typecheck, tests 3x, SDK check); privacy gate with token and licence checks; the resume rule (restart at the stopped stage, same receipt) | M | Defines "done" overnight | step 5 |
| 7 | Staff PM MVP-cut mode (one persona, one job, 3 to 5 features, v2 list, the "no" path) and the stakeholder cut checkpoint | M | Scope control | none |
| 8 | Preview and morning card: private Artifact from the web export, EAS preview link (Gate B), receipt, screenshots, assumed and v2 lists | L | The only output Chase sees; touches Artifact, EAS and the token | EAS token present (question 4) |
| 9 | **Supervised daytime dry run** on a throwaway idea, Chase watching | M | The first real run, before any more pipeline runs | steps 1 to 8 |
| 10 | Kit v0: rules file, `check-kit` lint, example screens | M | Built only now, after baseline and a working pipeline | spike result |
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
3. Building Blocks is readable read-only now. To build `create-app` I need push access to it (or its thread builds it from the contract in section 7). Which?
4. Create the one private sandbox repo and give the one-time standing OK for it (recommended), or prefer the pre-made pool.
5. Is an Expo token available to the unattended run for the EAS preview, or should Gate B stay a manual "publish from Hearth's route" step for now?
6. Which 6 ideas from your side-ideas list should the eval use (2 dev, 4 held-out)?

Read Dec 1: `building-blocks` README, HANDOFF and native-layer spec (not its code). Still unread: the `/chat` block and Hearth's EAS route; claims about them stay marked unverified. Nothing here changes tonight's code, and the first MVP run stays a supervised daytime dry run until Chase says resume.

## 7. What `create-app` must do for MVP-o-matic (the contract to build or hand to Building Blocks)

Building Blocks' spec leaves `create-app` unbuilt, so this is the contract this plan needs. One command, no prompts: `create-app <literal-name> --out DIR`.
- Emits a strict-TypeScript Expo app (SDK matching the App Store's Expo Go, checked by the `check-expo-go` rule) with `@holroyd/building-blocks/native` already wired (ThemeProvider, Screen, Button), a lockfile, exact versions, `typecheck`, `lint`, `test` scripts, a first test, a README stub and a `HANDOFF.md`.
- Ships the rules file the agent must follow (only Building Blocks components, tokens not raw colours, 48 pt targets, labels on every control) and `check-kit`, which fails on an off-list import or a raw hex colour.
- Includes a web export script so Gate A can load the app headless, and an EAS preview script that only runs when an Expo token is present.
- Idempotent and offline-safe after the first install; never fetches at runtime.
