#!/usr/bin/env bash
# Keep the private mvp-sandbox repo's tools/ identical to this repo's tools/ (one source of truth: here).
# Usage: scripts/sync-mvp-sandbox.sh /path/to/mvp-sandbox [--check]
#   no flag   copy the tools in templates/mvp-sandbox-tools.txt plus everything they import; remove other *.mjs in tools/
#   --check   change nothing; exit 1 and name every missing, differing or extra file (for CI or a morning check)
# Exit 0 clean or synced; 2 usage error. Files outside the sandbox's tools/ (stages.json, ideas/, workflows) are never touched.
set -euo pipefail
usage() { echo "usage: sync-mvp-sandbox.sh /path/to/mvp-sandbox [--check]" >&2; exit 2; }
[ "$#" -ge 1 ] && [ "$#" -le 2 ] || usage
repo="$1"; mode="sync"
if [ "$#" -eq 2 ]; then [ "$2" = "--check" ] && mode="check" || usage; fi
[ -d "$repo/tools" ] || { echo "no tools/ folder in $repo: is that the mvp-sandbox clone?" >&2; exit 2; }
here="$(cd "$(dirname "$0")/.." && pwd)"
src="$here/tools"; dest="$repo/tools"
roots=$(sed -E 's/#.*//; s/[[:space:]]+//g' "$here/templates/mvp-sandbox-tools.txt" | grep -v '^$' || true)
declare -A want
queue=($roots)
while [ "${#queue[@]}" -gt 0 ]; do
  t="${queue[0]}"; queue=("${queue[@]:1}")
  [ -n "${want[$t]:-}" ] && continue
  [ -f "$src/$t.mjs" ] || { echo "templates/mvp-sandbox-tools.txt names $t but tools/$t.mjs does not exist" >&2; exit 2; }
  want[$t]=1
  for d in $(grep -oE '(from|spawns) "\./[A-Za-z0-9_-]+\.mjs"' "$src/$t.mjs" | sed -E 's/(from|spawns) "\.\/(.*)\.mjs"/\2/' | sort -u); do queue+=("$d"); done
done
drift=0
for t in $(printf '%s\n' "${!want[@]}" | sort); do
  if [ ! -f "$dest/$t.mjs" ]; then echo "missing: tools/$t.mjs"; drift=1; [ "$mode" = sync ] && cp "$src/$t.mjs" "$dest/$t.mjs"
  elif ! cmp -s "$src/$t.mjs" "$dest/$t.mjs"; then echo "differs: tools/$t.mjs"; drift=1; [ "$mode" = sync ] && cp "$src/$t.mjs" "$dest/$t.mjs"
  fi
done
for f in "$dest"/*.mjs; do
  [ -e "$f" ] || continue
  n="$(basename "$f" .mjs)"
  if [ -z "${want[$n]:-}" ]; then echo "extra: tools/$n.mjs"; drift=1; [ "$mode" = sync ] && rm "$f"; fi
done
if [ "$mode" = check ]; then [ "$drift" -eq 0 ] || exit 1; else [ "$drift" -eq 0 ] && echo "already in sync" || echo "synced"; fi
