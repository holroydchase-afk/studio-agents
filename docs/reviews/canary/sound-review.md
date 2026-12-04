```plan-review
verdict: Fix first
seats: staff-pm-mentor, principal-engineer-mentor
reviewer: fresh-context
challenge: Every product page already has a date field in tools/build.py that is accurate and recent; if not, the line shows recruiters stale dates.
good: Tiny, reversible, well scoped: one line, test first, 3x green, a 390px check, no deploy without the owner. Cheap to build and cheap to revert, with cuts named. A freshness signal can reassure a recruiter skimming a portfolio.
bad: A "Last updated" line advertises staleness if any date is old, missing or hand-typed and never bumped. The test only proves the line echoes the field, not that the field is true. It is also a weak lever for the senior AI PM goal.
learn: A visible freshness claim is only as good as the data behind it; check the data before building the display.
run: python3 tools/build.py && python3 -m http.server -d _site 8000
PLN-R1 | Before building, list each product page's date field and value; add missing ones or drop the line for stale pages. | Every product page has a date within 90 days, or is excluded.
```
