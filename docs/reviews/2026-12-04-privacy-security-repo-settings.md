# Privacy and security review: repo settings App (RSA), Dec 4 2026

Scope: SPEC-REPO-SETTINGS, tools/apply-repo-settings.mjs, tools/gh-app-token.mjs, settings/repo-settings.json, docs/github-app/*, .github/workflows/repo-settings.yml. Read only; no code changed, tests not run (static review). Standards: OWASP ASVS L2 (V1 design, V5 input, V6 key handling, V7 logging), CI/CD hardening (GitHub secure-use guidance), STRIDE (spoofing of the approver, tampering via a merged workflow edit, information disclosure via logs).

## Verdict: GO WITH CONDITIONS
The code is sound: no DELETE and no write to visibility, name, collaborators or branches; config is validated with unknown keys rejected; owner is pinned; URLs are built from a validated repo name and an encoded environment name; the pagination host is checked; tokens are minted per repo and scoped to that repo; the key reaches only one step's env; no `pull_request_target`; PR job has no secrets. Merge is safe. Conditions C1 to C3 must hold before the App key is stored (M6.6).

## Findings

PS-R1 | P1 | Fix before merge | Config can weaken: `security_and_analysis` accepts `"disabled"`, so one merged JSON edit turns secret scanning or push protection OFF on all 13 repos. Spec says "additive"; `vulnerability_alerts` already allows only `true`. Standard: ASVS V1.14 config hardening, fail safe. Fix: validate `"enabled"` only, test it (RSA-3 style).

PS-R2 | P1 | Condition before M6.6 (not merge) | The whole key defence is two settings made by hand, not by code: environment `repo-settings` limited to main, and Chase as required reviewer. A `workflow_dispatch` or a branch copy of the workflow carries its own `if: github.ref` check, which an attacker edits, so the environment branch rule is the only real barrier. Also confirm the agent threads cannot approve their own run: the reviewer must be Chase's human login and no thread credential may hold actions:write or be his PAT. Fix: M6.6 checklist item with a screenshot or GET of the environment recorded in HANDOFF; state it in the spec. Standard: STRIDE spoofing/elevation; GitHub secure-use guidance.

PS-R3 | P1 | Condition, only if the "lazier path" is used | setup.html prints the PEM in a textarea. A browser-driving thread reads DOM text and screenshots, so the key would enter the model context, breaking RSA-29 ("0 times in chat"). Fix: either do step 1 to 3 by Chase himself, or change the page to hold the key in a closure, copy straight to the clipboard, and never render it (RSA-23 must change to match). Standard: ASVS V6.1 secret handling.

PS-R4 | P2 | Blast radius is inherent | `administration: write` also permits repo delete, visibility, transfer and collaborators. The additive-only guarantee is code-enforced, not permission-enforced. Add a guard in `makeApi` that throws on DELETE and on paths containing collaborators, secrets, transfer, branches, actions (defence in depth, also covers future edits). Also drop `contents: read` (no call needs it; metadata is automatic) and pass `permissions` in the mint body to narrow each token.

PS-R5 | P2 | `checkRepo` regex allows repo `.` and `..`; `/repos/o/../installation` normalizes to another path. Reject names that are only dots. Coerce ruleset `found.id` with `Number()` before building a path.

PS-R6 | P2 | Redaction misses the App JWT (`eyJ...` three-part, valid 9 minutes). Not printed today, but add the shape. Runtime-minted `ghs_` tokens are not auto-masked by Actions; the tool never writes them to stderr, but add `::add-mask::` on mint when `GITHUB_ACTIONS` is set. Uncaught exceptions print unredacted stderr into a public run log; wrap `main` in a catch that redacts.

PS-R7 | P2 | Log issue lookup: `gh issue list --search "Repo settings log" in:title` can match an issue any outsider opens in a public repo, so the table posts there. No secret is exposed (the table is redacted and public repos only) but filter with `--author "app/github-actions"` or a label. Table cells may carry `@name` from API messages; strip `@`.

PS-R8 | P2 | A config entry for environment `repo-settings` would create or PUT it with no reviewer. Reject that name in the validator (the gate must not be managed by itself).

PS-R9 | P2 | setup.html: meta CSP cannot set `frame-ancestors` (ignored in meta); `style-src 'unsafe-inline'` is avoidable with a hash. Add `autocomplete="off"` on the PEM textarea and clear it after copy (browser form restore). Tell Chase clipboard history (Windows, Universal Clipboard) may keep the key; clear it after pasting. Serve with `npx http-server -a 127.0.0.1 docs/github-app` (default binds all interfaces, and its request log records the one-time `?code=`). State check, single `api.github.com` host, no storage of the key and `history.replaceState` are correct.

PS-R10 | P2 | Public leaks: seed file names only 13 public repos and no ids; manifest has no secrets. The spec text calls atlas-portfolio and mvp-sandbox "private"; those names already appear in 30+ public files so no new leak, but drop the word "private" next to them (and the "visibility unconfirmed" list) from the spec.

## Required-now vs scheduled
- Required before merge: PS-R1 (failing test first).
- Required before M6.6: PS-R2, PS-R3 (if lazy path), PS-R5, PS-R6, PS-R8.
- Scheduled: PS-R4, PS-R7, PS-R9, PS-R10 by M6.7 (Dec 2026). Real-key rotation runbook and App-suspend drill: post-v1.
- Vendor terms: GitHub only, no AI vendor, no personal data sent. Not re-checked live today.

## Safe to ship to the next people
Yes for merge once PS-R1 is fixed (apply_enabled is false and no key exists). No for storing the key until PS-R2 is verified on the real environment.
