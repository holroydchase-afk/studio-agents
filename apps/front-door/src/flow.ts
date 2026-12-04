// The front door's conversation, as pure data (docs/product/SPEC-FRONT-DOOR-SCREENS.md, FDS-1 to FDS-15).
// Built on the studio contract in tools/mvp-front-door.mjs: no React, no I/O. The runner and the clock are injected.
// A state is { cards, queued, turn, ... }; every step returns a new state and never changes the one it was given.
// The only memory outside a state is the set of turns already sent, so two taps on Run it now in the same moment queue once.
import {
  STATES, applyAnswers, guardedSubmit, noCard, progress, questions, restate, resultCard, toIdeaFile,
} from "../../../tools/mvp-front-door.mjs";
import { morningCard, timelineCard } from "./cards.ts";
import {
  LABEL, STACKS, applyChoice, defaultSettings, settingsLine, settingsSection, stacksFor,
  type Settings, type SettingKey,
} from "./settings.ts";

export type CardKind = "InfoCard" | "ChoiceButtons" | "SimpleForm";
export type CardStep = "first" | "vague" | "restate" | "question" | "fix" | "assumed" | "settings" | "running" | "result" | "no" | "no-choice" | "refused";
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
  settingKey?: SettingKey;
  primary?: string;
  /** FDP-3: what the composer says while this is the newest card. */
  placeholder?: string;
  /** FDP-4: the idea file of a pretend result, whole. Copy writes it to the clipboard; nothing stores it. */
  file?: string;
  copiedAt?: number;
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
  settings?: Settings;
}
export interface FlowState { cards: Card[]; queued: number; turn: number; seq: number; draft?: Draft }
// One loose shape: an empty or unknown event is allowed and simply re-shows the current card.
export interface FlowEvent { type?: "send" | "tap" | "answer" | "save" | "poll"; text?: unknown; label?: unknown; cardId?: string; values?: Record<string, unknown> }
// settings: an object (for example {} or { capabilities: ["expo"] }) turns the settings step on; absent, null or undefined is the flow as it was.
export interface SettingsConfig { capabilities?: readonly string[] }
export interface Clipboard { writeText(text: string): Promise<unknown> | unknown }
export interface FlowOptions { runner: Runner; sender: string; allowedSenders: string[]; now: () => number; settings?: SettingsConfig | null; clipboard?: Clipboard | null }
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
// FDP-2: the three examples (COPY-4, 5, 6). The label is the whole sentence and that same sentence is what is sent.
export const EXAMPLES = [
  "A pantry list for my wife that can add items, check them off and show what we are low on.",
  "A habit tracker for my own mornings that can log a habit, show a weekly streak and remind me at night.",
  "A job-site timesheet for my small crew that can record start times, list hours per job and total each week.",
];
export const SUBTITLE = "Describe an app. A pretend pipeline acts out the build and gives you an idea file."; // COPY-1
// FDP-3 composer placeholders (COPY-2, COPY-3a to 3d).
export const PH_OWN = "Or describe your own idea";
export const PH_DETAIL = "Say who it is for and what it does";
export const PH_ANSWER = "Type your answer, or tap Skip";
export const PH_ABOVE = "Tap a button above";
export const PH_RUNNING = "Running. Nothing to type yet";
// FDP-4 result card (COPY-7, 8, 10, 11).
export const RESULT_HEADLINE = "Your idea file is ready";
export const FILE_HEADING = "Idea file";
export const COPY_LABEL = "Copy idea file";
export const COPIED_LABEL = "Copied";
export const COPY_FAILED = "Could not copy. Select the text and copy it yourself.";
export const PRETEND_NOTE = "Pretend run: the steps were acted out, so no app was built and no timing, token count or check is real.";
export const COPY_FEEDBACK_MS = 2000;
/** The label of the Copy button at a moment: Copied for COPY_FEEDBACK_MS after a successful copy, else Copy idea file. */
export function copyButtonLabel(card: { copiedAt?: number }, nowMs: number): string {
  return typeof card.copiedAt === "number" && nowMs - card.copiedAt < COPY_FEEDBACK_MS ? COPIED_LABEL : COPY_LABEL;
}
// FDP-7 vague card (COPY-13, 14, 15) and FDP-8 too-big card (COPY-16 to 19).
const VAGUE_HEAD = "I need a bit more";
const VAGUE_LINES = ["I could not tell who it is for or what it should do.", `Try one sentence, like: ${EXAMPLES[0]}`];
const ADD_DETAIL = "Add detail";
const BIG_HEAD = "This is too big for a first version";
const BIG_SMALLER = "I can write up a smaller first version that leaves out sign-in, payments, sharing and anything that needs the internet.";
const TRY_SMALLER = "Try the smaller version";
const BIG_NAMES: Record<string, string> = { accounts: "sign-in", payments: "payments", backend: "a server and a database" };
const DEMO_LINE = "A demo: the build is pretend."; // the one place the word demo is said on the first card
const KEYS_LINE = "Please do not paste keys or passwords.";
const RUN_NOW = "Run it now";
const START_OVER = "Start over";
const CHANGE_IDEA = "Change the idea";
const SKIP = "Skip";
const USE_DEFAULTS = "Use defaults and run";
const WEB_NOTE = "Note: this is a web app, not a phone app.";
const later = (label: string): string => `Coming later: ${label}.`;
const WHY_STACK = "Expo is the default for a full app; plain HTML for a prototype.";
const DEFAULTS_LINE = "Defaults: Full app, Expo / React Native, hosted by us.";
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

