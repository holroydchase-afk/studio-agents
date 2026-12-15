#!/usr/bin/env node
// Repo settings as code (SPEC-REPO-SETTINGS, RSA-1 to RSA-17, RSA-25, RSA-31).
// Reads settings/repo-settings.json and brings each repo's settings to it through GitHub's REST API.
//   node tools/apply-repo-settings.mjs [--config FILE]            dry run: GET calls only, prints a table
//   node tools/apply-repo-settings.mjs --offline                  prints the intended calls, no network, no token
//   node tools/apply-repo-settings.mjs --apply                    writes, only when the config says apply_enabled true
// Credentials: GH_TOKEN, or APP_ID plus APP_PRIVATE_KEY (a GitHub App; a token limited to each repo is minted per repo).
// Never: a DELETE call, or any change to visibility, name, archive state, transfer, collaborators, secrets or branches.
// Additive and idempotent: it GETs before it writes and a rerun with nothing to change says "already ok".
// Exit codes: 0 ok, 1 any error row or rejected config, 2 usage (no credentials, --apply off main). Plain Node, no dependencies.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mintInstallationToken } from "./gh-app-token.mjs";

const API = "https://api.github.com";
export const OWNER = "holroydchase-afk";
const ALLOWED_RULES = ["deletion", "non_fast_forward", "pull_request", "required_status_checks"];

// ---- redaction: tokens, PEM blocks and the held secrets never reach any output

const SHAPES = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
export function redact(text, held = []) {
  let s = String(text);
  for (const h of held) if (h && h.length >= 8) s = s.split(h).join("[redacted]");
  for (const re of SHAPES) s = s.replace(re, "[redacted]");
  return s;
}

// ---- config validation (RSA-1 to RSA-3, RSA-31)

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const keysOf = (o, allowed, path, errors) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(`${path ? `${path}.` : ""}${k}: unknown key`);
};
const strList = (v) => Array.isArray(v) && v.every((x) => typeof x === "string" && x !== "");

