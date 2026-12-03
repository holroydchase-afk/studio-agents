// DRV-60..62 for tools/mvp-driver.mjs: the three small privacy-security findings of the closing PR (DRV-PR4b-5, step M1.4.5,
// docs/product/SPEC-MVP-DRIVER.md sections 13.4 and 13.5; docs/reviews/2026-12-03-privacy-security-mvp-driver.md PS-R10, PS-R11, PS-R12).
// Offline, no key, no network. Every fake secret is built at run time (the kit's KEY). Run: node --test tests/mvp-driver-low.test.mjs
//
// PINNED API (no new exports; the spec is open on how, so these tests only pin behaviour):
//   egressGuard({ hosts, transport }) -> transport'   (exists)  PS-R10, DRV-60: a request is passed on only when ALL hold:
//     scheme is https (any letter case), port is absent or 443 (":443" passes; ":80", ":8443" and any other port are refused), the host
//     equals an allowed host after the URL parser's own case and fullwidth (IDNA) normalising, and the authority holds no userinfo and no
//     percent-escape. Everything else throws a ONE-LINE Error BEFORE the inner transport is called. DECISION for the engineer (the task
//     said "%2e stays denied"; today it PASSES, the URL parser decodes it to the allowed host, see the red output): refuse any "%" in
//     the authority, because a stages file never needs one. The trailing-dot host ("api.example.test.") stays refused.
//   runDriver / main(argv, deps) PS-R11, DRV-61:
//     (a) resuming a stopped run refuses with exitCode 1 and a one-line message that holds the fixed word "stopped" and NONE of the
//         ledger's stop_reason text (it is idea- or model-derived; the reason stays in the receipt). A plan-limit may still say how to clear it.
//     (b) a staff-pm cut whose WHY held the key: receipt.outcome_reason, INTAKE.json reason and the card's reason are exactly
//         "the staff PM cut this idea" (today they read "... [redacted] ...": the fallback in finalize is dead code).
//   runDriver({ maxTotalUsd }) PS-R12, DRV-62: a stage's cap is the smaller of its own max_cost_usd and what the total leaves
//     (maxTotalUsd - spent so far). The clamp is by stage, so the stage runs on in the model loop with the smaller cap: the request that
//     crosses it is the last one (the agent-runner stops when cost > cap, so the run can still end up to ONE REQUEST over the total,
//     never one stage cap over). Which implementation is free; the test counts requests at the transport.
// Which tests were red for which reason, and which were already green, is in the run log docs/runs/2026-12-03-qa-tdd-drv-pr4b-5.md.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KEY, HOST, SPEC, TEST_TURN, rig, runnerOver, driverModule } from "./fixtures/mvp-driver-kit.mjs";

let strayFetch = 0;
globalThis.fetch = () => { strayFetch++; throw new Error("network is off in tests"); };
after(() => { assert.equal(strayFetch, 0, "no global fetch"); });

// ---------- DRV-60 / PS-R10 egressGuard pins the scheme and the port ----------
const ALLOWED = "api.example.test";
const guard = () => {
  assert.equal(typeof driverModule.egressGuard, "function", `tools/mvp-driver.mjs must export egressGuard() (${driverModule.__missing ?? "not exported yet"})`);
  const sentTo = [];
  const g = driverModule.egressGuard({ hosts: [ALLOWED], transport: async (q) => { sentTo.push(q.url); return { status: 200, body: {} }; } });
  return { g, sentTo };
};
const q = (url) => ({ url, method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: { model: "m" } });
const refused = async (g, url) => {
  let err = null;
  try { await g(q(url)); } catch (e) { err = e; }
  assert.ok(err, `${url} must be refused`);
  assert.equal(String(err.message).split("\n").length, 1, "one line");
  assert.ok(!String(err.message).includes(KEY), "the refusal never prints the key");
};

