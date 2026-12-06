#!/usr/bin/env bash
# Copy the studio tools (tools/*.mjs and tools/*.ts) into a project repo's scripts/ folder.
# Usage: scripts/sync-tools.sh /path/to/repo [tool ...]   (no names = all; names without .mjs or .ts)
# A .ts tool runs as is under Node 22 type stripping (studio standard section 4).
# Re-run it to pick up improvements. Other files in scripts/ are left alone.
set -euo pipefail
repo="${1:?usage: sync-tools.sh /path/to/repo [tool ...]}"; shift || true
src="$(cd "$(dirname "$0")/.." && pwd)/tools"
dest="$repo/scripts"
mkdir -p "$dest"
names() { (cd "$src" && ls *.mjs *.ts 2>/dev/null | sed -E 's/\.(mjs|ts)$//'); }
ext() { if [ -f "$src/$1.mjs" ]; then echo mjs; elif [ -f "$src/$1.ts" ]; then echo ts; fi; }
# Studio-only tools stay here: "all" skips them (templates/manifest.json "retired" removes old copies); name one to copy it anyway.
STUDIO_ONLY=" agent-scorecard check-logs check-triage eval-miss-cases eval-miss-score eval-pipeline eval-protocol feedback-guard feedback-merge-check portfolio-drift product-review release-train studio-scorecard studio-sync triage-report ux-build-eval "
if [ "$#" -eq 0 ]; then
  set --
  for n in $(names); do case "$STUDIO_ONLY" in *" $n "*) ;; *) set -- "$@" "$n";; esac; done
fi
# Check every name before copying, so a typo copies nothing.
for t in "$@"; do
  [ -n "$(ext "$t")" ] || { echo "unknown tool: $t (have: $(names | tr '\n' ' '))" >&2; exit 1; }
done
# A tool may import its neighbours (`from "./x.mjs"`) or run them as child processes (a comment `spawns "./x.mjs"`). Follow those imports transitively, so a single
# tool synced alone still runs. Each file is copied once; dependencies print "(needed by <tool>)".
declare -A seen
for t in "$@"; do seen[$t]=named; done
copy_tool() { # copy_tool <tool> [needed-by]
  local t="$1" by="${2:-}" d e
  e=$(ext "$t")
  cp "$src/$t.$e" "$dest/$t.$e"
  if [ -n "$by" ]; then echo "synced $t (needed by $by)"; else echo "synced $t"; fi
  for d in $(grep -oE '(from|spawns) "\./[A-Za-z0-9_-]+\.mjs"' "$src/$t.$e" | sed -E 's/(from|spawns) "\.\/(.*)\.mjs"/\2/' | sort -u); do
    [ -n "$(ext "$d")" ] || continue
    [ -n "${seen[$d]:-}" ] && continue
    seen[$d]=dep
    copy_tool "$d" "${by:-$t}"
  done
}
for t in "$@"; do copy_tool "$t"; done
# The ux-refs tool reads the cited reference library; copy it when syncing everything or ux-refs.
refs="$(cd "$(dirname "$0")/.." && pwd)/docs/references/ux"
case " $* " in *" ux-refs "*) mkdir -p "$repo/docs/references/ux" && cp "$refs"/*.md "$repo/docs/references/ux/" && echo "synced references/ux";; esac