function checkRepo(e, path, errors) {
  if (!isObj(e)) { errors.push(`${path}: must be an object`); return; }
  keysOf(e, ["owner", "repo", "expect_visibility", "skip", "skip_reason", "edit", "vulnerability_alerts", "private_vulnerability_reporting", "automated_security_fixes", "security_and_analysis", "pages", "environments", "ruleset"], path, errors);
  if (e.owner !== OWNER) errors.push(`${path}.owner: must be ${OWNER}`);
  if (typeof e.repo !== "string" || !/^[A-Za-z0-9._-]+$/.test(e.repo) || /^\.+$/.test(e.repo)) errors.push(`${path}.repo: a repository name is required`);
  if ("expect_visibility" in e && !["public", "private"].includes(e.expect_visibility)) errors.push(`${path}.expect_visibility: public or private`);
  if ("skip" in e && typeof e.skip !== "boolean") errors.push(`${path}.skip: true or false`);
  if (e.skip === true && (typeof e.skip_reason !== "string" || e.skip_reason.trim() === "")) errors.push(`${path}.skip_reason: required when skip is true`);
  if ("skip_reason" in e && typeof e.skip_reason !== "string") errors.push(`${path}.skip_reason: must be a string`);
  for (const k of ["vulnerability_alerts", "private_vulnerability_reporting", "automated_security_fixes"]) if (k in e && e[k] !== true) errors.push(`${path}.${k}: only true (this tool never sends DELETE)`);
  if ("edit" in e) {
    const w = e.edit;
    if (!isObj(w)) errors.push(`${path}.edit: must be an object`);
    else {
      keysOf(w, ["description", "homepage", "topics", "delete_branch_on_merge", "allow_auto_merge", "merge_commit_only"], `${path}.edit`, errors);
      if ("description" in w && typeof w.description !== "string") errors.push(`${path}.edit.description: must be a string`);
      if ("homepage" in w && typeof w.homepage !== "string") errors.push(`${path}.edit.homepage: must be a string`);
      if ("topics" in w && !strList(w.topics)) errors.push(`${path}.edit.topics: a list of strings`);
      for (const k of ["delete_branch_on_merge", "allow_auto_merge", "merge_commit_only"]) if (k in w && typeof w[k] !== "boolean") errors.push(`${path}.edit.${k}: true or false`);
    }
  }
  if ("security_and_analysis" in e) {
    const s = e.security_and_analysis;
    if (!isObj(s)) errors.push(`${path}.security_and_analysis: must be an object`);
    else {
      keysOf(s, ["secret_scanning", "secret_scanning_push_protection"], `${path}.security_and_analysis`, errors);
      for (const [k, v] of Object.entries(s)) if (v !== "enabled") errors.push(`${path}.security_and_analysis.${k}: only "enabled" (this tool never turns protection off)`);
    }
  }
  if ("pages" in e) {
    if (!isObj(e.pages)) errors.push(`${path}.pages: must be an object`);
    else {
      keysOf(e.pages, ["build_type"], `${path}.pages`, errors);
      if (!["workflow", "legacy"].includes(e.pages.build_type)) errors.push(`${path}.pages.build_type: workflow or legacy`);
    }
  }
  if ("environments" in e) {
    if (!Array.isArray(e.environments)) errors.push(`${path}.environments: must be a list`);
    else e.environments.forEach((v, i) => {
      const p = `${path}.environments[${i}]`;
      if (!isObj(v)) { errors.push(`${p}: must be an object`); return; }
      keysOf(v, ["name", "deployment_branches"], p, errors);
      if (typeof v.name !== "string" || v.name === "") errors.push(`${p}.name: required`);
      else if (v.name.toLowerCase() === "repo-settings") errors.push(`${p}.name: the repo-settings environment is the gate and must not be managed by this tool`);
      if ("deployment_branches" in v && !strList(v.deployment_branches)) errors.push(`${p}.deployment_branches: a list of branch names`);
    });
  }
  if ("ruleset" in e) {
    const r = e.ruleset;
    if (!isObj(r)) errors.push(`${path}.ruleset: must be an object`);
    else {
      keysOf(r, ["name", "rules", "required_checks"], `${path}.ruleset`, errors);
      if (typeof r.name !== "string" || r.name === "") errors.push(`${path}.ruleset.name: required`);
      if (!Array.isArray(r.rules) || r.rules.length === 0) errors.push(`${path}.ruleset.rules: a list, only deletion, non_fast_forward, pull_request and required_status_checks`);
      else if (r.rules.some((x) => !ALLOWED_RULES.includes(x))) errors.push(`${path}.ruleset.rules: only deletion, non_fast_forward, pull_request and required_status_checks`);
      const needsChecks = Array.isArray(r.rules) && r.rules.includes("required_status_checks");
      if (needsChecks && !(strList(r.required_checks) && r.required_checks.length)) errors.push(`${path}.ruleset.required_checks: a list of check names, required with required_status_checks`);
      else if (!needsChecks && "required_checks" in r) errors.push(`${path}.ruleset.required_checks: only with the required_status_checks rule`);
    }
  }
}

export function validateConfig(cfg) {
  const errors = [];
  if (!isObj(cfg)) return { ok: false, errors: ["config: must be a JSON object"] };
  keysOf(cfg, ["apply_enabled", "repos"], "", errors);
  if (typeof cfg.apply_enabled !== "boolean") errors.push("apply_enabled: true or false is required");
  if (!Array.isArray(cfg.repos)) errors.push("repos: a list is required");
  else if (cfg.repos.length === 0) errors.push("repos: no repos");
  else {
    const seen = new Set();
    cfg.repos.forEach((e, i) => {
      checkRepo(e, `repos[${i}]`, errors);
      if (isObj(e) && typeof e.repo === "string") {
        if (seen.has(e.repo)) errors.push(`repos[${i}].repo: ${e.repo} is listed twice`);
        seen.add(e.repo);
      }
    });
  }
  return { ok: errors.length === 0, errors };
}

export function validateConfigText(text) {
  if (typeof text !== "string" || text.trim() === "") return { ok: false, errors: ["config: the file is empty"], config: null };
  let config;
  try { config = JSON.parse(text); } catch { return { ok: false, errors: ["config: invalid JSON"], config: null }; }
  return { ...validateConfig(config), config };
}

// ---- the pure planner (RSA-5): the calls each repo would get, in a fixed order, no I/O