test("DRV-60 egressGuard: http:// and a port other than 443 are refused before sending; https with no port or :443 passes", async () => {
  const { g, sentTo } = guard();
  for (const ok of [`https://${ALLOWED}/`, `https://${ALLOWED}:443/`, `https://${ALLOWED}/v1/chat/completions`, `https://${ALLOWED}:443/v1/chat/completions`]) await g(q(ok));
  assert.equal(sentTo.length, 4, "the four https/443 requests went through");
  for (const bad of [`http://${ALLOWED}/`, `https://${ALLOWED}:8443/`, `https://${ALLOWED}:80/`, `https://${ALLOWED}:444/`, `https://${ALLOWED}:0/`, `http://${ALLOWED}:443/`, `ftp://${ALLOWED}/`, `wss://${ALLOWED}/`, `file://${ALLOWED}/x`]) await refused(g, bad);
  assert.equal(sentTo.length, 4, "the inner transport was called for no refused request");
});

test("DRV-60 egressGuard: userinfo, trailing-dot, percent-escaped dot and #@ forms stay denied, at the right scheme and port too", async () => {
  const { g, sentTo } = guard();
  for (const bad of [
    `https://${ALLOWED}@evil.example/`, `https://${ALLOWED}:443@evil.example/`, `https://user:pw@${ALLOWED}/`, `https://user@${ALLOWED}:443/`,
    `https://evil.example#@${ALLOWED}/`, `https://evil.example/#@${ALLOWED}/`, `https://evil.example?@${ALLOWED}/`,
    `https://${ALLOWED}./`, `https://${ALLOWED}.:443/`,
    "https://api.example%2etest/", "https://api%2eexample.test/", "https://api.example%2Etest:443/",
    `https://${ALLOWED}%00.evil.example/`, `https://${ALLOWED}.evil.example/`, `https://evil-${ALLOWED}/`, `//${ALLOWED}/`, ` https://${ALLOWED}/x`.trim() + "\\@evil.example/",
  ]) await refused(g, bad);
  assert.deepEqual(sentTo, [], "nothing was sent");
});

test("DRV-60 egressGuard: scheme case, host case and fullwidth host letters normalise to the allowed host and pass (on https, 443)", async () => {
  const { g, sentTo } = guard();
  const full = [...ALLOWED].map((c) => (/[a-z]/.test(c) ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c === "." ? "\uff0e" : c)).join("");
  for (const ok of [`HTTPS://${ALLOWED.toUpperCase()}/`, `Https://Api.Example.Test:443/`, `https://${full}/`, `https://${full}:443/`]) await g(q(ok));
  assert.equal(sentTo.length, 4);
  // and the normalised forms do not widen the scheme or port
  await refused(g, `HTTP://${ALLOWED.toUpperCase()}/`);
  await refused(g, `https://${full}:8443/`);
  assert.equal(sentTo.length, 4);
});

test("DRV-60 through runDriver an http:// or :8443 base_url in the stages file sends 0 requests and stops the stage (the guard is the one wrapper)", async () => {
  for (const base of [`http://${HOST}/v1`, `https://${HOST}:8443/v1`]) {
    const r = rig();
    const cfg = JSON.parse(readFileSync(r.stages, "utf8"));
    cfg.providers.fake.base_url = base;
    writeFileSync(r.stages, JSON.stringify(cfg));
    let res = null;
    let err = null;
    try { res = await r.run(); } catch (e) { err = e; }
    assert.equal(r.transport.total(), 0, `${base}: 0 requests reached the transport`);
    assert.ok(err || (res && res.outcome !== "complete"), `${base}: the run does not complete`);
  }
});

// ---------- DRV-61 / PS-R11 ----------
const CUT = (why) => [
  "Not this one.", "", "```spec", "verdict: cut", "bet: a shared counter that syncs between phones",
  `cut: Accounts and sync | ${why}`, "step: M1.1 | keep a local counter | it shows 0 | 1 session",
  "risk: Scope creeps back | M1.1", "handoff: staff-pm | confirm the cut | Chase agrees", "```",
].join("\n");
const STANDARD = "the staff PM cut this idea";

