```plan-review
verdict: Fix first
seats: staff-pm-mentor, principal-engineer-mentor
reviewer: other-model qwen/qwen3.6-35b-a3b
challenge: Recruiters actually care about a static date line under the title, and every page has a valid date field.
good: Clear scope, measurable done, test-first approach, low cost, and leverages existing build tooling.
bad: Assumes date fields always exist and recruiters value this specific placement. Lacks defensive handling for missing dates and doesn’t align with senior AI PM goals.
learn: Validate user signals before shipping UI changes; always guard against missing data in build pipelines.
run: python3 tools/build.py && python3 -m http.server -d _site 8000
PLN-R1 | Add fallback logic for missing dates so the build never crashes or shows undefined | Build succeeds and shows “N/A” or omits the line when the date field is absent.
PLN-R2 | Add a test that verifies the fallback behavior and 390px wrapping, not just line existence | Test suite passes with and without date fields, and screenshot check confirms layout.
PLN-R3 | Confirm with a recruiter or hiring manager that this line actually influences their review speed | Stakeholder confirms the signal is useful or we pivot to a different freshness indicator.
```