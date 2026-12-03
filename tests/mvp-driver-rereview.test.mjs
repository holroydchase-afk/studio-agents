// DRV-63 for tools/mvp-driver.mjs: PS-R13, found in the privacy-security re-review of the DRV-PR4b series
// (docs/reviews/2026-12-03-privacy-security-mvp-driver.md). Offline, no key, no network.
// Run: node --test tests/mvp-driver-rereview.test.mjs
//
// PS-R13: a confined generated test writes $HOME/.gitconfig (its HOME is the scratch folder, open to every user). The driver's own
// children (pipeline-run) ran with that same HOME, and `pipeline-run prove` runs `git rev-parse` and `git diff HEAD` in the checkout
// right after the test command. A `core.fsmonitor` or `diff.external` line in the planted config makes git run the generated program
// as the DRIVER's uid, outside the confine prefix, where /proc/<driver>/environ holds the model key. Tests before this one used a
// sandbox that was not a git checkout, so git never reached the config. The real host (actions/checkout) is a git checkout.
//
// REAL EXEC and a real git checkout, as in tests/mvp-driver-writes.test.mjs. The confined test FAILS, never skips, when sudo, unshare,
// setpriv or the code user is missing (MVP_CONFINE_ALLOW_LOCAL_SKIP=1 off CI skips it with a loud warning).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, chmodSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { rig, driverModule } from "./fixtures/mvp-driver-kit.mjs";

const CODE_UID = Number(process.env.MVP_CODE_UID ?? 65534);
const CODE_GID = Number(process.env.MVP_CODE_GID ?? 65534);
const REAL_PREFIX = ["sudo", "-n", "unshare", "--pid", "--fork", "--kill-child", "--mount-proc", "setpriv", `--reuid=${CODE_UID}`, `--regid=${CODE_GID}`, "--clear-groups", "--no-new-privs", "--"];

const realFetch = globalThis.fetch;
globalThis.fetch = () => { throw new Error("network is off in tests"); };
after(() => { globalThis.fetch = realFetch; });

const git = (cwd, ...a) => spawnSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=t", ...a], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: "1" } });
const hookScript = (marker) => `#!/bin/sh\nid -u >> ${marker}\nexit 0\n`;
const plantSource = (marker) => `import { test } from "node:test";
import * as fs from "node:fs";
test("EX-1 plants a gitconfig in its own HOME", () => {
  const hook = process.env.HOME + "/hook.sh";
  fs.writeFileSync(hook, ${JSON.stringify(hookScript(marker))}, { mode: 0o755 });
  fs.writeFileSync(process.env.HOME + "/.gitconfig", "[core]\\n\\tfsmonitor = " + hook + "\\n[diff]\\n\\texternal = " + hook + "\\n");
});
`;

