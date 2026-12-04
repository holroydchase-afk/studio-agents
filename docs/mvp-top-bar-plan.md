# MVP-o-matic to the top bar: full plan (Dec 1)

Chase, Dec 1: "We are building THE MVP-o-matic. Hyper scalable, professional, impressive, and we're not going to stop until we hit that bar." Staff product managers and engineers at Google, Apple, Anthropic and Figma should look at it and be impressed. Chase rates today at 2 to 4 out of 10 against that bar. This plan is sized for the full bar, not for a token budget; if tokens run out, work pauses and resumes at the next unchecked gate.

It sits on top of `docs/mvp-o-matic-plan.md` (pipeline order, gates, repo rule), which still stands. This plan adds the bar, the workstreams and the proof.

## 1. The bar, made testable

"Impressive" is not a gate. Each line below is something a reviewer can check without taking our word for it.

**Audience.** Two readers. (1) A staff PM, about 35, who opens the front door and the generated app on a phone and decides in 60 seconds whether this was made by people with taste. (2) A staff engineer who reads the repo for 20 minutes and decides whether it is engineered or merely assembled.

| Lane | Staff PM sees | Staff engineer sees |
|---|---|---|
| Product | One sentence in, a built app out, with a clear story of what happened and what was cut | Typed contracts between stages, a swappable runner, receipts that reconcile with logs |
| Design | A generated app that is indistinguishable in polish from a good consumer app (type, spacing, motion, dark mode, empty and error states) | Tokens as single source, components with stories and a11y tests, no raw hex or magic numbers (lint-enforced) |
| Quality | It never shows a broken screen; a partial run says so honestly | Tests first with receipts, all suites 3x, gates in CI, reproducible pinned builds, no flaky tests |
| Honesty | Every claim links to a run, score or receipt | No claim without a log; limits stated up front |
| Scale | Runs one idea or fifty the same way | Queue, sandbox, least privilege, resume, provider-agnostic runner, cost accounting per stage |

**Scored bar (Dec 1 baseline to be measured, not guessed).** The lanes in the table are the five themes; the seven scored lanes in `SPEC-TOP-BAR-RUBRIC.md` are their canonical split (Design becomes visual design, interaction and states, accessibility; Product becomes story of the run; Quality and Scale become architecture, test and CI rigor, honesty and scale). The rubric is the source of truth. Blind graders aimed at the two readers score 1 to 10 per lane on the same ideas. **Top bar** = on the 4 held-out ideas (scored once, never tuned against), at least 3 score 8 or more in every lane, the 2 dev ideas are reported but never count toward the claim, and the grader agrees with Chase's daily taste-sheet marks (the old 16-of-20 blind-pair bar is retired, intake #229; Agreement gate: pending: taste-sheet agreement, threshold to be set once there are enough marks; until then the claim is "model-graded only"). Until the baseline is measured, "2 to 4" is Chase's estimate and is recorded as that.

**Eval validity (PLAN-R2, R6).** The grader model is pinned, is never an arm's generator family for that comparison (no model grades its own output), and is itself config. Noise floor first: score one fixed input 5 times; if the lane spread exceeds 1 point the rubric or prompt is revised before any claim. Absolute 1 to 10 scores decide the bar; pairwise votes drive the A/B and Chase's marks. Add a small human check: 3 outside reviewers (a PM and an engineer, not Chase) give the 60-second and 20-minute reads on the final hero app; their notes sit beside the model scores, and disagreement is reported.

## 2. Standards we align to (verified by the Building Blocks thread, not from memory)

Apple Human Interface Guidelines, Material 3 (Google), WCAG 2.2 AA (target size, focus, contrast), Figma's own design-token and component conventions, and Anthropic's published design language for the AI product feel (calm, text-first, honest states). The Building Blocks thread owns verifying exact numbers (for example Apple's 44 pt minimum versus Material's 48 dp, neither verified from a primary source yet; WCAG 2.2 target size is 24 CSS px at AA and 44 at AAA, 4.5:1 text contrast at AA) and recording each rule with its source in `docs/design/standards.md`. Easy view is not part of this base: it is a separate opt-in layer used by Hearth (section 4, W2).

