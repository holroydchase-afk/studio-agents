// FDT-13 (docs/product/SPEC-FRONT-DOOR-TOPBAR.md M4.4): the web export's HTML title reads "MVP-o-matic front door".
// Written by qa-tdd before the build. Exports the web build to a temp folder and reads the real dist/index.html.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "apps/front-door");

test("FDT-13 the exported index.html <title> is 'MVP-o-matic front door'", { timeout: 300000 }, () => {
  const out = mkdtempSync(join(tmpdir(), "fd-title-"));
  try {
    const ex = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", out], { cwd: app, encoding: "utf8", timeout: 240000, env: { ...process.env, CI: "1" } });
    assert.equal(ex.status, 0, `expo export failed:\n${(ex.stdout ?? "").slice(-800)}\n${(ex.stderr ?? "").slice(-800)}`);
    assert.ok(existsSync(join(out, "index.html")), "the export has an index.html");
    const html = readFileSync(join(out, "index.html"), "utf8");
    const titles = [...html.matchAll(/<title[^>]*>([\s\S]*?)<\/title>/gi)].map((m) => m[1].trim());
    assert.deepEqual(titles, ["MVP-o-matic front door"]);
  } finally { rmSync(out, { recursive: true, force: true }); }
});
