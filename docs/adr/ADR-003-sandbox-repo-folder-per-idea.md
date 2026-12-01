# ADR-003: One private sandbox repo, a folder per idea

Status: accepted for the tools (built); the repo itself has not been created.
Date: 2026-12-01

## Context
Creating a GitHub repo per idea is an outward step that needs a tap, so it blocks a zero-setup overnight run. A pool of pre-made repos needs topping up and a rename. Product repos, and Hearth above all, must stay unreachable from an unattended run.

## Decision
- One private sandbox repo, created once with Chase's standing OK. Each idea builds in `ideas/<slug>/` on its own branch `idea/<slug>`; the folder gets its own CI job scoped to it.
- `mvp-sandbox init --private-confirmed` writes `.mvp-sandbox.json` (`version: 1`, `private: true`). Slugs are lowercase kebab, and Windows device names and reserved words are refused. Symlinks are never followed; secrets are refused.
- A folder leaves the sandbox by `mvp-sandbox graduate SLUG --to NEWDIR`, which copies it, marks the original `graduated`, and prints the git and `gh` commands as text. The tool never runs git or gh and never creates a repo. Chase runs the commands.
- Fallback: a small pool of pre-made empty private repos, only for ideas Chase already expects to keep. A one-tap name card is optional and never a gate.

## Consequences
- Zero taps per idea after setup. One repo's CI and secrets are shared, so the sandbox holds no secrets except a scoped token if Gate B is enabled; repo growth is handled by graduating or archiving after 14 days (a plan rule, not enforced by code).
- The tool cannot see GitHub visibility. `private: true` is the person's confirmation, not a check.
- A bad run can only damage its own branch; merging a branch to the sandbox's main is a class A merge by the thread on green. History is never edited.
- Rejected: repo per idea (taps, naming, rename); folders in studio-agents (mixes product output into the kit that every product syncs from).

Evidence: `tools/mvp-sandbox.mjs`, `tools/mvp-intake.mjs`, `tests/mvp-sandbox.test.mjs`, `tests/sandbox-safety.test.mjs`, `docs/mvp-o-matic-plan.md` section 3.