const sa = (e) => ({ security_and_analysis: Object.fromEntries(Object.entries(e.security_and_analysis).map(([k, v]) => [k, { status: v }])) });
const rulesetBody = (r, extra = {}) => ({
  name: r.name, target: "branch", enforcement: "active",
  conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
  rules: r.rules.map((type) => ruleBody(r, type)), ...extra,
});
// pull_request asks for 0 approvals: a solo maintainer must still be able to merge; it only forces the PR route.
const ruleBody = (r, type) => type === "pull_request"
  ? { type, parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false } }
  : type === "required_status_checks"
    ? { type, parameters: { strict_required_status_checks_policy: false, required_status_checks: [...new Set(r.required_checks)].map((context) => ({ context })) } }
    : { type };

export function plan(config) {
  const calls = [];
  for (const e of config.repos) {
    if (e.skip === true) continue;
    const repo = `${e.owner}/${e.repo}`, base = `/repos/${repo}`;
    const add = (item, method, path, body, also) => calls.push({ repo, item, method, path, ...(body ? { body } : {}), ...(also ? { also } : {}) });
    if (e.edit) {
      const w = e.edit, body = {};
      for (const k of ["description", "homepage", "delete_branch_on_merge", "allow_auto_merge"]) if (k in w) body[k] = w[k];
      if (w.merge_commit_only === true) Object.assign(body, { allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: false });
      add("edit", "PATCH", base, body, w.topics ? [{ method: "PUT", path: `${base}/topics`, body: { names: w.topics } }] : undefined);
    }
    if (e.vulnerability_alerts) add("vulnerability_alerts", "PUT", `${base}/vulnerability-alerts`);
    if (e.private_vulnerability_reporting) add("private_vulnerability_reporting", "PUT", `${base}/private-vulnerability-reporting`);
    if (e.automated_security_fixes) add("automated_security_fixes", "PUT", `${base}/automated-security-fixes`);
    if (e.security_and_analysis) add("security_and_analysis", "PATCH", base, sa(e));
    if (e.pages) add("pages", "PUT", `${base}/pages`, { build_type: e.pages.build_type });
    for (const v of e.environments ?? []) {
      const p = `${base}/environments/${encodeURIComponent(v.name)}`;
      const body = v.deployment_branches?.length ? { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } } : {};
      add(`environment:${v.name}`, "PUT", p, body, (v.deployment_branches ?? []).map((name) => ({ method: "POST", path: `${p}/deployment-branch-policies`, body: { name, type: "branch" } })));
    }
    if (e.ruleset) add(`ruleset:${e.ruleset.name}`, "POST", `${base}/rulesets`, rulesetBody(e.ruleset));
  }
  return calls;
}

// ---- the executor

class ApiError extends Error {}

function makeApi(fetch, token, held) {
  return async function api(method, path, body) {
    const init = {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    };
    const res = await fetch(`${API}${path}`, init);
    const text = typeof res.text === "function" ? await res.text() : "";
    let json = null;
    if (text) { try { json = JSON.parse(text); } catch { json = null; } }
    const out = { status: res.status, body: json, link: res.headers?.get?.("link") ?? "", ok: res.status >= 200 && res.status < 300 };
    out.fail = () => {
      const limited = res.status === 429 || (res.status === 403 && (res.headers?.get?.("retry-after") || res.headers?.get?.("x-ratelimit-remaining") === "0"));
      const why = limited ? `rate limited, retry after ${res.headers?.get?.("retry-after") ?? "a while"} s` : json?.message ? redact(json.message, held) : "";
      return new ApiError(`${method} ${path.split("?")[0]} ${res.status}${why ? ` ${why}` : ""}`);
    };
    return out;
  };
}
const must = (r) => { if (!r.ok) throw r.fail(); return r; };
const sameSet = (a, b) => a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");