## 3. Where we are (Dec 1, from the repos)

- Pipeline tools merged (studio-agents PRs 190 to 212): intake, sandbox, gates, receipt, eval, front-door contract, `apps/front-door` screens on a fake runner, web export served over loopback.
- First supervised run (Pantry check) done in about 8 minutes, nine findings (EF-MV-1..9), most fixed.
- Building Blocks v1 to v2 cycle "not proven" (PRs 77 to 79): controls shrank 48 to 44 and graders were Hearth-biased. A thread is rebasing the kit on mainstream standards and re-aiming graders; UX-R16 still open.
- Not built: real runner (needs token and host), gluestack kit (provisional), Gate B phone proof, nightly door, open-model arm, hiring-manager graders, Chase's 20 calibration marks.

## 4. Workstreams

Each is one thread-sized lane, one PR per task, studio order (staff PM spec, failing tests, build, green 3x, reviews), HANDOFF.md updated in the same PR.

**W1. Measure first (this thread, studio-agents).** Write the two reader personas and the lane rubric (section 1) as `docs/product/SPEC-TOP-BAR-RUBRIC.md`. Build the grader prompts and run the baseline on the existing first-run output and the front-door demo: a real number replaces "2 to 4". Needs from Chase: the 20 calibration marks (a one-tap card set, 10 minutes). Why first: every later step is a guess without a baseline.

**W2. Design base (Building Blocks thread cmsg_01BCVw6CEcu2zHCcigpNLqi5VkEh8og, already running).** Rebase tokens and components on the section 2 standards; restore mainstream target sizes; move Easy view to a Hearth-only opt-in layer built to be extensible (a second component set or a mode, one extension point, documented); fix UX-R16; re-aim graders at W1's persona; re-run the v1 to v2 cycle with the new graders. We coordinate by message; this thread does not edit that repo's kit.

**W3. Generated-app quality (studio-agents plus Building Blocks create-app).** What the pipeline produces: `create-app` with the new base, kit rules file, `check-kit` lint (no off-token values, labeled controls), Gate A (typecheck, tests 3x, web export loads headless, screenshot capture in light, dark and large text), a visual-regression and a11y gate (axe-style checks on the web export), empty, loading and error states required by the rules file, motion tokens. Gate B (phone) stays a Chase tap. Gluestack stays provisional; the decision is made on the A/B, not on taste.

**W4. Front door and the story of a run (front-door thread cmsg_01BCVw6CEcu2zHCcigpNLqi53qruSPADsN2sT3J9KqYa1G).** The surface a staff PM sees first: calm chat, optional questions, a live run timeline (stages, what was cut and why), a morning card with screenshots, receipt, assumed and v2 lists, and an honest partial state. Same design base as W2. Real GitHub-queue runner built behind the existing interface when Chase gives the go.

**W5. Engineering excellence (this thread plus architect).** What an engineer finds in the repo: an architecture doc with one diagram of the stages and contracts; ADRs for the decisions (runner interface, queue, sandbox, gates); typed contracts (schemas validated at every stage boundary) in place of loose JSON; one command to run the whole thing locally on fakes; CI that runs the suites and the privacy gate; a README that opens with a 90-second demo and the honest limits. Dependency and licence audit (no stray AGPL). Reproducible, pinned builds.

**W6. Provider-agnostic runner (this thread, building on `tools/agent-runner.mjs`, OWR-1..21).** Chase will run MVP-o-matic on Llama and Qwen after it hits the bar, so model choice is config, never code. Requirements: every stage calls one runner interface (model, base URL, key env name, price file, step and cost caps); Claude Code subagents and OpenAI-compatible open-weight endpoints are two adapters behind it; per-stage model assignment in one config file; the receipt records model and provider per stage; the eval treats the model as an arm. Acceptance (auto, PLAN-R5): a conformance suite runs every adapter against the same stage contract using a local stub OpenAI-compatible server, so "swap to Qwen" is tested with no GPU and no key; the diff of that swap touches only the config file; the receipt shows model and provider per stage; no stage prompt or tool schema uses a Claude-only feature without a documented fallback (subagents, thinking blocks, a specific tool-call format). Known open-weight risks are listed up front rather than discovered later: weaker tool-calling and long-context behavior, different cost and latency, and the grader must stay independent of the arm. The grader is a config entry too. The real open-model runs are deferred until W1 to W5 gates pass; the interface and conformance suite land earlier because retrofitting is the expensive path.