// Run a cut, then put the idea back to "started" and, optionally, put text into the ledger's stop_reason, so a resume reaches the refusal.
async function stoppedByCut(why, ledgerReason) {
  const r = rig({ scripts: { "staff-pm": [{ content: CUT(why) }] } });
  await r.run();
  const intake = join(r.root, "ideas", r.slug, "INTAKE.json");
  const j = JSON.parse(readFileSync(intake, "utf8"));
  j.status = "started"; delete j.outcome; delete j.reason; delete j.finished;
  writeFileSync(intake, JSON.stringify(j, null, 2));
  if (ledgerReason !== undefined) {
    const lp = join(r.root, "ideas", r.slug, "ledger.json");
    const l = JSON.parse(readFileSync(lp, "utf8"));
    assert.equal(l.stopped, true, "the cut stopped the ledger");
    l.stop_reason = ledgerReason;
    writeFileSync(lp, JSON.stringify(l, null, 2));
  }
  return r;
}
const stderrOf = async (r, extra = {}) => {
  const chunks = [];
  const orig = process.stderr.write;
  process.stderr.write = (s) => { chunks.push(String(s)); return true; };
  let code;
  try {
    code = await driverModule.main(["run", r.slug, "--root", r.root, "--stages", r.stages, "--resume"], { exec: r.exec, transport: r.transport, now: r.now, env: r.env, ...extra });
  } finally { process.stderr.write = orig; }
  return { code, err: chunks.join("") };
};

test("DRV-61 resuming a run stopped by a staff-pm cut: stderr holds 'stopped' and 0 characters of the WHY (the real ledger reason)", async () => {
  const why = "buy a thing";
  const r = await stoppedByCut(why);
  const before = r.transport.total();
  const { code, err } = await stderrOf(r);
  assert.equal(code, 1, err);
  assert.equal(err.trim().split("\n").length, 1);
  assert.match(err, /stopped/);
  assert.ok(!err.includes(why), "0 characters of the WHY");
  assert.equal(r.transport.total(), before, "no request on a refused resume");
});

test("DRV-61 resume prints a fixed word: a ledger stop_reason holding the WHY (or idea text, or the key) never reaches stderr or the one-line error", async () => {
  const why = "buy a thing";
  for (const reason of [`staff-pm verdict cut: ${why}`, `cut: Accounts and sync | ${why}`, why, `needs ${KEY}`]) {
    const r = await stoppedByCut(why, reason);
    const { code, err } = await stderrOf(r);
    assert.equal(code, 1, err);
    assert.equal(err.trim().split("\n").length, 1);
    assert.match(err, /stopped/);
    for (const bit of [why, "Accounts and sync", KEY]) assert.ok(!err.includes(bit), `stderr must not hold ${JSON.stringify(bit)} (ledger reason ${JSON.stringify(reason.slice(0, 20))}...)`);
    // the same through the API: the Error the host sees
    const r2 = await stoppedByCut(why, reason);
    let e = null;
    try { await r2.run({ resume: true }); } catch (x) { e = x; }
    assert.ok(e && e.exitCode === 1, "refused with exit 1");
    assert.ok(!String(e.message).includes(why) && !String(e.message).includes(KEY), "the Error message holds none of it either");
    assert.match(String(e.message), /stopped/);
  }
});

test("DRV-61 the reason is kept where it belongs: a plan-limit resume still says how to clear it, and a kill-switch stop is still refused with 'stopped'", async () => {
  for (const reason of ["plan-limit", "kill-switch"]) {
    const r = await stoppedByCut("buy a thing", reason);
    const { code, err } = await stderrOf(r);
    assert.equal(code, 1, err);
    assert.match(err, /stopped/);
    if (reason === "plan-limit") assert.match(err, /pipeline-run resume/, "the way out of a plan-limit is still named");
  }
});

test("DRV-61 a cut whose WHY holds the key: the receipt, the queue record and the card all read the standard reason, not '[redacted]'", async () => {
  const r = rig({ scripts: { "staff-pm": [{ content: CUT(`use the key ${KEY} to sync`) }] } });
  const res = await r.run();
  assert.equal(res.outcome, "no");
  const rec = r.json("INTAKE.json");
  const card = await runnerOver(r.root).result(r.slug);
  assert.equal(r.receipt().outcome_reason, STANDARD, "receipt.outcome_reason");
  assert.equal(rec.reason, STANDARD, "INTAKE.json reason");
  assert.equal(card.reason, STANDARD, "card reason");
  for (const [name, t] of [["receipt.json", r.text("receipt.json")], ["INTAKE.json", r.text("INTAKE.json")], ["the card", JSON.stringify(card)]]) assert.ok(!t.includes("[redacted]"), `no '[redacted]' marker in ${name}`);
  assert.ok(!JSON.stringify(card).includes(KEY) && !r.text("receipt.json").includes(KEY));
});

