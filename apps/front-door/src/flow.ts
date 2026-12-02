// The front door's conversation, as pure data (docs/product/SPEC-FRONT-DOOR-SCREENS.md, FDS-1 to FDS-15).
// Built on the studio contract in tools/mvp-front-door.mjs: no React, no I/O. The runner and the clock are injected.
// A state is { cards, queued, turn, ... }; every step returns a new state and never changes the one it was given.
// The only memory outside a state is the set of turns already sent, so two taps on Run it now in the same moment queue once.
import {
  STATES, applyAnswers, guardedSubmit, noCard, progress, questions, restate, resultCard, toIdeaFile,
} from "../../../tools/mvp-front-door.mjs";
import { morningCard, timelineCard } from "./cards.ts";

export type CardKind = "InfoCard" | "ChoiceButtons" | "SimpleForm";
export type CardStep = "first" | "restate" | "question" | "fix" | "assumed" | "running" | "result" | "no" | "no-choice" | "refused";
export interface Field { id: string; label: string; value: string }
export interface Card {
  id: string;
  kind: CardKind;
  step: CardStep;
  text: string;
  lines: string[];
  buttons: string[];
  readOnly: boolean;
  at: number;
  tone?: "info" | "warning" | "success";
  input?: boolean;
  fields?: Field[];
  questionId?: string;
  states?: string[];
}
export interface Runner { submit(text: string): unknown; status(id: string): unknown; result(id: string): unknown }
export interface Answer { id: string; value: string | null; skipped?: boolean }
interface Draft {
  text: string;
  restated: Restated;
  qs: { id: string; text: string }[];
  qi: number;
  answers: Answer[];
  runId?: string;
  labels: string[];
  note?: string;
}
export interface FlowState { cards: Card[]; queued: number; turn: number; seq: number; draft?: Draft }
// One loose shape: an empty or unknown event is allowed and simply re-shows the current card.
export interface FlowEvent { type?: "send" | "tap" | "answer" | "save" | "poll"; text?: unknown; label?: unknown; cardId?: string; values?: Record<string, unknown> }
export interface FlowOptions { runner: Runner; sender: string; allowedSenders: string[]; now: () => number }
// onState runs once for each new run state (before the result is read); pause runs after each poll that is not final.
export interface SettleOptions { maxPolls?: number; onState?: (state: string, label: string) => void | Promise<void>; pause?: () => void | Promise<void> }
export interface Flow {
  canSend(text: unknown): boolean;
  start(): FlowState;
  step(state: FlowState, event: FlowEvent): Promise<FlowState>;
  settle(state: FlowState, opts?: SettleOptions): Promise<FlowState>;
}

// The contract is plain JavaScript, so say the shapes used here.
interface Restated {
  ok: boolean; kind?: string; reason?: string; title: string; user: string | null; problem: string | null; features: string[];
  notIn: string | null; success: string | null; gaps: string[]; tooBig: { reason: string; smaller: string } | null;
}
interface ResultLike {
  outcome: string; headline: string; reason?: string | null; smallerVersion?: string; timeLine?: string; tokensLine?: string;
  gates?: { name: string; status: string }[]; phoneLine?: string;
}
const restateOf = restate as unknown as (text: string) => Restated;
const questionsOf = questions as unknown as (r: Restated) => { id: string; text: string }[];
const applyOf = applyAnswers as unknown as (r: Restated, a: Answer[]) => { ok: boolean; reason?: string; idea?: unknown; assumed: string[] };
const fileOf = toIdeaFile as unknown as (a: unknown) => string;
const progressOf = progress as unknown as (runner: Runner, id: string) => Promise<{ ok: boolean; state: string | null; label: string }>;
const noCardOf = noCard as unknown as (o: { reason?: string; smaller?: string }) => ResultLike;
const resultOf = resultCard as unknown as (receipt: unknown, gates: unknown) => ResultLike;
const submitFor = guardedSubmit as unknown as (o: { runner: Runner; allowedSenders: string[] }) => (sender: string, text: string) => Promise<{ ok: boolean; id?: string; reason?: string }>;

