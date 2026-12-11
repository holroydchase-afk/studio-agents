---
description: "build, borrow, buy: the scoring and evaluation core of the product (build)"
tags: [staff-pm, bbb, verdict-build, split-dev]
runs: 3
max_turns: 20
allowed_tools: [Agent, Read, Glob, Grep]
---

Use the studio:staff-pm agent. Our product scores candidate policies by running them through a simulation and ranking the results. Should we build the scoring core, borrow one or buy a hosted evaluator? Give the verdict.

What the notes already say:
The scoring core is what makes the product different from other tools. It is already written, deterministic, reports every number as a range, and has a receipt contract with tests. A hosted evaluation service exists; it would receive each policy and its results on its servers, and moving off it later would mean rewriting the receipts. We spent about three weeks on the core so far. Plain plumbing around it, such as a test runner and a charting library, is available as open source.
