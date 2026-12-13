// Reads a file from a building-blocks checkout as COMMITTED (origin/main when the checkout has it, else HEAD),
// so the studio suite never depends on that checkout's working tree or branch. Returns a Buffer, or null.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

export function bbReferenceFile(dir, path) {
  if (!existsSync(dir)) return null;
  for (const ref of ["origin/main", "HEAD"]) {
    const r = spawnSync("git", ["show", `${ref}:${path}`], { cwd: dir, maxBuffer: 16 * 1024 * 1024 });
    if (r.status === 0) return r.stdout;
  }
  return null;
}