test("DRV-61 a clean cut WHY is still shown as written (receipt, queue record and card): the fallback is only for a WHY that held the key", async () => {
  const clean = rig({ scripts: { "staff-pm": [{ content: CUT("needs a backend this sandbox does not have") }] } });
  await clean.run();
  assert.equal(clean.receipt().outcome_reason, "needs a backend this sandbox does not have");
  assert.equal(clean.json("INTAKE.json").reason, "needs a backend this sandbox does not have");
  assert.equal((await runnerOver(clean.root).result(clean.slug)).reason, "needs a backend this sandbox does not have");
});

// ---------- DRV-62 / PS-R12 the stage cap is clamped to what the total leaves ----------
const usage = (usd) => ({ prompt_tokens: Math.round(usd * 1e6), completion_tokens: 0 }); // the kit prices input at 1 USD per million tokens
const spend = (usd, n) => Array.from({ length: n }, () => ({ ...TEST_TURN, usage: usage(usd) }));

test("DRV-62 --max-total-usd 0.50, 0.30 already spent, stage cap 0.40, 0.15 per request: 2 requests are sent (cap 0.20), a 3rd is not", async () => {
  const r = rig({
    caps: { "tests-pre": 0.4 },
    scripts: { "staff-pm": [{ content: SPEC, usage: usage(0.3) }], "tests-pre": [...spend(0.15, 5), { content: "Done." }] },
  });
  const res = await r.run({ maxTotalUsd: 0.5 });
  assert.equal(r.transport.count("staff-pm"), 1);
  assert.equal(r.transport.count("tests-pre"), 2, "the stage ran on its 0.20 remainder: 2 requests, not 3");
  assert.equal(res.stopped, true);
  assert.match(String(res.stop_reason), /cost-cap/);
  assert.equal(r.transport.count("build"), 0, "nothing starts after the cap");
});

test("DRV-62 boundaries: with room to spare the stage's own cap still rules (3 requests at 0.15 under cap 0.40), and no total set means the sum of the caps", async () => {
  const room = rig({
    caps: { "tests-pre": 0.4 },
    scripts: { "staff-pm": [{ content: SPEC, usage: usage(0.3) }], "tests-pre": [...spend(0.15, 5), { content: "Done." }] },
  });
  await room.run({ maxTotalUsd: 5 });
  assert.equal(room.transport.count("tests-pre"), 3, "cap 0.40: 0.15, 0.30, 0.45 crosses it on the 3rd");
  const dflt = rig({
    caps: { "tests-pre": 0.4 },
    scripts: { "staff-pm": [{ content: SPEC, usage: usage(0.3) }], "tests-pre": [...spend(0.15, 5), { content: "Done." }] },
  });
  await dflt.run();
  assert.equal(dflt.transport.count("tests-pre"), 3, "no --max-total-usd: the stage cap rules");
});

test("DRV-62 the clamp is exact at the edge: 0.16 left and 0.15 per request sends 2 requests (the 2nd crosses the cap); 0.01 left sends 1", async () => {
  const one = rig({
    caps: { "tests-pre": 0.4 },
    scripts: { "staff-pm": [{ content: SPEC, usage: usage(0.3) }], "tests-pre": [...spend(0.15, 5), { content: "Done." }] },
  });
  await one.run({ maxTotalUsd: 0.46 });
  assert.equal(one.transport.count("tests-pre"), 2, "0.16 left: request 1 spends 0.15 (not over), request 2 crosses it, request 3 never goes");
  const first = rig({
    caps: { "tests-pre": 0.4 },
    scripts: { "staff-pm": [{ content: SPEC, usage: usage(0.3) }], "tests-pre": [...spend(0.15, 5), { content: "Done." }] },
  });
  await first.run({ maxTotalUsd: 0.31 });
  assert.equal(first.transport.count("tests-pre"), 1, "0.01 left: the first request already crosses it");
});
