// FDS-21 / FDS-24 / M2.2 (docs/product/SPEC-FRONT-DOOR-SCREENS.md, docs/product/NOTE-FRONT-DOOR-STACK.md).
// Written by qa-tdd before the build; red until apps/front-door and its repo wiring exist.
// Repo-level, no installs: it reads files only. The headless export checks (FDS-21 console and network) need an install and live in the app job.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET_LINE } from "../tools/secret-patterns.mjs";
import { findUnpinned } from "../tools/check-actions-pinned.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP = join(root, "apps/front-door");
const read = (p) => readFileSync(p, "utf8");
const SRC_EXT = /\.(?:[cm]?[jt]sx?|json|html)$/;
const SKIP_DIR = new Set(["node_modules", "dist", ".expo", ".git"]);

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir).sort()) {
    if (SKIP_DIR.has(e)) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const appFiles = () => walk(APP);
const appSources = () => appFiles().filter((p) => SRC_EXT.test(p) && !/package-lock\.json$/.test(p) && !/[\\/]tests[\\/]/.test(p));

test("FDS-21 apps/front-door/package.json exists and is its own package (root has none)", () => {
  assert.ok(existsSync(join(APP, "package.json")), "apps/front-door/package.json is missing");
  assert.ok(!existsSync(join(root, "package.json")), "the root must not get a package.json");
  const pkg = JSON.parse(read(join(APP, "package.json")));
  assert.equal(typeof pkg.name, "string");
});

test("FDS-21 own lockfile path: apps/front-door/package-lock.json, none at the root", () => {
  assert.ok(existsSync(join(APP, "package-lock.json")), "apps/front-door/package-lock.json is missing");
  assert.ok(!existsSync(join(root, "package-lock.json")), "no root lockfile");
});

const BB_PIN = /^github:holroydchase-afk\/building-blocks#(?:[0-9a-f]{40}|v0\.2\.1)$/;

test("FDS-21 pins @holroyd/building-blocks by a full 40-hex commit or the tag v0.2.1, never main", () => {
  const pkg = JSON.parse(read(join(APP, "package.json")));
  const spec = (pkg.dependencies ?? {})["@holroyd/building-blocks"];
  assert.ok(spec, "@holroyd/building-blocks is not a dependency");
  assert.match(spec, BB_PIN, `got ${spec}`);
});

test("FDS-21 M2.3 package.json pins github:holroydchase-afk/building-blocks at commit fa2d047 (BB PR 116, scroll-follow fix, K1)", () => {
  const pkg = JSON.parse(read(join(APP, "package.json")));
  assert.equal((pkg.dependencies ?? {})["@holroyd/building-blocks"], "github:holroydchase-afk/building-blocks#fa2d0471ed0ee864a0fe7439c7face80c80b27b2");
});

test("FDS-21 no token or backend URL anywhere in apps/front-door sources", () => {
  const files = appSources();
  assert.ok(files.length > 0, "apps/front-door has no source files");
  const bad = [];
  for (const f of files) {
    const text = read(f);
    for (const line of text.split("\n")) {
      if (SECRET_LINE.some((re) => re.test(line))) bad.push(`${relative(root, f)}: secret-looking line`);
      if (/\b(?:ghp_|github_pat_|sk-ant-)/.test(line)) bad.push(`${relative(root, f)}: token prefix`);
      // Backend URL: any absolute http(s) URL except well-known doc/schema hosts. UX-R6 adds chaseholroyd.com (the public portfolio
      // site the "Back to chaseholroyd.com" link points at; a plain link, not a backend).
      for (const m of line.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
        if (!/^(?:localhost|127\.0\.0\.1|www\.w3\.org|reactnative\.dev|docs\.expo\.dev|expo\.dev|github\.com|registry\.npmjs\.org|(?:www\.)?chaseholroyd\.com)$/i.test(m[1]))
          bad.push(`${relative(root, f)}: backend URL ${m[0]}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("FDS-24 the production adapter file exists and never imports the fake chat adapter", () => {
  const adapters = appSources().filter((p) => /adapter/i.test(relative(APP, p)) && !/fake|test|stories/i.test(relative(APP, p)));
  assert.ok(adapters.length > 0, "no production adapter file under apps/front-door");
  for (const f of adapters) {
    const text = read(f);
    assert.doesNotMatch(text, /from\s+["'][^"']*fake[^"']*["']|require\(\s*["'][^"']*fake[^"']*["']\s*\)|import\(\s*["'][^"']*fake/i, `${relative(root, f)} imports a fake`);
  }
});

test("FDS-24 first screen source holds the first card's prompt 'Tell me your idea in a few sentences.' (UX-R6 replaces the 'Demo: this runs a pretend pipeline.' sentence)", () => {
  // UX-R6: the first card reads the new prompt plus one short demo line (tested at run time in ux.test.mjs and flow.test.mjs).
  const hits = appSources().filter((p) => /[\\/]src[\\/]flow\.ts$/.test(p) && read(p).includes("Tell me your idea in a few sentences."));
  assert.ok(hits.length === 1, "the new prompt is not in the first card source (src/flow.ts)");
  assert.ok(!read(hits[0]).includes("Demo: this runs a pretend pipeline."), "the old demo sentence is still in src/flow.ts");
});

test("FDS-21 metro.config.js uses watchFolders with ../../tools", () => {
  const p = join(APP, "metro.config.js");
  assert.ok(existsSync(p), "metro.config.js is missing");
  const text = read(p);
  assert.match(text, /watchFolders/);
  assert.match(text, /\.\.\/\.\.\/tools/);
});

test("FDS-21 .gitignore ignores apps/front-door/node_modules and dist", () => {
  const lines = read(join(root, ".gitignore")).split("\n").map((l) => l.trim());
  for (const want of ["apps/front-door/node_modules", "apps/front-door/dist"]) {
    assert.ok(lines.some((l) => l.replace(/\/$/, "") === want), `.gitignore lacks ${want}/`);
  }
});

test("FDS-21 eslint.config.mjs ignores apps/front-door", () => {
  assert.match(read(join(root, "eslint.config.mjs")), /apps\/front-door/);
});

test("FDS-21 tests/check.sh whole-tree claude.ai scan excludes node_modules and dist", () => {
  const line = read(join(root, "tests/check.sh")).split("\n").find((l) => l.includes("claude\\.ai/(artifact|code)/") && l.includes("grep -rnE"));
  assert.ok(line, "whole-tree scan line not found");
  assert.match(line, /--exclude-dir=node_modules/);
  assert.match(line, /--exclude-dir=dist/);
});

test("FDS-21 .github/workflows/front-door.yml: path filter, pinned actions, no deploy step", () => {
  const p = join(root, ".github/workflows/front-door.yml");
  assert.ok(existsSync(p), "front-door.yml is missing");
  const text = read(p);
  for (const path of ["apps/front-door/**", "tools/mvp-front-door.mjs", "tools/secret-patterns.mjs"]) {
    assert.ok(text.includes(path), `path filter lacks ${path}`);
  }
  assert.match(text, /paths:/);
  assert.deepEqual(findUnpinned(text), [], "actions must be pinned by full sha");
  assert.doesNotMatch(text, /deploy-pages|actions\/deploy|upload-pages-artifact|\bgh-pages\b|\bdeploy\b\s*:|name:\s*.*\bdeploy\b/i, "no deploy step");
});

// FDS-CI-1: the five root browser tests must run in CI (front-door.yml), not only locally. Red until the workflow runs them.
const ROOT_BROWSER_TESTS = [
  "front-door-layout.test.mjs",
  "front-door-a11y.test.mjs",
  "front-door-shots.test.mjs",
  "front-door-title.test.mjs",
  "front-door-runner-screen.test.mjs",
];

test("FDS-CI-1 the five root browser test files exist and tests/check.sh does not list them (they run in front-door.yml)", () => {
  for (const f of ROOT_BROWSER_TESTS) assert.ok(existsSync(join(root, "tests", f)), `tests/${f} is missing`);
  const check = read(join(root, "tests/check.sh"));
  for (const f of ROOT_BROWSER_TESTS) assert.ok(!check.includes(f), `tests/check.sh lists ${f}; it runs in front-door.yml instead`);
});

test("FDS-CI-1 front-door.yml installs Playwright chromium for the root tests, pinned like checks.yml, outside the checkout", () => {
  const text = read(join(root, ".github/workflows/front-door.yml"));
  const checks = read(join(root, ".github/workflows/checks.yml"));
  const want = checks.match(/playwright@(\d+\.\d+\.\d+)/);
  assert.ok(want, "checks.yml has no pinned playwright version to mirror");
  assert.ok(text.includes(`playwright@${want[1]}`), `front-door.yml does not install playwright@${want[1]} (the version checks.yml pins)`);
  assert.match(text, /playwright install[^\n]*chromium/, "chromium is not installed");
  assert.match(text, /RUNNER_TEMP/, "Playwright must be installed under RUNNER_TEMP, outside the checkout");
  assert.match(text, /NODE_PATH=[^\n]*RUNNER_TEMP[^\n]*>>\s*"?\$GITHUB_ENV/, "NODE_PATH is not exported to later steps");
  assert.deepEqual(findUnpinned(text), [], "actions must be pinned by full sha");
});

test("FDS-CI-1 front-door.yml runs the five root browser tests from the repo root with CI=true, after apps/front-door npm ci", () => {
  const text = read(join(root, ".github/workflows/front-door.yml"));
  const ci = text.search(/npm ci --ignore-scripts/);
  assert.ok(ci >= 0, "no apps/front-door npm ci step");
  const runStart = text.search(/node --test[^\n]*front-door-(?:layout|a11y|shots|title|runner-screen)/);
  assert.ok(runStart >= 0, "no step runs the root browser tests with node --test");
  assert.ok(runStart > ci, "the root browser tests must run after npm ci");
  for (const f of ROOT_BROWSER_TESTS) assert.ok(text.includes(f), `front-door.yml does not run tests/${f}`);
  // The step that runs them: repo root (working-directory reset) and CI=true.
  const lines = text.split("\n");
  const i = lines.findIndex((l) => /node --test/.test(l) && /front-door-layout/.test(l + lines.slice(lines.indexOf(l), lines.indexOf(l) + 8).join(" ")));
  assert.ok(i >= 0, "run step not found");
  let s = i; while (s > 0 && !/^\s*-\s+(name|run|uses):/.test(lines[s])) s--;
  let e = i + 1; while (e < lines.length && !/^\s*-\s+(name|run|uses):/.test(lines[e])) e++;
  const step = lines.slice(s, e).join("\n");
  assert.match(step, /CI:\s*"?true"?|CI=true/, "the run step does not set CI=true");
  assert.match(step, /working-directory:\s*\.\s*$/m, "the run step must reset working-directory to the repo root (the job default is apps/front-door)");
});

test("FDS-CI-1 front-door.yml stays path-filtered, has no deploy, and permissions are contents: read only", () => {
  const text = read(join(root, ".github/workflows/front-door.yml"));
  for (const path of ["apps/front-door/**", "tools/mvp-front-door.mjs", "tools/secret-patterns.mjs", ".github/workflows/front-door.yml"]) assert.ok(text.includes(path), `path filter lacks ${path}`);
  for (const f of ROOT_BROWSER_TESTS) assert.ok(text.includes(`tests/${f}`), `path filter lacks tests/${f}`);
  assert.match(text, /^permissions:\s*\n\s+contents:\s*read\s*$/m, "permissions must be contents: read");
  const perm = text.match(/^permissions:\s*\n((?:[ \t]+\S.*\n?)+)/m);
  assert.deepEqual(perm[1].trim().split("\n").map((l) => l.trim()), ["contents: read"], "permissions must hold contents: read only");
  assert.doesNotMatch(text, /deploy-pages|actions\/deploy|upload-pages-artifact|\bgh-pages\b|\bdeploy\b\s*:|name:\s*.*\bdeploy\b/i, "no deploy step");
});
