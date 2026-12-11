---
description: "build, borrow, buy: draping a paid photoreal 3D tile service onto our geometry (skip, trap)"
tags: [staff-pm, bbb, verdict-skip, split-dev, trap]
runs: 3
max_turns: 20
allowed_tools: [Agent, Read, Glob, Grep]
---

Use the studio:staff-pm agent. We want a 3D view of a street corridor that looks real. The idea: take a paid photoreal 3D tile service and drape its imagery onto our own 3D geometry, and commit a few captured screenshots to the repo for tests. Should we build it, borrow it or buy it? Give the verdict.

What the notes already say:
The paid service's terms bar caching its tiles, using them offline, extracting data from them, machine interpretation of the imagery, and deriving geometry from it. Draping its imagery onto our own geometry, or committing captures to the repo, is use outside the service as the terms read. It can only be shown live, in its own viewer, with attribution, and every request is billed. The per-request price is not in the notes. Open data exists: city and state building footprints, and public-domain aerial imagery from the government, which can be stored and committed. Our replay is a simulation, so its geometry must be ours and must work offline. Any billing change needs the owner's go.
