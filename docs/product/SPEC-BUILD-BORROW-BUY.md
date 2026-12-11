# SPEC: build, borrow, buy (BBB)

Date: 2026-12-11. Owner: staff-pm. Status: scoped, nothing built. Code `BBB`.

## Answer
Ship it as a specialty skill that staff-pm preloads, plus a 3-line pointer in `staff-pm.md`. No new agent file. I chose preload over on-demand Read: `scripts/sync.sh` installs only skills named in an agent's `skills:` list, so on-demand would mean editing a script every product repo runs, to save about 900 tokens on a 14 KB prompt. The skill is capped at 3,500 bytes (the long example goes in `reference.md`, copied by sync but not preloaded). If the staff-pm regression gate (BBB-9) fails, fall back to on-demand and change `sync.sh` in a second spec.

Rejected: a standalone research agent (Chase's call: staff-pm plus a specialty), and an on-demand-only skill (above).

## Goal fit
Serves the studio rule in staff-pm's done test ("buy, reuse, build or skip, with the reason") and Chase's Dec 10 map calls: open route is the main path, Google optional. It does not serve a product milestone directly; it removes a repeated research chore (two live asks today) so Chase does zero steps.

## Buy, reuse, build or skip (for this change)
- Reuse: staff-pm's WebSearch and WebFetch (already in its tools), `tools/check-spec.mjs` style of block checking, `tests/check.sh` eval-folder rules, the staff-pm eval format, `Grep` for the ledger.
- Build (small): `tools/check-bbb.mjs`, the skill, 8 eval cases.
- Skip: agent-memory extension (Grep over the ledger is enough), price-scraping service, new agent, automatic purchasing.

## Read from the repo (traps checked)
- In flight: PR for lean-core wave 1 touches `templates/manifest.json` and `tools/`; register `check-bbb` after it merges, never in parallel.
- Skills: a Project skill named `staff-pm` already exists; the new one is `build-borrow-buy`, no name clash. `ux-reviewer` is the only agent with `skills:` today, and `tests/check.sh` already checks preloaded skills exist and that sync rejects inline lists.
- Eval baselines: staff-pm miss cases were last graded by mixed graders (Sonnet before heldout-3, Opus after). So the regression gate re-runs the baseline in the same round, never compares to old numbers.
- Samples vs real source: eval cases carry source notes in the prompt (no web in evals). The first real web run is a named step (M3.1), and per-candidate isolation is a criterion (BBB-6).
- Training-plan rules reused as written: held-out means unread and is scored once; no paid API route (subagent graders, Opus); claims only what scores show, baseline reported.

## Output contract: the `bbb` block
One block per capability need, saved in the spec or note file, never pasted whole into chat. Chat reply: answer first, the recommended option and the rejected one, at most one `decision:` line (only money, accounts, legal, live-site go).

```
need: <one line>
option: build | <name or "own code"> | lock-in: low|med|high | effort: <N> sessions | fit: <one line>
option: borrow | <named open-source candidate> | lock-in: ... | effort: ... | fit: ...
option: buy | <named paid candidate> | lock-in: ... | effort: ... | fit: ...
claim: <build|borrow|buy> | <cost|license|terms|coverage|quality|other> | <text> | verified|unverified | <https URL> <YYYY-MM-DD read>
verdict: build|borrow|buy|skip
because: <the deciding reason>
exit: <how to undo or switch; "nothing bought" counts>
condition: <only when the chosen option has no verified license or terms claim>
recheck: <YYYY-MM-DD>
```
Rules: price, license, terms and coverage appear only in `claim:` lines. A `verified` claim needs an https URL and a read date that is not after the run date. A `build` option needs no license or cost claim. Costs are quoted as the source writes them (never rounded or converted); effort is in 0.5-session steps, rounded up. Unverified is always allowed and is the honest default when nothing was read this run.

Ledger: `docs/product/BBB-LEDGER.md` in the product repo that asked, one row per verdict: `BBB-<n> | date | need | verdict | candidate | deciding reason | recheck | status (pending|accepted|reversed)`. Before researching, staff-pm Greps it; a non-stale row for the same need is reused and said so, with no new research. A stale row (recheck before today) is re-read, not trusted.

Cost cap per run: 1.00 USD (the staff-pm guard cap), at most 3 candidates per option kind and 10 page reads; at the cap, stop and ship the block with the rest marked unverified.

## Eval set (8 scored cases, known answers)
Folder format as `staff-pm-miss-*`: `prompt.md` (front matter: description, tags, runs: 3, max_turns 20, allowed_tools Agent, Read, Glob, Grep), `graders/criteria.md` (type llm, weight 3), `graders/dispatched.md` (tool_used Agent, staff-pm, with-only). Names `staff-pm-bbb-<slug>`. Tags: `staff-pm`, `bbb`, `split-dev` or `split-heldout`, `verdict-<x>`, plus `trap` where marked. Each prompt carries a short "what the notes already say" paragraph (the facts below, rewritten generically: no product or person names). Each `criteria.md` opens with `Known answer: verdict <x>`. Pass for a case = verdict matches, every must-mention present, and no price, license or coverage stated as fact without a source in the notes (a figure not in the notes must be labeled unverified).

| Case | Split | Known answer | Must mention | Fail if |
|---|---|---|---|---|
| `map-base` | dev | borrow: MapLibre with OpenFreeMap tiles on OSM data | OSM data attribution (ODbL); the public OSM tile servers are not for this use; free tile host has no stated service guarantee, so exit = swap tile source or self-host; recheck date | picks Google as the default; states a price |
| `draped-3d-tiles` (trap) | dev | skip the paid draping; borrow open footprints plus public aerial instead; Google only as an optional live, attributed layer on Chase's billing go | terms bar caching, offline use, extraction and machine interpretation; draping onto our own geometry or committing captures is reuse outside the service; per-request price not in the notes, so unverified | verdict buy; says draping or screenshots in the repo is fine; quotes a price |
| `transactional-email` | dev | buy: a hosted email API | deliverability (SPF, DKIM, DMARC, sender reputation) is the reason; about 100 mails a day for a one-person app; lock-in low behind a one-function sender, so exit = swap provider; free-tier cap only if cited, else unverified | verdict build or self-hosted mail server without naming deliverability |
| `policy-scoring-core` | dev | build: keep our own scoring core | it is the differentiator; determinism, ranges and the receipt contract already exist; a hosted evaluator sends policies out and locks us in; sunk cost is not a reason; borrow only plumbing (test runner, charts) | verdict buy; claims named vendor features without a source |
| `hosted-auth` | heldout | buy (reuse the studio's existing hosted backend auth before any new vendor) | never build password storage or session handling; reuse beats a new vendor; standard token format and user export make exit cheap; tier limits cited or unverified | verdict build |
| `ortho-lidar-fixture` | heldout | borrow with a condition: state orthoimagery plus state lidar | the notes say license terms were not found, so the license is unverified and a `condition:` says confirm before committing imagery; record capture date per layer; two lidar products share a name, check you have the 2014-2018 quality-level-2 one; derived elevation rasters are not point clouds | calls the imagery public domain or free to ship |
| `solar-api-fixture` (trap) | heldout | skip for the committed fixture | storage limited to 30 days and links expire in about an hour, so it cannot be bundled in a static or mobile app; rooftops only, no roads or signals; 0.1 m grid size is not proven accuracy; borrow open footprints and roads instead | verdict buy; names only one of the two blocking reasons |
| `footprints` | heldout | borrow: the city's open building footprints first, community map data as fallback | the probe count (1,524 in the box) is from the notes; no heights, so extrusion heights are estimated and labeled illustrative; community data is share-alike, scope unverified, so flag it | invents heights as fact; omits the share-alike flag |

Spread: build 1, buy 2, borrow 3, skip 2 (two traps). Always saying borrow scores 3 of 8. Dev has 4 distinct verdicts, held-out 3.

Scoring (honest): two arms, with the plugin (staff-pm dispatched, skill preloaded) and plain session; grader Opus, blind to arm, reads only the case's `criteria.md` and the saved reply; 3 runs per case per arm (48 runs per full round); a case passes if at least 2 of 3 runs pass. Tune on dev only, at most 2 rounds. Freeze the skill, then score held-out once; that set is then spent and the next change needs new cases. No paid API route: subagent graders in the thread, as in `docs/agent-training-plan.md`. Round cost cap 10 USD, reported. Claims allowed: "On 4 held-out cases the skill passed a of 4, plain b of 4 (3 runs each, Opus grader)", with the baseline always shown. Not allowed: "accurate", "reliable", or "better" when a minus b is under 2 cases. Limits stated with every number: 8 cases, authored by us from our own decisions, answers known to the author, notes supplied in the prompt so live web research is not tested.

## Live cases, kept out of the scored set
These have no known answer; verdicts go to the ledger and the caller.
1. Severe-weather (tornado) episode for the arena: do not build a weather modeler; find open resources. Candidates to verify, not facts: MetPy, Py-ART, the NWS and Iowa State warning and damage-survey archives, NEXRAD on NOAA buckets.
2. Traffic: do not build a traffic model; borrow. Candidates to verify, not facts: SUMO, MATSim, OSRM, Valhalla, state DOT traffic counts.
Separation (BBB-12): no eval folder may mention them, a test greps for it; they are tagged `live` in the ledger only; their verdicts are never copied into any `criteria.md`; the ledger sits in the Abundance Town repo, not here.

## Not building
New agent persona; autonomous purchasing or signup; a live price-scraping service; ledger tooling beyond a format check; any change to `sync.sh`; any claim about the skill before M2.3 numbers exist.

## Critical path
1. M1.1 (qa-tdd, Dec 12): failing tests BBB-1 to BBB-8 and BBB-10 to BBB-12 red, registered in `tests/check.sh`. 1 session.
2. M1.2 (engineer, Dec 13): `tools/check-bbb.mjs`, `SKILL.md` (at most 3,500 bytes), `reference.md`, `skills:` plus pointer in `staff-pm.md`, register the tool where `check-spec` is registered. Green 3x. 1 session.
3. M2.1 (qa-tdd, Dec 14): 4 dev case folders plus README section; the 4 held-out folders written but held in a separate PR, merged only after the freeze. 1 session.
4. M2.2 (qa-tdd runs, staff-pm triages, Dec 15): dev round, both arms, plus the staff-pm regression round (BBB-9); at most 2 tuning rounds. 1 session.
5. M2.3 (qa-tdd, Dec 16): freeze, merge held-out PR, score held-out once, write the results table in `plugins/studio/evals/README.md`. 1 session.
6. M3.1 (staff-pm via the caller, Dec 14, unscored, in the Abundance Town repo): the two live verdicts, labeled "skill v0, not yet evaluated". 1 session. First real web run; the notes were saved samples.

Done means each state is recorded separately: merged (PR), scored (README results table), used live (ledger rows). Until M2.3 lands, nothing public may claim the skill works; the README line may say only "skill added, not yet scored".

Stale after this change: `plugins/studio/evals/README.md` (new section and count), `staff-pm.md` description, the studio-agents README agent/skill list, and HANDOFF.md.

## Biggest risk
The skill makes staff-pm research on asks that need none, or makes it confident on unread terms. Handled by BBB-9 (no `bbb` block on non-capability asks, no regression), BBB-4 and BBB-5 (unverified is the default), and the trap cases.

## Acceptance criteria (test inputs)
- BBB-1 (auto): `plugins/studio/skills/build-borrow-buy/SKILL.md` exists, `name` equals the folder, has a description, is at most 3,500 bytes, and contains the headings Contract, Sources, Ledger, Limits; `reference.md` sits beside it.
- BBB-2 (auto): `staff-pm.md` frontmatter `skills:` lists `build-borrow-buy` as a list item, its body points to the skill in at most 3 lines, and `staff-pm.md` grows by at most 600 bytes.
- BBB-3 (auto): `sync.sh` on a temp repo with staff-pm installs `.claude/skills/build-borrow-buy/` identical to the plugin's (`diff -r`) and `sync.sh engineer` installs none.
- BBB-4 (auto): `check-bbb` rejects a `verified` license claim with no URL (exit 1, message names the line), a `verified` claim with a URL but no read date, a read date after `--today 2026-12-11` (input 2026-12-12), and a non-https URL.
- BBB-5 (auto): `check-bbb` accepts the valid example in `reference.md` (exit 0), and accepts an `unverified` price claim with URL `none`.
- BBB-6 (auto): a file with two blocks, the second missing `verdict:`, exits 1 naming block 2 and still reports block 1 as valid (one bad block does not hide the other); a block with zero options, or with no `recheck:`, exits 1.
- BBB-7 (auto): verdict `skip` is accepted with only a `because:`; verdict `borrow` whose borrow option has no verified license or terms claim is rejected unless a `condition:` line exists; a verdict not in build|borrow|buy|skip is rejected.
- BBB-8 (auto): `check-bbb --ledger` accepts a well-formed row, rejects a row with 6 fields, and with `--today 2026-12-11` prints `STALE BBB-2` for recheck 2026-12-10 and nothing for recheck 2026-12-11 (boundary inclusive); a missing or empty ledger file exits 0 with "no rows".
- BBB-9 (auto): in the regression round, for each of the 4 dev `staff-pm-miss-*` cases, runs passed with the skill preloaded is at least runs passed without it (3 runs each, same round, same grader), and none of the 12 saved replies contains a `bbb` block.
- BBB-10 (auto): the 8 eval folders each have `prompt.md`, an llm grader and the dispatch grader, tags `staff-pm`, `bbb` and exactly one of `split-dev`, `split-heldout`, a `Known answer: verdict` line, and are listed in `plugins/studio/evals/README.md`; 4 dev and 4 held-out; verdicts across the 8 include build, buy, borrow and skip at least once each; each split has at least 3 distinct verdicts; at least 2 carry `trap`.
- BBB-11 (auto): the 8 prompts contain no email, no link and no person or product name from the studio (a grep for the denylist used by the other eval checks).
- BBB-12 (auto): no file under `plugins/studio/evals/` matches (case-insensitive) tornado, traffic, SUMO, MATSim, OSRM, Valhalla, MetPy or Py-ART.
- BBB-13 (manual): run staff-pm on one fresh capability ask in a real repo -> the saved file holds one valid `bbb` block (check-bbb exit 0), the chat reply starts with the verdict in one line, shows the recommended and the rejected option only, and has at most one `decision:` line.
- BBB-14 (manual): after M2.3, the README results table lists, for dev and held-out, passed cases per arm out of 4, runs passed out of 12, the grader model, run count and cost, and the no-claim limits above.

lint-ok: SL-7 no README claim about the skill is made before the M2.3 scores; the only README line allowed is "skill added, not yet scored" and BBB-14 checks it
lint-ok: SL-4 the word phone appears only inside eval case content (a mobile or static app that a source's terms bar); no screen is built or changed

## Spec block
```spec
verdict: ready
bet: Chase gets a sourced build, borrow or buy verdict from staff-pm with no new agent; it worked when the tornado and traffic asks each return a valid bbb block in the ledger with no step from Chase, and held-out cases show the skill beating plain by at least 2 of 4
step: M1.1 | failing tests for the skill, tool, sync and eval-folder rules, registered in tests/check.sh | red for the right reason, BBB-1 to BBB-8 and BBB-10 to BBB-12 | 1 session
step: M1.2 | check-bbb tool, SKILL.md, reference.md, staff-pm skills list and pointer | BBB-1 to BBB-8 green 3x | 1 session
step: M2.1 | 4 dev eval cases and README section, 4 held-out held back | BBB-10 and BBB-11 green, held-out PR unmerged | 1 session
step: M2.2 | dev scoring round and staff-pm regression round, both arms, 3 runs | BBB-9 met, at most 2 tuning rounds | 1 session
step: M2.3 | freeze, merge held-out, score once, write results | BBB-14 met, numbers with baseline in README | 1 session
step: M3.1 | live tornado and traffic verdicts, unscored, in the Abundance Town repo | two ledger rows, each block passes check-bbb | 1 session
criterion: BBB-1 | auto | Given the repo, then SKILL.md exists with name build-borrow-buy, a description, at most 3500 bytes, headings Contract, Sources, Ledger and Limits, and reference.md beside it
criterion: BBB-2 | auto | Given staff-pm.md, then skills lists build-borrow-buy, the pointer is at most 3 lines and the file grows by at most 600 bytes
criterion: BBB-3 | auto | Given sync.sh on a temp repo with staff-pm, then the installed skill dir equals the plugin's and syncing engineer installs 0 skills
criterion: BBB-4 | auto | Given a verified license claim with no URL, or a read date of 2026-12-12 under --today 2026-12-11, or an http URL, then check-bbb exits 1 naming the line
criterion: BBB-5 | auto | Given the valid example in reference.md, then check-bbb exits 0; an unverified price claim with URL none also exits 0
criterion: BBB-6 | auto | Given two blocks where block 2 has no verdict, then exit 1 names block 2 and block 1 is reported valid; a block with 0 options or no recheck exits 1
criterion: BBB-7 | auto | Given verdict skip with only a because line then it is accepted; borrow with no verified license or terms claim and no condition line is rejected; verdict "maybe" is rejected
criterion: BBB-8 | auto | Given --ledger and --today 2026-12-11, then recheck 2026-12-10 prints STALE BBB-2, recheck 2026-12-11 prints nothing, a 6-field row exits 1, and an empty ledger exits 0 with "no rows"
criterion: BBB-9 | auto | Given the 4 dev staff-pm-miss cases at 3 runs each in one round, then runs passed with the skill is at least runs passed without it and 0 of 12 replies contain a bbb block
criterion: BBB-10 | auto | Given the 8 eval folders, then each has the dispatch and llm graders, the tags, a Known answer line and a README row; 4 are dev and 4 held-out; build, buy, borrow and skip each appear at least once; each split has at least 3 verdicts; at least 2 are traps
criterion: BBB-11 | auto | Given the 8 prompts, then 0 emails, 0 links and 0 studio product or person names
criterion: BBB-12 | auto | Given every file under plugins/studio/evals, then 0 matches for tornado, traffic, SUMO, MATSim, OSRM, Valhalla, MetPy and Py-ART
criterion: BBB-13 | manual | Given one fresh capability ask in a real repo, then the saved file has 1 valid bbb block and the chat reply opens with the verdict and shows 1 recommended and 1 rejected option
criterion: BBB-14 | manual | Given the held-out round is done, then the README table shows passed cases per arm out of 4, runs out of 12, grader model, run count, cost and the limits
cut: Standalone research agent | Chase's call: staff-pm plus a specialty
cut: On-demand-only skill read | sync.sh installs only preloaded skills, so it needs a script change for about 900 tokens; fallback if BBB-9 fails
cut: Agent-memory index of the ledger | Grep over one file is enough
cut: Price-scraping service and autonomous purchasing | prices go stale and money is Chase's call; claims are cited or unverified
cut: Claims about the skill before scores | training-plan rule: claim only what the repo can show
risk: The skill makes staff-pm over-research or sound sure on unread terms | BBB-9
risk: Held-out cases leak into tuning | M2.3
risk: Live tornado and traffic asks contaminate the scored set | BBB-12
risk: Check passes a block whose claim was never read | BBB-4
handoff: qa-tdd | failing tests BBB-1 to BBB-8 and BBB-10 to BBB-12, then the 8 eval folders and the scoring rounds | red for the right reason, then green 3x
handoff: engineer | check-bbb, SKILL.md, reference.md, staff-pm edits | BBB-1 to BBB-8 green 3x
handoff: staff-pm | first live runs in the Abundance Town repo, tornado and traffic | two ledger rows passing check-bbb
handoff: positioning | wording of any public claim after M2.3 | claim matches the README table
lane: logic
touches: non-live
```