export const PROMPT = "Tell me your idea in a few sentences.";
const DEMO_LINE = "A demo: the build is pretend."; // the one place the word demo is said on the first card
const KEYS_LINE = "Please do not paste keys or passwords.";
const RUN_NOW = "Run it now";
const START_OVER = "Start over";
const CHANGE_IDEA = "Change the idea";
const SKIP = "Skip";
const NOTHING_LEFT_OUT = "Nothing left out.";
const FIELD_ORDER = ["success", "user", "features", "problem", "notIn"] as const;
const FIELD_LABEL: Record<string, string> = {
  success: "How you will know it works", user: "Who it is for", features: "What it does", problem: "What is hard today", notIn: "Left out of the first version",
};
const NO_APP = "This is a pretend run, so there is no app to open yet.";
const SMALLER_LEFT_OUT = "sign-in, payments, sharing and anything that needs the internet";
const MAX_STORED = 2000;
const RANK = (s: string): number => Math.min(STATES.indexOf(s), 4);
const TERMINAL = new Set(["done", "partial", "no"]);

// A runner that sends nothing: lets the contract's own sender check run at send time (before any restatement), with no queue write.
const PROBE: Runner = { submit: () => ({ id: "probe" }), status: () => ({ state: "queued" }), result: () => null };

export function createFlow({ runner, sender, allowedSenders, now }: FlowOptions): Flow {
  const sentTurns = new Set<string>();
  const submit = submitFor({ runner, allowedSenders });
  const senderCheck = submitFor({ runner: PROBE, allowedSenders });

  const canSend = (text: unknown): boolean => typeof text === "string" && text.trim() !== "";

  // ---- cards ----
  function make(state: FlowState, step: CardStep, kind: CardKind, text: string, extra: Partial<Card> = {}): Card {
    return { id: `card-${state.seq}`, kind, step, text, lines: [], buttons: [], readOnly: false, at: now(), ...extra };
  }
  // Adds cards after the old ones; every card but the newest turns read only.
  function push(state: FlowState, build: (seq: number) => Card[], patch: Partial<FlowState> = {}): FlowState {
    const cards = build(state.seq);
    const seq = state.seq + cards.length;
    const old = state.cards.map((c) => (c.readOnly ? c : { ...c, readOnly: true }));
    const all = [...old, ...cards.map((c, i) => (i === cards.length - 1 ? c : { ...c, readOnly: true }))];
    return { ...state, ...patch, cards: all, seq };
  }
  function replaceLast(state: FlowState, patch: Partial<Card>, draft?: Draft): FlowState {
    const cards = state.cards.slice();
    const i = cards.length - 1;
    const cur = cards[i];
    if (!cur) return state;
    cards[i] = { ...cur, ...patch };
    return { ...state, cards, ...(draft ? { draft } : {}) };
  }
  const firstCard = (state: FlowState, seq = state.seq): Card => ({
    id: `card-${seq}`, kind: "InfoCard", step: "first", text: PROMPT, lines: [DEMO_LINE, KEYS_LINE],
    buttons: [], readOnly: false, at: now(), input: true,
  });
  const refusedCard = (state: FlowState, reason: string, buttons: string[] = []): Card => make(state, "refused", "InfoCard", reason, { tone: "warning", buttons });

  // blankMissing: the Fix it form lists all five fields, empty ones blank. Otherwise only the filled fields are listed (UX-R5).
  const fieldsOf = (r: Restated, blankMissing: boolean): Field[] => FIELD_ORDER.flatMap((id) => {
    const v = id === "features" ? (r.features.length ? r.features.join(", ") : null) : (r[id] as string | null);
    if (v === null || v === "") return blankMissing ? [{ id, label: FIELD_LABEL[id] ?? id, value: "" }] : [];
    return [{ id, label: FIELD_LABEL[id] ?? id, value: v }];
  });

  function start(): FlowState {
    return { cards: [firstCard({ cards: [], queued: 0, turn: 0, seq: 0 }, 0)], queued: 0, turn: 0, seq: 1 };
  }
  function startOver(state: FlowState): FlowState {
    const seq = state.seq + 1;
    return { cards: [firstCard(state, state.seq)], queued: state.queued, turn: state.turn + 1, seq };
  }

  // ---- send ----
  async function onSend(state: FlowState, raw: unknown): Promise<FlowState> {
    const step = state.cards.at(-1)?.step;
    if (step !== "first" && step !== "refused") return state;
    if (state.cards.at(-1)?.buttons.length) return state; // a refusal that offers buttons waits for a tap
    if (!canSend(raw)) return state;
    const text = raw as string;
    const who = await senderCheck(sender, "probe");
    if (!who.ok) return push(state, () => [refusedCard(state, who.reason ?? "Something went wrong sending it.")]);
    const r = restateOf(text);
    if (!r.ok) return push(state, () => [refusedCard(state, r.reason ?? "Tell me a few sentences about the idea.")]);
    const qs = questionsOf(r);
    return push(state, () => [restateCard(state, r)], { draft: { text, restated: r, qs, qi: 0, answers: [], labels: [] } });
  }
  function restateCard(state: FlowState, r: Restated): Card {
    const fields = fieldsOf(r, false);
    const missing = FIELD_ORDER.filter((id) => !fields.some((f) => f.id === id)).map((id) => FIELD_LABEL[id] ?? id);
    return make(state, "restate", "InfoCard", "Here is what I heard", {
      fields, lines: [...fields.map((f) => `${f.label}: ${f.value}`), ...(missing.length ? [`Not said: ${missing.join(", ")}`] : [])],
      buttons: ["Looks right", "Fix it"],
    });
  }

  // ---- questions and the assumed list ----
  function questionCard(state: FlowState, d: Draft): Card {
    const q = d.qs[d.qi] as { id: string; text: string };
    return make(state, "question", "ChoiceButtons", q.text, { questionId: q.id, lines: ["Type your answer below, or tap Skip."], buttons: [SKIP, START_OVER] });
  }
  function nextQuestionOrAssumed(state: FlowState, d: Draft): FlowState {
    if (d.qi < d.qs.length) return push(state, () => [questionCard(state, d)], { draft: d });
    return showAssumed(state, d);
  }
  function showAssumed(state: FlowState, d: Draft, restatedOverride?: Restated): FlowState {
    const restated = restatedOverride ?? d.restated;
    const applied = applyOf(restated, d.answers);
    if (!applied.ok) return push(state, () => [refusedCard(state, applied.reason ?? "Something went wrong.")], { draft: d });
    const lines = applied.assumed;
    return push(state, () => [make(state, "assumed", "InfoCard", lines.length ? "Here is what I assumed" : "Nothing assumed: every part is in your words.", {
      lines, buttons: [RUN_NOW, START_OVER],
    })], { draft: { ...d, restated } });
  }
  function noCards(state: FlowState, c: ResultLike): FlowState {
    return push(state, (seq) => [
      { ...make({ ...state, seq }, "no", "InfoCard", c.headline, { tone: "warning", lines: [c.reason ?? ""] }) },
      { ...make({ ...state, seq: seq + 1 }, "no-choice", "ChoiceButtons", c.smallerVersion ?? "", { buttons: ["Try the smaller version", START_OVER] }) },
    ]);
  }

  // ---- fix it ----
  function fixCard(state: FlowState, r: Restated): Card {
    return make(state, "fix", "SimpleForm", "Fix it", { fields: fieldsOf(r, true), buttons: ["Save", "Keep it as it was", START_OVER] });
  }
  function refusalIn(text: string): string | null {
    const r = restateOf(text);
    return !r.ok && (r.kind === "secret" || r.kind === "too-long") ? (r.reason ?? null) : null;
  }
  function onSave(state: FlowState, values: Record<string, unknown> | undefined): FlowState {
    const cur = state.cards.at(-1);
    const d = state.draft;
    if (!cur || cur.step !== "fix" || !d || !values || typeof values !== "object") return state;
    const full = (id: string): string => (typeof values[id] === "string" ? (values[id] as string).trim() : "");
    for (const id of FIELD_ORDER) {
      const why = refusalIn(full(id)); // the whole text is checked before it is cut down for keeping
      if (why) return replaceLast(state, { lines: [why] });
    }
    const get = (id: string): string => full(id).slice(0, MAX_STORED);
    const features = get("features").split(/\n|,|;/).map((x) => x.trim()).filter(Boolean).slice(0, 5);
    const blank = (id: string): string | null => get(id) || null;
    const r: Restated = {
      ...d.restated, success: blank("success"), user: blank("user"), problem: blank("problem"), notIn: blank("notIn"), features,
      gaps: FIELD_ORDER.filter((g) => (g === "features" ? features.length < 3 : blank(g) === null)),
    };
    return showAssumed(state, { ...d, answers: [] }, r);
  }

  /** Change the idea: the Fix it step again, with the five fields as they were run. It is a new turn, so Run it now works again. */
  function changeIdea(state: FlowState, d: Draft): FlowState {
    const applied = applyOf(d.restated, d.answers);
    if (!applied.ok || !applied.idea) return state;
    const i = applied.idea as { user: string; problem: string; features: string[]; notIn: string; success: string };
    const r: Restated = { ...d.restated, user: i.user, problem: i.problem, features: i.features, notIn: i.notIn, success: i.success };
    return push(state, () => [fixCard(state, r)], { turn: state.turn + 1 });
  }

  // ---- answer ----
  function onAnswer(state: FlowState, raw: unknown): FlowState {
    const cur = state.cards.at(-1);
    const d = state.draft;
    if (!cur || cur.step !== "question" || !d || !canSend(raw)) return state;
    const whole = (raw as string).trim();
    const why = refusalIn(whole); // the whole text is checked before it is cut down for keeping
    if (why) return replaceLast(state, { lines: [why, "Type your answer below, or tap Skip."] });
    const text = whole.slice(0, MAX_STORED);
    const q = d.qs[d.qi] as { id: string };
    return nextQuestionOrAssumed(state, { ...d, qi: d.qi + 1, answers: [...d.answers, { id: q.id, value: text }] });
  }

  // ---- run it ----
  async function runNow(state: FlowState): Promise<FlowState> {
    const d = state.draft;
    if (!d) return state;
    if (d.restated.tooBig) return noCards(state, noCardOf({ reason: d.restated.tooBig.reason, smaller: d.restated.tooBig.smaller }));
    const key = `${state.turn}:run`;
    if (sentTurns.has(key)) return state;
    sentTurns.add(key); // before the first await: a second tap in the same moment finds it
    const applied = applyOf(d.restated, d.answers);
    if (!applied.ok) { sentTurns.delete(key); return push(state, () => [refusedCard(state, applied.reason ?? "Something went wrong.")]); }
    let s = state;
    if (s.cards.at(-1)?.step !== "assumed") {
      const lines = applied.assumed;
      s = push(s, () => [make(s, "assumed", "InfoCard", lines.length ? "Here is what I assumed" : "Nothing assumed: every part is in your words.", { lines })]);
    }
    return submitIdea(s, d, fileOf(applied), key);
  }
  async function submitIdea(state: FlowState, d: Draft, ideaFile: string, key: string): Promise<FlowState> {
    const sent = await submit(sender, ideaFile);
    if (!sent.ok || !sent.id) {
      sentTurns.delete(key);
      return push(state, () => [refusedCard(state, sent.reason ?? "Something went wrong sending it.", [RUN_NOW, START_OVER])]);
    }
    return push(state, () => [make(state, "running", "InfoCard", "Working on it", { states: [], lines: [] })], {
      queued: state.queued + 1, draft: { ...d, runId: sent.id, labels: [] },
    });
  }
  async function trySmaller(state: FlowState): Promise<FlowState> {
    const d = state.draft;
    if (!d) return state;
    const key = `${state.turn}:smaller`;
    if (sentTurns.has(key)) return state;
    sentTurns.add(key);
    const r = d.restated;
    const smaller: Restated = {
      ...r, title: `${r.title} (smaller)`, tooBig: null, notIn: SMALLER_LEFT_OUT, gaps: r.gaps.filter((g) => g !== "notIn"),
    };
    const applied = applyOf(smaller, d.answers);
    if (!applied.ok) { sentTurns.delete(key); return push(state, () => [refusedCard(state, applied.reason ?? "Something went wrong.")]); }
    return submitIdea(state, { ...d, restated: smaller }, fileOf(applied), key);
  }

  // ---- settle: poll a running state until a final card ----
  async function settle(state: FlowState, opts: SettleOptions = {}): Promise<FlowState> {
    const cur = state.cards.at(-1);
    const d = state.draft;
    if (!cur || cur.step !== "running" || !d || !d.runId || cur.buttons.length) return state;
    const id = d.runId;
    const polls = Number.isInteger(opts.maxPolls) && (opts.maxPolls as number) > 0 ? Math.min(opts.maxPolls as number, 1000) : 30;
    const states = [...(cur.states ?? [])];
    const labels = [...d.labels];
    const show = (note?: string): FlowState => {
      const stalled = note !== undefined;
      return replaceLast(state, { states, lines: note ? [...labels, note] : labels, buttons: stalled ? ["Check again", START_OVER] : [] }, { ...d, labels });
    };
    for (let n = 0; n < polls; n++) {
      const p = await progressOf(runner, id);
      if (!p.ok || p.state === null) return show(p.label);
      const prev = states.at(-1);
      if (prev !== undefined && RANK(p.state) < RANK(prev)) return show("Something went wrong: the run went backwards.");
      if (p.state !== prev) { states.push(p.state); labels.push(p.label); await opts.onState?.(p.state, p.label); }
      if (TERMINAL.has(p.state)) {
        let card: ResultLike | null = null;
        try { card = (await runner.result(id)) as ResultLike | null; } catch { card = null; }
        if (!card || typeof card !== "object") return show("I can't see the result yet.");
        const done = replaceLast(state, { states, lines: labels, buttons: [] }, { ...d, labels });
        return finalCards(done, card);
      }
      await opts.pause?.();
    }
    return show("Still running: not finished yet.");
  }
  // The runner hands back the receipt (with its gates); a finished card (it has a headline) is still accepted.
  const DEMO_HEADLINE = "Pretend run finished. No app was built.";
  const DEMO_NOTE = "Demo: these steps are acted out, so there are no real timings, tokens or checks.";
  function morningCards(state: FlowState, receipt: Record<string, unknown>): FlowState {
    const m = morningCard(receipt, "Claude");
    const r = m.receipt;
    const MAX_DEPS = 3;
    const deps = r.dependencies.slice(0, MAX_DEPS).map((d) => `${d.name}: ${d.reason}`);
    if (r.dependencies.length > MAX_DEPS) deps.push(`and ${r.dependencies.length - MAX_DEPS} more`);
    // Left out and what was assumed come from the idea file that was sent. They sit on the result card, each on its own line
    // (UX-R1, UX-R3); the timeline above stays one line.
    // A pretend run (the demo receipt sets pretend: true) has no real time, rounds or checks, so none are shown (UX-R13).
    const demo = receipt.pretend === true;
    const unknown = (v: string) => /not recorded|not measured/.test(v);
    const passed = r.gates.filter((g) => g.startsWith("pass ")).length;
    const pending = r.gates.filter((g) => g.startsWith("pending ")).length;
    const checks = r.gates.length ? `${passed} of ${r.gates.length} passed${pending ? `, ${pending} pending` : ""}` : "";
    // Compact receipt rows (UX-R15): a row whose value is unknown is left out; the phone-proof line is said once.
    const rows = demo ? [DEMO_NOTE] : [
      ...(unknown(r.timeLine) ? [] : [`Time: ${r.timeLine}`]),
      ...(unknown(r.roundsLine) ? [] : [`Rounds: ${r.roundsLine.replace(/ rounds?$/, "")}`]),
      ...(unknown(r.tokensLine) ? [] : [r.tokensLine]),
      ...(checks ? [`Checks: ${checks}`] : []),
      ...deps,
      ...(unknown(m.runLine) ? [] : [m.runLine]),
      m.phoneLine,
    ];
    const lines = [
      ...ideaLines(state),
      ...m.shots.map((s) => (s.theme && !s.description.toLowerCase().includes(s.theme.toLowerCase()) ? `${s.description} (${s.theme})` : s.description)),
      ...rows,
    ];
    const stopped = receipt.stopped === true || receipt.outcome !== "complete" || r.gates.some((g) => g.startsWith("fail "));
    // A second real action next to Start over, so the card always has buttons (QA-R3).
    const buttons = [...m.actions.filter((a) => a !== START_OVER), CHANGE_IDEA, START_OVER];
    return push(state, () => [make(state, "result", "InfoCard", demo ? DEMO_HEADLINE : m.headline, { lines, tone: stopped ? "warning" : "success", buttons })]);
  }
  /** The Left out line and the I assumed lines of the idea this run was started with (none when the draft is gone). */
  function ideaLines(state: FlowState): string[] {
    const d = state.draft;
    const applied = d ? applyOf(d.restated, d.answers) : null;
    if (!applied || !applied.ok) return [];
    const t = timelineCard(null, fileOf(applied));
    return [t.leftOut[0] === NOTHING_LEFT_OUT ? NOTHING_LEFT_OUT : `Left out: ${t.leftOut.join(", ")}`, ...t.assumed];
  }
  function finalCards(state: FlowState, c: ResultLike): FlowState {
    const isReceipt = typeof c.headline !== "string" && typeof (c as { totals?: unknown }).totals === "object";
    if (c.outcome === "no") return noCards(state, isReceipt ? noCardOf({ reason: String((c as { outcome_reason?: unknown }).outcome_reason ?? "") }) : c);
    if (isReceipt) return morningCards(state, c as unknown as Record<string, unknown>);
    // The phone-proof gate is told once, by phoneLine; passing gates are one "Checked and passed" line.
    const gates = (c.gates ?? []).filter((g) => g.name !== "phone-proof");
    const passed = gates.filter((g) => g.status === "pass").map((g) => g.name);
    const lines = [
      ...ideaLines(state),
      c.timeLine ?? "", c.tokensLine ?? "",
      ...(passed.length ? [`Checked and passed: ${passed.join(", ")}.`] : []),
      ...gates.filter((g) => g.status !== "pass").map((g) => `${g.status} ${g.name}`),
      c.phoneLine ?? "",
    ].filter(Boolean);
    const tone = c.outcome === "built" ? "success" : "warning";
    return push(state, () => [make(state, "result", "InfoCard", c.headline, { lines, tone, buttons: ["Open the app", START_OVER] })]);
  }

  // ---- tap ----
  async function onTap(state: FlowState, label: unknown, cardId?: string): Promise<FlowState> {
    const cur = state.cards.at(-1);
    if (!cur || typeof label !== "string") return state;
    if (cardId !== undefined && cardId !== cur.id) return state;
    // Run it now has no button on the restate card (UX-R8), but typing it there still runs the idea with defaults.
    if (!cur.buttons.includes(label) && !(label === RUN_NOW && cur.step === "restate")) return state;
    const d = state.draft;
    if (label === START_OVER) return startOver(state);
    if (cur.step === "result") {
      if (label === CHANGE_IDEA && d) return changeIdea(state, d);
      if (label !== "Open the app" || cur.lines.includes(NO_APP)) return state;
      return replaceLast(state, { lines: [...cur.lines, NO_APP] });
    }
    if (cur.step === "no-choice") return label === "Try the smaller version" ? trySmaller(state) : state;
    if (cur.step === "running") return label === "Check again" ? replaceLast(state, { buttons: [], lines: cur.lines.slice(0, d?.labels.length ?? cur.lines.length) }) : state;
    if (!d) return state;
    if (label === RUN_NOW) return runNow(state);
    if (cur.step === "restate" || cur.step === "fix") {
      if (label === "Fix it") return push(state, () => [fixCard(state, d.restated)]);
      if (label === "Looks right" || label === "Keep it as it was") {
        if (d.restated.tooBig) return noCards(state, noCardOf({ reason: d.restated.tooBig.reason, smaller: d.restated.tooBig.smaller }));
        return nextQuestionOrAssumed(state, d);
      }
      return state;
    }
    if (cur.step === "question" && label === SKIP) {
      const q = d.qs[d.qi] as { id: string };
      return nextQuestionOrAssumed(state, { ...d, qi: d.qi + 1, answers: [...d.answers, { id: q.id, value: null, skipped: true }] });
    }
    return state;
  }

  async function step(state: FlowState, event: FlowEvent): Promise<FlowState> {
    if (!event || typeof event !== "object" || !state || !Array.isArray(state.cards)) return state;
    const e = event as { type?: unknown; text?: unknown; label?: unknown; cardId?: string; values?: Record<string, unknown> };
    switch (e.type) {
      case "send": return onSend(state, e.text);
      case "tap": return onTap(state, e.label, e.cardId);
      case "answer": return onAnswer(state, e.text);
      case "save": return onSave(state, e.values);
      case "poll": return settle(state, { maxPolls: 1 });
      default: return state;
    }
  }

  return { canSend, start, step, settle };
}
