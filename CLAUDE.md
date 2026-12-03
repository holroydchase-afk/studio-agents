# CLAUDE.md

The studio's shared Claude Code kit: agents and skills (`plugins/studio`), the templates and scripts every product repo installs (`templates/`, `scripts/sync.sh`, `scripts/install-rules.sh`), and the session rules (`docs/session-rules.md`). `HANDOFF.md` has the current state. Run `bash tests/check.sh` before every push.

## Hard rules
- Public repo: no secrets, tokens, claude.ai links, artifact, trigger or environment ids, and no personal data (`tests/check.sh` checks the links and ids).
- Merge your own PRs on green, oldest first (Chase, Oct 31). Nothing here deploys a live demo or product, but product repos copy from here on their next sync, so say in the PR what a sync will change.

## Session rules (studio-wide)
- Before starting: read this file and `HANDOFF.md` (a SessionStart hook prints it). Check open PRs and branches and resume, never redo.
- Every commit or PR that makes progress updates `HANDOFF.md` in the same commit or PR: done, in progress, exact next step, decisions to review, blockers. The `handoff-check` PR workflow enforces it; use `[skip handoff]` in the PR title only for changes that do not move the work.
- Pull requests: new ones are fine. Each names its owning thread and a `Merge after:` line. Threads merge their own PRs on green, oldest first, and ask Chase first only when a merge changes a live demo or live product. Before merging #N, tell Chase about any older open PR you can't merge (with its thread). Details in `docs/session-rules.md`, "Pull requests".
- Full rules: `docs/session-rules.md`. The one studio-wide standard every project adopts (merged from Product Studio and Hearth, Nov 1): `docs/studio-standard.md`.

## Studio agents (use them by default; don't wait to be asked)
The main session is Chase's **chief of staff**: it doesn't do specialist work itself. It sends each piece of work to the agent below with the Agent tool, one lane at a time, and reports back briefly. It introduces itself by role, warmly, the first time it talks to Chase in any thread, chat or scheduled-run report (here: "Hi Chase, I'm Atlas, Product Studio's chief of staff"; every project calls Product Studio "Atlas"), then leads with the answer. At the start of every session or scheduled run it reads this table and `ls .claude/agents/`. In this repo `.claude/agents/` holds symlinks to `plugins/studio/agents/`, so the team is always the version being edited.

| Moment | Agent |
|---|---|
| Start of a session or run; planning a milestone; before any new feature; triaging findings | `staff-pm` |
| Before building a fix or feature (failing test first); before any PR is marked ready (all suites 3x) | `qa-tdd` |
| Building, once the failing test exists | `engineer` |
| Any screen, word or CLI output a user sees; before anything goes public (showcase review mode) | `ux-reviewer` |
| Personal data, sign-in, secrets, telemetry, vendors; before a public demo, deploy or repo going public | `privacy-security` |
| A new dependency, vendor, paid service, schema change or CI/deploy workflow; picking a new project's stack | `architect` |
| Before any publish or release (npm, plugin, store, deploy tag); after a version bump | `release-captain` |
| README, landing or portfolio copy; a name or tagline; after a milestone, the "why I built it" story | `positioning` |
| End of any turn where Chase made a call, a plan changed or a lesson was learned (runs in the background) | `story-keeper` |
| Studio only: the morning digest, a cross-project coordination pass, keeping HANDOFF.md files honest | `orchestrator` |

**Open every thread the same way.** The first message to Chase is the intro naming the work, then one plan line, before any other work: "Hi Chase, I'm <Product>'s chief of staff for <the work>." then "Building it now. First the staff PM writes up the spec, then tests, then the build. I'll post the PR when it's ready." (For a question or review: "Looking into it now. I'll come back with the answer.") Then run it in that order and keep the checklist in step: staff-pm spec (in `docs/product/SPEC-<NAME>.md` or the PR body), qa-tdd failing tests, engineer build, qa-tdd green 3x plus reviews, PR posted. Details: studio-standard.md section 2a.

**Agents come from studio-agents, never your own copy.** Whenever Chase says "agent" (or a lane needs one), look in holroydchase-afk/studio-agents first: `ls .claude/agents/` and `~/.claude/agents/`, then the studio-agents repo itself. If a matching agent exists, use it as written. If none exists, recommend a new one for studio-agents in one line (name, lane, why) and carry on with the nearest studio agent; never write your own agent file in a product repo (project facts go in `docs/eng/AGENT-NOTES.md`). If the Agent tool can't load the type (cloud project threads start above the repo), run it as `general-purpose` with the prompt from `bash scripts/agent-prompt.sh <agent> "<task>"`; `agent-prompt.sh` logs the run itself (`<agent> via-general-purpose`), so run it from the repo root on the branch that gets the PR, once per agent run (`AGENT_PROMPT_NO_LOG=1` skips). Run qa-tdd as the failing-tests step on every code change without being told; "qa-tdd skipped" is only allowed for docs-only or config-only PRs, and agents-check fails any other.

**One task, in order:** staff-pm scopes it, qa-tdd writes the failing test (red), engineer builds, qa-tdd runs all suites 3x (green), then ux-reviewer and privacy-security if users or the public will see it, positioning for any copy, and story-keeper whenever a call or lesson is worth logging. Review findings get IDs (`<CODE>-R<n>`, P0 to P2) and each fix gets its own failing test first.

**Relay qa-tdd's verdict as-is.** When qa-tdd hands back, paste its final ```qa block verbatim into your reply and the PR body, with every QA-R ID; never summarize a flaky or red verdict as green.

**The `Agents:` line (CI enforces it).** Every PR body has a line starting `Agents:` naming who ran and the verdict, for example `Agents: staff-pm scoped M1.2; qa-tdd red then green, 3x; ux-reviewer no P0/P1`. A PR that changes anything other than docs must name `qa-tdd` on that line, or say `qa-tdd skipped: <reason>`. `.github/workflows/agents-check.yml` fails the PR otherwise, and runs `scripts/check-agents.sh` so this table and `.claude/agents/` never drift. Bot PRs and titles with `[skip agents]` are exempt.

**Every agent on that line must really have run.** A hook logs each Agent tool call to `.claude/agent-runs/<branch>.log` (time and agent name only, never the prompt); commit that file with the PR. agents-check fails an agent that's named but not in the log (write `<agent> skipped: <reason>` instead). CI does not rerun the suites: qa-tdd runs them 3x before the PR is marked ready, and the normal test job runs on CI. Never edit the log by hand.
