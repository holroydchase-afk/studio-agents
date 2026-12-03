// FAKE GitHub HTTP double for tests/github-io.test.mjs (DRV-PR5, docs/product/SPEC-MVP-DRIVER.md section 3). Not a test file.
// In memory, no network, no real token. It mimics only what the sandbox io uses:
//   GET  /user                                          -> { login } for the token's owner
//   GET  /repos/O/R                                     -> { default_branch }
//   GET  /repos/O/R/contents/PATH[?ref=B&per_page&page] -> file { type, sha, size, encoding: "base64", content (wrapped every 60 chars) },
//                                                          or a directory array (paged, Link: <next>; rel="next"); a file over 1 MiB returns
//                                                          content "" and encoding "none" unless Accept holds "application/vnd.github.raw"
//                                                          (then the raw text, up to 100 MiB, else 403 too_large)
//   PUT  /repos/O/R/contents/PATH { message, content(b64), sha?, branch? }
//                                                       -> 201 created, 200 updated; no sha for an existing path = 422 "sha" wasn't supplied;
//                                                          stale sha = 409; bad base64 / empty message / ".." path = 422 other message
//   POST /repos/O/R/actions/workflows/FILE/dispatches { ref, inputs: { slug } }
//                                                       -> 204; unknown workflow 404; unknown ref or inputs 422;
//                                                          `guardLogin` mimics the workflow's first step (actor must equal it, else the run fails "not allowed")
// Requests to any host other than https://api.github.com throw like a dead network and are recorded in `offHost`.
// Every request is recorded in `requests` ({ method, url, host, path, query, headers (lower-cased names), body (parsed JSON or string), redirect }).
// Faults: g.fail({ match, status, headers, body, times, network }) answers matching requests first (times defaults to 1).
// Tokens are built by the test at run time (parts), never written as a literal.
import { createHash } from "node:crypto";

