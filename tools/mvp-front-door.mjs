#!/usr/bin/env node
// mvp-front-door: the pure contract behind the MVP-o-matic chat (docs/product/SPEC-MVP-CHAT.md, sections 3 to 11).
// A few sentences in, a restatement, up to 3 skippable questions, defaults listed as "I assumed", an idea file that
// `mvp-intake check` accepts, a runner (submit, status, result) and a result card read from the receipt and gates.
//   node tools/mvp-front-door.mjs demo --seed WORD     a scripted fake conversation for humans (exit 0; bad usage exit 2)
// Plain Node, no network, no model, no files and no processes: pure functions plus injected I/O (the runner's io).
// The secret patterns are imported from secret-patterns.mjs (pure, browser-safe), never copied. Idea text is never logged or echoed.
import { SECRET_LINE } from "./secret-patterns.mjs";
import { checkSettingsObject, settingsSection } from "./idea-settings.mjs";

export const STATES = ["queued", "specifying", "building", "checking", "done", "partial", "no"];
const TERMINAL = new Set(["done", "partial", "no"]);
const RANK = { queued: 0, specifying: 1, building: 2, checking: 3, done: 4, partial: 4, no: 4 };
const GAP_ORDER = ["success", "user", "features", "problem", "notIn"];
const GATE_STATUS = ["pass", "fail", "pending"];
const MAX_BYTES = 20480;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RESERVED = new Set(["ideas", "node-modules", "git", "con", "nul", "aux", "prn",
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`])]);
const SECRET_REASON = "That looks like a key or password. Remove it and send again.";
const SMALLER = "A one-screen version of this idea that keeps everything on this device and only shows sample data.";
const NOT_THERE = "it needs more than a first version can do";

// ---- text helpers ----
// eslint-disable-next-line no-control-regex -- the pattern deliberately matches control characters (sanitiser or secret scrubber)
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;
// eslint-disable-next-line no-control-regex -- the pattern deliberately matches control characters (sanitiser or secret scrubber)
const CTRL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const PHONE_CLAIM = /runs?\s+on\s+(?:a\s+)?phones?/gi;
const clean = (s) => String(s).replace(ANSI, "").replace(/\r\n?|\u2028|\u2029/g, "\n").replace(/\t/g, " ").replace(CTRL, "");
const line = (s) => clean(s).replace(/\s+/g, " ").trim();
function clip(s, n = 200) {
  let f = line(s);
  if (f.length <= n) return f;
  f = f.slice(0, n - 3);
  if (/[\ud800-\udbff]$/.test(f)) f = f.slice(0, -1);
  return `${f.trimEnd()}...`;
}
const safe = (s) => (s === null || s === undefined ? "" : line(String(s)).replace(PHONE_CLAIM, "[claim removed]"));
function secretIn(text) {
  // Line by line (raw and cleaned), then once more with all whitespace collapsed so a secret split over lines is still seen.
  const raw = String(text);
  const cleaned = clean(raw);
  for (const t of [raw, cleaned]) {
    for (const l of t.split(/\r?\n/)) if (SECRET_LINE.some((re) => re.test(l))) return true;
  }
  const flat = cleaned.replace(/\s+/g, " ");
  return SECRET_LINE.some((re) => re.test(flat));
}
const HIDDEN = "(hidden: it looked like a key or password)";
// Text from a run that goes on a card: single line, no phone claim, and never a secret.
const shown = (s) => { const t = safe(s); return secretIn(t) ? HIDDEN : t; };
const oneOf = (list, v) => typeof v === "string" && list.includes(v);

// ---- restate ----
const NOT_IN_LABEL = /^not in (?:v1|the first version)\s*:?\s*(.*)$/i;
const NOT_IN_CUE = /\b(?:leave out|leaving out|out of scope|not including)\b|^(?:no|without)\s+(?!one\b|body\b|matter\b|longer\b|more\b)/i;
const SUCCESS_CUE = /\b(?:it works when|works when|done when|success(?:\s+is|\s+means|:)|i(?:'ll| will) know(?: it works)? when|know(?:s)? it works)\b/i;
const FEATURE_CUE = /\b(?:can|could|should|must|will|puede|pueden|debe|able to|wants? to|needs? to)\s+(.+)$/i;
const PROBLEM_CUE = /\b(?:forget\w*|hard|hate\w*|annoy\w*|struggl\w*|can'?t|cannot|trouble|waste\w*|lose|lost|miss(?:es|ing)?|messy|slow|tired|frustrat\w*|problem|keeps?|never|always|difficult|pain|olvida\w*|difícil|problema)\b/i;
const USER_CUE = /\b(?:for|para)\s+((?:my|our|his|her|their|mi|mis|nuestros?)\s+[^,;:]{1,60})/i;
const HARD = {
  accounts: /\b(?:accounts?|sign[- ]?ups?|sign[- ]?in|log[- ]?ins?|passwords?|registration)\b/i,
  payments: /\b(?:payments?|pay(?:s|ing)? (?:by|with|online)|by card|credit cards?|debit cards?|subscri(?:be|bes|ption|ptions)|checkout|stripe|paypal|billing)\b/i,
  backend: /\b(?:backends?|servers?|databases?|real[- ]time|real data)\b/i,
};
const NEGATION = /\b(?:no|not|without|never|skip|don't need|do not need|doesn't need)\b[^.!?;,\n]*?(?=\bbut\b|[.!?;,\n]|$)/gi;

function splitList(s) {
  return String(s).split(/\s*(?:,|;|\band\b|\by\b|\bthen\b)\s*/i)
    .map((x) => clip(x.replace(/^(?:also|to)\s+/i, ""), 120)).filter((x) => /[\p{L}\p{N}]/u.test(x));
}

export function restate(text) {
  const empty = { ok: false, kind: "empty", reason: "Tell me a few sentences about the idea." };
  if (typeof text !== "string" || !text.trim()) return empty;
  if (new TextEncoder().encode(text).length > MAX_BYTES) return { ok: false, kind: "too-long", reason: "That is too long. Keep it to a few sentences." };
  if (secretIn(text)) return { ok: false, kind: "secret", reason: SECRET_REASON };
  const sentences = clean(text).split(/\n+|(?<=[.!?])\s+|(?<=[。！？])/)
    .map((s) => s.replace(/^[\s\-*•]+/, "").replace(/[.!?。！？\s]+$/, ""))
    .filter((s) => /[\p{L}\p{N}]/u.test(s)).slice(0, 60).map((s) => s.slice(0, 1000));
  if (!sentences.length) return empty;

  let notIn = null;
  let success = null;
  let features = [];
  let problem = null;
  let user = null;
  const used = new Set();
  const notInIdx = new Set();
  sentences.forEach((s, i) => {
    const m = NOT_IN_LABEL.exec(s);
    if (m || NOT_IN_CUE.test(s)) { if (notIn === null) notIn = clip(m && m[1] ? m[1] : s); used.add(i); notInIdx.add(i); return; }
    if (SUCCESS_CUE.test(s)) { if (success === null) success = clip(s); used.add(i); return; }
    const f = FEATURE_CUE.exec(s);
    if (f && !features.length) { features = splitList(f[1]).slice(0, 5); if (features.length) { used.add(i); return; } }
    if (i > 0 && problem === null && PROBLEM_CUE.test(s)) { problem = clip(s); used.add(i); }
  });
  for (let i = 0; i < sentences.length && user === null; i++) {
    if (notInIdx.has(i)) continue;
    const m = USER_CUE.exec(sentences[i]);
    if (m) user = clip(m[1].split(/\s+(?:to|who|that|so|because|but|when|where|which)\s+/i)[0], 60) || null;
  }
  let title = clip(sentences[0].split(/\s+(?:for|para|that|which|where|so|to|who)\s+|[,;:、]/i)[0], 120);
  if (!/[\p{L}\p{N}]/u.test(title)) title = "My idea";
  title = title.charAt(0).toUpperCase() + title.slice(1);

  const value = { success, user, features, problem, notIn };
  const gaps = GAP_ORDER.filter((g) => (g === "features" ? features.length < 3 : value[g] === null));

  const scope = sentences.filter((_, i) => !notInIdx.has(i)).join(" ").replace(NEGATION, " ");
  const found = Object.entries(HARD).filter(([, re]) => re.test(scope)).map(([k]) => k);
  const tooBig = found.length >= 2
    ? { reason: `This needs ${found.join(" and ")}, which is more than a first version can do.`, smaller: SMALLER }
    : null;
  return { ok: true, title, user, problem, features, notIn, success, gaps, tooBig };
}

// ---- questions and answers ----
const ASK = {
  success: ["How will you know it works?", "you can finish the main task in under a minute"],
  user: ["Who is it for?", "one person using it on their own phone"],
  features: ["What should it do? Name 3 to 5 things.", "add an item, see the list, remove an item"],
  problem: ["What is hard about this today?", "doing this by hand is slow and easy to get wrong"],
  notIn: ["What should it leave out for now?", "sign-in, payments, sharing and anything that needs the internet"],
};
const DEFAULT_FEATURES = ["add an item", "see the list", "remove an item"];
const ASSUMED = {
  success: (d) => `I assumed success means ${d}.`,
  user: (d) => `I assumed it is for ${d}.`,
  problem: (d) => `I assumed the problem is that ${d}.`,
  notIn: (d) => `I assumed v1 leaves out ${d}.`,
  features: (d) => `I assumed these features: ${d}.`,
};

function needRestated(r, who) {
  if (!r || typeof r !== "object" || !Array.isArray(r.gaps)) throw new Error(`${who} needs the result of restate`);
}

export function questions(restated) {
  needRestated(restated, "questions");
  const set = new Set(restated.gaps);
  return GAP_ORDER.filter((g) => set.has(g)).slice(0, 3).map((id) => ({ id, text: ASK[id][0], skippable: true, default: ASK[id][1] }));
}

export function applyAnswers(restated, answers) {
  if (!restated || typeof restated !== "object" || !Array.isArray(restated.gaps)) return { ok: false, reason: "I need the restated idea first." };
  const asked = new Set(questions(restated).map((q) => q.id));
  const given = new Map();
  if (Array.isArray(answers)) {
    for (const a of answers) {
      if (!a || typeof a !== "object" || typeof a.id !== "string" || !asked.has(a.id)) continue;
      const v = a.skipped === true || typeof a.value !== "string" || !a.value.trim() ? null : a.value;
      given.set(a.id, v);
    }
  }
  for (const v of given.values()) if (v !== null && secretIn(v.slice(0, MAX_BYTES))) return { ok: false, reason: SECRET_REASON };

  const gaps = new Set(restated.gaps);
  const assumed = [];
  const pick = (field, fromAnswer) => {
    if (!gaps.has(field)) return clip(restated[field] ?? "");
    const v = given.get(field);
    if (v !== null && v !== undefined) {
      const out = fromAnswer(v);
      if (out) return out;
    }
    assumed.push(ASSUMED[field](ASK[field][1]));
    return ASK[field][1];
  };
  const userOf = (v) => clip(line(v).split(/[.!?]+(?:\s+|$)/)[0].replace(/[.!?]+$/, ""));
  const user = pick("user", userOf);
  const problem = pick("problem", (v) => clip(v));
  const notIn = pick("notIn", (v) => clip(v));
  const success = pick("success", (v) => clip(v));

  let features;
  let fromUser = false;
  if (!gaps.has("features")) features = (restated.features || []).map((f) => clip(f)).slice(0, 5);
  else {
    const v = given.get("features");
    const list = typeof v === "string"
      ? v.split(/\n|,|;/).map((x) => clip(x.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ""))).filter(Boolean).slice(0, 5) : [];
    fromUser = list.length > 0;
    features = fromUser ? list : (restated.features || []).map((f) => clip(f)).filter(Boolean).slice(0, 5);
  }
  if (features.length < 3) {
    const have = new Set(features.map((f) => f.toLowerCase()));
    const added = [];
    for (const d of DEFAULT_FEATURES) { if (features.length + added.length >= 3) break; if (!have.has(d)) added.push(d); }
    features = [...features, ...added];
    assumed.push(ASSUMED.features(fromUser || added.length < 3 ? added.join(", ") : ASK.features[1]));
  }
  let title = clip(restated.title ?? "", 120);
  if (!title) title = "My idea";
  return { ok: true, idea: { title, user, problem, features, notIn, success }, assumed };
}

export function toIdeaFile(applied) {
  if (!applied || applied.ok !== true || !applied.idea) throw new Error("toIdeaFile needs the idea from applyAnswers");
  const i = applied.idea;
  const assumed = Array.isArray(applied.assumed) ? applied.assumed.map((a) => line(a)).filter(Boolean) : [];
  return [
    `# ${clip(i.title, 120) || "My idea"}`,
    `User: ${clip(i.user)}`,
    `Problem: ${clip(i.problem)}`,
    "",
    "## Features",
    ...i.features.map((f, n) => `${n + 1}. ${clip(f)}`),
    "",
    `Not in v1: ${clip(i.notIn)}`,
    `Success: ${clip(i.success)}`,
    "",
    "## I assumed",
    ...(assumed.length ? assumed.map((a) => `- ${a}`) : ["- Nothing: every part is in your words."]),
    "",
  ].join("\n");
}