**W7. Proof and story (this thread plus positioning).** A/B across three arms on 6 ideas (2 dev, 4 held-out, scored once), blind grader on the W1 rubric, Chase's marks as the key. Results go in `docs/evals/mvp-top-bar/` with receipts. Public copy (README, portfolio card, LinkedIn) claims only what those logs and scores show (standing rule, Nov 22).

## 5. Order and gates

1. W1 baseline and rubric (first, small). Message the Building Blocks and front-door threads with their parts the moment the rubric exists.
0. Same day, before any scoring, in parallel with W1: seal the held-out ideas by hash (TBR-R11), choose the hero app by written criteria (TBR-R13), write the one-line positioning and name check with `positioning` (the front door copy is the first thing a staff PM reads, so it cannot wait for W7), and write the threat model for unattended runs (W5).
1b. Freeze rubric v1.0 and pin the commit SHAs of everything baselined (Building Blocks is mid-rebase in W2, so an unpinned baseline would move under us). Run the noise-floor check, then lock a calibration set the grader is never trained on. The daily taste sheet (Yes / Not yet per screen) replaces the 20 blind pairs (retired, Chase, Dec 2). Agreement gate: pending: taste-sheet agreement, threshold to be set once there are enough marks.
2. Parallel from here, work does not idle on Chase's marks, but the marks still gate every claim: W2, W4, W5 (architecture doc, ADRs, threat model, schemas), W6 (interface and conformance suite), tool-checkable floors for TBR-R10 (axe on web export, lint, 3x suites). W2 and W4 continue in their threads, now aimed at the same persona. W6 interface, conformance suite and W5 architecture doc start here (no dependency on the kit).
3. W3 after W2's standards land (needs target sizes and tokens settled).
4. Dry run: one supervised daytime end-to-end run on the new base; score it with W1 graders.
5. W7 full A/B on the development ideas and the first sealed set. Fix what the scores show, one review round at a time (`review-rounds` skill), until nothing at P2 or above remains in any lane. Because fixing after reading held-out scores spends the set, the final claim is scored once on a second sealed set (TBR-R11).
6. Open-model arm (Llama, Qwen) on the same ideas, same rubric, independent grader; report the gap and per-stage cost and latency honestly.

Plateau rule: the goal is to hit and prove the bar, not to finish soon. If a lane is below 8 and moves less than 1 point across 3 consecutive review rounds, do not lower the bar or stop: change the kind of fix (different design base choice, different model arm for that stage, rubric anchor review with Chase) and write up what was tried; only Chase can declare a lane's shortfall acceptable. Thread dependency rule: W2 and W4 each have a named contract version (tokens and standards file, runner interface); if a thread has no merged progress in 48 hours, this thread messages it once and then takes the smallest unblocking step itself in its own repo, flagged to Chase. Parallelism is used only where it weakens no gate: nothing is baselined, frozen or claimed against a moving target, and no proof step is skipped or shortened to save time.

Stop rule: no workstream is "done" on a green build. It is done when its rubric lane scores 8 or more from the blind grader, or the shortfall is written up with a plan.

## 5b. Carried over from pm-tools PR 91 (the capped draft Chase rejected; its caps and cut list are dropped)

Kept: the 5-minute path a hiring manager actually sees (front door, one generated hero app on a phone, the Storybook catalog, one honest case study); the Easy view split (`/easy` opt-in, Hearth only); the re-aimed grader with a rubric frozen before measuring and 3 votes per pair; the warning that a pairwise question rewards bigger controls unless the rubric says otherwise; real-phone, VoiceOver and TalkBack checks are not done anywhere yet and need one human look. Added to W7: a **hero app** (one consumer idea, review rounds on phone screenshots until no P1), a **showcase** (Storybook landing in light and dark, a 60-second chat-to-app capture, README top screen) and a **case study** ("I measured my own pipeline, it said not proven, here is the bias and the fix"). The portfolio hook waits for Chase to lift the Polish Freeze, and merging to main deploys, so it needs his go. Dropped: the caps, the cut list (gluestack, A/B, new agents stay in scope here) and the "job search first" budget; Chase's Dec 1 direction supersedes them, and I will flag it if work crowds the job-hunt tracker. PR 91 gets closed once this merges.

