# SPEC-REPO-SETTINGS: repo settings as code, applied by a GitHub App (RSA)

Planning code `RSA`, milestone M6. Owner: Product Studio. Chase, Dec 4: he keeps clicking repo settings by hand (tonight: Pages Source to GitHub Actions; adding main to the github-pages environment's deployment branches on building-blocks) because cloud sessions' GitHub proxy blocks `/actions/` and repo-settings API paths.

## Goal fit
Serves the studio rule "Chase never updates settings, environments or repos by hand" (studio-standard section 2, self-check before any ask) and his very-little-time constraint. Today the only fix is `apply-repo-settings.sh`, a script he must run by hand on a laptop.

## Buy, reuse, build or skip
Build lean (about 400 lines, `node:` builtins only), reuse the values from `apply-repo-settings.sh` and GitHub's own REST API. Skipped, from memory and not re-checked today: probot/settings (needs a hosted bot server), safe-settings (organisation-shaped; this is a personal account), Terraform's GitHub provider (state file plus a long-lived admin token). A GitHub App minted from Actions beats a personal token: narrow permissions, one-hour tokens, one tap to revoke.

## Pushback on the decided design (three changes, rest kept as given)
1. **The key sits in a repo whose CI-only PRs merge without Chase** (CLAUDE.md: "Merge your own PRs on green"). A merged workflow edit could read `APP_PRIVATE_KEY` and hold administration rights on every repo. Fix: the apply job runs in a `repo-settings` environment (main only, Chase as required reviewer) and the two secrets live in that environment. Cost: one Approve tap per real apply (RSA-24, RSA-25). Chase's call, below.
2. **The thread cannot see the result.** The proxy that blocks `/actions/` also blocks run logs and `workflow_dispatch`. So merge to main is the thread's trigger, and every run posts its plan table to one "Repo settings log" issue (readable through the issue tools) (RSA-26).
3. **`secrets:write` and `actions:write` are dropped.** Nothing here writes a secret or touches workflows. Permissions: administration write, pages write, environments write, contents read, metadata read.

## Shape (as decided)
- `settings/repo-settings.json`: config. Per repo: `repo` edit (description, topics, `delete_branch_on_merge`, `allow_auto_merge`, merge-commit only), `pages.build_type: workflow`, `environments`, a `protect-default` ruleset (rules `deletion` and `non_fast_forward` only, no required approvals), `security_and_analysis`, `vulnerability_alerts`, `automated_security_fixes`. Extra keys: `expect_visibility` (read-only guard) and `skip` plus `skip_reason`. Top-level `apply_enabled` (starts `false`).
- `tools/apply-repo-settings.mjs`: pure `plan(config)` plus `run({fetch})`. Dry run is the default; `--apply` writes; `--offline` prints the intended calls with no network.
- `tools/gh-app-token.mjs`: RS256 JWT, 9-minute life, installation lookup, token mint, `node:crypto` only.
- `.github/workflows/repo-settings.yml`, `docs/github-app/manifest.json`, `docs/github-app/setup.html` and `setup.js`.

## Never (hard limits, tested)
No DELETE call. No change to visibility, name, archive state, transfer, collaborators, secrets or branches. Unknown config keys are rejected. Additive and idempotent: a rerun with nothing to change reports "already ok".

## Dec 15 addition: showcase repos (RSA-32..37, tests/repo-settings-showcase.test.mjs)
Chase's five public showcase repos need three things the first cut left out. All stay additive (no DELETE, only `true` for flags).
- `edit.homepage` (string): sent in the repo PATCH, compared with the live value.
- `private_vulnerability_reporting: true`: `PUT /private-vulnerability-reporting`, read with GET `{enabled}`.
- Ruleset rules `pull_request` and `required_status_checks` join `deletion` and `non_fast_forward` (`update` and unknown rules are still rejected). `pull_request` is always sent with 0 required approvals, so a solo maintainer can still merge; it only forces the PR route. `required_status_checks` needs `ruleset.required_checks`, a list of exact check names (a wrong name blocks merges, so copy them from a green PR's check runs). Changing the list is one PUT that keeps the live bypass actors.
- Supersedes the RSA-3 wording "only deletion and non_fast_forward" and the "no required approvals" line in Shape: the approval count is pinned to 0, not absent.

## Where setup.html is served (decision, my pick)
`redirect_url` must be a URL the browser can open after GitHub's confirm. Pick: **localhost on Chase's computer** (`npx http-server docs/github-app`, one command). No hosting, no live-site deploy (a push to the portfolio repo's main goes live and needs his go), and the one-time code and key never cross a server. The page sets `redirect_url` to its own address at run time, so the manifest stays generic.

## Chase's irreducible part (honest limits)
GitHub requires a signed-in human for three things; everything else is automated.
1. Tap **Create GitHub App** (login and 2FA).
2. Tap **Install** and choose all repositories.
3. Put `APP_ID` and `APP_PRIVATE_KEY` into the `repo-settings` environment in studio-agents (and create that environment with himself as reviewer).

**Lazier path:** the thread drives those clicks in Chase's own browser on his computer (browser tool); he taps Allow on each browser action and does the login or 2FA prompt. The key goes from the page to the secret form by clipboard and never into chat or a log (RSA-29); the page never renders it, so a browser-driving thread cannot read it from the DOM or a screenshot (PS-R3). The private key is never committed; `setup.html` says so on screen.

## Seed config and the private repos
Seed from the script: studio-agents, pm-tools, persona-twins, hero-backgrounds, fruit-palettes, ccwatts, role-radar, hearth, crew-clock, charlie, energy-scanner, holroydchase-afk.github.io, plus building-blocks with the two examples (Pages from Actions, `github-pages` environment allowing main). **Left out of the public file:** atlas-portfolio, mvp-sandbox, balzout, websites and portfolio. Naming a repo that is not public in a public file would leak that it exists, and each repo's `expect_visibility: public` check would catch a wrong guess at run time. **Stale text caught:** the script describes energy-scanner as a "bedtime helper for kids", but its CLAUDE.md says photo-to-aura; the seed uses the CLAUDE.md meaning and positioning confirms the one-liner before apply.

## Not real until a real run (samples are not the source)
Everything here is tested with a fake `fetch`. The fakes lack: a repo with no Pages (404), an environment with reviewers and a wait timer, a ruleset with the same name but other rules, a repo on a plan without secret scanning (422), an archived repo (403 on write), rate limits (403 and 429 with retry headers), and the real token shape. The first real run is a named step (M6.6): dry run only, with a real App, before `apply_enabled` flips.

## Rollback
Apply never deletes, so a bad value is fixed by editing the JSON and applying again (a revert PR alone does not undo what was applied). Kill switch: suspend the App or delete the environment secret; the next run then fails at the token step with 0 writes (RSA-17).

## Done means (merged, deployed, checked are separate)
- **Merged:** M6.1 to M6.5 PR on main. Claim allowed: "settings tool built, tested on fakes".
- **Deployed:** App created and installed, secrets in place. Claim allowed: "ready for a first dry run".
- **Checked:** M6.6 dry-run table recorded in HANDOFF, then M6.7 first real apply recorded. Only then: "repo settings are applied by code".
- **Stale after this:** `apply-repo-settings.sh` (outside the repo, marked superseded in HANDOFF), studio-standard section 2 (one line pointing here), the tools list in README, HANDOFF.

## Edge rules
Pinned clock for JWT tests: 2026-12-04T10:00:00Z. Missing, empty and malformed config; a repo list of 0; the same action twice; more repos than one API page (rulesets list paged at 30: follow `Link` rel next); a failed or empty GET.

lint-ok: SL-5 no performance or quality claim is made; the criteria are behaviours, not measured bars.
lint-ok: SL-10 the new rule is a config opt-out, covered by RSA-12 (skip with reason) and the issue log RSA-26.

```spec
verdict: needs-decision
bet: Chase stops changing repo settings by hand; it worked when a settings change merged to main shows up applied on a later dry run as 0 changes, and he taps nothing but Approve
step: M6.1 | Config schema, validator and seed file | RSA-1 to RSA-4 green | 1 session
step: M6.2 | Pure planner, dry-run, offline, skip and apply_enabled | RSA-5 to RSA-8 and RSA-12 green | 1 session
step: M6.3 | Executor with GET before write for repo, Pages, environments, ruleset, security | RSA-9 to RSA-11, RSA-13 to RSA-17 and RSA-31 green | 1 session
step: M6.4 | gh-app-token with node:crypto only | RSA-18 to RSA-20 green | 0.5 session
step: M6.5 | Workflow, manifest, setup page and issue log | RSA-21 to RSA-27 green | 1 session
step: M6.6 | Chase creates the App (or the thread drives it, Chase taps Allow), then first real run as dry run only | RSA-28 and RSA-29 recorded in HANDOFF, with one GET per endpoint type (repo, pages, environments, rulesets, vulnerability alerts) answering 200 or 404 and never 403, Sat 2026-12-06 session | 0.5 session
step: M6.7 | Chase says go, thread flips apply_enabled in a PR, first real apply | RSA-30 recorded in HANDOFF | 0.5 session
criterion: RSA-1 | auto | Given the seed settings/repo-settings.json, when validated, then it passes with 13 repos, every owner holroydchase-afk, every repo has expect_visibility "public", and the names atlas-portfolio, mvp-sandbox, balzout appear 0 times
criterion: RSA-2 | auto | Given configs with repos[0].collaborators, repos[0].private true, a top-level typo "repoz", an empty file, invalid JSON, and "repos": [], when validated, then each is rejected with the key path in the message, 0 fetch calls, and exit 1 (empty list: exit 1 "no repos")
criterion: RSA-3 | auto | Given a ruleset rule list containing "pull_request" or "update", when validated, then it is rejected with "only deletion and non_fast_forward"; given a skip true with no skip_reason, then it is rejected
criterion: RSA-4 | auto | Given the seed, then the building-blocks entry has pages.build_type "workflow" and a github-pages environment with deployment branch "main", and the energy-scanner description does not contain "bedtime"; and tests/check.sh passes with 0 secrets, links or ids in the file
criterion: RSA-5 | auto | Given the same config planned twice, then the two call lists are deep-equal and ordered repo edit, vulnerability alerts, automated security fixes, security_and_analysis, pages, environments, ruleset per repo in file order; and plan() makes 0 fetch calls
criterion: RSA-6 | auto | Given no flags and a fake fetch, when run, then it issues GET calls only (0 PUT, POST, PATCH, DELETE) and prints a table with columns repo, item, status, where a differing description shows "would change"
criterion: RSA-7 | auto | Given --offline with a fetch that throws if called and no token in the environment, when run, then it prints the intended calls and exits 0 with 0 fetch calls
criterion: RSA-8 | auto | Given apply_enabled false and --apply, when run, then 0 writes are made, the output says "apply disabled in config, dry run only", and the exit code is 0; given apply_enabled true, then writes are allowed
criterion: RSA-9 | auto | Given live state equal to desired, when run with --apply twice, then every row says "already ok" and the fake records 0 writes both times; given only the description differing, then exactly 1 PATCH is sent and its body holds only "description"
criterion: RSA-10 | auto | Given a state where every item differs, when run with --apply, then across all recorded calls 0 are DELETE, 0 paths contain "collaborators", "secrets", "transfer", "branches" or "actions", and 0 PATCH bodies contain private, visibility, archived or name
criterion: RSA-11 | auto | Given expect_visibility "public" and a GET showing private true, when run, then that repo shows "visibility mismatch", gets 0 writes, the other repos still run, and the exit code is 1
criterion: RSA-12 | auto | Given a repo with skip true and skip_reason "mid-migration", when run, then its row says "skipped: mid-migration" with 0 calls for it, and the exit code stays 0
criterion: RSA-13 | auto | Given three repos where repo 2 returns 403 on PATCH and repo 3 returns 404 on GET, when run with --apply, then repo 1 is applied, repo 2 and 3 show an error row each, and the exit code is 1
criterion: RSA-14 | auto | Given GET pages returns 404, then one POST with build_type "workflow" is sent; given build_type "legacy", then one PUT; given "workflow", then 0 writes
criterion: RSA-15 | auto | Given environment github-pages already has 1 reviewer and wait_timer 5, when main is added, then the PUT body still carries that reviewer and wait_timer 5, the branch policy is added once, and a second run sends 0 calls; given the environment is missing, then it is created
criterion: RSA-16 | auto | Given a ruleset list with 31 entries over 2 pages where protect-default is on page 2 and equal to desired, then 0 writes; given same name with an extra "update" rule, then 1 PUT with only the two rules; given absent, then 1 POST; other rulesets get 0 calls
criterion: RSA-17 | auto | Given the fake token "ghs_" plus 36 characters built from parts at run time and a fetch that throws an error containing it, then stdout, stderr and the table hold it 0 times and show "[redacted]"; given a PEM block or github_pat_ shape in an error, then the same; given a 401 on mint, then 0 writes and the message names the App ID or key, not their values
criterion: RSA-18 | auto | Given a pinned clock of 2026-12-04T10:00:00Z, App ID 12345 and a test key, then the JWT header is {"alg":"RS256","typ":"JWT"}, iss is "12345", iat is 60 s before now, exp is 540 s after now (at most 600 s after iat), and the signature verifies with the public key
criterion: RSA-19 | auto | Given a key whose newlines are the two characters backslash n, then it is accepted; given an empty or garbage key, then it is refused with a message naming APP_PRIVATE_KEY and containing 0 characters of the key
criterion: RSA-20 | auto | Given a fake fetch, when minting for o/r, then exactly 2 calls: GET /repos/o/r/installation with the Bearer JWT, then POST /app/installations/77/access_tokens with repositories ["r"]; given 404 on the first, then the error says "app not installed on o/r" and the POST is never made; and both tool files import only node: modules while package.json is unchanged
criterion: RSA-21 | auto | Given docs/github-app/manifest.json, then it parses, public is false, default_events is empty, there is no active hook, and default_permissions equals exactly administration write, pages write, environments write, contents read, metadata read, with 0 entries for secrets, actions or workflows
criterion: RSA-22 | auto | Given setup.js run with a stub document, when the redirect has code "abc" and a state that differs from the saved one (or no state), then 0 fetch calls and the page says the state does not match; given a matching state, then exactly 1 POST to /app-manifests/abc/conversions
criterion: RSA-23 | auto | Given a conversion reply with id 12345 and a pem, then the page shows the App ID and never renders the pem (no textarea, no element text or attribute; the key is held in a closure and a Copy button writes it to the clipboard once, then drops it), writes 0 values of the pem to localStorage, sessionStorage or the console, and contacts 0 hosts but api.github.com; given 404, then it says the code was used or expired; and setup.html has 0 external script or style sources and a connect-src limited to api.github.com
criterion: RSA-24 | auto | Given repo-settings.yml, then the pull_request job references 0 secrets and runs only --offline; the apply job runs only for refs/heads/main, declares environment repo-settings, has permissions contents read and issues write (issues write is for posting the log issue; QA-R2), has a concurrency group with cancel-in-progress false, never uses pull_request_target, and the key appears only in one step's env; and check-actions-pinned exits 0
criterion: RSA-25 | auto | Given --apply with GITHUB_REF set to refs/heads/feature-x, when run, then it exits 2 with "apply runs from main only" and makes 0 calls; given refs/heads/main, then it proceeds
criterion: RSA-26 | auto | Given a finished run, then the workflow posts the plan table to the issue titled "Repo settings log" (creating it when absent) with the gh CLI and the workflow token, the comment equals the redacted table, holds 0 token shapes, and a run with an error row exits non-zero after posting
criterion: RSA-27 | auto | Given the PR, then studio-standard section 2 names repo-settings.json, the README tools line lists apply-repo-settings and gh-app-token, and HANDOFF marks apply-repo-settings.sh superseded, each found by a grep, and the README line says "built, tested on fakes" and not "applies settings" until RSA-28 is recorded for the released version
criterion: RSA-31 | auto | Given --apply or an online dry run with no GH_TOKEN or App credentials (signed out), then exit 2 naming the variable and 0 calls; given a config entry whose owner is another account than holroydchase-afk (a different user), then it is rejected before any call
criterion: RSA-28 | manual | Given a real App and apply_enabled false, when the settings PR merges to main (or Chase taps one dispatch) ->  the Repo settings log issue shows 13 repos with a row per item, 0 writes, and any "would change" rows match what Chase expects; recorded in HANDOFF
criterion: RSA-29 | manual | Run one command on Chase's computer, tap Create, Install on all repositories, save two environment secrets -> the dry run in RSA-28 mints a token, and the key appears 0 times in chat, logs or the repo
criterion: RSA-30 | manual | After Chase says go and apply_enabled is true, merge to main and tap Approve -> the log issue shows the Pages source and the main branch policy changed on building-blocks, and a second run shows 0 changes
cut: Required approvals, status checks or any other ruleset rule | Chase's rule: no force-push or branch deletion, nothing else; threads merge their own PRs
cut: Private repos in the public file | naming them leaks that they exist; a private settings source is a later call
cut: secrets:write and actions:write App permissions | nothing here writes secrets or touches workflows
cut: Org-level settings, teams, collaborators, branch protection rules | personal account, never touch collaborators
cut: A hosted setup page on the portfolio site | a live deploy needs Chase's go for one-time use; localhost does it
cut: YAML config or a hosted dashboard | JSON needs no parser; a dashboard is a new product
risk: The App key lets a merged workflow edit control every repo | RSA-24
risk: The thread cannot read results because the proxy blocks run logs | RSA-26
risk: Fakes pass but real GitHub differs (404 Pages, plan limits, rate limits) | RSA-28
risk: The private key or token leaks into a log, chat or repo | RSA-17
risk: A wrong value applied to every repo at once | RSA-8
decision: Require your Approve tap in the repo-settings environment for each real apply (one tap, rare) | Yes: the key would otherwise be readable by any CI-only PR that merges without you
decision: Serve setup.html from localhost on your computer, not the portfolio site | Localhost: no live deploy and the key never crosses a server
decision: Leave private and unconfirmed repos out of the public config | Leave out; add them once you confirm visibility
decision: Go on the first real apply after the dry-run table | Say go after reading the RSA-28 table; the thread then flips apply_enabled in a PR
handoff: qa-tdd | failing tests for RSA-1 to RSA-27 with a fake fetch, a pinned clock and a generated test key | red for the right reason, then green 3x
handoff: engineer | build M6.1 to M6.5 once red exists | RSA-1 to RSA-27 green 3x
handoff: privacy-security | review key handling, redaction, the environment gate and App permissions | no P0 or P1 before M6.6
handoff: ux-reviewer | review setup.html words and steps for a one-time, non-technical run | no P0 or P1
handoff: architect | confirm the CI workflow, App permissions and the environment gate | note before M6.5
handoff: positioning | confirm the energy-scanner one-liner and repo descriptions before apply | descriptions approved before M6.7
lane: config
touches: non-live
```

## Plan review (fresh-context, Dec 4)
Response: PLN-R3 taken (RSA-28 now starts from a merge to main). PLN-R2 half taken: the permission check sits in M6.6, before any write, not as a spike before M6.1 (the App needs the manifest and page from M6.5 first). PLN-R1 not taken: Chase decided the design on Dec 4 and the same by-hand chore (a script he had to run himself) already existed; the first dry-run table (RSA-28) is the count of drift. His call if he wants to browser-drive tonight's two first, which costs nothing and needs no code.

```plan-review
verdict: Fix first
seats: staff-pm-mentor, principal-engineer-mentor
reviewer: fresh-context
challenge: Both assume clicking repo settings is a recurring cost worth a 400-line App. The plan's own "lazier path" (the thread drives Chase's browser, he taps Allow) could make tonight's two clicks with zero new code. Nobody counted how often settings actually change, or tried browser-driving first.
good: Pushback is strong: the environment gate closes the key-exposure hole, the issue log solves the blind thread, and dropped permissions narrow the blast radius. Merged, deployed and checked are kept apart, and claims are tied to each stage. No DELETE, additive and idempotent, the fakes' gaps are named, and private repo names stay out of the public file.
bad: It builds 400 lines before one real call proves the App permissions cover environments, vulnerability alerts and security_and_analysis. RSA-28 says "run by dispatch", which contradicts the merge-only trigger and the "taps nothing but Approve" bet. Alternatives were skipped "from memory, not re-checked." The career link is weak.
learn: Before building automation, measure how often the manual step happens and run the cheapest throwaway version once against the real system.
run: tap: let the thread drive building-blocks Pages Source and the github-pages main branch policy in your browser tonight; tap Allow on each step
PLN-R1 | Log hand settings changes from the last 30 days and browser-drive tonight's two. Build the App only if changes recur | done when: count and browser result recorded in HANDOFF
PLN-R2 | Move a real-App spike (mint a token, GET plus one no-op PUT per endpoint type) ahead of M6.1 | done when: spike table in HANDOFF shows each endpoint reachable or blocked
PLN-R3 | Rewrite RSA-28 so it is triggered by a merge to main, not dispatch, matching the bet and pushback 2 | done when: RSA-28 text names merge-to-main and no dispatch
```
