# Plan review log

The learning-week log (Dec 4 to Dec 11): one row per plan sanity check, so staff-pm can group the recurring gaps for Chase on Dec 11. No personal data.

| Date | Plan | Verdict | Reviewer | Learn | Challenge | Acted on? |
|---|---|---|---|---|---|---|
| 2026-12-04 | Plan sanity check (this skill), first dogfood | Fix first | fresh-context | A quality gate is only worth trusting once it has caught a known-bad input. | A fresh-context Claude counts as independent but shares the author's model and priors; untested against a planted flaw. | PLN-R2 done; R1 and R3 queued (see HANDOFF) |
| 2026-12-04 | Canary: seeded flawed and sound plans (`docs/reviews/canary/README.md`) | flawed Stop, sound Fix first (1 fix) | fresh-context | The reviewer catches an obvious planted flaw; same-model priors still untested. | n/a | canary passed 2026-12-04 |
| 2026-12-04 | Canary, other-model run (qwen3.6-35b-a3b) | flawed Fix first, sound Fix first | other-model qwen/qwen3.6-35b-a3b | A reviewer's verdict only means something if it differs between a bad and a good plan; check that before trusting it. | Both Claude-written plans may be easier for Claude to grade than for other models; one run each. | see docs/reviews/canary/README.md |
| 2026-12-04 | SPEC-REPO-SETTINGS (repo settings as code, GitHub App) | Fix first | fresh-context | Before building automation, measure how often the manual step happens and run the cheapest throwaway version once against the real system. | Both assume by-hand settings clicks recur enough to justify a 400-line App; nobody counted or tried browser-driving first. | PLN-R3 taken, R2 half taken, R1 left to Chase |
| 2026-12-11 | Learning-week close | n/a | n/a | Only 2 real plans were checked and Acted on was never filled, so the data could not justify checking everything. | n/a | Decision: big plans only, plus mock-first for visual plans |