## 5d. Round 2 additions (PLAN-R10 to R16)
- **Unattended-run security (W5, privacy-security reviews).** A written threat model before the real runner: prompt injection from the idea text and from fetched pages, generated code running in the sandbox, secrets, and dependency supply chain. Controls: no secrets in the sandbox environment (the runner injects only the model key, scoped and capped), network egress allowlist (package registry and model endpoint only), `npm ci` from a lockfile with install scripts off, run folder isolated and deleted after, output scanned by the privacy gate before it leaves, hard step and dollar caps that kill the run. Test: an idea text containing an instruction to print the environment must produce a receipt with no secret in it.
- **Open P2s from the gates privacy review (studio-agents PR 215), folded in (coordinator, Dec 1).** The threat model's controls must cover: (1) pid-reuse: re-check that a pid still belongs to the run before signalling it; (2) dist swap race: the web export served for Gate A can't be swapped between check and serve (serve a copy, verify its hash); (3) the Expo/GitHub token must not reach grandchild processes (scrub env at every spawn, test with a canary). Each gets a failing test before the real runner is built, not on Dec 15.
- **Demo reliability (W4).** The reviewer path never depends on a live model: the front door ships with one recorded real run (full timeline, screenshots, receipt) that replays offline in under 10 seconds, labeled as a recording with its run id; the live path is a second button that fails over to the recording with an honest line. A cold-start check (clean machine, one command, under 5 minutes, on fakes) runs in CI weekly.
- **The 5-minute path is measured.** Three outside reviewers (R2 human check) are timed from link to first "I get it"; target: the idea, the result and the receipt are all found in under 2 minutes without help. Misses are P1.
- **Hero app and gallery.** One hero app chosen ex ante (TBR-R13), plus a gallery of every run output with scores, weakest included. Cherry-picking is the first thing a staff engineer suspects.
- **Naming and positioning.** One sentence a stranger repeats back ("describe an app, wake up to a reviewed one with a receipt"), the product name checked for the claim it implies, and "THE MVP-o-matic" kept out of public copy until W7 shows it.
- **Scope valve.** Native Expo apps, gluestack, a hosted door and the open-model arm each sit behind their own gate. They are sequenced after the bar is proven on web export plus phone screenshots, and are dropped only if dropping weakens no gate or proof; no proof step is cut for speed.

## 5c. Missing workstream added: operating budget (PLAN-R6)
Per run and per stage, record wall time, tokens and dollars in the receipt, and set a target before the A/B (default: idea to reviewed app inside one night, and cost per app reported, not capped). A scale claim without these numbers is not allowed. Rollback: every stage output is a versioned artifact, so a bad run is discarded by deleting its run folder, never by editing history.

## 6. Decisions and risks

- **Bar changed mid-flight.** The Building Blocks cycle "not proven" result is partly a measurement artifact (Hearth-biased graders). Re-measure before concluding the kit is worse.
- **Grader bias.** Graders and agents lean toward past Hearth work; every grader prompt names the persona and bans elder-focused criteria except in the Easy-view layer.
- **Scope creep.** Native Expo apps, gluestack, runners and a hosted door are each large. Gate B and a hosted runner wait for Chase's go; nothing public deploys without it.
- **Overclaiming.** Nothing in the README or portfolio says "top bar" until W7 shows it.
- **Merge rules.** Studio PRs merge on green, oldest first; Building Blocks and front-door PRs follow their own repos' gates. Nothing here touches Hearth or deploys.

## 7. Needs from Chase (one tap each, none blocking W1)

1. The daily taste sheet (Yes / Not yet per screen) as the calibration key; it replaces the retired 20-blind-pairs card set. Agreement gate: pending: taste-sheet agreement, threshold to be set once there are enough marks. Record the grader family per score.
2. Later: the real-runner go (token and host), and the six ideas for the A/B (default: the side-ideas list, proposed by staff PM).