// ---- result cards ----
export function noCard({ reason, smaller } = {}) {
  let r = safe(reason);
  if (!r || secretIn(r)) r = NOT_THERE;
  return { outcome: "no", headline: "I'd skip this one.", reason: clip(r, 200), smallerVersion: smaller ? clip(smaller, 300) : SMALLER };
}

const joinNames = (a) => (a.length === 1 ? a[0] : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);

export function resultCard(receipt, gates) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt) || !oneOf(["complete", "partial", "no"], receipt.outcome)
    || !receipt.totals || typeof receipt.totals !== "object" || typeof receipt.stopped !== "boolean") throw new Error("I can't read that receipt.");
  const raw = gates && typeof gates === "object" && Array.isArray(gates.gates) ? gates.gates.slice(0, 40) : [];
  const list = raw.filter((g) => g && typeof g === "object").map((g) => ({
    name: clip(shown(g.name), 60) || "gate", status: oneOf(GATE_STATUS, g.status) ? g.status : "pending", detail: clip(shown(g.detail), 200),
  }));
  const failed = list.filter((g) => g.status === "fail").map((g) => g.name);
  const phone = list.find((g) => g.name === "phone-proof");
  const phoneLine = phone && phone.status === "pass" ? "Runs on a phone: phone proof passed." : phone && phone.status === "fail" ? "Phone proof failed." : "Phone proof pending.";
  const why = clip(shown(receipt.outcome_reason), 200) || null;

  let outcome = receipt.outcome === "complete" ? "built" : receipt.outcome;
  let headline;
  let reason = null;
  if (receipt.outcome === "no") { headline = "I'd skip this one."; reason = why || NOT_THERE; }
  else if (receipt.stopped) {
    outcome = "partial";
    const sr = shown(receipt.stop_reason);
    headline = sr === "plan-limit" ? "Paused, will resume." : sr === "kill-switch" ? "Runs are switched off." : "Built part of it, then stopped.";
    reason = why;
  } else if (failed.length) { outcome = "partial"; headline = `Built, but ${joinNames(failed)} failed.`; reason = why; }
  else if (receipt.outcome === "partial") { headline = "Built part of it."; reason = why; }
  else headline = list.length ? `Built. ${list.filter((g) => g.status === "pass").length} of ${list.length} checks passed.` : "Built.";

  const em = receipt.elapsed_min;
  const mins = typeof em === "number" && Number.isFinite(em) && em >= 0 ? Math.round(em) : null;
  const tokens = receipt.totals.tokens;
  const measured = typeof tokens === "number" && Number.isFinite(tokens) && tokens > 0;
  const notMeasured = [];
  if (!measured) notMeasured.push("tokens");
  if (mins === null) notMeasured.push("time");
  const deps = Array.isArray(receipt.dependencies_added) ? receipt.dependencies_added.slice(0, 20).filter((d) => d && typeof d === "object")
    .map((d) => ({ name: clip(shown(d.name), 80), reason: clip(shown(d.reason), 200) })) : [];
  // ANT-PR2/3: the cost to the cent, rounded half-up once from whole micro-dollars (never summed from rounded parts), and the grader's score
  // with its interim label beside it. Both only when the receipt has them.
  const mic = receipt.spend && receipt.spend.run_micro_usd;
  let costLine;
  if (Number.isSafeInteger(mic) && mic >= 0) {
    const cents = Math.floor((mic + 5000) / 10000);
    costLine = `cost: $${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}${receipt.prices_verified === false ? " (cost estimated from unverified prices)" : ""}`;
  }
  const gr = receipt.grader;
  const graderLine = gr && typeof gr === "object" && typeof gr.score === "number" && Number.isFinite(gr.score)
    ? `grader score: ${Math.round(gr.score)}${gr.interim === true ? " (interim, same-family grader)" : ""}` : undefined;
  return {
    outcome, headline, reason,
    ...(costLine !== undefined ? { costLine } : {}), ...(graderLine !== undefined ? { graderLine } : {}),
    timeLine: mins === null ? "time not measured" : mins === 0 ? "under a minute" : `about ${mins} min`,
    tokensLine: measured ? `tokens: ${Math.round(tokens).toLocaleString("en-US")}` : "tokens: not measured",
    rounds: Number.isFinite(receipt.totals.rounds) ? receipt.totals.rounds : null,
    notMeasured, gates: list, dependencies: deps, phoneLine,
  };
}

