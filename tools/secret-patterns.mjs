// Secret-line patterns shared by mvp-intake (Node) and mvp-front-door (browser-safe).
// Pure module: imports nothing and touches no runtime globals. One list, never copied.
export const SECRET_LINE = [
  /(api[_-]?key|secret|token|passw(or)?d|pwd|private[_-]?key|access[_-]?key|credentials?)[\w.-]{0,64}["\x27]?\s*[:=]\s*["\x27]?[^\s"\x27]{8,}/i,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/,
  /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]+:[^\s@/]{3,}@/i,
  /glpat-[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,}/,
  /(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/,
  /hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{16,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/,
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])pk-lf-[A-Za-z0-9_-]{16,}/,
  /(?<![A-Za-z0-9])[sr]k_live_[A-Za-z0-9]{16,}/,
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/,
  /(AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /(?<![A-Za-z0-9_-])(?:(?!eyJ)[A-Za-z0-9_-])*eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

// Safe-to-print ids (LGP, RCM): a model id, provider name or stop word is data a tool prints, so it must not be a path, a URL, a secret
// or a way to forge card lines. Pure; callers refuse with the field name only, never the value. `plain` also demands one plain token.
export function isSafeId(v, plain = false) {
  if (typeof v !== "string" || v.length < 1 || v.length > 100) return false;
  // eslint-disable-next-line no-control-regex -- the pattern deliberately matches control characters (sanitiser or secret scrubber)
  if (/[\s\u0000-\u001f\u007f]/.test(v)) return false;
  if (/^[/~.]/.test(v) || v.includes("..") || v.includes("\\") || v.includes("://") || /^[A-Za-z]:[\\/]/.test(v) || (v.match(/\//g) || []).length >= 2) return false;
  if (plain && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v)) return false;
  return !SECRET_LINE.some((re) => re.test(v));
}
// A stop word: a plain token of up to 40 characters, not secret-shaped.
export function isSafeStop(v) {
  return typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(v) && !v.includes("..") && !SECRET_LINE.some((re) => re.test(v));
}

// Joined view (HARD-13..19): a secret split over up to three lines is scanned as one string next to the per-line scan.
// Joins: "a" +<newline> "b" (also +<newline> at the start of the next line), backslash-newline, and `key =`/`key:` then a quoted value.
// Only the tail of one line and the head of the next are joined, so a minified one-line bundle stays cheap.
const JOIN_SPAN = 512;
const KEY_END = /(api[_-]?key|secret|token|passw(or)?d|pwd|private[_-]?key|access[_-]?key|credentials?)[\w.-]{0,64}["']?\s*[:=]$/i;
export function joinStep(cur, next) {
  const a = cur.slice(-JOIN_SPAN).trimEnd(), b = next.slice(0, JOIN_SPAN);
  const last = a.slice(-1);
  if (last === "+" && /["'`]\s*\+$/.test(a) && /^\s*["'`]/.test(b)) return { text: a.replace(/["'`]\s*\+$/, "") + b.replace(/^\s*["'`]/, "") };
  if (/["'`]/.test(last) && /^\s*\+\s*["'`]/.test(b)) return { text: a.slice(0, -1) + b.replace(/^\s*\+\s*["'`]/, "") };
  if (last === "\\") return { text: a.slice(0, -1) + b.replace(/^\s+/, "") };
  if ((last === ":" || last === "=") && /^\s*["'`]/.test(b) && KEY_END.test(a)) return { text: a + " " + b.trimStart(), key: true };
  return null;
}
// [text, key] for each joined view that starts on lines[i]
export function joinedViews(lines, i) {
  const out = [];
  let cur = lines[i], key = false;
  for (let k = 1; k <= 2 && i + k < lines.length; k++) {
    const st = joinStep(cur, lines[i + k]);
    if (!st) break;
    cur = st.text; key = key || !!st.key;
    out.push([cur, key]);
  }
  return out;
}
