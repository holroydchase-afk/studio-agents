// The real GitHub `io` for githubQueueRunner (docs/product/SPEC-MVP-DRIVER.md section 3, DRV-PR5; criteria DRV-29, DRV-30).
// createGithubIo(options) -> { exists, readFile, listDir, writeFile, createFile, runTap }.
// Pure: every byte goes through the injected `fetch` (default globalThis.fetch), nothing here reads the environment, the filesystem or
// any logging. The token is an option, held only in this closure and sent only in the Authorization header to https://api.github.com.
// The public demo never imports this module (tests/github-io.test.mjs DRV-PR5-20).
//
// Errors: Error with .code (bad-config | bad-path | unauthorized | forbidden | not-found | conflict | invalid | rate-limited | redirect |
// too-large | server | network | not-allowed), .status when there was a response, a one-line message of at most 200 chars. A response body
// is never echoed. A rate-limit error has .retryAfter (seconds).

const API = "https://api.github.com";
const NAME_RE = /^[A-Za-z0-9_.-]+$/;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const WORKFLOW_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,98}\.ya?ml$/;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const INLINE_LIMIT = 1024 * 1024;
const MAX_PAGES = 100;

function fail(code, message, status, extra) {
  const e = new Error(String(message).replace(/[\r\n]+/g, " ").slice(0, 200));
  e.code = code;
  if (status !== undefined) e.status = status;
  if (extra) Object.assign(e, extra);
  return e;
}

function intOption(v, def, min, max, name) {
  if (v === undefined) return def;
  if (!Number.isInteger(v) || v < min || v > max) throw fail("bad-config", `${name} must be a whole number from ${min} to ${max}`);
  return v;
}

const lowerAscii = (s) => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));

function checkPath(path) {
  const bad = () => fail("bad-path", "path must be relative, use / between plain names, and avoid dot, empty and .git segments");
  if (typeof path !== "string" || path === "" || path.length > 1024) throw bad();
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point of this check
  if (/[\\\u0000-\u001f\u007f]/.test(path)) throw bad();
  const segs = path.split("/");
  for (const seg of segs) {
    if (seg === "" || seg === "." || seg === "..") throw bad();
    let decoded = seg;
    try { decoded = decodeURIComponent(seg); } catch { /* a literal % is fine: it is encoded as %25 on the way out */ }
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point of this check
    if (decoded === "." || decoded === ".." || decoded === "" || /[/\\\u0000-\u001f\u007f]/.test(decoded)) throw bad();
    if (lowerAscii(seg) === ".git" || lowerAscii(decoded) === ".git") throw bad();
  }
  try { return segs.map(encodeURIComponent).join("/"); } catch { throw bad(); }
}

