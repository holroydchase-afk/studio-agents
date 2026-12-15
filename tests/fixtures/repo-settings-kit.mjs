// Shared kit for tests/repo-settings-*.test.mjs (SPEC-REPO-SETTINGS, RSA-n): a base config, a stateful FAKE GitHub
// behind the `fetch(url, init)` seam, and fake secrets built from parts at run time. No network, no real key.
// The fake knows the REAL reply shapes the spec says earlier fakes lacked only where a test needs them
// (environment protection_rules, Link-paged rulesets). It still cannot prove real GitHub behaves this way (RSA-28).
import { generateKeyPairSync } from "node:crypto";

export const OWNER = "holroydchase-afk";
export const fakeToken = () => ["ghs", "A1b2C3d4E5".repeat(4).slice(0, 36)].join("_");
export const fakePat = () => ["github", "pat", "Zq8".repeat(10)].join("_");
export const makeKey = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
export const pemOf = (k) => k.privateKey.export({ type: "pkcs8", format: "pem" });

export function repoEntry(name, extra = {}) {
  return {
    owner: OWNER,
    repo: name,
    expect_visibility: "public",
    edit: { description: `desc ${name}`, topics: ["studio"], delete_branch_on_merge: true, allow_auto_merge: true, merge_commit_only: true },
    vulnerability_alerts: true,
    automated_security_fixes: true,
    security_and_analysis: { secret_scanning: "enabled", secret_scanning_push_protection: "enabled" },
    pages: { build_type: "workflow" },
    environments: [{ name: "github-pages", deployment_branches: ["main"] }],
    ruleset: { name: "protect-default", rules: ["deletion", "non_fast_forward"] },
    ...extra,
  };
}
export const baseConfig = (names = ["alpha"], over = {}) => ({ apply_enabled: true, repos: names.map((n) => repoEntry(n)), ...over });

// State that already equals what repoEntry() asks for.
export function convergedState(name) {
  return {
    repo: {
      description: `desc ${name}`, topics: ["studio"], private: false, archived: false,
      delete_branch_on_merge: true, allow_auto_merge: true, allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: false,
      security_and_analysis: { secret_scanning: { status: "enabled" }, secret_scanning_push_protection: { status: "enabled" } },
    },
    vulnerability_alerts: true,
    automated_security_fixes: true,
    pages: { build_type: "workflow" },
    environments: { "github-pages": { wait_timer: 0, reviewers: [], custom: true, branches: ["main"] } },
    rulesets: [{ id: 11, name: "protect-default", target: "branch", enforcement: "active", rules: ["deletion", "non_fast_forward"] }],
  };
}
// State where every item differs from repoEntry().
export function driftedState() {
  return {
    repo: {
      description: "old", topics: [], private: false, archived: false,
      delete_branch_on_merge: false, allow_auto_merge: false, allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: true,
      security_and_analysis: { secret_scanning: { status: "disabled" }, secret_scanning_push_protection: { status: "disabled" } },
    },
    vulnerability_alerts: false, automated_security_fixes: false, pages: null, environments: {}, rulesets: [],
  };
}

const WRITE = new Set(["PUT", "POST", "PATCH", "DELETE"]);
export const isWrite = (c) => WRITE.has(c.method);

