// The two card models of the front door's top bar (docs/product/SPEC-FRONT-DOOR-TOPBAR.md sections 3.1 and 3.2).
// Pure data in, pure data out: no UI library, no I/O, no clock, no random. Never mutates its inputs.
import { resultCard } from "../../../tools/mvp-front-door.mjs";
import { SECRET_LINE } from "../../../tools/secret-patterns.mjs";

export interface TimelineRow { label: string; status: string; duration: string }
export interface TimelineCard { kind: "timeline"; rows: TimelineRow[]; leftOut: string[]; whyStopped: string | null }
export interface Shot { src: string; description: string; theme: string }
export interface MorningReceipt {
  timeLine: string; roundsLine: string; tokensLine: string; gates: string[]; dependencies: { name: string; reason: string }[];
}
export interface MorningCard {
  kind: "morning"; headline: string; shots: Shot[]; receipt: MorningReceipt; runLine: string; phoneLine: string; actions: string[];
}
export interface TimelineOpts { stopped?: boolean; stopReason?: string }

const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];
const LABELS = ["Queued", "Specifying", "Building", "Checking", "Done"];
const STATE_WORD: Record<string, string> = { pending: "Waiting", started: "Working", done: "Done", skipped: "Skipped" };
const CANT = "I can't read this stage";
const NOT_RECORDED = "time not recorded";
const PLAN_LIMIT = "The plan's usage limit was reached. It will resume when the plan allows.";
const looksSecret = (s: string): boolean => SECRET_LINE.some((re: RegExp) => re.test(s));
const MAX_LINES = 5;
const MAX_LINE = 120;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
const validMin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

function minutes(v: unknown): string {
  if (!validMin(v)) return NOT_RECORDED;
  return v < 0.5 ? "under a minute" : `about ${Math.round(v)} min`;
}

function leftOutLines(ideaFile: unknown): string[] {
  if (typeof ideaFile !== "string") return [];
  const out: string[] = [];
  const lines = ideaFile.split(/\r?\n/);
  let section = "";
  for (const raw of lines) {
    const l = raw.trim();
    const head = /^##\s+(.*)$/.exec(l);
    if (head) { section = (head[1] ?? "").trim().toLowerCase(); continue; }
    const inline = /^Not in v1:\s*(.*)$/i.exec(l);
    if (inline) { for (const p of (inline[1] ?? "").split(",")) if (p.trim()) out.push(p.trim()); continue; }
    const bullet = /^-\s+(.*)$/.exec(l);
    if (!bullet) continue;
    const item = (bullet[1] ?? "").trim();
    if (!item) continue;
    if (section === "not in v1") out.push(item);
  }
  // "I assumed" lines come after the Not in v1 items, in file order.
  section = "";
  for (const raw of lines) {
    const l = raw.trim();
    const head = /^##\s+(.*)$/.exec(l);
    if (head) { section = (head[1] ?? "").trim().toLowerCase(); continue; }
    const bullet = /^-\s+(.*)$/.exec(l);
    if (!bullet || section !== "i assumed") continue;
    const item = (bullet[1] ?? "").trim();
    if (item && !/^Nothing:/i.test(item)) out.push(item);
  }
  return out;
}

function whyStopped(reason: unknown): string {
  const r = text(reason);
  if (r === "plan-limit") return PLAN_LIMIT;
  if (r === "kill-switch") return "Runs are switched off.";
  if (!r) return "The run stopped. No reason was given.";
  if (looksSecret(r)) return "The run stopped. The reason is hidden because it looked like a secret.";
  return clip(r, 200);
}

