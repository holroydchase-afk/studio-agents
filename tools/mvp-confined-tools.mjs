#!/usr/bin/env node
// mvp-confined-tools: the three tools an MVP-o-matic model gets (read_file, write_file, list_dir), confined to one idea
// folder. Spec: docs/product/SPEC-MVP-DRIVER.md (DRV-PR1). Zero dependencies, no shell, no network.
//
//   confinedTools({ dir, maxFileBytes = 1048576, maxFiles = 200, hooks }) -> { read_file, write_file, list_dir } (async, return strings)
//     hooks (a test seam for the check-then-use gap, PS-R9; unused in production): hooks.afterCheck({ op, full }) runs after the lstat walk and
//     before any mkdir, open or list; hooks.beforeOpen({ op, full }) runs right before every open. After every open the tool checks that the
//     real path of the descriptor (/proc/self/fd/N) is under the folder, and folders are made one component at a time with an lstat after each.
//   TOOL_DEFS                                                       [{name, description, parameters}] for tools/agent-runner.mjs
//
// Refusals throw an Error with one short line that never holds the folder's absolute path. Paths are relative only: no "..",
// no absolute path, no NUL. No symlink is followed or created through (the idea folder's own parent chain may be links).
import { lstatSync, readdirSync, readFileSync, writeFileSync, mkdirSync, realpathSync, renameSync, rmSync, openSync, closeSync, fstatSync, readlinkSync, constants as fsc } from "node:fs";
import { join, dirname, basename, isAbsolute, win32, sep } from "node:path";

const str = (d) => ({ type: "string", description: d });
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
export const TOOL_DEFS = [
  { name: "read_file", description: "Read a text file in the idea folder. Paths are relative to the folder.", parameters: obj({ path: str("relative path of the file") }) },
  { name: "write_file", description: "Create or overwrite a text file in the idea folder (folders are created as needed).", parameters: obj({ path: str("relative path of the file"), content: str("the full file content") }) },
  { name: "list_dir", description: "List a folder in the idea folder, one entry per line (folders end with /). Use \".\" for the top.", parameters: obj({ path: str("relative path of the folder") }) },
];

const refuse = (msg) => { throw new Error(msg); };
const lstatOrNull = (p) => { try { return lstatSync(p); } catch { return null; } };

