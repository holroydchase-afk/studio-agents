# Worked example (fictional)

A fictional need, checked with `node tools/check-bbb.mjs reference.md --today 2026-12-11`. Save a block like this to a note file; never paste it whole into chat.

```bbb
need: draw a street basemap in a small demo viewer
option: build | own code | lock-in: low | effort: 3 sessions | fit: weeks of tile work for no gain
option: borrow | ExampleMapLib | lock-in: low | effort: 1 session | fit: draws vector tiles in a browser
option: buy | ExampleCloudMaps | lock-in: high | effort: 0.5 session | fit: hosted tiles with an SDK
claim: borrow | license | permissive license, attribution required | verified | https://example.com/maplib/license 2026-12-10
claim: borrow | coverage | free tile host states no service guarantee | verified | https://example.com/maplib/hosting 2026-12-10
claim: buy | cost | priced per 1,000 requests | unverified | none
verdict: borrow
because: open license, no key, same result as the paid option
exit: swap the tile source or self-host the tiles
recheck: 2027-03-01
```

Chat reply for it (answer first, one recommended, one rejected):

> Borrow ExampleMapLib. Rejected: buy ExampleCloudMaps (lock-in high, price not read, so unverified). Block saved to the note file.

A skip block needs only need, option, verdict, because and recheck:

```bbb
need: bundle rooftop shapes in a static demo
option: borrow | ExampleRoofApi | lock-in: high | effort: 1 session | fit: terms bar storing the output
verdict: skip
because: the terms bar storing the output in a bundled app
recheck: 2027-03-01
```

A borrow or buy verdict with no verified license or terms claim needs a `condition:` line, for example `condition: confirm the license before committing any output`.

Ledger row (`docs/product/BBB-LEDGER.md`), 8 fields:

`BBB-1 | 2026-12-11 | basemap tiles | borrow | ExampleMapLib | open license, no key | 2027-03-01 | pending`
