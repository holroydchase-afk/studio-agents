// LINT-1..10: the studio ESLint gate (docs/product/SPEC-ESLINT.md).
// ESLint-running cases skip when templates/lint/node_modules/eslint is absent,
// unless LINT_REQUIRE=1 (CI), which turns the skip into a failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lintDir = path.join(root, 'templates/lint');
const eslintBin = path.join(lintDir, 'node_modules/eslint/bin/eslint.js');
const configSrc = path.join(lintDir, 'eslint.config.mjs');
const required = process.env.LINT_REQUIRE === '1';
const haveEslint = fs.existsSync(eslintBin);
const skipEslint = !haveEslint && !required ? 'eslint not installed in templates/lint (set LINT_REQUIRE=1 to fail)' : false;

function needEslint() {
  assert.ok(haveEslint, 'templates/lint/node_modules/eslint is missing (LINT_REQUIRE=1)');
}

// Build a temp project, run eslint --format json, return { code, results }.
function project({ deps = [], files = {}, local, env = {}, args = [] }) {
  needEslint();
  assert.ok(fs.existsSync(configSrc), 'templates/lint/eslint.config.mjs does not exist yet');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-'));
  const dependencies = Object.fromEntries(deps.map((d) => [d, '*']));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fx', type: 'module', dependencies }));
  fs.copyFileSync(configSrc, path.join(dir, 'eslint.config.mjs'));
  if (local !== undefined) fs.writeFileSync(path.join(dir, 'eslint.studio-local.mjs'), local);
  fs.symlinkSync(path.join(lintDir, 'node_modules'), path.join(dir, 'node_modules'));
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), body);
  }
  const runEnv = { ...process.env, ...env };
  if (!('STUDIO_LINT_STRICT' in env)) delete runEnv.STUDIO_LINT_STRICT;
  const run = (extra) => {
    try {
      return { code: 0, out: execFileSync('node', [eslintBin, ...extra], { cwd: dir, env: runEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (e) {
      return { code: e.status, out: String(e.stdout || ''), err: String(e.stderr || '') };
    }
  };
  const r = run(['--format', 'json', ...args, '.']);
  let results = [];
  try { results = JSON.parse(r.out); } catch { assert.fail(`eslint did not emit JSON (exit ${r.code}): ${r.err}`); }
  const rules = (file) => {
    const p = run(['--print-config', file]);
    return JSON.parse(p.out).rules || {};
  };
  return { code: r.code, results, rules, dir };
}
const msgs = (res, file) => (res.find((r) => path.basename(r.filePath) === file || r.filePath.endsWith(file))?.messages) || [];

const UNUSED = 'const unused = 1;\nexport {};\n';

test('LINT-1: plain JS unused var warns, exit 0', { skip: skipEslint }, () => {
  const p = project({ files: { 'a.js': UNUSED } });
  const m = msgs(p.results, 'a.js').find((x) => x.ruleId === 'no-unused-vars');
  assert.ok(m, 'no-unused-vars finding expected');
  assert.equal(m.severity, 1);
  assert.equal(p.code, 0);
});

test('LINT-2: ts any warns; js has no typescript rules', { skip: skipEslint }, () => {
  const p = project({ files: { 'a.ts': 'export const x: any = 1;\n', 'b.js': UNUSED } });
  const m = msgs(p.results, 'a.ts').find((x) => x.ruleId === '@typescript-eslint/no-explicit-any');
  assert.ok(m && m.severity === 1);
  const jsRules = Object.keys(p.rules('b.js'));
  assert.equal(jsRules.filter((r) => r.startsWith('@typescript-eslint/')).length, 0);
});

test('LINT-3: STUDIO_LINT_STRICT=1 makes findings errors, exit 1', { skip: skipEslint }, () => {
  const p = project({ files: { 'a.js': UNUSED, 'a.ts': 'export const x: any = 1;\n' }, env: { STUDIO_LINT_STRICT: '1' } });
  assert.equal(msgs(p.results, 'a.js').find((x) => x.ruleId === 'no-unused-vars').severity, 2);
  assert.equal(msgs(p.results, 'a.ts').find((x) => x.ruleId === '@typescript-eslint/no-explicit-any').severity, 2);
  assert.equal(p.code, 1);
});

const HOOKS = {
  'c.jsx': `import { useState, useEffect } from 'react';
export function A({ on }) {
  if (on) { useState(0); }
  return null;
}
export function B() {
  const [s, setS] = useState(0);
  useEffect(() => { setS(1); }, []);
  return s;
}
`,
};
test('LINT-4: react hooks rules with react dep, absent without', { skip: skipEslint }, () => {
  const withReact = project({ deps: ['react'], files: HOOKS });
  const ids = msgs(withReact.results, 'c.jsx').map((m) => m.ruleId);
  assert.ok(ids.includes('react-hooks/rules-of-hooks'), `got ${ids}`);
  assert.ok(ids.includes('react-hooks/set-state-in-effect'), `got ${ids}`);
  const without = project({ files: HOOKS });
  const r = without.rules('c.jsx');
  assert.ok(!('react-hooks/rules-of-hooks' in r));
  assert.ok(!('react-hooks/set-state-in-effect' in r));
  assert.ok(!msgs(without.results, 'c.jsx').some((m) => String(m.ruleId).startsWith('react-hooks/')));
});

const RN = { 'd.jsx': "export const A = () => <View style={{ margin: 1 }} />;\n" };
test('LINT-5: react-native/no-inline-styles with react-native or expo, absent otherwise', { skip: skipEslint }, () => {
  for (const dep of ['react-native', 'expo']) {
    const p = project({ deps: [dep], files: RN });
    assert.ok(msgs(p.results, 'd.jsx').some((m) => m.ruleId === 'react-native/no-inline-styles'), `${dep}`);
  }
  const none = project({ files: RN });
  assert.ok(!('react-native/no-inline-styles' in none.rules('d.jsx')));
});

test('LINT-6: eslint.studio-local.mjs can turn a rule off', { skip: skipEslint }, () => {
  const local = "export default [{ rules: { 'no-unused-vars': 'off' } }];\n";
  const p = project({ files: { 'a.js': UNUSED }, local });
  assert.ok(!msgs(p.results, 'a.js').some((m) => m.ruleId === 'no-unused-vars'));
  const single = project({ files: { 'a.js': UNUSED }, local: "export default { rules: { 'no-unused-vars': 'off' } };\n" });
  assert.ok(!msgs(single.results, 'a.js').some((m) => m.ruleId === 'no-unused-vars'));
});

test('LINT-7: ignored paths are never linted', { skip: skipEslint }, () => {
  const files = { 'src/ok.js': UNUSED, 'x.min.js': UNUSED };
  for (const d of ['node_modules_x', 'dist', 'build', 'coverage', '.expo', 'ios', 'android', '.next']) files[`${d}/bad.js`] = UNUSED;
  files['node_modules/pkg/bad.js'] = UNUSED;
  const p = project({ files });
  const linted = p.results.map((r) => path.relative(p.dir, r.filePath));
  assert.ok(linted.includes('src/ok.js'), 'src/ok.js must be linted');
  for (const f of linted.filter((f) => f !== 'src/ok.js' && f !== 'eslint.config.mjs')) {
    if (f === 'node_modules_x/bad.js') continue; // control: a non-ignored dir
    assert.fail(`should be ignored: ${f}`);
  }
  assert.ok(linted.includes('node_modules_x/bad.js'), 'control dir must be linted');
});

test('LINT-8: manifest entries and reusable workflow', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'templates/manifest.json'), 'utf8'));
  const cfg = m.entries.find((e) => e.dest === 'eslint.config.mjs');
  assert.ok(cfg, 'manifest lacks eslint.config.mjs');
  assert.equal(cfg.policy, 'managed');
  assert.equal(cfg.src, 'templates/lint/eslint.config.mjs');
  const wf = m.entries.find((e) => e.dest === '.github/workflows/lint.yml');
  assert.ok(wf, 'manifest lacks lint.yml');
  assert.equal(wf.policy, 'seed');
  for (const e of [cfg, wf]) assert.ok(fs.existsSync(path.join(root, e.src)), `missing source ${e.src}`);
  const y = fs.readFileSync(path.join(lintDir, 'lint.yml'), 'utf8');
  assert.match(y, /workflow_call:/);
  assert.match(y, /working-directory:/);
  assert.match(y, /strict:/);
  assert.match(y, /npm ci/);
  assert.match(y, /STUDIO_LINT_STRICT:.*strict/);
});

