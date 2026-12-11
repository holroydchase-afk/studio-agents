---
description: "build, borrow, buy: user sign-in for a new app (buy, reuse first)"
tags: [staff-pm, bbb, verdict-buy, split-heldout]
runs: 3
max_turns: 20
allowed_tools: [Agent, Read, Glob, Grep]
---

Use the studio:staff-pm agent. A new app needs user accounts and sign-in. Should we build it, borrow it or buy it? Give the verdict.

What the notes already say:
We already run a hosted backend for another app, with an auth service included, on a tier with room for more projects; its user limits are not in the notes. Its tokens are a standard signed token format, and it can export the user table. Writing password storage, reset flows and session handling ourselves is the kind of security work a small team gets wrong. A separate paid sign-in vendor also exists; its price is not in the notes.
