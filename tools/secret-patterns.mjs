// Secret-line patterns shared by mvp-intake (Node) and mvp-front-door (browser-safe).
// Pure module: imports nothing and touches no runtime globals. One list, never copied.
export const SECRET_LINE = [
  /(api[_-]?key|secret|token|passw(or)?d|pwd|private[_-]?key|access[_-]?key|credentials?)[\w.-]*["\x27]?\s*[:=]\s*["\x27]?[^\s"\x27]{8,}/i,
  /\bBearer\s+[A-Za-z0-9._~+\/=-]{16,}/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:\/@]+:[^\s@\/]{3,}@/i,
  /glpat-[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,}/,
  /(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/,
  /hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{16,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/,
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])[sr]k_live_[A-Za-z0-9]{16,}/,
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/,
  /(AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];