export function timelineCard(ledger: unknown, ideaFile: unknown, opts: TimelineOpts = {}): TimelineCard {
  const led = isObj(ledger) ? ledger : {};
  const hasLedger = isObj(led.stages);
  const stages = isObj(led.stages) ? led.stages : {};
  const stopped = typeof opts.stopped === "boolean" ? opts.stopped : led.stopped === true;
  const reason = opts.stopReason !== undefined ? opts.stopReason : led.stop_reason;

  let stopMarked = false;
  const rows: TimelineRow[] = STAGES.map((name, i) => {
    const label = LABELS[i] ?? name;
    const s = stages[name];
    if (!hasLedger) return { label, status: STATE_WORD.pending ?? CANT, duration: NOT_RECORDED };
    if (!isObj(s)) return { label, status: CANT, duration: NOT_RECORDED };
    const state = s.state;
    const dur = s.duration_min;
    const okDur = dur === null || dur === undefined || validMin(dur);
    if (typeof state !== "string" || !(state in STATE_WORD) || !okDur) return { label, status: CANT, duration: NOT_RECORDED };
    let status = STATE_WORD[state] ?? CANT;
    if (stopped && !stopMarked && state !== "done" && state !== "skipped") { status = "Stopped here"; stopMarked = true; }
    return { label, status, duration: minutes(dur) };
  });

  const all = leftOutLines(ideaFile);
  let leftOut: string[];
  if (!all.length) leftOut = ["Nothing left out."];
  else {
    leftOut = all.slice(0, MAX_LINES).map((l) => clip(l, MAX_LINE));
    if (all.length > MAX_LINES) leftOut.push(`and ${all.length - MAX_LINES} more`);
  }
  return { kind: "timeline", rows, leftOut, whyStopped: stopped ? whyStopped(reason) : null };
}

export function morningCard(receipt: any, _runnerLabel?: string, _opts: Record<string, unknown> = {}): MorningCard {
  const gatesIn = isObj(receipt) ? receipt.gates : undefined;
  const headline = (resultCard(receipt, { gates: gatesIn }) as { headline: string }).headline;
  const phoneLine = (resultCard(receipt, { gates: gatesIn }) as { phoneLine: string }).phoneLine;

  const shots: Shot[] = [];
  if (Array.isArray(receipt.screenshots)) {
    for (const s of receipt.screenshots) {
      if (!isObj(s) || !text(s.description)) continue;
      shots.push({ src: text(s.src), description: text(s.description), theme: text(s.theme) });
      if (shots.length === 3) break;
    }
  }

  const rounds = isObj(receipt.totals) ? receipt.totals.rounds : undefined;
  const roundsLine = typeof rounds === "number" && Number.isFinite(rounds) && rounds >= 0
    ? (rounds === 1 ? "1 round" : `${rounds} rounds`) : "rounds not recorded";
  const used = isObj(receipt.totals) ? receipt.totals["tokens"] : undefined;
  const usedLabel = "tokens";
  const tokensLine = typeof used === "number" && Number.isFinite(used) && used > 0
    ? `${usedLabel}: ${Math.round(used).toLocaleString("en-US")}` : `${usedLabel}: not measured`;

  const gates = Array.isArray(gatesIn)
    ? gatesIn.filter(isObj).map((g) => `${text(g.status) || "pending"} ${text(g.name) || "gate"}`) : [];
  const dependencies = Array.isArray(receipt.dependencies_added)
    ? receipt.dependencies_added.filter(isObj).map((d: Record<string, unknown>) => ({ name: text(d.name), reason: text(d.reason) || "reason not given" })) : [];

  const models: string[] = [];
  if (isObj(receipt.stages)) {
    for (const name of STAGES) {
      const st = receipt.stages[name];
      const m = isObj(st) ? text(st.model) : "";
      if (m && !looksSecret(m) && !models.includes(m)) models.push(m);
    }
  }
  const runLine = `Run by: ${models.length ? models.join(", ") : "model not recorded"}`;

  const actions = ["Start over"];
  if (typeof receipt.app_link === "string" && receipt.app_link.trim()) actions.push("Open the app");

  return {
    kind: "morning", headline, shots,
    receipt: { timeLine: minutes(receipt.elapsed_min), roundsLine, tokensLine, gates, dependencies },
    runLine, phoneLine, actions,
  };
}
