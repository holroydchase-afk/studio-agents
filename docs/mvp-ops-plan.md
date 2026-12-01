# MVP-o-matic ops plan (PARKED: Chase, Dec 1: "we don't need to worry about the nightly runs right now")

Dec 1, 2026. Chase: "we will need to operationalize all this." The tools exist and one supervised run worked (`docs/evals/mvp-first-run/`). This is how it runs hands-off. **No unattended nightly run starts until Chase says go** (standing rule: the first real run was supervised; the second is a watched night).

## The loop
1. **Drop an idea (zero tap).** Chase tells the project chat, in any words. The coordinator writes the idea file in the intake format (`tools/mvp-intake.mjs check`), then `queue add` into the private sandbox. If the idea breaks the contract, the reply is one line saying what is missing; the idea is still queued as a "no" card with a reason, never silently dropped.
2. **Nightly runner.** A scheduled session at about 2:15 AM Eastern runs `queue next`, then the runbook (`plugins/studio/skills/pipeline/SKILL.md`, "MVP-o-matic runs"): spec, tests, build, `mvp-gates`, `run-receipt`, `queue finish`. One idea per night. An empty queue posts one line, "no idea queued", so silence never means failure.
3. **Morning card.** The receipt (outcome, gates, dependencies with reasons, totals) goes to the project chat. Phone proof stays "pending, tap to open" until Chase opens it.
4. **Graduate.** `mvp-sandbox graduate` copies a keeper out and writes the `gh repo create --private` command; creating the repo is Chase's one tap.

## Failure and alerts
- Any stop (round limit, 1.5x budget, two validator strikes, plan limit, kill switch `.claude/agents.off`) ends the run and posts one message with the reason. Nothing retries past a stop.
- A crashed run leaves its idea "started"; the next night's runner calls `queue abort` with the reason before `next`, and says so in the card.
- Alert = a project-chat message from the runner, opening with "Failed:" and the stage, plus the receipt so far. No email, no new service.
- The kill switch is one file; the daily sweep checks the sandbox queue is not stuck.

## What needs Chase (one time, all one-tap or one-line)
1. **A private sandbox repo** attached to the cloud environment (I cannot create GitHub repos). Until it exists the runner uses a folder in the session and the work does not survive the container.
2. **Network hosts** the build needs: the npm registry and GitHub (clone of Building Blocks). I request these through the environment tool; Chase only taps Allow.
3. **The nightly trigger itself** (I create it; Chase approves it). Prompt text lives in the runbook skill, not here.
4. **Optional: an Expo token** for unattended phone previews. Without it Gate B stays pending, which never blocks.
5. **A go** for the first unattended night, after one watched night.

## Before the first unattended night
Fix the first-run findings (`docs/evals/mvp-first-run/findings.md`, EF-MV-1..7), then re-run the same idea and compare gate results on the first try. File EF-MV-8 against Building Blocks (`create-app`: npx bin, `export:web`, `check-expo-go.sh`). Prove the web-load gate end to end in CI (QA-R2 from the gates PR).

## Cost and limits
Max plan, bounded by rounds, stage budgets and the kill switch, not dollars. One idea per night keeps a bad night to one bad run. A run that fails a gate is a partial result with its receipt, never a broken link.
