# Test assets index

Every reusable test asset in this repo, one line each: what it tests, and whether it could seed training data later. **Default rule: anything synthetic or produced by a fake model is test-only until Chase decides otherwise.** Nothing here is cleared as training data; "Could seed" means it is a candidate that would still need Chase's call and a privacy check.

| Asset | What it tests | Could seed training data? |
|---|---|---|
| `tools/mvp-fake-model.mjs` | An offline model transport for the runner: a happy path per stage and named misbehaviours (env dump, path escape, key echo, endless loop, 429, no usage, think block). | No: scripted output, test-only. Its canned spec and qa blocks are examples of the format, not real work. |
| `tools/mvp-confined-tools.mjs` | Not a fixture; the confined file tools the fake model's calls are run against (path, symlink, size and count refusals). | No. |
| `tools/mvp-front-door.mjs` `fakeRunner` | A scripted run for the front door (states in order) so the card and status wording can be tested with no real run. | No: scripted, test-only. |
| `tests/fixtures/` | Inputs for the checkers: findings, logs, qa reports, spec-lint cases, stakeholder and story-entry samples, a UX-build eval set, deliberately bad and good HTML for the UX rules. | Test-only. The good/bad pairs are labelled examples and could seed a rules set later (Chase's call). |
| `evals/runner/` | Example runner config, prices and stages files (example names, example prices) for the open-weight runner and its conformance tests. | No: examples, not data. |
| `evals/suites/`, `evals/agent-misses/` | Graded cases and rubrics for qa-tdd (and later agents): does the agent catch a known miss. | Candidate: labelled miss cases. Needs review for any real-product detail first. |
| `evals/lazy-prompts/` | Prompts and recorded runs for the lazy-prompt study. | Candidate (prompts plus outcomes); recorded runs come from real model output, so Chase decides. |
| `evals/ux-build/`, `evals/ux-baseline-2026-11-19/` | UX build tasks, results and a baseline of product screens with their findings. | Test-only: screenshots show real product screens. |
| `evals/stakeholder/` | Blind-grader runs comparing an agent against a plain prompt on product READMEs. | Test-only: model-graded, no human marks yet. |
| `evals/qa-build-cycle/`, `evals/reports/` | The qa build-cycle record and the studio inbox report log. | No: process records. |
| `docs/evals/mvp-front-door/` | The qa-tdd red run for the front door (the proof the tests failed first). | No: a receipt. |
| `docs/evals/mvp-first-run/` | The first MVP-o-matic run: findings, the loader gate and its notes. | Test-only until reviewed: real model output. |
| `docs/evals/hearth-review/` | A Hearth review: findings and the gate output. | Test-only: product-specific findings. |
| `docs/evals/front-door-m22/`, `front-door-m23/`, `front-door-topbar/` | Front-door screenshots, first screen through each step, at 360x640 in light and dark, before and after a change. | Test-only: UI screenshots of an app with sample text; usable as visual regression references. |
| `docs/runs/` | Dated agent-run notes (qa-tdd, staff-pm and others) that show what ran and its verdict, including the red-first evidence. | No: process records; the model-written text inside is test-only. |
| `docs/product/*.receipts` | The check receipts beside each spec (which checks passed, waivers). | No. |