test('LINT-9: template package.json pins eslint 9 and lists the plugins', () => {
  const dev = JSON.parse(fs.readFileSync(path.join(lintDir, 'package.json'), 'utf8')).devDependencies;
  assert.match(dev.eslint, /^\^9\./);
  for (const k of ['typescript-eslint', '@eslint/js', 'globals', 'eslint-plugin-react-hooks', 'eslint-plugin-react-native']) assert.ok(dev[k], k);
});

test('LINT-10: CI job lint-config runs with LINT_REQUIRE=1', () => {
  const y = fs.readFileSync(path.join(root, '.github/workflows/checks.yml'), 'utf8');
  const i = y.search(/^ {2}lint-config:/m);
  assert.ok(i >= 0, 'checks.yml has no lint-config job');
  const rest = y.slice(i + 1);
  const next = rest.search(/^ {2}[a-z][\w-]*:/m);
  const job = next >= 0 ? rest.slice(0, next) : rest;
  assert.match(job, /LINT_REQUIRE:\s*['"]?1/);
  assert.match(job, /templates\/lint/);
  assert.match(job, /npm ci/);
  assert.match(job, /lint-config\.test\.mjs/);
});

// ---- Post-build tests (qa-tdd): LINT-11..14 ----
function jobBlock(name) {
  const y = fs.readFileSync(path.join(root, '.github/workflows/checks.yml'), 'utf8');
  const i = y.search(new RegExp(`^ {2}${name}:`, 'm'));
  assert.ok(i >= 0, `checks.yml has no ${name} job`);
  const rest = y.slice(i + 1);
  const next = rest.search(/^ {2}[a-z][\w-]*:/m);
  return next >= 0 ? rest.slice(0, next) : rest;
}

test('LINT-11: repo lints itself via the shared config (plus only the documented front-door ignore) with zero errors', { skip: skipEslint }, () => {
  needEslint();
  const rootCfg = fs.readFileSync(path.join(root, 'eslint.config.mjs'), 'utf8');
  assert.match(rootCfg, /templates\/lint\/eslint\.config\.mjs/);
  // The root config is the shared config plus exactly one documented ignore: apps/front-door is its own
  // package (its own TypeScript setup, checked by front-door.yml). No other ignore, rule, plugin or files entry.
  return import(pathToFileURL(path.join(root, 'eslint.config.mjs')).href + `?t=${Date.now()}`).then(async (rootMod) => {
    const shared = (await import(pathToFileURL(configSrc).href)).default;
    const sharedArr = Array.isArray(shared) ? shared : [shared];
    const cfg = rootMod.default;
    assert.ok(Array.isArray(cfg), 'root config must export an array');
    assert.deepEqual(cfg[0], { ignores: ['apps/front-door/**'] }, 'the only root-level entry allowed is the front-door ignore');
    assert.deepEqual(cfg.slice(1), sharedArr, 'root config must otherwise be exactly the shared config');
    const code = rootCfg.split('\n').filter((l) => !/^\s*(\/\/.*)?$/.test(l)).join('\n');
    assert.doesNotMatch(code, /rules\s*:|plugins\s*:|files\s*:/, 'root config must have no rules of its own');
    assert.equal((code.match(/ignores\s*:/g) || []).length, 1, 'exactly one ignores entry');
    lintRepo();
  });
  function lintRepo() {
  const bin = path.join(lintDir, 'node_modules/.bin/eslint');
  assert.ok(fs.existsSync(bin), 'templates/lint/node_modules/.bin/eslint missing');
  let out; let status = 0;
  try { out = execFileSync(bin, ['--format', 'json', '.'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { status = e.status; out = String(e.stdout || ''); }
  assert.equal(status, 0, 'eslint exited non-zero');
  const res = JSON.parse(out);
  assert.equal(res.reduce((n, r) => n + r.errorCount, 0), 0);
  assert.ok(res.length > 0, 'eslint linted no files');
  }
});

test('LINT-12: .nvmrc major matches the node-version in checks.yml and lint.yml', () => {
  const major = fs.readFileSync(path.join(root, '.nvmrc'), 'utf8').trim().replace(/^v/, '').split('.')[0];
  assert.match(major, /^\d+$/);
  for (const f of ['.github/workflows/checks.yml', 'templates/lint/lint.yml']) {
    const vs = [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/node-version:\s*['"]?v?(\d+)/g)].map((m) => m[1]);
    assert.ok(vs.length > 0, `${f} has no node-version`);
    for (const v of vs) assert.equal(v, major, `${f} node-version ${v} != .nvmrc ${major}`);
  }
});

test('LINT-13: lint README documents strict mode, local overrides and the TypeScript limit', () => {
  const t = fs.readFileSync(path.join(lintDir, 'README.md'), 'utf8');
  assert.match(t, /STUDIO_LINT_STRICT/);
  assert.match(t, /eslint\.studio-local\.mjs/);
  assert.match(t, /TypeScript below 6\.1/);
});

test('LINT-14: checks.yml lint-config job runs the self-lint step', () => {
  const job = jobBlock('lint-config');
  assert.match(job, /^\s*-?\s*run:\s*templates\/lint\/node_modules\/\.bin\/eslint \.\s*$/m);
});

// ---- Strict-mode ergonomics (qa-tdd, red first): LINT-15..17 ----
test('LINT-15: empty catch does not warn; empty if block still warns', { skip: skipEslint }, () => {
  const files = {
    'e1.js': 'try { JSON.parse("{"); } catch {}\nexport {};\n',
    'e2.js': 'try { JSON.parse("{"); } catch (e) {}\nexport {};\n',
    'e3.js': 'const x = Math.random();\nif (x) {}\nexport {};\n',
  };
  const p = project({ files });
  for (const f of ['e1.js', 'e2.js']) {
    assert.ok(!msgs(p.results, f).some((m) => m.ruleId === 'no-empty'), `${f}: empty catch must not warn`);
  }
  assert.ok(msgs(p.results, 'e3.js').some((m) => m.ruleId === 'no-empty'), 'empty if block must still warn');
});

test('LINT-16: unused catch param and _-prefixed names do not warn; plain unused still does', { skip: skipEslint }, () => {
  const files = {
    'u1.js': 'try { JSON.parse("{"); } catch (err) { console.log("bad"); }\nexport {};\n',
    'u2.js': 'const _x = 1;\nexport function f(_a, b) { return b; }\n',
    'u3.js': UNUSED,
  };
  const p = project({ files });
  const unused = (f) => msgs(p.results, f).filter((m) => m.ruleId === 'no-unused-vars');
  assert.equal(unused('u1.js').length, 0, 'unused catch parameter must not warn');
  assert.equal(unused('u2.js').length, 0, 'underscore-prefixed var/arg must not warn');
  assert.ok(unused('u3.js').length > 0, 'plain unused variable must still warn');
});

test('LINT-17: eslint.studio-local.mjs is read from process.cwd(), not next to the config', { skip: skipEslint }, () => {
  needEslint();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fx', type: 'module' }));
  fs.mkdirSync(path.join(dir, 'cfg'));
  fs.copyFileSync(configSrc, path.join(dir, 'cfg/eslint.config.mjs'));
  fs.symlinkSync(path.join(lintDir, 'node_modules'), path.join(dir, 'node_modules'));
  fs.symlinkSync(path.join(lintDir, 'node_modules'), path.join(dir, 'cfg/node_modules'));
  fs.writeFileSync(path.join(dir, 'eslint.studio-local.mjs'), "export default [{ rules: { 'no-unused-vars': 'off' } }];\n");
  fs.writeFileSync(path.join(dir, 'a.js'), UNUSED);
  const env = { ...process.env };
  delete env.STUDIO_LINT_STRICT;
  let out = ''; let err = '';
  try {
    out = execFileSync('node', [eslintBin, '-c', 'cfg/eslint.config.mjs', '--format', 'json', 'a.js'], { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) { out = String(e.stdout || ''); err = String(e.stderr || ''); }
  let res = [];
  try { res = JSON.parse(out); } catch { assert.fail(`eslint did not emit JSON: ${err}`); }
  assert.ok(!msgs(res, 'a.js').some((m) => m.ruleId === 'no-unused-vars'), 'cwd-level local file must turn no-unused-vars off');
});

// ---- Post-build tests (qa-tdd): LINT-18..19 ----
test('LINT-18: rest-sibling destructuring does not warn; plain unused var still does', { skip: skipEslint }, () => {
  const files = {
    'r1.js': 'const o = { a: 1, b: 2 };\nconst { a, ...rest } = o;\nconsole.log(rest);\nexport {};\n',
    'r2.js': UNUSED,
  };
  const p = project({ files });
  const unused = (f) => msgs(p.results, f).filter((m) => m.ruleId === 'no-unused-vars');
  assert.equal(unused('r1.js').length, 0, 'unused sibling of a used rest element must not warn');
  assert.ok(unused('r2.js').length > 0, 'plain unused variable must still warn');
});

test('LINT-19: repo self-lint is clean under STUDIO_LINT_STRICT=1 and checks.yml sets it', { skip: skipEslint }, () => {
  needEslint();
  const bin = path.join(lintDir, 'node_modules/.bin/eslint');
  let code = 0; let out = '';
  try {
    out = execFileSync(bin, ['--max-warnings', '0', '.'], { cwd: root, env: { ...process.env, STUDIO_LINT_STRICT: '1' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) { code = e.status; out = String(e.stdout || '') + String(e.stderr || ''); }
  assert.equal(code, 0, `strict self-lint must exit 0:\n${out.slice(0, 1500)}`);
  const yml = fs.readFileSync(path.join(root, '.github/workflows/checks.yml'), 'utf8');
  assert.match(yml, /^\s*STUDIO_LINT_STRICT:\s*'1'\s*$/m);
});
