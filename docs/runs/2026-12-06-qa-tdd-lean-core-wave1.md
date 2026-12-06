# qa-tdd run: lean-core wave 1, paired studio-agents PR (CL-7, CL-8)

Pre-build run (red first), spec `/building-blocks/docs/product/SPEC-LEAN-CORE-WAVE1.md` section "Paired studio-agents PR". Start commit bca4d44 (origin/main). Baseline `bash tests/check.sh` before any change: 1084 passed, 1 failed. The one fail is DRV-20..28 (DRV-25 escape-path, `EISDIR: illegal operation on a directory, read`), already red on main and unrelated to sync or check-private; not touched.

New tests (all red, right reason, identical 3x):
- `tests/studio-sync-retired.test.mjs` 10 tests, 1 pass 9 fail: a retired file with recorded hash is deleted and unlisted; locally edited is kept with "kept, edited locally" (exit 0, record kept so the next run warns again); never recorded is kept; already gone is a no-op and a stale record entry is cleaned; sync twice reports 0 changes; `--check` deletes nothing and exits 1; a `../` retired path is refused (exit 2); a directory path is not deleted recursively; the real manifest has a non-empty `retired` list. The 1 pass is the directory-path guard, which holds today only because `retired` is ignored: it must stay green once built.
- `tests/studio-only-tools.test.mjs` 7 tests, 2 pass 5 fail: the 16 are in no manifest entry, listed in `retired` as `scripts/<name>.mjs`, absent after a fresh studio-sync and after `sync-tools.sh` with no names, not pulled back as an import of a retained tool, and still present in studio-agents (the 2 passes).
- `tests/check-private-ref.test.mjs` 7 tests, 1 pass 6 fail: staged `ref-x.png` fails, any folder and case, a full scan flags it, `private.skip` cannot exempt it, near misses pass (the 1 pass), unstaged does not fail, and the studio copy hashes the same as building-blocks' `scripts/check-private.mjs` (skips if that checkout is absent; today the only diff is the REF_SHOT rule).
- Three lines added to `tests/check.sh` so the suites run in CI; check.sh is red until the build lands, by design.

Formats pinned where the spec was silent: manifest top-level `retired: [dest, ...]`; `syncRepo` returns `removed` and `kept` lists; CLI prints `removed <dest>`, `would remove <dest>` and `kept <dest> (kept, edited locally)`; kept is exit 0; check-private kind string `reference screenshot` copied from building-blocks.

Not covered: a real product repo sync (no target available here), Windows path separators in `retired`, a retired file that is a symlink, a file recorded with a hash from a different algorithm, the per-repo audit of other product repos for use of the 16 (spec item 4, manual, not done).

QA-R1 | P1 | spec item 2 | silent on a retired file never recorded in .studio-sync.json (an older sync, or a repo that adopted by hand); tests pin keep with the same warning, since deleting it would break the "only on a hash match" rule | tests/studio-sync-retired.test.mjs
QA-R2 | P1 | spec item 2 | silent on an unsafe retired path; a `../` or absolute entry could delete files outside the target; tests pin refuse with exit 2 | tests/studio-sync-retired.test.mjs
QA-R3 | P2 | spec item 1 | "mark the 16 files studio-only" does not say whether `scripts/sync-tools.sh` (which copies all of tools/) is in scope; tests pin that it is, since it would re-ship them otherwise | tests/studio-only-tools.test.mjs
QA-R4 | P2 | spec item 4 | the audit of other product repos for use of the 16 is not a test; in this repo `feedback-guard` is mirrored by templates/feedback/widget.js (comment only) and `release-train`, `portfolio-drift` have workflow templates or actions that run them from studio-agents, so they work only here; confirm no product CI template calls scripts/<name> before merge | none
QA-R5 | P2 | tests/check.sh | DRV-20..28 (DRV-25) fails on main in this environment (EISDIR); pre-existing, makes a green check.sh impossible here until fixed or labeled | tests/mvp-driver-security.test.mjs
QA-R6 | P2 | commit trailer | the caller's session trailer id differs from the harness attribution reminder by one character (6SAYm vs 6RYm); the harness value was used | none

```agentrun
date: 2026-12-06
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for the retired list in sync, the 16 studio-only tools, and the check-private ref-*.png rule (CL-7, CL-8)
tool: Bash | ok | ran tests/check.sh baseline (1084 passed, 1 pre-existing fail) and each new suite 3x
tool: agent-memory | ok | checked past findings on retired, sync, studio-only, ref png; only older SYNC-1 manifest findings, none cover this
tool: agent-guard | ok | kill qa-tdd passed at start (start commit bca4d44); only-tests --base bca4d44 passed before commit
verdict: red
findings: 6
p0: 0
artifact: tests/studio-sync-retired.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