export function createGithubIo(options = {}) {
  const o = options && typeof options === "object" ? options : {};
  const { token, owner, repo } = o;
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point of this check
  if (typeof token !== "string" || token.length < 20 || token.length > 255 || /[\s\u0000-\u001f\u007f]/.test(token)) {
    throw fail("bad-config", "token must be a string of 20 to 255 characters with no spaces or control characters");
  }
  for (const [label, v] of [["owner", owner], ["repo", repo]]) {
    if (typeof v !== "string" || !NAME_RE.test(v) || v === "." || v === "..") throw fail("bad-config", `${label} must be a plain GitHub name`);
  }
  const baseUrl = o.baseUrl === undefined ? API : o.baseUrl;
  if (baseUrl !== API && baseUrl !== `${API}/`) throw fail("bad-config", "only https://api.github.com is allowed as the base URL");
  if (o.allowedLogin !== undefined && typeof o.allowedLogin !== "string") throw fail("bad-config", "allowedLogin must be a string");
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point of this check
  if (o.branch !== undefined && (typeof o.branch !== "string" || !o.branch || /[\u0000-\u001f\u007f]/.test(o.branch) || o.branch.length > 255)) {
    throw fail("bad-config", "branch must be a plain branch name");
  }
  const doFetch = o.fetch === undefined ? globalThis.fetch : o.fetch;
  if (typeof doFetch !== "function") throw fail("bad-config", "fetch must be a function");
  const sleep = o.sleep === undefined ? (ms) => new Promise((resolve) => setTimeout(resolve, ms)) : o.sleep;
  const now = o.now === undefined ? Date.now : o.now;
  if (typeof sleep !== "function" || typeof now !== "function") throw fail("bad-config", "sleep and now must be functions");
  const maxRetries = intOption(o.maxRetries, 3, 0, 10, "maxRetries");
  const maxRetryWaitSec = intOption(o.maxRetryWaitSec, 60, 0, 3600, "maxRetryWaitSec");
  const maxReadBytes = intOption(o.maxReadBytes, 5242880, 0, 104857600, "maxReadBytes");
  const maxWriteBytes = intOption(o.maxWriteBytes, 1048576, 0, 104857600, "maxWriteBytes");
  const userAgent = o.userAgent === undefined ? "studio-agents-github-io" : o.userAgent;
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point of this check
  if (typeof userAgent !== "string" || userAgent.length < 3 || userAgent.length > 100 || /[\u0000-\u001f\u007f]/.test(userAgent)) throw fail("bad-config", "userAgent must be a short plain string");
  const allowedLogin = o.allowedLogin;
  const fixedBranch = o.branch;
  const repoBase = `${API}/repos/${owner}/${repo}`;

  const scrub = (s) => String(s).split(token).join("[token]");

  // One request with rate-limit retries. Returns { status, headers, text, bytes }.
  async function send(method, url, { accept = "application/vnd.github+json", body, binary = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      const headers = { Authorization: `Bearer ${token}`, Accept: accept, "User-Agent": userAgent, "X-GitHub-Api-Version": "2022-11-28" };
      const init = { method, headers, redirect: "manual" };
      if (body !== undefined) { headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body); }
      let res;
      try { res = await doFetch(url, init); } catch { throw fail("network", "GitHub could not be reached"); }
      const status = Number(res && res.status);
      if (!Number.isInteger(status)) throw fail("invalid", "GitHub sent an unreadable answer");
      if (status >= 300 && status < 400) throw fail("redirect", "GitHub tried to redirect the request; redirects are never followed", status);
      const hget = (n) => (res.headers && typeof res.headers.get === "function" ? res.headers.get(n) : null);
      let text = "";
      let bytes = null;
      try {
        if (binary && status >= 200 && status < 300) bytes = Buffer.from(await res.arrayBuffer());
        else text = await res.text();
      } catch { throw fail("network", "GitHub could not be reached"); }
      let message = "";
      let parsed = null;
      if (status >= 400) {
        try { parsed = JSON.parse(text); if (parsed && typeof parsed.message === "string") message = parsed.message; } catch { /* not JSON */ }
      }
      const limited = status === 429 || (status === 403 && (hget("retry-after") !== null || hget("x-ratelimit-remaining") === "0" || /rate limit/i.test(message)));
      if (limited) {
        let wait = Number.parseFloat(hget("retry-after"));
        if (!Number.isFinite(wait)) {
          const reset = Number.parseInt(hget("x-ratelimit-reset"), 10);
          wait = Number.isFinite(reset) ? Math.max(1, reset - Math.floor(Number(now()) / 1000)) : 60;
        }
        wait = Math.max(0, Math.ceil(wait));
        if (wait > maxRetryWaitSec || attempt >= maxRetries) throw fail("rate-limited", `GitHub rate limit reached; try again in ${wait} seconds`, status, { retryAfter: wait });
        await sleep(wait * 1000);
        continue;
      }
      return { status, headers: res.headers, text, bytes, message, parsed };
    }
  }

  function httpError(r) {
    const s = r.status;
    if (s === 401) return fail("unauthorized", "GitHub did not accept the token", s);
    if (s === 403) {
      const tooBig = r.parsed && Array.isArray(r.parsed.errors) && r.parsed.errors.some((x) => x && x.code === "too_large");
      return tooBig ? fail("too-large", "GitHub says the file is too large to fetch", s) : fail("forbidden", "the token is not allowed to do that", s);
    }
    if (s === 404) return fail("not-found", "GitHub could not find that", s);
    if (s === 409) return fail("conflict", "GitHub reports a conflicting change", s);
    if (s === 429) return fail("rate-limited", "GitHub rate limit reached", s);
    if (s >= 500) return fail("server", "GitHub had a problem", s);
    return fail("invalid", `GitHub refused the request (${s})`, s);
  }
  const ok = (r) => r.status >= 200 && r.status < 300;

  function json(r) {
    try { return JSON.parse(r.text); } catch { throw fail("invalid", "GitHub sent an answer that is not JSON", r.status); }
  }

  const refQuery = () => (fixedBranch === undefined ? "" : `ref=${encodeURIComponent(fixedBranch)}`);
  const contentsUrl = (enc, extra = "") => {
    const q = [refQuery(), extra].filter(Boolean).join("&");
    return `${repoBase}/contents/${enc}${q ? `?${q}` : ""}`;
  };

  async function getMeta(enc) {
    const r = await send("GET", contentsUrl(enc));
    if (r.status === 404) return null;
    if (!ok(r)) throw httpError(r);
    return json(r);
  }

  async function exists(path) {
    const enc = checkPath(path);
    return (await getMeta(enc)) !== null;
  }

  async function readFile(path) {
    const enc = checkPath(path);
    const meta = await getMeta(enc);
    if (meta === null) return null;
    if (Array.isArray(meta) || !meta || meta.type !== "file") throw fail("invalid", "that path is not a file");
    if (typeof meta.size === "number" && meta.size > maxReadBytes) throw fail("too-large", "the file is larger than the read limit");
    let buf;
    if (meta.encoding === "base64" && typeof meta.content === "string" && !(typeof meta.size === "number" && meta.size > INLINE_LIMIT)) {
      const b64 = meta.content.replace(/\n/g, "");
      if (!B64_RE.test(b64) || b64.length % 4) throw fail("invalid", "GitHub sent content that is not valid base64");
      buf = Buffer.from(b64, "base64");
    } else {
      const r = await send("GET", contentsUrl(enc), { accept: "application/vnd.github.raw+json", binary: true });
      if (r.status === 404) return null;
      if (!ok(r)) throw httpError(r);
      buf = r.bytes;
    }
    if (buf.length > maxReadBytes) throw fail("too-large", "the file is larger than the read limit");
    try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf); } catch { throw fail("invalid", "the file is not valid UTF-8 text"); }
  }

  async function listDir(path) {
    const enc = checkPath(path);
    const names = [];
    const seen = new Set();
    let page = 1;
    for (let n = 0; n < MAX_PAGES; n++) {
      const url = contentsUrl(enc, `per_page=100&page=${page}`);
      if (seen.has(url)) throw fail("invalid", "GitHub paging looped");
      seen.add(url);
      const r = await send("GET", url);
      if (r.status === 404) return n === 0 ? [] : names.sort();
      if (!ok(r)) throw httpError(r);
      const body = json(r);
      if (!Array.isArray(body)) throw fail("invalid", "that path is a file, not a folder");
      for (const e of body) {
        if (!e || typeof e.name !== "string") throw fail("invalid", "GitHub sent a folder entry without a name");
        names.push(e.name);
      }
      const link = r.headers && typeof r.headers.get === "function" ? r.headers.get("link") : null;
      const next = link ? /<([^>]*)>\s*;\s*rel="next"/.exec(link) : null;
      if (!next) return names.sort();
      let u;
      try { u = new URL(next[1]); } catch { throw fail("invalid", "GitHub sent a bad paging link"); }
      const expected = `/repos/${owner}/${repo}/contents/${enc}`;
      if (u.protocol !== "https:" || u.host !== "api.github.com" || u.username || u.password || u.pathname !== expected) {
        throw fail("invalid", "GitHub sent a paging link that points somewhere else");
      }
      const p = Number(u.searchParams.get("page"));
      if (!Number.isInteger(p) || p < 1 || p > 10000) throw fail("invalid", "GitHub sent a bad paging link");
      page = p;
    }
    throw fail("invalid", "GitHub listed too many pages");
  }

  function checkText(text) {
    if (typeof text !== "string") throw fail("invalid", "file text must be a string");
    if (Buffer.byteLength(text, "utf8") > maxWriteBytes) throw fail("too-large", "the text is larger than the write limit");
  }

  const putBody = (path, text, sha) => {
    const b = { message: `status: ${path}`, content: Buffer.from(text, "utf8").toString("base64") };
    if (sha !== undefined) b.sha = sha;
    if (fixedBranch !== undefined) b.branch = fixedBranch;
    return b;
  };

  async function writeFile(path, text) {
    const enc = checkPath(path);
    checkText(text);
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const meta = await getMeta(enc);
      if (Array.isArray(meta) || (meta && meta.type !== "file")) throw fail("invalid", "that path is not a file");
      let sha;
      if (meta) {
        if (typeof meta.sha !== "string") throw fail("invalid", "GitHub sent a file without a sha");
        sha = meta.sha;
      }
      const r = await send("PUT", `${repoBase}/contents/${enc}`, { body: putBody(path, text, sha) });
      if (ok(r)) return undefined;
      if (r.status === 409 || (r.status === 422 && /\bsha\b/i.test(r.message))) continue;
      throw httpError(r);
    }
    throw fail("conflict", "the file kept changing underneath the write", 409);
  }

  async function createFile(path, text) {
    const enc = checkPath(path);
    checkText(text);
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const r = await send("PUT", `${repoBase}/contents/${enc}`, { body: putBody(path, text) });
      if (ok(r)) return true;
      if (r.status === 422 && /\bsha\b/i.test(r.message)) return false;
      if (r.status === 409) continue;
      throw httpError(r);
    }
    throw fail("conflict", "the branch kept changing underneath the create", 409);
  }

  async function runTap(args) {
    const a = args === undefined ? {} : args;
    if (!a || typeof a !== "object") throw fail("bad-path", "runTap needs { slug }");
    const { slug } = a;
    const workflow = a.workflow === undefined ? "run.yml" : a.workflow;
    if (typeof slug !== "string" || slug.length < 1 || slug.length > 40 || !SLUG_RE.test(slug)) throw fail("bad-path", "slug must be 1 to 40 lowercase letters, digits and single dashes");
    if (typeof workflow !== "string" || !WORKFLOW_RE.test(workflow)) throw fail("bad-path", "workflow must be a plain .yml or .yaml file name");
    if (typeof allowedLogin !== "string" || allowedLogin === "") throw fail("bad-config", "allowedLogin is required to start a run");
    const who = await send("GET", `${API}/user`);
    if (!ok(who)) throw httpError(who);
    const login = json(who).login;
    if (typeof login !== "string" || lowerAscii(login) !== lowerAscii(allowedLogin)) throw fail("not-allowed", "this login is not allowed to start a run");
    let ref = fixedBranch;
    if (ref === undefined) {
      const r = await send("GET", repoBase);
      if (!ok(r)) throw httpError(r);
      ref = json(r).default_branch;
      if (typeof ref !== "string" || !ref) throw fail("invalid", "GitHub sent no default branch");
    }
    const r = await send("POST", `${repoBase}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, { body: { ref, inputs: { slug } } });
    if (!ok(r)) throw httpError(r);
    return { ok: true };
  }

  // Last line of defence: nothing thrown from here carries the token.
  const guard = (fn) => async (...a) => {
    try { return await fn(...a); } catch (e) {
      if (e && typeof e.message === "string" && e.message.includes(token)) e.message = scrub(e.message);
      throw e;
    }
  };
  return Object.freeze({ exists: guard(exists), readFile: guard(readFile), listDir: guard(listDir), writeFile: guard(writeFile), createFile: guard(createFile), runTap: guard(runTap) });
}
