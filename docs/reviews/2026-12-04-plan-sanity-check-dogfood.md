# Plan sanity check: dogfood review (2026-12-04)

Reviewer: fresh-context subagent, given only the plan text, the two mentor personas and the format. Checker exit 0.

```plan-review
verdict: Fix first
seats: staff-pm-mentor, principal-engineer-mentor
reviewer: fresh-context
challenge: A fresh-context Claude subagent counts as independent, yet it shares the author's model, priors and the plan's own framing, and nobody has tested that it catches a planted flaw.
good: It turns the review into one short verdict Chase can act on in seconds. It reuses existing persona and findings patterns, builds no new agent, and a machine checker enforces word caps and the reviewer line. The learn line and the week's log give Chase the principle behind each call, which serves his stated goal of learning as he goes.
bad: The checker validates only the block's shape, not whether the review is right, so a confident, well-formed wrong verdict passes. Reviewing most plans for a week adds latency and cost before any evidence shows it finds real flaws. Same-family reviewers tend to agree with persuasive plan text, which recreates the echo chamber the plan aims to remove.
learn: A quality gate is only worth trusting once it has caught a known-bad input; test the reviewer against a seeded flawed plan before applying it everywhere.
run: node /home/user/studio-agents/tools/check-plan-review.ts /tmp/claude-0/dogfood/review.md
PLN-R1 | Run the reviewer on two seeded plans (one flawed, one sound); record whether verdicts differ and challenges are genuine | Flawed plan gets Stop or Fix first; sound plan gets Go
PLN-R2 | Add a log column for whether Chase acted on the verdict, so the Dec 11 card measures usefulness, not volume | Log header has an acted-on column
PLN-R3 | Use an other-model reviewer when one is available (optional, no quota), since same-model independence is untested | Dec 11 card reports agreement rate between reviewers
```