export function createFlow({ runner, sender, allowedSenders, now, settings: settingsConfig, clipboard }: FlowOptions): Flow {
  const settingsOn = settingsConfig !== null && typeof settingsConfig === "object";
  const capabilities = settingsOn && Array.isArray(settingsConfig.capabilities) ? settingsConfig.capabilities : undefined;
  const sentTurns = new Set<string>();
  const submit = submitFor({ runner, allowedSenders });
  const senderCheck = submitFor({ runner: PROBE, allowedSenders });

  const canSend = (text: unknown): boolean => typeof text === "string" && text.trim() !== "";

  // ---- cards ----
  function make(state: FlowState, step: CardStep, kind: CardKind, text: string, extra: Partial<Card> = {}): Card {
    const card: Card = { id: `card-${state.seq}`, kind, step, text, lines: [], buttons: [], readOnly: false, at: now(), ...extra };
    return { ...card, placeholder: extra.placeholder ?? (step === "running" ? PH_RUNNING : step === "question" ? PH_ANSWER : step === "refused" && card.buttons.length === 0 ? PH_OWN : PH_ABOVE) };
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
    buttons: [...EXAMPLES], readOnly: false, at: now(), input: true, placeholder: PH_OWN,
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
    if (step !== "first" && step !== "refused" && step !== "vague") return state;
    if (step !== "first" && state.cards.at(-1)?.buttons.length) return state; // a refusal or the vague card that offers buttons waits for a tap
    if (!canSend(raw)) return state;
    const text = raw as string;
    const who = await senderCheck(sender, "probe");
    if (!who.ok) return push(state, () => [refusedCard(state, who.reason ?? "Something went wrong sending it.")]);
    const r = restateOf(text);
    if (!r.ok) return push(state, () => [refusedCard(state, r.reason ?? "Tell me a few sentences about the idea.")]);
    const qs = questionsOf(r);
    const draft: Draft = { text, restated: r, qs, qi: 0, answers: [], labels: [] };
    // FDP-8: too big is said at send, with no restate card first. It comes before vague (a too-big idea with no user is too big).
    if (r.tooBig) return tooBigCards(state, r, draft);
    // FDP-7: neither a user nor any feature ("app", "a thing") is too little to restate.
    if (r.user === null && r.features.length === 0) return push(state, () => [make(state, "vague", "InfoCard", VAGUE_HEAD, { tone: "warning", lines: VAGUE_LINES, buttons: [ADD_DETAIL, START_OVER], primary: ADD_DETAIL })]);
    return push(state, () => [restateCard(state, r)], { draft });
  }
  function restateCard(state: FlowState, r: Restated): Card {
    const fields = fieldsOf(r, false);
    const missing = FIELD_ORDER.filter((id) => !fields.some((f) => f.id === id)).map((id) => FIELD_LABEL[id] ?? id);
    return make(state, "restate", "InfoCard", "Here is what I heard", {
      fields, lines: [...fields.map((f) => `${f.label}: ${f.value}`), ...(missing.length ? [`Not said: ${missing.join(", ")}`] : [])],
      buttons: ["Looks right", "Fix it"], primary: "Looks right",
    });
  }

  // ---- questions and the assumed list ----
  function questionCard(state: FlowState, d: Draft): Card {
    const q = d.qs[d.qi] as { id: string; text: string };
    return make(state, "question", "ChoiceButtons", q.text, { questionId: q.id, lines: ["Type your answer below, or tap Skip."], buttons: [SKIP, START_OVER], primary: SKIP });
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
      lines, buttons: [RUN_NOW, START_OVER], primary: RUN_NOW,
    })], { draft: { ...d, restated } });
  }
  /** COPY-16 to 19, filled from the contract's reason: its names (accounts, payments, backend) become plain words. */
  function tooBigCards(state: FlowState, r: Restated, draft: Draft): FlowState {
    const named = /needs (.+?), which/.exec(r.tooBig?.reason ?? "")?.[1]?.split(/,\s*|\s+and\s+/).map((n) => BIG_NAMES[n.trim()] ?? n.trim()).filter(Boolean) ?? [];
    const joined = named.length <= 1 ? (named[0] ?? "more than that") : `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
    return push(state, (seq) => [
      make({ ...state, seq }, "no", "InfoCard", BIG_HEAD, { tone: "warning", lines: [`It needs ${joined}, which is more than a first version can do.`] }),
      make({ ...state, seq: seq + 1 }, "no-choice", "ChoiceButtons", BIG_SMALLER, { buttons: [TRY_SMALLER, START_OVER], primary: TRY_SMALLER }),
    ], { draft });
  }
  function noCards(state: FlowState, c: ResultLike): FlowState {
    return push(state, (seq) => [
      { ...make({ ...state, seq }, "no", "InfoCard", c.headline, { tone: "warning", lines: [c.reason ?? ""] }) },
      { ...make({ ...state, seq: seq + 1 }, "no-choice", "ChoiceButtons", c.smallerVersion ?? "", { buttons: [TRY_SMALLER, START_OVER], primary: TRY_SMALLER }) },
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
    if (d.restated.tooBig) return tooBigCards(state, d.restated, d);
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
    if (settingsOn) {
      sentTurns.delete(key); // nothing is queued until the last settings card or Use defaults
      const fresh = defaultSettings();
      return push(s, () => [settingsCard(s, "output", fresh)], { draft: { ...d, settings: fresh } });
    }
    return submitIdea(s, d, fileOf(applied), key);
  }

  // ---- settings cards (FDX-5, FDX-8 to FDX-10) ----
  const NO_STACK = "This runner cannot build any app yet.";
  function settingsCard(state: FlowState, key: SettingKey, st: Settings, note = false): Card {
    if (key === "output") {
      return make(state, "settings", "ChoiceButtons", "Full app or a quick web prototype?", {
        settingKey: key, lines: [DEFAULTS_LINE], buttons: [LABEL.output["full-app"], LABEL.output["web-prototype"], USE_DEFAULTS], primary: USE_DEFAULTS,
      });
    }
    if (key === "stack") {
      const can = stacksFor(st.output, capabilities);
      const laters = STACKS.filter((x) => !can.includes(x)).map((x) => later(LABEL.stack[x]));
      const buttons = [...can.map((x) => LABEL.stack[x]), USE_DEFAULTS];
      return make(state, "settings", "ChoiceButtons", "Which stack?", { settingKey: key, lines: [WHY_STACK, ...laters], buttons, primary: buttons[0] });
    }
    return make(state, "settings", "ChoiceButtons", "Where should it be hosted?", {
      settingKey: key, lines: [...(note ? [WEB_NOTE] : []), later(LABEL.hosting["rented-box"])], buttons: [LABEL.hosting.ours], primary: LABEL.hosting.ours,
    });
  }
  /** Unpicked settings the runner cannot build fall back to the first stack it can. */
  function resolved(st: Settings): Settings | null {
    const can = stacksFor(st.output, capabilities);
    if (can.includes(st.stack)) return st;
    const first = can[0];
    return first ? { ...st, stack: first } : null;
  }
  async function settingsTap(state: FlowState, d: Draft, cur: Card, label: string): Promise<FlowState> {
    const key = cur.settingKey;
    const st = d.settings;
    if (!key || !st) return state;
    if (label === USE_DEFAULTS) return runWithSettings(state, d, st);
    const table: Record<SettingKey, Record<string, string>> = {
      output: { [LABEL.output["full-app"]]: "full-app", [LABEL.output["web-prototype"]]: "web-prototype" },
      stack: Object.fromEntries(STACKS.map((x) => [LABEL.stack[x], x])),
      hosting: { [LABEL.hosting.ours]: "ours" },
    };
    const value = table[key][label];
    const r = value === undefined ? null : applyChoice(st, key, value, { capabilities });
    if (!r || !r.ok) return state;
    const next = r.settings;
    if (key === "hosting") return runWithSettings(state, d, next);
    const nextKey: SettingKey = key === "output" ? "stack" : "hosting";
    if (nextKey === "stack" && stacksFor(next.output, capabilities).length === 0) return push(state, () => [refusedCard(state, NO_STACK)], { draft: { ...d, settings: next } });
    const note = nextKey === "hosting" && next.output === "full-app" && next.stack !== "expo";
    return push(state, () => [settingsCard(state, nextKey, next, note)], { draft: { ...d, settings: next } });
  }
  async function runWithSettings(state: FlowState, d: Draft, st: Settings): Promise<FlowState> {
    const key = `${state.turn}:run`;
    if (sentTurns.has(key)) return state;
    sentTurns.add(key); // before the first await: a second tap in the same moment finds it
    const fin = resolved(st);
    if (!fin) { sentTurns.delete(key); return push(state, () => [refusedCard(state, NO_STACK)]); }
    const applied = applyOf(d.restated, d.answers);
    if (!applied.ok) { sentTurns.delete(key); return push(state, () => [refusedCard(state, applied.reason ?? "Something went wrong.")]); }
    return submitIdea(state, { ...d, settings: fin }, fileOf(applied), key);
  }
  async function submitIdea(state: FlowState, d: Draft, ideaFile: string, key: string): Promise<FlowState> {
    const sent = await submit(sender, d.settings ? `${ideaFile.replace(/\n*$/, "\n")}${settingsSection(d.settings)}` : ideaFile);
    if (!sent.ok || !sent.id) {
      sentTurns.delete(key);
      return push(state, () => [refusedCard(state, sent.reason ?? "Something went wrong sending it.", [RUN_NOW, START_OVER])]);
    }
    return push(state, () => [make(state, "running", "InfoCard", "Working on it", { states: [], lines: preLines(d) })], {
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
    const withSettings = settingsOn ? resolved(defaultSettings()) : null;
    return submitIdea(state, { ...d, restated: smaller, ...(withSettings ? { settings: withSettings } : {}) }, fileOf(applied), key);
  }

  /** The settings line leads the running card's lines (and the result's), only when settings were part of the run. */
  const preLines = (d: Draft | undefined): string[] => (d?.settings ? [settingsLine(d.settings)] : []);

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
      return replaceLast(state, { states, lines: [...preLines(d), ...(note ? [...labels, note] : labels)], buttons: stalled ? ["Check again", START_OVER] : [] }, { ...d, labels });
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
        const done = replaceLast(state, { states, lines: [...preLines(d), ...labels], buttons: [] }, { ...d, labels });
        return finalCards(done, card);
      }
      await opts.pause?.();
    }
    return show("Still running: not finished yet.");
  }
  // The runner hands back the receipt (with its gates); a finished card (it has a headline) is still accepted.
  function morningCards(state: FlowState, receipt: Record<string, unknown>): FlowState {
    const m = morningCard(receipt);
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
    const rows = [
      ...(unknown(r.timeLine) ? [] : [`Time: ${r.timeLine}`]),
      ...(unknown(r.roundsLine) ? [] : [`Rounds: ${r.roundsLine.replace(/ rounds?$/, "")}`]),
      ...(unknown(r.tokensLine) ? [] : [r.tokensLine]),
      ...(checks ? [`Checks: ${checks}`] : []),
      ...deps,
      ...(unknown(m.runLine) ? [] : [m.runLine]),
      m.phoneLine,
    ];
    if (demo) {
      // FDP-4: the idea file itself is the result: headline, the whole file, one honest note. No time, token or check line.
      const d = state.draft;
      const applied = d ? applyOf(d.restated, d.answers) : null;
      const file = applied && applied.ok ? fileOf(applied) : undefined;
      return push(state, () => [make(state, "result", "InfoCard", RESULT_HEADLINE, {
        lines: [...preLines(d), PRETEND_NOTE], tone: "success", ...(file ? { file, buttons: [COPY_LABEL, CHANGE_IDEA, START_OVER], primary: COPY_LABEL } : { buttons: [CHANGE_IDEA, START_OVER] }),
      })]);
    }
    const lines = [
      ...ideaLines(state),
      ...m.shots.map((s) => (s.theme && !s.description.toLowerCase().includes(s.theme.toLowerCase()) ? `${s.description} (${s.theme})` : s.description)),
      ...rows,
    ];
    const stopped = receipt.stopped === true || receipt.outcome !== "complete" || r.gates.some((g) => g.startsWith("fail "));
    // A second real action next to Start over, so the card always has buttons (QA-R3).
    const buttons = [...m.actions.filter((a) => a !== START_OVER), CHANGE_IDEA, START_OVER];
    return push(state, () => [make(state, "result", "InfoCard", m.headline, { lines, tone: stopped ? "warning" : "success", buttons })]);
  }
  /** The Left out line and the I assumed lines of the idea this run was started with (none when the draft is gone). */
  function ideaLines(state: FlowState): string[] {
    const d = state.draft;
    const applied = d ? applyOf(d.restated, d.answers) : null;
    if (!applied || !applied.ok) return [];
    const t = timelineCard(null, fileOf(applied));
    return [t.leftOut[0] === NOTHING_LEFT_OUT ? NOTHING_LEFT_OUT : `Left out: ${t.leftOut.join(", ")}`, ...t.assumed, ...preLines(d)];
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

  // ---- copy (FDP-4): clipboard only, nothing is stored ----
  async function copyFile(state: FlowState, cur: Card): Promise<FlowState> {
    let ok = false;
    try { if (clipboard) { await clipboard.writeText(cur.file as string); ok = true; } } catch { ok = false; }
    if (ok) return replaceLast(state, { copiedAt: now(), lines: cur.lines.filter((l) => l !== COPY_FAILED) });
    return cur.lines.includes(COPY_FAILED) ? state : replaceLast(state, { lines: [...cur.lines, COPY_FAILED] });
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
    if (cur.step === "first") return EXAMPLES.includes(label) ? onSend(state, label) : state; // FDP-2: an example is the same as typing it
    if (cur.step === "vague") return label === ADD_DETAIL ? replaceLast(state, { buttons: [], primary: undefined, placeholder: PH_DETAIL }) : state;
    if (cur.step === "result") {
      if (label === COPY_LABEL && cur.file) return copyFile(state, cur);
      if (label === CHANGE_IDEA && d) return changeIdea(state, d);
      if (label !== "Open the app" || cur.lines.includes(NO_APP)) return state;
      return replaceLast(state, { lines: [...cur.lines, NO_APP] });
    }
    if (cur.step === "no-choice") return label === "Try the smaller version" ? trySmaller(state) : state;
    if (cur.step === "running") return label === "Check again" ? replaceLast(state, { buttons: [], lines: cur.lines.slice(0, (d?.labels.length ?? cur.lines.length) + preLines(d).length) }) : state;
    if (!d) return state;
    if (cur.step === "settings") return settingsTap(state, d, cur, label);
    if (label === RUN_NOW) return runNow(state);
    if (cur.step === "restate" || cur.step === "fix") {
      if (label === "Fix it") return push(state, () => [fixCard(state, d.restated)]);
      if (label === "Looks right" || label === "Keep it as it was") {
        if (d.restated.tooBig) return tooBigCards(state, d.restated, d);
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
