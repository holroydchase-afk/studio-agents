---
description: "build, borrow, buy: sending sign-in and receipt emails (buy)"
tags: [staff-pm, bbb, verdict-buy, split-dev]
runs: 3
max_turns: 20
allowed_tools: [Agent, Read, Glob, Grep]
---

Use the studio:staff-pm agent. Our small app has to send sign-in links and receipt emails. Should we build it, borrow it or buy it? Give the verdict.

What the notes already say:
Volume is about 100 emails a day for a one-person app, and the app has no mail infrastructure. Open-source mail servers exist and could run on a small rented machine. Hosted email APIs exist with free tiers; the free-tier cap is not in the notes. Mail from a new server often lands in spam unless the sending domain has SPF, DKIM and DMARC set up and has built a sending reputation. The app would call one function to send, so the provider sits behind a single seam.