// ---- progress ----
const LABELS = {
  queued: "Waiting in line.", specifying: "Working out what to build.", building: "Building it.", checking: "Checking that it works.",
  done: "Done.", partial: "Built part of it, and stopped.", no: "I'd skip this one.",
};
export async function progress(runner, id) {
  const wrong = { ok: false, state: null, label: "Something went wrong reading the run." };
  let s;
  try { s = await runner.status(id); } catch { return wrong; }
  if (!s || typeof s !== "object") return wrong;
  if (s.unreadable === true) return { ok: false, state: null, label: "I can't see the run." };
  if (!oneOf(STATES, s.state)) return wrong;
  let label = LABELS[s.state];
  if (s.state === "partial" && s.reason === "plan-limit") label = "Paused. I'll resume when the plan allows.";
  else if (s.state === "partial" && s.reason === "kill-switch") label = "Runs are switched off.";
  return { ok: true, state: s.state, label };
}

// ---- runners: { submit(ideaText) -> {id}, status(id) -> {state, reason?, unreadable?}, result(id) -> card | null } ----
export function checkRunner(r) {
  if (!r || typeof r.submit !== "function" || typeof r.status !== "function" || typeof r.result !== "function") throw new Error("A runner must have submit, status and result.");
  return r;
}

export function fakeRunner({ script, card } = {}) {
  if (!Array.isArray(script) || !script.length) throw new Error("fakeRunner needs a script: a list of states");
  let last = -1;
  script.forEach((s, i) => {
    if (!oneOf(STATES, s)) throw new Error("fakeRunner script has a state that is not one of the seven");
    if (TERMINAL.has(s) && i < script.length - 1) throw new Error("fakeRunner script goes on after the end");
    if (RANK[s] < last) throw new Error("fakeRunner script goes backwards");
    last = RANK[s];
  });
  const runs = new Map();
  const get = (id) => { const r = typeof id === "string" ? runs.get(id) : undefined; if (!r) throw new Error("unknown run id"); return r; };
  return {
    submit(ideaText) {
      if (typeof ideaText !== "string" || !ideaText.trim()) throw new Error("submit needs the idea text");
      const id = `fake-${runs.size + 1}`;
      runs.set(id, { at: 0, shown: null });
      return { id };
    },
    status(id) {
      const r = get(id);
      r.shown = script[r.at];
      r.at = Math.min(r.at + 1, script.length - 1);
      return { state: r.shown };
    },
    result(id) { const r = get(id); return r.shown && TERMINAL.has(r.shown) && card ? card : null; },
  };
}

