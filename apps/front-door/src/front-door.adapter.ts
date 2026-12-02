// The front door's chat adapter: the Building Blocks chat port over the pure flow in ./flow.ts.
// It never imports a fake chat adapter. It keeps the flow state of this conversation in memory only, never in storage.
// Each user message is turned into one flow event; each flow card is shown through the chat registry's built-in kinds.
import type { ChatAdapter, ChatEvent, ChatMessage } from '@holroyd/building-blocks/chat';
import { createFlow, type Card, type Flow, type FlowEvent, type FlowOptions, type FlowState } from './flow';
import { timelineCard, type TimelineCard } from './cards';
import { settingsLine } from './settings';

type Part = { kind: 'InfoCard' | 'ChoiceButtons' | 'SimpleForm'; payload: unknown };
const MAX_BODY = 600;
const MAX_TITLE = 80;
// Spec 3.3: a card must stay under about 480 px at 360 by 640, and the restate card plus its two buttons must fit above the
// composer. The restate card lists only the fields that were filled, plus one "Not said:" line, and wraps its words (UX-R5). When
// the words would be too many lines for the screen, the longest are cut at a word and end with a pointer to Fix it, never with
// "..."; the Fix it form shows every field whole.
const SUMMARY_CHARS = 250; // about 8 lines at 360 px and default text
const SUMMARY_LABEL: Record<string, string> = { success: 'Works when', user: 'For', features: 'Does', problem: 'Problem', notIn: 'Left out' };
const MORE = ' (more in Fix it)';
const COLLAPSED = 'All 5 steps done';
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 3).trimEnd()}...`);
/** Cuts at the last space or comma that leaves room for the pointer to Fix it. */
const shorten = (s: string, n: number): string => {
  if (s.length <= n) return s;
  const room = s.slice(0, Math.max(0, n - MORE.length));
  const at = Math.max(room.lastIndexOf(' '), room.lastIndexOf(','));
  return `${(at > 0 ? room.slice(0, at) : room).replace(/[\s,]+$/, '')}${MORE}`;
};

const CHOICE_PROMPT: Partial<Record<Card['step'], string>> = {
  restate: 'Is that right?', assumed: 'Ready to run it?', result: 'What next?', refused: 'What now?', running: 'What now?', fix: 'Or choose one of these.',
};

/** The restate card's lines: one per filled field, then one "Not said:" line naming the others. Never a placeholder, never "...". */
function restateLines(card: Card): string[] {
  const fields = card.fields ?? [];
  const said = new Set(fields.map((f) => f.id));
  const missing = Object.keys(SUMMARY_LABEL).filter((id) => !said.has(id)).map((id) => SUMMARY_LABEL[id]);
  const tail = missing.length ? [`Not said: ${missing.join(', ')}`] : [];
  const lines = fields.map((f) => `${SUMMARY_LABEL[f.id] ?? f.label}: ${f.value}`);
  const spare = SUMMARY_CHARS - tail.join('\n').length - lines.length; // newlines between lines
  const each = lines.length ? Math.floor(spare / lines.length) : 0;
  const total = [...lines, ...tail].join('\n').length;
  return [...(total > SUMMARY_CHARS ? lines.map((l) => shorten(l, Math.max(each, MORE.length * 2))) : lines), ...tail];
}

/** The most a SimpleForm field may be pre-filled with (Building Blocks: 1 to 200 characters). */
const DEFAULT_MAX = 200;

/** On a settings card, Use defaults is the one quiet choice and the card's default is the one primary (Building Blocks 7309636). */
const choiceExtras = (card: Card, label: string): { variant?: 'quiet'; primary?: true } => {
  if (card.step !== 'settings') return {};
  if (label === 'Use defaults and run') return { variant: 'quiet' };
  return label === card.primary ? { primary: true } : {};
};

/** One flow card as the registry's parts: an info card, choice buttons, a simple form, or a pair of them. */
export function partsOf(card: Card): Part[] {
  // Building Blocks 8bfd45d allows 1 to 6 choices, so a single label is a real button.
  const choices = (labels: string[], prompt: string): Part[] =>
    labels.length >= 1 ? [{ kind: 'ChoiceButtons', payload: { prompt: cut(prompt, 300), choices: labels.map((label, i) => ({ id: `${card.id}-${i}`, label, ...choiceExtras(card, label) })) } }] : [];
  if (card.kind === 'ChoiceButtons') {
    return choices(card.buttons, [card.text, ...card.lines].join('\n'));
  }
  if (card.kind === 'SimpleForm') {
    const form: Part = {
      kind: 'SimpleForm',
      payload: { title: card.text, submitLabel: 'Save', fields: (card.fields ?? []).map((f) => ({ id: f.id, label: cut(f.label, 60), type: 'text', ...(f.value.trim() ? { defaultValue: shorten(f.value.trim(), DEFAULT_MAX) } : {}) })) },
    };
    return [form, ...choices(card.buttons.filter((b) => b !== 'Save'), CHOICE_PROMPT.fix ?? 'Or choose one of these.')];
  }
  const shown = card.step === 'restate' && card.fields ? restateLines(card) : card.lines;
  const body = shown.length ? shown.join('\n') : 'Nothing else to add.';
  const info: Part = { kind: 'InfoCard', payload: tonePayload(cut(card.text, MAX_TITLE), cut(body, MAX_BODY), card.tone ?? 'info') };
  return [info, ...choices(card.buttons, CHOICE_PROMPT[card.step] ?? 'What next?')];
}

/** An InfoCard payload. Only a warning keeps the block's leading tone word ("Warning"), since it must not rely on colour alone;
 *  info and success drop it, because the word costs a line of a 480 px screen and the title already says what the card is.
 *  Every card of the front door goes through this, so the restate card and the choices under it fit above the composer at 360 by 640. */
const tonePayload = (title: string, body: string, tone: 'info' | 'warning' | 'success') => (tone === 'warning' ? { title, body, tone } : { title, body, tone, label: '' });

const textOf = (m: ChatMessage) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ').trim();

/** What a user message means for the card on screen: a tap on a button, a typed idea, a typed answer, or a saved form. */
export function eventFor(state: FlowState, text: string): FlowEvent {
  const cur = state.cards[state.cards.length - 1];
  if (!cur) return {};
  if (cur.buttons.includes(text) || (cur.step === 'restate' && text === 'Run it now')) return { type: 'tap', label: text };
  if (cur.step === 'first' || cur.step === 'refused') return { type: 'send', text };
  if (cur.step === 'question') return { type: 'answer', text };
  if (cur.step === 'fix') {
    // The form sends one "Label: value" line per field.
    const values: Record<string, string> = {};
    for (const line of text.split('\n')) {
      const f = (cur.fields ?? []).find((x) => line.startsWith(`${x.label}: `));
      if (f) values[f.id] = line.slice(f.label.length + 2);
    }
    return Object.keys(values).length ? { type: 'save', values } : {};
  }
  return {};
}

interface Done { text: string; state: FlowState; events: ChatEvent[] }

// The five timeline rows in order; each is one runner state. The ledger stage names are the ones timelineCard() reads.
const ROW_STATES = ['queued', 'specifying', 'building', 'checking', 'done'];
const STAGE_NAMES = ['staff-pm', 'tests-pre', 'build', 'verify', 'pr'];

/** What the runner reported, as the ledger shape timelineCard() reads. Durations are not reported, so they stay null. */
function ledgerOf(seen: string[]): { stages: Record<string, { state: string; duration_min: null }>; stopped: boolean } {
  const last = seen[seen.length - 1];
  const reached = seen.filter((x) => ROW_STATES.includes(x)).map((x) => ROW_STATES.indexOf(x));
  const top = reached.length ? Math.max(...reached) : 0;
  const stages: Record<string, { state: string; duration_min: null }> = {};
  STAGE_NAMES.forEach((name, i) => {
    const state = last === 'done' || i < top ? 'done' : i === top && reached.length ? 'started' : 'pending';
    stages[name] = { state, duration_min: null };
  });
  return { stages, stopped: last === 'partial' };
}

/** The timeline card as the registry's built-in InfoCard. While it runs: one line per row, label then status word. Once every row is
 *  done it collapses to one line, so the result card below it is the first thing on screen (UX-R1). A stopped run keeps its rows,
 *  because "Stopped here" needs one. Left out and I assumed are on the result card, not here (UX-R1, UX-R3). */
/** settingsNote: the settings line, shown while the run is going; once it is done the result card carries it, so it is said once. */
export function timelinePart(model: TimelineCard, settingsNote?: string): Part {
  const stopped = model.whyStopped !== null;
  const finished = !stopped && model.rows.every((r) => r.status === 'Done');
  // The runner does not report durations yet, so a row shows one only when it has a real one.
  const rows = model.rows.map((r) => (r.duration === 'time not recorded' ? `${r.label}: ${r.status}` : `${r.label}: ${r.status} (${r.duration})`));
  const stageRows = finished ? [COLLAPSED] : [...rows, ...(model.whyStopped ? [`Why it stopped: ${model.whyStopped}`] : [])];
  const body = [...(settingsNote && !finished ? [settingsNote, ''] : []), ...stageRows].join('\n');
  return { kind: 'InfoCard', payload: tonePayload('Run timeline', cut(body, MAX_BODY), stopped ? 'warning' : 'info') };
}

// The card updates live on each poll, so the pause is what the user watches between rows. Kept at or under 350 ms; a real
// runner's polling interval belongs to the runner config, not to this pretend-run default.
const POLL_PAUSE_MS = 50;
// Building Blocks 8bfd45d scrolls a new card into view on the list's next size change, but skips that scroll when the reply has
// already finished by then (it reads a finished, same-length message as an in-place update). A short beat between the last card
// and done lets the scroll happen first. Reported to the Building Blocks thread.
const SETTLE_MS = 100;
const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createFrontDoorAdapter(options: FlowOptions & { sleep?: (ms: number) => Promise<void> }): ChatAdapter {
  const sleep = options.sleep ?? realSleep;
  // What the run reported, read by watching the runner the flow polls. Nothing is stored anywhere.
  let ideaSent = '';
  let stopReason: string | undefined;
  const watched: FlowOptions = {
    ...options,
    runner: {
      submit: (t) => { ideaSent = t; stopReason = undefined; return options.runner.submit(t); },
      status: (id) => {
        const r = options.runner.status(id);
        const note = (v: unknown) => { const rs = (v as { reason?: unknown } | null)?.reason; if (typeof rs === 'string') stopReason = rs; return v; };
        return r instanceof Promise ? r.then(note) : note(r);
      },
      result: (id) => options.runner.result(id),
    },
  };
  let flow: Flow = createFlow(watched);
  let done: Done[] = [];
  let timelineCount = 0;
  let first: FlowState = flow.start();

  const componentsOf = (c: Card): ChatEvent[] => partsOf(c).map((p): ChatEvent => ({ type: 'component', kind: p.kind, payload: p.payload }));
  const eventsFor = (before: FlowState, after: FlowState): ChatEvent[] => {
    const fresh = after.cards.length > before.cards.length ? after.cards.slice(before.cards.length) : after.cards.slice(-1);
    return [...fresh.flatMap((c) => partsOf(c).map((p): ChatEvent => ({ type: 'component', kind: p.kind, payload: p.payload }))), { type: 'done' }];
  };

  return {
    async *stream({ messages }): AsyncGenerator<ChatEvent> {
      const texts = messages.filter((m) => m.role === 'user').map(textOf);
      const same = texts.length >= done.length && done.every((d, i) => d.text === texts[i]);
      const retry = same && texts.length === done.length && done.length > 0;
      if (!same && !retry) {
        // A new conversation (New chat) or a changed history: start again with a fresh flow.
        flow = createFlow(watched);
        first = flow.start();
        done = [];
      }
      if (!retry) {
        const fresh = texts.length > done.length;
        for (let i = done.length; i < texts.length; i++) {
          const before: FlowState = done.length ? (done[done.length - 1] as Done).state : first;
          const stepped = await flow.step(before, eventFor(before, texts[i] as string));
          const events: ChatEvent[] = [];
          const live = i === texts.length - 1;
          const sink = async function* (list: ChatEvent[]): AsyncGenerator<ChatEvent> { for (const e of list) { events.push(e); if (live) yield e; } };
          let state = stepped;
          if (stepped.cards[stepped.cards.length - 1]?.step === 'running') {
            // The card is live (Building Blocks 4a6dfc2: component parts take an id, and a component-update with that id replaces
            // the latest card with it). ONE timeline card per run: it is added with an id as soon as the run is submitted (all rows
            // Waiting), then each polled state replaces it in place. The runner states only ever move forward (the flow stops a run
            // that goes backwards), so rows move Waiting, Working, Done in order; Done is only reached after Checking.
            // An empty 'Nothing assumed' card says nothing new and costs about 140 px of a 480 px screen, so it is not repeated here.
            const head = (stepped.cards.length > before.cards.length ? stepped.cards.slice(before.cards.length, -1) : []).filter((c) => !(c.step === 'assumed' && c.lines.length === 0));
            const seen: string[] = [];
            const runSettings = stepped.draft?.settings ? settingsLine(stepped.draft.settings) : undefined;
            const cardId = `timeline-${++timelineCount}`;
            const shown = (): { kind: string; payload: unknown } => {
              const ledger = ledgerOf(seen);
              return { kind: 'InfoCard', payload: timelinePart(timelineCard(ledger, ideaSent, { stopped: ledger.stopped, stopReason }), runSettings).payload };
            };
            const queue: ChatEvent[] = [];
            let wake: (() => void) | null = null;
            let finished = false;
            let failure: unknown;
            const push = (e: ChatEvent) => { queue.push(e); wake?.(); };
            yield* sink(head.flatMap(componentsOf));
            yield* sink([{ type: 'component', id: cardId, ...shown() }]);
            await sleep(SETTLE_MS); // see SETTLE_MS: the card must be scrolled into view before it starts changing
            const polling = flow.settle(stepped, {
              maxPolls: 30,
              onState: (st) => { seen.push(st); push({ type: 'component-update', id: cardId, ...shown() }); },
              pause: () => sleep(POLL_PAUSE_MS),
            }).then((s) => { state = s; }, (e: unknown) => { failure = e; }).then(() => { finished = true; wake?.(); });
            while (true) {
              while (queue.length) yield* sink([queue.shift() as ChatEvent]);
              if (finished) break;
              await new Promise<void>((r) => { wake = r; });
              wake = null;
            }
            await polling;
            if (failure !== undefined) throw failure;
            const tail = state.cards.length > stepped.cards.length ? state.cards.slice(stepped.cards.length) : state.cards.slice(-1);
            // One part at a time: the list scrolls each new card to its top, and when the buttons come after the result card with the
            // list already scrolled up a little, it leaves the result card at the top, so its headline and first button both show.
            for (const part of tail.flatMap(componentsOf)) { yield* sink([part]); await sleep(SETTLE_MS); }
            yield* sink([{ type: 'done' }]);
          } else {
            const shownNow = eventsFor(before, state);
            yield* sink(shownNow.slice(0, -1));
            await sleep(SETTLE_MS);
            yield* sink(shownNow.slice(-1));
          }
          done.push({ text: texts[i] as string, state, events });
        }
        if (fresh) return;
      }
      for (const e of (done[done.length - 1]?.events ?? [{ type: 'done' } as ChatEvent])) yield e;
    },
  };
}

/** The first card as a saved chat message, so the conversation opens on the prompt. Nothing is stored anywhere. */
export function openingMessage(options: FlowOptions, id: string): ChatMessage {
  const flow = createFlow(options);
  const card = flow.start().cards[0] as Card;
  const part = partsOf(card)[0] as Part;
  return {
    id, role: 'assistant', status: 'done', at: options.now(),
    parts: [{ type: 'component', kind: part.kind, payload: part.payload, fallbackText: `${card.text} ${card.lines.join(' ')}`.trim() }],
  };
}