export function confinedTools({ dir, maxFileBytes = 1048576, maxFiles = 200, hooks = {} } = {}) {
  if (typeof dir !== "string" || !dir) throw new Error("confinedTools needs a dir");
  const root = realpathSync(dir);
  const hook = (name, info) => { const f = hooks && hooks[name]; if (typeof f === "function") f(info); };
  const under = (p) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);
  // The real path of an open descriptor: Linux /proc; elsewhere the realpath of the path that was opened (weaker).
  const fdPath = (fd, fallback) => { try { return readlinkSync(`/proc/self/fd/${fd}`); } catch { try { return realpathSync(fallback); } catch { return null; } } };

  // Split a model path into safe parts, or refuse. "" and "." mean the folder itself.
  const parts = (p, key = "path") => {
    if (typeof p !== "string") refuse(`invalid ${key}: must be a string`);
    if (p.includes("\0")) refuse(`invalid ${key}: bad character`);
    if (isAbsolute(p) || win32.isAbsolute(p) || p.startsWith("/") || p.startsWith("\\")) refuse("path is absolute, so outside the idea folder");
    const segs = p.split(/[\\/]+/).filter((s) => s && s !== ".");
    if (segs.includes("..")) refuse("path goes outside the idea folder");
    return segs;
  };
  const args = (a) => { if (!a || typeof a !== "object") refuse("invalid arguments: an object is required"); return a; };
  const need = (a, k) => { if (typeof a[k] !== "string") refuse(`invalid ${k}: a string is required`); return a[k]; };

  // Walk each existing part with lstat; refuse any symlink. Returns { full, stat } (stat null when the last part is missing).
  const resolveParts = (segs, { mustExist = true } = {}) => {
    let cur = root;
    let stat = lstatSync(root);
    for (let n = 0; n < segs.length; n++) {
      cur = join(cur, segs[n]);
      let st = null;
      try { st = lstatSync(cur); } catch (e) { if (e.code !== "ENOENT" && e.code !== "ENOTDIR") throw e; }
      if (st && st.isSymbolicLink()) refuse("path goes through a symlink, which is not allowed");
      if (!st) {
        if (mustExist) refuse("no such file or folder");
        return { full: join(cur, ...segs.slice(n + 1)), stat: null };
      }
      if (n < segs.length - 1 && !st.isDirectory()) refuse("a parent in that path is not a folder");
      stat = st;
    }
    return { full: cur, stat };
  };

  const countFiles = (d) => {
    let n = 0;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) n += countFiles(p); else n++;
    }
    return n;
  };

  return {
    async read_file(a) {
      const segs = parts(need(args(a), "path"));
      if (!segs.length) refuse("invalid path: a file is required");
      const { full, stat } = resolveParts(segs);
      if (!stat.isFile()) refuse("not a file");
      if (stat.size > maxFileBytes) refuse(`file too large to read (limit ${maxFileBytes} bytes)`);
      hook("afterCheck", { op: "read_file", full });
      hook("beforeOpen", { op: "read_file", full });
      let fd;
      try { fd = openSync(full, fsc.O_RDONLY | (fsc.O_NOFOLLOW || 0)); } catch { refuse("could not read the file"); }
      try {
        const real = fdPath(fd, full);
        const st = fstatSync(fd);
        if (!real || !under(real)) refuse("path left the idea folder");
        if (!st.isFile() || st.size > maxFileBytes) refuse("not a file or too large to read");
        return readFileSync(fd, "utf8");
      } finally { closeSync(fd); }
    },
    async write_file(a) {
      const o = args(a);
      const segs = parts(need(o, "path"));
      const content = need(o, "content");
      if (!segs.length) refuse("invalid path: a file is required");
      if (Buffer.byteLength(content, "utf8") > maxFileBytes) refuse(`file too large (limit ${maxFileBytes} bytes)`);
      const { full, stat } = resolveParts(segs, { mustExist: false });
      if (stat && !stat.isFile()) refuse("not a file");
      if (!stat && countFiles(root) >= maxFiles) refuse(`file limit reached (${maxFiles} files)`);
      hook("afterCheck", { op: "write_file", full });
      // Folders one component at a time, an lstat after each: a link is never followed and never made through.
      let cur = root;
      for (const name of segs.slice(0, -1)) {
        cur = join(cur, name);
        let st = lstatOrNull(cur);
        if (!st) {
          try { mkdirSync(cur); } catch (e) { if (!e || e.code !== "EEXIST") refuse("could not create the folder"); }
          st = lstatOrNull(cur);
        }
        if (!st || st.isSymbolicLink() || !st.isDirectory()) refuse("path goes through a symlink, which is not allowed");
      }
      // Write through a temp file so an overwrite is all or nothing; the temp file's real path must be under the folder before a byte goes in.
      const tmp = join(dirname(full), `.${basename(full)}.${process.pid}.tmp`);
      hook("beforeOpen", { op: "write_file", full: tmp });
      let fd = null;
      let real = null;
      try {
        fd = openSync(tmp, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | (fsc.O_NOFOLLOW || 0), 0o644);
        real = fdPath(fd, tmp);
        if (!real || !under(real)) throw new Error("path left the idea folder");
        writeFileSync(fd, content);
        closeSync(fd);
        fd = null;
        renameSync(tmp, full);
      } catch (e) {
        if (fd !== null) { try { closeSync(fd); } catch { /* closed */ } }
        if (real) { try { rmSync(real, { force: true }); } catch { /* best effort */ } } // the file this call made, wherever it landed
        throw new Error(e && e.message === "path left the idea folder" ? e.message : "could not write the file");
      }
      return `wrote ${segs.join("/")} (${Buffer.byteLength(content, "utf8")} bytes)`;
    },
    async list_dir(a) {
      const segs = parts(need(args(a), "path"));
      const { full, stat } = resolveParts(segs);
      if (!stat.isDirectory()) refuse("not a folder");
      hook("afterCheck", { op: "list_dir", full });
      hook("beforeOpen", { op: "list_dir", full });
      let fd;
      try { fd = openSync(full, fsc.O_RDONLY | (fsc.O_DIRECTORY || 0) | (fsc.O_NOFOLLOW || 0)); } catch { refuse("could not list the folder"); }
      let entries;
      try {
        const real = fdPath(fd, full);
        if (!real || !under(real)) refuse("path left the idea folder");
        entries = readdirSync(real, { withFileTypes: true });
      } finally { closeSync(fd); }
      const lines = entries.map((e) => (e.isSymbolicLink() ? `${e.name} (symlink)` : e.isDirectory() ? `${e.name}/` : e.name)).sort();
      return lines.length ? lines.join("\n") : "(empty)";
    },
  };
}