async function doEdit(api, base, e, live, apply) {
  const w = e.edit, patch = {};
  if ("description" in w && w.description !== live.description) patch.description = w.description;
  if ("homepage" in w && w.homepage !== (live.homepage ?? "")) patch.homepage = w.homepage;
  for (const k of ["delete_branch_on_merge", "allow_auto_merge"]) if (k in w && w[k] !== live[k]) patch[k] = w[k];
  if (w.merge_commit_only === true) {
    if (live.allow_merge_commit !== true) patch.allow_merge_commit = true;
    for (const k of ["allow_squash_merge", "allow_rebase_merge"]) if (live[k] !== false) patch[k] = false;
  }
  const topics = w.topics && !sameSet(w.topics, live.topics ?? []) ? w.topics : null;
  if (!Object.keys(patch).length && !topics) return "already ok";
  if (!apply) return "would change";
  if (Object.keys(patch).length) must(await api("PATCH", base, patch));
  if (topics) must(await api("PUT", `${base}/topics`, { names: topics }));
  return "changed";
}

async function doFlag(api, path, apply, enabled) {
  if (await enabled()) return "already ok";
  if (!apply) return "would change";
  must(await api("PUT", path));
  return "changed";
}

async function doSecurity(api, base, e, live, apply) {
  const cur = live.security_and_analysis ?? {};
  const diff = Object.entries(e.security_and_analysis).filter(([k, v]) => cur[k]?.status !== v);
  if (!diff.length) return "already ok";
  if (!apply) return "would change";
  must(await api("PATCH", base, { security_and_analysis: Object.fromEntries(diff.map(([k, v]) => [k, { status: v }])) }));
  return "changed";
}

async function doPages(api, base, e, apply) {
  const g = await api("GET", `${base}/pages`);
  if (g.status !== 404 && !g.ok) throw g.fail();
  const exists = g.ok;
  if (exists && g.body?.build_type === e.pages.build_type) return "already ok";
  if (!apply) return "would change";
  must(await api(exists ? "PUT" : "POST", `${base}/pages`, { build_type: e.pages.build_type }));
  return "changed";
}

async function doEnvironment(api, base, v, apply) {
  const p = `${base}/environments/${encodeURIComponent(v.name)}`;
  const wanted = v.deployment_branches ?? [];
  const g = await api("GET", p);
  if (g.status !== 404 && !g.ok) throw g.fail();
  const exists = g.ok;
  let needPut = !exists;
  const body = {};
  if (exists) {
    const rules = g.body?.protection_rules ?? [];
    const wait = rules.find((r) => r.type === "wait_timer");
    const rev = rules.find((r) => r.type === "required_reviewers");
    needPut = wanted.length > 0 && g.body?.deployment_branch_policy?.custom_branch_policies !== true;
    // A PUT replaces the environment's protection, so everything already set is sent back with it.
    body.wait_timer = wait?.wait_timer ?? 0;
    body.reviewers = (rev?.reviewers ?? []).map((r) => ({ type: r.type, id: r.reviewer?.id }));
    if (rev && "prevent_self_review" in rev) body.prevent_self_review = rev.prevent_self_review;
    if (g.body && "can_admins_bypass" in g.body) body.can_admins_bypass = g.body.can_admins_bypass;
  }
  if (wanted.length) body.deployment_branch_policy = { protected_branches: false, custom_branch_policies: true };
  let have = [];
  if (exists) {
    const pol = await api("GET", `${p}/deployment-branch-policies?per_page=100`);
    if (pol.status !== 404) have = must(pol).body?.branch_policies?.map((x) => x.name) ?? [];
  }
  const missing = wanted.filter((n) => !have.includes(n));
  if (!needPut && !missing.length) return "already ok";
  if (!apply) return "would change";
  if (needPut) must(await api("PUT", p, body));
  for (const name of missing) must(await api("POST", `${p}/deployment-branch-policies`, { name, type: "branch" }));
  return "changed";
}