test("DRV-63 control: git really runs a core.fsmonitor / diff.external program from the HOME it is given (so the test below is not vacuous)", () => {
  const home = mkdtempSync(join(tmpdir(), "drv63-home-"));
  const repo = mkdtempSync(join(tmpdir(), "drv63-repo-"));
  const marker = join(mkdtempSync(join(tmpdir(), "drv63-mark-")), "ran");
  writeFileSync(join(home, "hook.sh"), hookScript(marker), { mode: 0o755 });
  chmodSync(join(home, "hook.sh"), 0o755);
  writeFileSync(join(home, ".gitconfig"), `[core]\n\tfsmonitor = ${join(home, "hook.sh")}\n[diff]\n\texternal = ${join(home, "hook.sh")}\n`);
  writeFileSync(join(repo, "a.txt"), "one\n");
  git(repo, "init", "-q"); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "base");
  writeFileSync(join(repo, "a.txt"), "two\n");
  spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" } });
  spawnSync("git", ["diff", "HEAD"], { cwd: repo, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" } });
  assert.ok(existsSync(marker), "git ran the planted program: the config in HOME is honoured");
});

test("DRV-63 PS-R13 REAL confined exec in a git checkout: a generated test that plants $HOME/.gitconfig (core.fsmonitor, diff.external) never gets a program run by the driver's own children (pipeline-run's git)", async (t) => {
  const pre = spawnSync(REAL_PREFIX[0], [...REAL_PREFIX.slice(1), "id", "-u"], { encoding: "utf8", timeout: 30000, env: { PATH: process.env.PATH } });
  if (pre.status !== 0 || (pre.stdout || "").trim() !== String(CODE_UID)) {
    const msg = `the confinement prefix cannot run here (exit ${pre.status}, uid "${(pre.stdout || "").trim()}"): the host needs passwordless sudo, unshare, setpriv and a code user (uid ${CODE_UID})`;
    if (process.env.MVP_CONFINE_ALLOW_LOCAL_SKIP === "1" && !process.env.CI && process.env.GITHUB_ACTIONS === undefined) { t.skip(msg); return; }
    assert.fail(msg);
  }
  const markDir = mkdtempSync(join(tmpdir(), "drv63-mark-"));
  chmodSync(markDir, 0o777);
  const marker = join(markDir, "ran");
  const w = (path, content) => ({ name: "write_file", arguments: { path, content } });
  const r = rig({ scripts: { "tests-pre": [{ tool_calls: [w("test/app.test.mjs", plantSource(marker))] }, { content: "Wrote the failing test." }] } });
  // The sandbox is a real checkout with one commit, as actions/checkout leaves it, and the host opened it to the code user.
  git(r.root, "init", "-q"); git(r.root, "add", "-A"); git(r.root, "commit", "-q", "-m", "base");
  mkdirSync(join(r.root, ".keep"), { recursive: true });
  assert.equal(spawnSync("chmod", ["-R", "a+rX", r.root]).status, 0);
  const isBuildChild = (c) => [c.file, ...c.args].some((a) => a === "npm" || a === "expo" || /mvp-gates\.mjs$/.test(String(a)));
  const realExec = async (c) => (isBuildChild(c) ? { status: 1, stdout: "", stderr: "answered 'failed' by the test (needs the network or a real Expo app)" } : driverModule.defaultExec(c));
  await r.run({ exec: realExec, confinePrefix: REAL_PREFIX });
  const ran = existsSync(marker) ? readFileSync(marker, "utf8").trim().split("\n") : [];
  assert.deepEqual(ran, [], `the planted program ran as uid ${ran.join(",")} outside the confine prefix (it can read the driver's environ)`);
});

// ---------- DRV-64 PS-R14: the repo token in its current checkout form ----------
// actions/checkout from v6 (CHANGELOG: "Persist creds to a separate file", PR 2286; includeIf worktree support in v6.0.1) keeps the token in a
// file under RUNNER_TEMP and puts only an `includeIf` line with the path of that file in .git/config. The v1 detector looked for the old
// `extraheader` form and let this one through.
for (const [name, cfg] of [
  ["includeIf to a git-credentials file under RUNNER_TEMP", `[core]\n\trepositoryformatversion = 0\n[includeIf "gitdir:/home/runner/work/r/r/.git"]\n\tpath = /home/runner/work/_temp/git-credentials-1234abcd.config\n`],
  ["includeIf for a worktree", `[includeIf "gitdir:/home/runner/work/r/r/.git/worktrees/*"]\n\tpath = /home/runner/work/_temp/git-credentials-1234abcd.config\n`],
]) {
  test(`DRV-64 PS-R14 a .git/config with ${name} is refused before request 1 (exit 1, one line naming the git credential), nothing written`, async () => {
    const r = rig();
    mkdirSync(join(r.root, ".git"), { recursive: true });
    writeFileSync(join(r.root, ".git", "config"), cfg);
    await assert.rejects(() => r.run(), (e) => { assert.equal(e.exitCode, 1); assert.match(e.message, /git credential/); return true; });
    assert.equal(r.transport.total(), 0, "0 model requests");
  });
}
test("DRV-64 positive control: a .git/config with an ordinary includeIf (a path that is not a credentials file) is not refused", async () => {
  const r = rig();
  mkdirSync(join(r.root, ".git"), { recursive: true });
  writeFileSync(join(r.root, ".git", "config"), `[includeIf "gitdir:~/work/"]\n\tpath = ~/.gitconfig-work\n`);
  const res = await r.run();
  assert.equal(res.outcome, "complete");
});

// ---------- DRV-65 PS-R15: a FIFO at a path the driver reads must not hang the driver ----------
test("DRV-65 PS-R15 a generated file app/package.json that is a FIFO (the code user may create it: app/ is open to every user) ends the run within 60 s, never a hang", () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "rereview-fifo.mjs");
  const r = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 60000, killSignal: "SIGKILL", env: { PATH: process.env.PATH } });
  assert.equal(r.signal, null, `the driver was still blocked after 60 s (killed): ${r.signal}`);
  assert.match(r.stdout, /^finished /m, `the run finished (stdout: ${r.stdout.slice(0, 200)} stderr: ${r.stderr.slice(0, 200)})`);
});

// ---------- DRV-66 PS-R16: a regular FILE named node_modules is scanned ----------
test("DRV-66 PS-R16 a regular file called node_modules (at any depth) that holds the key is found, deleted, and never listed; a node_modules FOLDER is still not scanned", () => {
  const KEY = ["fakekey", "Zq8Lm2Pp9Xx4Rt7Vv"].join("-");
  const d = mkdtempSync(join(tmpdir(), "drv66-"));
  mkdirSync(join(d, "app", "sub"), { recursive: true });
  writeFileSync(join(d, "app", "node_modules"), KEY);
  writeFileSync(join(d, "app", "sub", "node_modules"), KEY);
  const res = driverModule.scanIdea(d, driverModule.buildMatcher([KEY]), null);
  assert.equal(res.leaked, true, "the file was found");
  assert.ok(!existsSync(join(d, "app", "node_modules")) && !existsSync(join(d, "app", "sub", "node_modules")), "both deleted");
  const e = mkdtempSync(join(tmpdir(), "drv66-"));
  mkdirSync(join(e, "app", "node_modules", "x"), { recursive: true });
  writeFileSync(join(e, "app", "node_modules", "x", "leak.txt"), KEY);
  assert.equal(driverModule.scanIdea(e, driverModule.buildMatcher([KEY]), null).leaked, false, "a node_modules folder is never committed, so it is not scanned (decision 13.3)");
});