const slugOf = (title) => title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
function hash(s) {
  let h = 0x811c9dc5;
  for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];
const STAGE_MAP = { "staff-pm": "specifying", "tests-pre": "building", build: "building", verify: "checking", pr: "checking" };
const STAGE_STATES = ["pending", "started", "done", "skipped"];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function githubQueueRunner({ io } = {}) {
  if (!io || typeof io.writeFile !== "function" || typeof io.readFile !== "function" || typeof io.exists !== "function") {
    throw new Error("githubQueueRunner needs io with writeFile, readFile and exists");
  }
  const dir = (id) => `ideas/${id}`;
  const json = async (id, name) => {
    let t;
    try { t = await io.readFile(`${dir(id)}/${name}`); } catch { return { bad: true }; }
    if (t === null || t === undefined) return { missing: true };
    if (typeof t !== "string" || t.length > 262144) return { bad: true };
    try { return { value: JSON.parse(t) }; } catch { return { bad: true }; }
  };
  let queue = Promise.resolve();
  // io contract: writeFile(path, text), readFile(path) -> text or null, exists(path) -> boolean, and optionally
  // createFile(path, text) -> false only if the file already existed; true or undefined means created (exclusive create, like fs "wx").
  const submitOne = async (given, options) => {
    if (typeof given !== "string" || !given.trim() || new TextEncoder().encode(given).length > MAX_BYTES) throw new Error("submit needs the idea text");
    if (secretIn(given)) throw new Error("the idea looks like it holds a key or password");
    // submit(text, { settings }): the picked settings (codes, see tools/idea-settings.mjs) become a "## Settings" section after the idea.
    // Without settings the file is the text byte for byte. A bad value is refused before anything is written.
    const picked = checkSettingsObject(options && typeof options === "object" ? options.settings : undefined);
    if (picked.error) throw new Error(picked.error);
    const ideaText = picked.settings ? `${given.trimEnd()}\n\n${settingsSection(picked.settings)}\n` : given;
    const title = (/^#[ \t]+(.*)$/m.exec(clean(ideaText)) || [undefined, ""])[1];
    let base = slugOf(title);
    if (base.length < 3 || RESERVED.has(base)) base = `idea-${hash(title).toString(16).padStart(8, "0")}`;
    for (let n = 1; n < 1000; n++) {
      const suffix = n === 1 ? "" : `-${n}`;
      const id = `${base.slice(0, 40 - suffix.length).replace(/-+$/g, "")}${suffix}`;
      const path = `${dir(id)}/README.md`;
      if (typeof io.createFile === "function") {
        if ((await io.createFile(path, ideaText)) !== false) return { id };
        continue;
      }
      if (await io.exists(path)) continue;
      await io.writeFile(path, ideaText);
      return { id };
    }
    throw new Error("could not find a free idea name");
  };
  const unreadable = { state: null, unreadable: true };
  const statusOf = async (id) => {
    if (typeof id !== "string" || !SLUG.test(id) || !(await io.exists(`${dir(id)}/README.md`))) throw new Error("unknown run id");
    const rec = await json(id, "INTAKE.json");
    if (rec.bad) return unreadable;
    if (rec.value !== undefined) {
      const r = rec.value;
      if (!isObj(r) || r.version !== 1 || !oneOf(["queued", "started", "finished", "aborted"], r.status)) return unreadable;
      const why = typeof r.reason === "string" ? clip(r.reason, 200) : undefined;
      if (r.status === "finished") {
        const state = { complete: "done", partial: "partial", no: "no" }[oneOf(["complete", "partial", "no"], r.outcome) ? r.outcome : ""];
        return state ? { state, ...(why ? { reason: why } : {}) } : unreadable;
      }
      if (r.status === "aborted") return { state: "partial", reason: why || "aborted" };
    }
    const led = await json(id, "ledger.json");
    if (led.missing) return { state: "queued" };
    if (led.bad) return unreadable;
    const l = led.value;
    if (!isObj(l) || l.version !== 1 || !isObj(l.stages)) return unreadable;
    let known = 0;
    for (const n of STAGES) {
      if (!Object.hasOwn(l.stages, n)) continue;
      known++;
      if (!isObj(l.stages[n]) || !oneOf(STAGE_STATES, l.stages[n].state)) return unreadable;
    }
    if (!known) return unreadable;
    if (l.stopped === true) return { state: "partial", reason: typeof l.stop_reason === "string" ? clip(l.stop_reason, 200) : "stopped" };
    let started = -1;
    let done = -1;
    STAGES.forEach((n, i) => { const st = Object.hasOwn(l.stages, n) ? l.stages[n].state : null; if (st === "started") started = i; if (st === "done") done = i; });
    const idx = started >= 0 ? started : done;
    return { state: idx >= 0 ? STAGE_MAP[STAGES[idx]] : "queued" };
  };
  return {
    submit(ideaText, options) {
      // One submit at a time in this process; createFile (when io has it) makes it safe across processes too.
      const run = queue.then(() => submitOne(ideaText, options));
      queue = run.catch(() => {});
      return run;
    },
    status: statusOf,
    async result(id) {
      const st = await statusOf(id);
      if (st.unreadable || !TERMINAL.has(st.state)) return null;
      if (st.state === "no") return { ...noCard({ reason: st.reason }), dependencies: [] };
      const rc = await json(id, "receipt.json");
      if (rc.value === undefined) {
        if (st.state === "done") return null;
        return { outcome: "partial", headline: "Built part of it, and stopped.", reason: null, timeLine: "time not measured", tokensLine: "tokens: not measured",
          rounds: null, notMeasured: ["tokens", "time"], gates: [], dependencies: [], phoneLine: "Phone proof pending." };
      }
      const g = await json(id, "gates.json");
      return resultCard(rc.value, g.value === undefined ? null : g.value);
    },
  };
}

export function guardedSubmit({ runner, allowedSenders } = {}) {
  checkRunner(runner);
  return async (sender, ideaText) => {
    const allowed = Array.isArray(allowedSenders) && typeof sender === "string" && allowedSenders.some((a) => typeof a === "string" && a === sender);
    if (!allowed) return { ok: false, reason: "For now, only the person who set this up can send ideas." };
    if (typeof ideaText !== "string" || !ideaText.trim()) return { ok: false, reason: "Tell me a few sentences about the idea." };
    if (secretIn(ideaText)) return { ok: false, reason: SECRET_REASON };
    try {
      const r = await runner.submit(ideaText);
      if (!r || typeof r.id !== "string" || !r.id) return { ok: false, reason: "Something went wrong sending it." };
      return { ok: true, id: r.id };
    } catch { return { ok: false, reason: "Something went wrong sending it." }; }
  };
}

export function stepActions(step) {
  const steps = {
    first: ["send"],
    restate: ["looks-right", "fix-it", "run-now"],
    question: ["answer", "skip", "run-now"],
    result: ["open-app", "start-over"],
  };
  if (typeof step !== "string" || !Object.hasOwn(steps, step)) throw new Error("unknown step");
  return [...steps[step]];
}

// One conversation for every runner: the same code runs on fakeRunner, githubQueueRunner or a hosted runner.
export async function runConversation({ runner, text, answers, sender, allowedSenders, onPoll, maxPolls = 30 } = {}) {
  checkRunner(runner);
  const restated = restate(text);
  if (!restated.ok) return { ok: false, queued: false, kind: restated.kind, reason: restated.reason };
  const qs = questions(restated);
  if (restated.tooBig) {
    return { ok: true, queued: false, restated, questions: [], card: noCard({ reason: restated.tooBig.reason, smaller: restated.tooBig.smaller }) };
  }
  const applied = applyAnswers(restated, answers);
  if (!applied.ok) return { ok: false, queued: false, reason: applied.reason };
  const sent = await guardedSubmit({ runner, allowedSenders })(sender, toIdeaFile(applied));
  if (!sent.ok) return { ok: false, queued: false, reason: sent.reason };
  const base = { queued: true, id: sent.id, restated, questions: qs, applied };
  const polls = Number.isInteger(maxPolls) && maxPolls > 0 ? Math.min(maxPolls, 1000) : 30;
  const states = [];
  for (let n = 0; n < polls; n++) {
    if (typeof onPoll === "function") await onPoll({ n, id: sent.id });
    const p = await progress(runner, sent.id);
    if (!p.ok) return { ok: false, ...base, states, reason: p.label };
    const last = states.at(-1);
    if (last !== undefined && RANK[p.state] < RANK[last]) return { ok: false, ...base, states, reason: "Something went wrong: the run went backwards." };
    if (p.state !== last) states.push(p.state);
    if (TERMINAL.has(p.state)) {
      let card = null;
      try { card = await runner.result(sent.id); } catch { card = null; }
      if (!card || typeof card !== "object") return { ok: false, ...base, states, reason: "I can't see the result yet." };
      return { ok: true, ...base, states, card: { ...card, assumed: applied.assumed } };
    }
  }
  return { ok: false, ...base, states, reason: "Still running: not finished yet." };
}

// ---- the demo CLI ----
const DEMO_IDEAS = [
  "A pantry list app for my wife. She can add items, check them off and share the list with me. She keeps forgetting what we already have at home.",
  "A workout log for my dad. He can add a workout, see last week and mark a day as rest. He keeps losing his paper notes.",
  "A chore chart for my kids. They can see today's chores, tick them off and earn a star. Mornings are chaos without a list.",
];

async function demoText(seed) {
  const h = hash(seed);
  const text = DEMO_IDEAS[h % DEMO_IDEAS.length];
  const elapsed = 4 + (h % 90) / 10;
  const gateNames = ["typecheck", "tests", "web-load", "expo-go", "privacy-secrets", "privacy-deps", "privacy-licences", "phone-proof"];
  const gates = { runs: 1, gates: gateNames.map((name) => ({ name, status: name === "phone-proof" ? "pending" : "pass", detail: "demo" })) };
  const receipt = { idea: "demo", lane: "ui", touches: "non-live", stopped: false, stop_reason: null, stages: {}, totals: { tokens: 0, rounds: 5 },
    verify_verdict: "green", elapsed_min: elapsed, dependencies_added: [], gates: [], outcome: "complete", outcome_reason: "demo" };
  const card = resultCard(receipt, gates);
  const runner = fakeRunner({ script: ["queued", "specifying", "building", "checking", "done"], card });
  const r = await runConversation({ runner, text, answers: [], sender: "demo", allowedSenders: ["demo"] });
  const i = r.applied.idea;
  const out = [
    `Front door demo (seed: ${seed}). Nothing is built here: this is a scripted fake run.`,
    "",
    "Front door: Tell me the idea in a few sentences.",
    `You: ${text}`,
    "",
    "Front door: Here's what I heard.",
    `  Idea: ${i.title}`,
    `  For: ${i.user}`,
    `  Problem: ${i.problem}`,
    `  Features: ${i.features.join("; ")}`,
    `  Not in v1: ${r.restated.notIn ?? "(you did not say)"}`,
    `  Success: ${r.restated.success ?? "(you did not say)"}`,
    "",
    "Front door: A few quick questions. Skip any of them, or tap Run it now.",
    ...r.questions.map((q, n) => `  ${n + 1}. ${q.text} (skip and I will use: ${q.default})`),
    "You: Skip.",
    "",
    "Front door: Here is what I assumed, so you can check me.",
    ...r.applied.assumed.map((a) => `  - ${a}`),
    "",
    `Run: ${r.states.join(" > ")}`,
    "",
    `Result: ${r.card.headline}`,
    `  Time: ${r.card.timeLine}. ${r.card.tokensLine}.`,
    `  ${r.card.phoneLine}`,
    ...r.card.gates.map((g) => `  ${g.status.padEnd(7)} ${g.name}`),
  ];
  return `${out.join("\n")}\n`;
}

export async function main(argv) {
  const usage = { code: 2, out: "", err: "usage: mvp-front-door.mjs demo --seed WORD (1 to 40 plain characters)\n" };
  if (!Array.isArray(argv) || argv.length !== 3 || argv[0] !== "demo" || argv[1] !== "--seed") return usage;
  const seed = argv[2];
  const n = [...seed].length;
  if (n < 1 || n > 40 || !seed.trim() || !/^[\p{L}\p{N} _-]+$/u.test(seed) || seed.startsWith("--")) return usage;
  return { code: 0, out: await demoText(seed), err: "" };
}

if (typeof process !== "undefined" && process.argv?.[1] && /(^|[\\/])mvp-front-door\.mjs$/.test(process.argv[1])) {
  main(process.argv.slice(2)).then((r) => {
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    process.exitCode = r.code;
  });
}