async function doRuleset(api, base, r, apply) {
  let path = `${base}/rulesets?per_page=30&page=1`;
  let found = null;
  for (let i = 0; i < 50 && path && !found; i++) {
    const res = must(await api("GET", path));
    found = (res.body ?? []).find((x) => x.name === r.name) ?? null;
    const next = /<([^>]+)>\s*;\s*rel="next"/.exec(res.link);
    path = null;
    if (next && !found) {
      const u = new URL(next[1]);
      if (u.origin !== API) throw new ApiError("rulesets: the next page is on another host");
      path = u.pathname + u.search;
    }
  }
  const want = rulesetBody(r);
  if (!found) {
    if (!apply) return "would change";
    must(await api("POST", `${base}/rulesets`, want));
    return "changed";
  }
  const rid = Number(found.id);
  if (!Number.isInteger(rid) || rid <= 0) throw new ApiError("rulesets: GitHub returned an unusable ruleset id");
  const det = must(await api("GET", `${base}/rulesets/${rid}`)).body ?? {};
  const types = (det.rules ?? []).map((x) => x.type);
  const include = det.conditions?.ref_name?.include ?? [];
  const liveChecks = (det.rules ?? []).find((x) => x.type === "required_status_checks")?.parameters?.required_status_checks?.map((x) => x.context) ?? [];
  const liveRsc = (det.rules ?? []).find((x) => x.type === "required_status_checks")?.parameters ?? {};
  const checksSame = !r.rules.includes("required_status_checks") || (sameSet(liveChecks, [...new Set(r.required_checks)]) && liveRsc.strict_required_status_checks_policy === false);
  const livePr = (det.rules ?? []).find((x) => x.type === "pull_request")?.parameters ?? {};
  const wantPr = ruleBody(r, "pull_request").parameters;
  const prSame = !r.rules.includes("pull_request") || Object.entries(wantPr).every(([k, v]) => livePr[k] === v);
  const same = checksSame && prSame && sameSet(types, r.rules) && det.enforcement === "active" && det.target === "branch" && sameSet(include, ["~DEFAULT_BRANCH"]);
  if (same) return "already ok";
  if (!apply) return "would change";
  must(await api("PUT", `${base}/rulesets/${rid}`, rulesetBody(r, det.bypass_actors ? { bypass_actors: det.bypass_actors } : {})));
  return "changed";
}

// ---- run

const cell = (s) => String(s).replace(/\|/g, "/").replace(/\s+/g, " ").trim().slice(0, 240);
function table(rows) {
  const lines = ["| repo | item | status |", "|---|---|---|", ...rows.map((r) => `| ${cell(r.repo)} | ${cell(r.item)} | ${cell(r.status)} |`)];
  return lines.join("\n");
}