// fakeGitHub({ [repoName]: state | "missing" }, { fail: [{ method, re, status }], throwOn: (call) => Error|undefined, mint: {...} })
export function fakeGitHub(states, opts = {}) {
  const calls = [];
  const json = (status, body, headers = {}) =>
    new Response(status === 204 || status === 404 ? (status === 404 ? JSON.stringify({ message: "Not Found" }) : null) : JSON.stringify(body), {
      status, headers: { "content-type": "application/json", ...headers },
    });
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const method = (init.method ?? "GET").toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    const call = { method, url: String(url), path: u.pathname, query: u.search, body, headers: init.headers ?? {} };
    calls.push(call);
    const t = opts.throwOn?.(call);
    if (t) throw t;
    for (const f of opts.fail ?? []) if ((f.method ?? "GET") === method && f.re.test(u.pathname)) return json(f.status, { message: f.message ?? "fail" });
    const m = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
    if (!m) return json(404, {});
    const st = states[m[2]];
    const rest = m[3] ?? "";
    if (!st || st === "missing") return json(404, {});
    if (rest === "") {
      if (method === "GET") return json(200, st.repo);
      if (method === "PATCH") {
        for (const [k, v] of Object.entries(body)) {
          if (k === "security_and_analysis") for (const [kk, vv] of Object.entries(v)) st.repo.security_and_analysis[kk] = vv;
          else st.repo[k] = v;
        }
        return json(200, st.repo);
      }
    }
    if (rest === "/topics" && method === "PUT") { st.repo.topics = body.names; return json(200, { names: body.names }); }
    if (rest === "/vulnerability-alerts") {
      if (method === "GET") return json(st.vulnerability_alerts ? 204 : 404, {});
      if (method === "PUT") { st.vulnerability_alerts = true; return json(204, {}); }
    }
    if (rest === "/automated-security-fixes") {
      if (method === "GET") return json(200, { enabled: !!st.automated_security_fixes, paused: false });
      if (method === "PUT") { st.automated_security_fixes = true; return json(204, {}); }
    }
    if (rest === "/private-vulnerability-reporting") {
      if (method === "GET") return json(200, { enabled: !!st.private_vulnerability_reporting });
      if (method === "PUT") { st.private_vulnerability_reporting = true; return json(204, {}); }
    }
    if (rest === "/pages") {
      if (method === "GET") return st.pages ? json(200, st.pages) : json(404, {});
      if (method === "POST") { st.pages = { build_type: body.build_type }; return json(201, st.pages); }
      if (method === "PUT") { st.pages = { ...st.pages, build_type: body.build_type }; return json(204, {}); }
    }
    let e = rest.match(/^\/environments\/([^/]+)$/);
    if (e) {
      const cur = st.environments[e[1]];
      if (method === "GET") {
        if (!cur) return json(404, {});
        const rules = [];
        if (cur.wait_timer) rules.push({ type: "wait_timer", wait_timer: cur.wait_timer });
        if (cur.reviewers?.length) rules.push({ type: "required_reviewers", reviewers: cur.reviewers.map((r) => ({ type: r.type, reviewer: { id: r.id } })) });
        return json(200, { name: e[1], protection_rules: rules, deployment_branch_policy: cur.custom ? { protected_branches: false, custom_branch_policies: true } : null });
      }
      if (method === "PUT") {
        st.environments[e[1]] = { wait_timer: body.wait_timer ?? 0, reviewers: body.reviewers ?? [], custom: !!body.deployment_branch_policy?.custom_branch_policies, branches: cur?.branches ?? [] };
        return json(200, { name: e[1] });
      }
    }
    e = rest.match(/^\/environments\/([^/]+)\/deployment-branch-policies$/);
    if (e) {
      const cur = st.environments[e[1]];
      if (!cur) return json(404, {});
      if (method === "GET") return json(200, { total_count: cur.branches.length, branch_policies: cur.branches.map((n, i) => ({ id: i + 1, name: n, type: "branch" })) });
      if (method === "POST") { cur.branches.push(body.name); return json(200, { id: 99, name: body.name, type: body.type }); }
    }
    if (rest === "/rulesets" && method === "GET") {
      const page = Number(new URLSearchParams(u.search).get("page") ?? 1);
      const per = Number(new URLSearchParams(u.search).get("per_page") ?? 30);
      const slice = st.rulesets.slice((page - 1) * per, page * per).map((r) => ({ id: r.id, name: r.name, target: r.target, enforcement: r.enforcement }));
      const more = st.rulesets.length > page * per;
      const link = more ? { link: `<https://api.github.com/repos/${m[1]}/${m[2]}/rulesets?per_page=${per}&page=${page + 1}>; rel="next"` } : {};
      return json(200, slice, link);
    }
    if (rest === "/rulesets" && method === "POST") {
      st.rulesets.push({ id: 500 + st.rulesets.length, name: body.name, target: body.target, enforcement: body.enforcement, rules: body.rules.map((r) => r.type), raw: body.rules });
      return json(201, { id: 500 });
    }
    e = rest.match(/^\/rulesets\/(\d+)$/);
    if (e) {
      const r = st.rulesets.find((x) => x.id === Number(e[1]));
      if (!r) return json(404, {});
      if (method === "GET") return json(200, { id: r.id, name: r.name, target: r.target, enforcement: r.enforcement, rules: r.raw ?? r.rules.map((t) => ({ type: t })), conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } } });
      if (method === "PUT") { r.rules = body.rules.map((x) => x.type); r.raw = body.rules; r.enforcement = body.enforcement ?? r.enforcement; return json(200, {}); }
    }
    return json(404, { message: "unrouted " + method + " " + rest });
  };
  return { fetch, calls, states, writes: () => calls.filter(isWrite), reads: () => calls.filter((c) => !isWrite(c)) };
}

// Run the tool with captured output. mod = the imported tools/apply-repo-settings.mjs.
export async function runTool(mod, { config, configText, argv = [], env = { GH_TOKEN: fakeToken() }, fetch }) {
  const out = [], err = [];
  const res = await mod.run({
    configText: configText ?? JSON.stringify(config), argv, env, fetch: fetch ?? (async () => { throw new Error("no fetch expected"); }),
    out: (s) => out.push(String(s)), err: (s) => err.push(String(s)),
  });
  return { ...res, stdout: out.join("\n"), stderr: err.join("\n") };
}
