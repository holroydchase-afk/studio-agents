// M4.6: which runner the front door talks to. A name, a label and a kind, read from runner.config.json. No key, no URL.
// App.tsx is the only screen file that uses this; no other screen file names a runner.
// A bad config is "not set up": nothing is built, nothing is submitted, and nothing from the file is echoed back.

export const NOT_SET_UP = "This runner is not set up.";

const RUNNERS = ["claude", "llama", "qwen"];
const KINDS = ["fake", "queue"];
const LABEL_MAX = 40;

// Key-shaped values. Bracketed letters keep these patterns from looking like real tokens to the repo's secret scan.
const KEY_SHAPES = [/s[k]-[A-Za-z0-9_-]{24,}/, /gh[p]_[A-Za-z0-9]{20,}/, /github[_]pat_[A-Za-z0-9_]{20,}/];
const URL_SHAPE = /https?:\/\//i;
const GUARDED_NAME = /key|token|secret|password|auth/;

export type RunnerConfig = Readonly<{ ok: true; runner: string; label: string; kind: string }>;
export type NotSetUp = Readonly<{ ok: false; message: string }>;
export type RunnerLike = { submit: (...a: never[]) => unknown; status: (...a: never[]) => unknown; result: (...a: never[]) => unknown };
export type MadeRunner = Readonly<{ ok: true; runner: RunnerLike; label: string }> | NotSetUp;

const bad = (): NotSetUp => Object.freeze({ ok: false as const, message: NOT_SET_UP });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** True when any field name looks like a secret, or any string anywhere holds a key or a URL. */
function holdsSecret(v: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (typeof v === "string") return KEY_SHAPES.some((re) => re.test(v)) || URL_SHAPE.test(v);
  if (Array.isArray(v)) return v.some((x) => holdsSecret(x, depth + 1));
  if (isObj(v)) {
    return Object.keys(v).some((k) => GUARDED_NAME.test(k.toLowerCase().replace(/[_-]/g, "")) || holdsSecret(v[k], depth + 1));
  }
  return false;
}

/** raw is the text of runner.config.json, or undefined/null when the file is missing. Never throws. */
export function loadRunnerConfig(raw: unknown): RunnerConfig | NotSetUp {
  try {
    if (typeof raw !== "string") return bad();
    let data: unknown;
    try { data = JSON.parse(raw); } catch { return bad(); }
    if (!isObj(data) || holdsSecret(data)) return bad();
    if (typeof data.runner !== "string") return bad();
    const runner = data.runner.trim().toLowerCase();
    if (!RUNNERS.includes(runner)) return bad();
    if (typeof data.kind !== "string" || !KINDS.includes(data.kind)) return bad();
    if (data.label !== undefined && typeof data.label !== "string") return bad();
    const label = (data.label ?? "").trim().slice(0, LABEL_MAX) || runner;
    return Object.freeze({ ok: true as const, runner, label, kind: data.kind });
  } catch {
    return bad();
  }
}

/** Builds the runner the config names from a map of zero-argument factories. Only kind "fake" is built today. Never throws. */
export function makeRunner(config: unknown, opts: { fakeFactories?: Record<string, () => RunnerLike> } = {}): MadeRunner {
  try {
    if (!isObj(config) || config.ok !== true || config.kind !== "fake") return bad();
    const name = config.runner;
    const factories = opts?.fakeFactories;
    if (typeof name !== "string" || !isObj(factories) || !Object.prototype.hasOwnProperty.call(factories, name)) return bad();
    const factory = factories[name];
    if (typeof factory !== "function") return bad();
    const runner = factory();
    const label = typeof config.label === "string" && config.label ? config.label : name;
    return Object.freeze({ ok: true as const, runner, label });
  } catch {
    return bad();
  }
}