export function fakeGithub({ owner = "sandbox-owner", repo = "sandbox-repo", defaultBranch = "main", tokens = {}, workflows = ["run.yml"],
  guardLogin = null, pageSize = 30, noActions = [] } = {}) {
  const branches = new Map([[defaultBranch, new Map()]]);
  const requests = [];
  const offHost = [];
  const commits = [];
  const dispatches = [];
  const runs = [];
  const faults = [];
  let n = 0;
  const shaOf = (buf) => createHash("sha1").update(buf).update(String(++n)).digest("hex");
  const json = (status, obj, headers = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", ...headers } });
  const empty = (status, headers = {}) => new Response(null, { status, headers });
  const files = (branch = defaultBranch) => branches.get(branch);
  const put = (path, text, branch = defaultBranch) => { const buf = Buffer.from(text, "utf8"); files(branch).set(path, { buf, sha: shaOf(buf) }); };
  const text = (path, branch = defaultBranch) => { const f = files(branch)?.get(path); return f ? f.buf.toString("utf8") : null; };
  const wrap = (b64) => b64.replace(/(.{60})/g, "$1\n");

  async function fetch(url, init = {}) {
    const u = new URL(String(url));
    const headers = {};
    for (const [k, v] of Object.entries(init.headers || {})) headers[k.toLowerCase()] = String(v);
    let body = init.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { /* keep the string */ } }
    const req = { method: (init.method || "GET").toUpperCase(), url: u.href, host: u.host, path: u.pathname, query: Object.fromEntries(u.searchParams), headers, body, redirect: init.redirect };
    if (u.protocol !== "https:" || u.host !== "api.github.com") { offHost.push(req); throw new TypeError("fetch failed (no network in this double)"); }
    requests.push(req);
    for (const f of faults) {
      if (f.times > 0 && f.match(req)) {
        f.times--;
        if (f.network) throw new TypeError(f.network);
        const h = { ...(f.headers || {}) };
        const b = f.body === undefined ? { message: "fault" } : f.body;
        return typeof b === "string" ? new Response(b, { status: f.status, headers: h }) : json(f.status, b, h);
      }
    }
    return route(req, u);
  }

  function route(req, u) {
    const auth = /^(?:Bearer|token) (.+)$/.exec(req.headers.authorization || "");
    if (!auth) return json(401, { message: "Requires authentication" });
    const login = tokens[auth[1]];
    if (typeof login !== "string") return json(401, { message: "Bad credentials" });
    if (req.path === "/user") return json(200, { login });
    const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(req.path);
    if (!m || m[1].toLowerCase() !== owner.toLowerCase() || m[2].toLowerCase() !== repo.toLowerCase()) return json(404, { message: "Not Found" });
    const rest = m[3] || "";
    if (rest === "") return json(200, { default_branch: defaultBranch, full_name: `${owner}/${repo}` });
    const c = /^\/contents\/(.+)$/.exec(rest);
    if (c) return contents(req, u, c[1], login);
    const d = /^\/actions\/workflows\/([^/]+)\/dispatches$/.exec(rest);
    if (d && req.method === "POST") return dispatch(req, decodeURIComponent(d[1]), login);
    return json(404, { message: "Not Found" });
  }

  function contents(req, u, rawPath, login) {
    const path = rawPath.split("/").map(decodeURIComponent).join("/");
    const branchName = req.method === "GET" ? (req.query.ref || defaultBranch) : (req.body && typeof req.body === "object" && req.body.branch) || defaultBranch;
    const tree = branches.get(branchName);
    if (!tree) return json(req.method === "GET" ? 404 : 422, { message: req.method === "GET" ? "No commit found for the ref " + branchName : "Branch " + branchName + " not found" });
    if (req.method === "GET") {
      const f = tree.get(path);
      if (f) {
        const raw = /application\/vnd\.github\.raw/.test(req.headers.accept || "");
        const meta = { type: "file", name: path.split("/").pop(), path, sha: f.sha, size: f.buf.length };
        if (raw) return f.buf.length > 100 * 1024 * 1024 ? json(403, { message: "This API returns blobs up to 1 MB in size. The requested blob is too large to fetch via the API", errors: [{ code: "too_large" }] }) : new Response(f.buf, { status: 200, headers: { "content-type": "application/vnd.github.raw" } });
        if (f.buf.length > 1024 * 1024) return json(200, { ...meta, encoding: "none", content: "" });
        return json(200, { ...meta, encoding: "base64", content: wrap(f.buf.toString("base64")) });
      }
      const prefix = `${path}/`;
      const kids = new Map();
      for (const [p, v] of tree) {
        if (!p.startsWith(prefix)) continue;
        const rel = p.slice(prefix.length);
        const name = rel.split("/")[0];
        kids.set(name, rel.includes("/") ? { type: "dir", name, path: prefix + name, sha: "dir" } : { type: "file", name, path: p, sha: v.sha, size: v.buf.length });
      }
      if (!kids.size) return json(404, { message: "Not Found" });
      const all = [...kids.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
      const per = Math.min(Number(req.query.per_page) || pageSize, pageSize);
      const page = Math.max(1, Number(req.query.page) || 1);
      const slice = all.slice((page - 1) * per, page * per);
      const hdr = {};
      if (page * per < all.length) hdr.link = `<https://api.github.com${req.path}?per_page=${per}&page=${page + 1}>; rel="next"`;
      return json(200, slice, hdr);
    }
    if (req.method === "PUT") {
      const b = req.body;
      if (!b || typeof b !== "object" || typeof b.message !== "string" || !b.message.trim()) return json(422, { message: "Invalid request.\n\n\"message\" wasn't supplied." });
      if (typeof b.content !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.content) || b.content.length % 4) return json(422, { message: "content is not valid Base64" });
      if (path.split("/").some((s) => s === ".." || s === "." || s === "" || s === ".git")) return json(422, { message: "path contains a malformed path component" });
      const buf = Buffer.from(b.content, "base64");
      if (buf.length > 100 * 1024 * 1024) return json(422, { message: "too large" });
      const cur = tree.get(path);
      if (cur && b.sha === undefined) return json(422, { message: "Invalid request.\n\n\"sha\" wasn't supplied." });
      if (cur && b.sha !== cur.sha) return json(409, { message: `${path} does not match ${b.sha}` });
      if (!cur && b.sha !== undefined) return json(422, { message: "Invalid request.\n\n\"sha\" is not needed for a new file." });
      const entry = { buf, sha: shaOf(buf) };
      tree.set(path, entry);
      commits.push({ branch: branchName, path, message: b.message, created: !cur, login, sha: b.sha });
      return json(cur ? 200 : 201, { content: { path, sha: entry.sha }, commit: { sha: shaOf(Buffer.from(path)), message: b.message } });
    }
    return json(405, { message: "Method Not Allowed" });
  }

  function dispatch(req, file, login) {
    if (noActions.includes(login)) return json(403, { message: "Resource not accessible by personal access token" });
    if (!workflows.includes(file)) return json(404, { message: "Not Found" });
    const b = req.body;
    if (!b || typeof b !== "object" || typeof b.ref !== "string") return json(422, { message: "Invalid request.\n\n\"ref\" wasn't supplied." });
    if (!branches.has(b.ref)) return json(422, { message: `No ref found for: ${b.ref}` });
    const inputs = b.inputs && typeof b.inputs === "object" ? b.inputs : {};
    if (Object.keys(inputs).some((k) => k !== "slug")) return json(422, { message: "Unexpected inputs provided" });
    if (typeof inputs.slug !== "string" || !inputs.slug) return json(422, { message: "Required input 'slug' not provided" });
    dispatches.push({ workflow: file, ref: b.ref, inputs, actor: login });
    runs.push(guardLogin && login !== guardLogin ? { slug: inputs.slug, actor: login, status: "failed", reason: "not allowed" } : { slug: inputs.slug, actor: login, status: "queued" });
    return empty(204);
  }

  return {
    fetch, requests, offHost, commits, dispatches, runs, owner, repo, defaultBranch,
    files, put, text,
    addBranch(name) { branches.set(name, new Map()); },
    fail(rule) { faults.push({ times: 1, match: () => true, ...rule }); },
    everyTextStored() { return [...branches.values()].flatMap((t) => [...t.entries()].map(([p, v]) => `${p}\n${v.buf.toString("utf8")}`)).concat(commits.map((c) => c.message)).join("\n"); },
  };
}
