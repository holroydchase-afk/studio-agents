// The front door's chat adapter: the Building Blocks chat port over the pure flow in ./flow.ts.
// It never imports a fake chat adapter. It keeps the flow state of this conversation in memory only, never in storage.
// Each user message is turned into one flow event; each flow card is shown through the chat registry's built-in kinds.
import type { ChatAdapter, ChatEvent, ChatMessage } from '@holroyd/building-blocks/chat';
import { createFlow, type Card, type Flow, type FlowEvent, type FlowOptions, type FlowState } from './flow';

type Part = { kind: 'InfoCard' | 'ChoiceButtons' | 'SimpleForm'; payload: unknown };
const MAX_BODY = 600;
const MAX_TITLE = 80;
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 3).trimEnd()}...`);

const CHOICE_PROMPT: Partial<Record<Card['step'], string>> = {
  restate: 'Is that right?', assumed: 'Ready to run it?', result: 'What next?', refused: 'What now?', running: 'What now?', fix: 'Or choose one of these.',
};

/** One flow card as the registry's parts: an info card, choice buttons, a simple form, or a pair of them. */
export function partsOf(card: Card): Part[] {
  const choices = (labels: string[], prompt: string): Part[] =>
    labels.length >= 2 ? [{ kind: 'ChoiceButtons', payload: { prompt: cut(prompt, 300), choices: labels.map((label, i) => ({ id: `${card.id}-${i}`, label })) } }] : [];
  if (card.kind === 'ChoiceButtons') {
    return choices(card.buttons, [card.text, ...card.lines].join(' '));
  }
  if (card.kind === 'SimpleForm') {
    const form: Part = {
      kind: 'SimpleForm',
      payload: { title: card.text, submitLabel: 'Save', fields: (card.fields ?? []).map((f) => ({ id: f.id, label: cut(f.label, 60), type: 'text' })) },
    };
    return [form, ...choices(card.buttons.filter((b) => b !== 'Save'), CHOICE_PROMPT.fix ?? 'Or choose one of these.')];
  }
  const body = card.lines.length ? card.lines.join('\n') : 'Nothing else to add.';
  const info: Part = { kind: 'InfoCard', payload: { title: cut(card.text, MAX_TITLE), body: cut(body, MAX_BODY), tone: card.tone ?? 'info' } };
  return [info, ...choices(card.buttons, CHOICE_PROMPT[card.step] ?? 'What next?')];
}

const textOf = (m: ChatMessage) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ').trim();

/** What a user message means for the card on screen: a tap on a button, a typed idea, a typed answer, or a saved form. */
export function eventFor(state: FlowState, text: string): FlowEvent {
  const cur = state.cards[state.cards.length - 1];
  if (!cur) return {};
  if (cur.buttons.includes(text)) return { type: 'tap', label: text };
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

const WORKING: Record<string, string> = { queued: 'Queued.', specifying: 'Writing the plan.', building: 'Building it.', checking: 'Checking it.', done: 'Done.' };
const POLL_PAUSE_MS = 350;
const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createFrontDoorAdapter(options: FlowOptions & { sleep?: (ms: number) => Promise<void> }): ChatAdapter {
  const sleep = options.sleep ?? realSleep;
  let flow: Flow = createFlow(options);
  let done: Done[] = [];
  let first: FlowState = flow.start();

  const componentsOf = (c: Card): ChatEvent[] => partsOf(c).map((p): ChatEvent => ({ type: 'component', kind: p.kind, payload: p.payload }));
  const workingEvent = (st: string, label: string): ChatEvent => ({ type: 'component', kind: 'InfoCard', payload: { title: 'Working on it', body: WORKING[st] ?? label, tone: 'info' } });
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
        flow = createFlow(options);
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
            // One 'Working on it' card per new run state, shown as it happens; the result cards follow.
            const head = stepped.cards.length > before.cards.length ? stepped.cards.slice(before.cards.length, -1) : [];
            yield* sink(head.flatMap(componentsOf));
            const queue: ChatEvent[] = [];
            let wake: (() => void) | null = null;
            let finished = false;
            let failure: unknown;
            const ping = () => { wake?.(); wake = null; };
            const work = flow.settle(stepped, {
              maxPolls: 30,
              onState: (st, label) => { queue.push(workingEvent(st, label)); ping(); },
              pause: () => sleep(POLL_PAUSE_MS),
            }).then((s) => { state = s; }, (e: unknown) => { failure = e; }).then(() => { finished = true; ping(); });
            while (!finished || queue.length) {
              if (queue.length) yield* sink([queue.shift() as ChatEvent]);
              else await new Promise<void>((r) => { wake = r; });
            }
            await work;
            if (failure !== undefined) throw failure;
            const tail = state.cards.length > stepped.cards.length ? state.cards.slice(stepped.cards.length) : state.cards.slice(-1);
            yield* sink(tail.flatMap(componentsOf));
            yield* sink([{ type: 'done' }]);
          } else {
            yield* sink(eventsFor(before, state));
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
