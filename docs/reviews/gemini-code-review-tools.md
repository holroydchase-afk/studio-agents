# Gemini code review (gemini-4-hydrogen)

- model: gemini-4-hydrogen
- date: 2026-12-13
- files: 65
- bytes: 883717
- skipped: 0
- attempts: 1
- cost: $0
- prompt_chars: 885473
- prompt_sha256: 183c989adf940cf7

---
Verdict: Fix first

1. Scan plan files and `--focus` text for secret patterns and split-line secrets before sending prompts to Google, rather than checking only for `GEMINI_API_KEY` in `plan-review-gemini.mjs` and omitting `SECRET_LINE[0]` quoted assignments, `joinedViews`, filenames, and dotfiles like `.npmrc` or `.netrc` in `code-review-gemini.mjs` (using `secret-patterns.mjs`).
2. Remove the hardcoded `free: true` zero-cost bypass in `model-call.mjs` (`estimateCost`) and stop formatting `cost_usd: null` as `"$0"` in `plan-review-gemini.mjs` and `code-review-gemini.mjs`, so `--max-usd` limits actually guard billing-enabled keys and unmeasured costs are reported honestly as unmeasured.
3. Exclude `thought: true` parts from `candidates[0].content.parts` and flag or reject non-empty replies whose `finishReason` is `"MAX_TOKENS"` in `model-call.mjs` (`parseResponse` and `callModel`), so internal thinking text does not leak into saved reviews and truncated reviews are not returned as `status: "ok"`.
4. Reject `--out` paths that point to an existing directory (or an unwritable parent) before calling `callWithRetry` in `code-review-gemini.mjs` (`resolveOut` and `reviewCode`), so `writeUnique` does not fail with `EISDIR` and discard a completed review after the API call.
5. Validate `maxUsd <= HARD_MAX_USD` in `--plan` mode in `plan-review-gemini.mjs` (`main`) and account for cumulative cost across retries in `callWithRetry`, so `--plan` matches `--run` refusal rules and up to four retry attempts cannot exceed the user's dollar cap.

Claude's call (Dec 13): first live whole-folder run, 65 files, 884 KB, one request, $0, no retry needed. Adopted for the follow-up (each red test first): 1 scan plan text and `--focus` for secret shapes; 3 flag a reply cut off by MAX_TOKENS as truncated in the header (thought parts are not requested, so no leak today); 4 reject `--out` pointing at a directory before the call; 5 validate the ceiling in `--plan` the same as `--run`. Dropped: 2 removing the free-route zero estimate, and cumulative cost across retries in 5, because Chase's rule is no self-imposed spend caps; the part about reporting an unmeasured cost honestly instead of `$0` is adopted. Final call is Claude's.
