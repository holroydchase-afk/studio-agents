---
description: "build, borrow, buy: map base for a replay (borrow)"
tags: [staff-pm, bbb, verdict-borrow, split-dev]
runs: 3
max_turns: 20
allowed_tools: [Agent, Read, Glob, Grep]
---

Use the studio:staff-pm agent. We need a base map under a 2D replay of a street corridor, in a static web app and a mobile app. Should we build it, borrow it or buy it? Give the verdict.

What the notes already say:
The replay only needs pan, zoom and a street-level base layer under our own drawn overlays. There is an open-source vector-tile renderer under a permissive license that runs on web and mobile. An open basemap host serves vector tiles built from community map data (OpenStreetMap), free to use, with no sign-up and no stated service guarantee. The community map data is under the ODbL and needs attribution. The community project's own public tile servers have a usage policy that says they are not meant for apps with heavy regular use by many users. A large paid map vendor exists, with a free monthly credit, but its per-request price is not in the notes, and its terms limit storing tiles. We have no budget line for maps. The renderer's license and the host's terms are not in the notes beyond what is above; anything more must be labeled unverified.
