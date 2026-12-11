---
name: build-borrow-buy
description: Decide build, borrow (open source) or buy (paid) for a capability need, with sourced claims, a saved bbb block and a ledger row. Use when a plan needs a map, auth, email, data, model or any capability someone else may already provide.
---

# Build, borrow or buy

For one capability need, give a verdict: build, borrow, buy or skip. The cheap and reversible option wins unless the need is the product's differentiator. Say plainly when the answer is "skip".

## Contract
- Reply answer first: the verdict in one line, then the one recommended option and the one rejected option. At most one `decision:` line, only for money, accounts, legal or a live-site go.
- Save the full `bbb` block to a file (the spec or a note). Never paste it whole into chat. Format and a worked example: `reference.md` beside this file.
- Block lines: `need`, 1 to 3 `option` lines per kind (name, lock-in, effort, fit), `claim` lines, `verdict`, `because`, `exit` (not for skip), `condition` (when borrow or buy has no verified license or terms claim), `recheck` date.
- Price, license, terms and coverage appear only in `claim:` lines. Quote costs as the source writes them, never rounded or converted. Effort in 0.5-session steps, rounded up. A build option needs no license or cost claim.
- Name every limit the ask states for the option you reject (for example each barred use), not just the main one. State no price, cap or coverage the ask does not give: write "not in the notes" and label it unverified. Give `recheck` as a calendar date about 90 days out, and in chat say what the owner must approve (billing, signup) before any paid layer.
- Run `node tools/check-bbb.mjs <file>` on the saved block and fix it until it passes. Never mention the check in chat.

## Sources
- Cite only pages you read this run, with the https URL and the date read. `verified` needs both.
- Anything not read this run is `unverified` with URL `none`. Unverified is allowed, honest and the default; label it.
- Caps per run: 1.00 USD, 3 candidates per option kind, 10 page reads. At the cap, stop and ship the block with the rest marked unverified.
- Terms that bar caching, storage, offline use or machine reading rule an option out for a committed or bundled artifact.

## Ledger
- `docs/product/BBB-LEDGER.md` in the repo that asked. Grep it first for the need.
- A row whose recheck date is today or later is reused, and you say so; no new research. A stale row is re-read, not trusted.
- One row per verdict: `BBB-<n> | date | need | verdict | candidate | deciding reason | recheck | status` (pending, accepted or reversed). Check with `node tools/check-bbb.mjs --ledger <file>`.

## Limits
- This is not a research report, a purchase or a signup. Never buy, sign up or enter a card.
- Do not run it for asks that need no capability choice (a bug, a copy edit, a plan question).
- Verdicts are a recommendation with sources, not a guarantee. Money and legal calls stay with Chase.