export async function run({ configText, argv = [], env = {}, fetch = globalThis.fetch, out = console.log, err = console.error, mask = err }) {
  const held = [env.GH_TOKEN, env.APP_PRIVATE_KEY].filter(Boolean);
  const emit = (code, lines, rows = [], to = out) => {
    const text = redact(lines.join("\n"), held);
    to(text);
    return { code, text, rows };
  };
  const bad = argv.filter((a) => a !== "--apply" && a !== "--offline");
  if (bad.length) return emit(2, [`usage: apply-repo-settings [--offline | --apply] [--config FILE] (unknown: ${bad.join(" ")})`], [], err);
  const v = validateConfigText(configText);
  if (!v.ok) return emit(1, ["config rejected:", ...v.errors.map((m) => `- ${m}`)], [], err);
  const config = v.config;
  const wantApply = argv.includes("--apply");

  if (argv.includes("--offline")) {
    const lines = ["Intended calls (offline, nothing sent):"];
    for (const c of plan(config)) {
      lines.push(`- ${c.repo} ${c.item}: ${c.method} ${c.path}`);
      for (const a of c.also ?? []) lines.push(`    then ${a.method} ${a.path}`);
    }
    for (const e of config.repos) if (e.skip === true) lines.push(`- ${e.owner}/${e.repo}: skipped: ${e.skip_reason}`);
    return emit(0, lines);
  }

  const haveApp = Boolean(env.APP_ID && env.APP_PRIVATE_KEY);
  if (!env.GH_TOKEN && !haveApp) return emit(2, ["No credentials: set GH_TOKEN (or APP_ID and APP_PRIVATE_KEY). Nothing was called."], [], err);
  if (wantApply && env.GITHUB_REF && env.GITHUB_REF !== "refs/heads/main") return emit(2, ["apply runs from main only; nothing was called."], [], err);
  const apply = wantApply && config.apply_enabled === true;

  const rows = [];
  const notes = [];
  if (wantApply && !apply) notes.push("apply disabled in config, dry run only");
  for (const e of config.repos) {
    const repo = `${e.owner}/${e.repo}`, base = `/repos/${repo}`;
    const add = (item, status) => rows.push({ repo, item, status: redact(status, held) });
    if (e.skip === true) { add("repo", `skipped: ${e.skip_reason}`); continue; }
    let step = "token";
    try {
      let token = env.GH_TOKEN;
      if (!token) {
        token = await mintInstallationToken({ appId: env.APP_ID, privateKey: env.APP_PRIVATE_KEY, owner: e.owner, repo: e.repo, fetch,
          // PS-R6/PS-R6b: Actions does not mask runtime-minted tokens, so ask it to (the raw line, never redacted).
          // It goes to the mask channel (stderr), never to out: stdout is posted to a public issue.
          onSecret: (secret) => { held.push(secret); if (env.GITHUB_ACTIONS) mask(`::add-mask::${secret}`); } });
      }
      const api = makeApi(fetch, token, held);
      step = "repo";
      const g = must(await api("GET", base));
      const live = g.body ?? {};
      const vis = e.expect_visibility;
      if (vis && (vis === "public") === (live.private === true)) { add("visibility", "visibility mismatch"); continue; }
      const items = [];
      if (e.edit) items.push(["edit", () => doEdit(api, base, e, live, apply)]);
      if (e.vulnerability_alerts) items.push(["vulnerability_alerts", () => doFlag(api, `${base}/vulnerability-alerts`, apply, async () => {
        const r = await api("GET", `${base}/vulnerability-alerts`);
        if (r.status !== 404 && !r.ok) throw r.fail();
        return r.ok;
      })]);
      if (e.private_vulnerability_reporting) items.push(["private_vulnerability_reporting", () => doFlag(api, `${base}/private-vulnerability-reporting`, apply, async () => must(await api("GET", `${base}/private-vulnerability-reporting`)).body?.enabled === true)]);
      if (e.automated_security_fixes) items.push(["automated_security_fixes", () => doFlag(api, `${base}/automated-security-fixes`, apply, async () => must(await api("GET", `${base}/automated-security-fixes`)).body?.enabled === true)]);
      if (e.security_and_analysis) items.push(["security_and_analysis", () => doSecurity(api, base, e, live, apply)]);
      if (e.pages) items.push(["pages", () => doPages(api, base, e, apply)]);
      for (const ev of e.environments ?? []) items.push([`environment:${ev.name}`, () => doEnvironment(api, base, ev, apply)]);
      if (e.ruleset) items.push([`ruleset:${e.ruleset.name}`, () => doRuleset(api, base, e.ruleset, apply)]);
      for (const [item, f] of items) {
        try { add(item, await f()); } catch (x) { add(item, `error: ${x.message}`); }
      }
    } catch (x) {
      add(step, `error: ${x.message}`);
    }
  }
  const failed = rows.some((r) => r.status.startsWith("error") || r.status === "visibility mismatch");
  const count = (w) => rows.filter((r) => r.status === w).length;
  const summary = `${config.repos.length} repos: ${count("changed")} changed, ${count("would change")} would change, ${rows.filter((r) => r.status.startsWith("error")).length} errors${apply ? "" : " (dry run, nothing written)"}`;
  return emit(failed ? 1 : 0, [...notes, table(rows), "", summary], rows);
}

// ---- CLI

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && pathToFileURL(process.argv[1]).href === pathToFileURL(self).href) {
  const args = process.argv.slice(2);
  const ci = args.indexOf("--config");
  const file = ci >= 0 ? args.splice(ci, 2)[1] : join(dirname(self), "..", "settings", "repo-settings.json");
  let configText = "";
  try { configText = readFileSync(file, "utf8"); } catch { configText = ""; }
  // Everything else the tool prints is already redacted, so errors go to stdout too: the workflow captures stdout for the log issue.
  // Mask lines carry raw secrets, so they alone go to stderr (PS-R6b).
  try {
    const res = await run({ configText, argv: args, env: process.env, err: console.log, mask: console.error });
    process.exitCode = res.code;
  } catch (x) {
    // PS-R6: an uncaught error must not print an unredacted token or JWT into a public run log.
    console.error(redact(`error: ${x?.message ?? x}`, [process.env.GH_TOKEN, process.env.APP_PRIVATE_KEY]));
    process.exitCode = 1;
  }
}
