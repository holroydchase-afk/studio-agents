// The production adapter: the Building Blocks chat port over the studio's front-door contract, on its pretend runner.
// It never imports the Building Blocks fake chat adapter. A real runner replaces fakeRunner in a later step.
import type { ChatAdapter, ChatEvent } from '@holroyd/building-blocks/chat';
import { fakeRunner, resultCard, runConversation as run } from '../../../tools/mvp-front-door.mjs';

// The contract is plain JavaScript with defaulted options, so say the shape we use.
type Conversation = { ok: boolean; reason?: string; card?: { headline: string; timeLine: string; phoneLine: string } };
const runConversation = run as unknown as (o: { runner: unknown; text: string; answers: string[]; sender: string; allowedSenders: string[] }) => Promise<Conversation>;

const SENDER = 'demo';
const RECEIPT = {
  idea: 'demo', outcome: 'complete', stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 5 },
  elapsed_min: 5, dependencies_added: [], outcome_reason: 'demo',
};

export function createPretendPipelineAdapter(): ChatAdapter {
  return {
    async *stream({ messages }): AsyncGenerator<ChatEvent> {
      const last = [...messages].reverse().find((m) => m.role === 'user');
      const text = last?.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ') ?? '';
      const card = resultCard(RECEIPT, { gates: [] });
      const runner = fakeRunner({ script: ['queued', 'specifying', 'building', 'checking', 'done'], card });
      const r = await runConversation({ runner, text, answers: [], sender: SENDER, allowedSenders: [SENDER] });
      if (!r.ok || !r.card) {
        yield { type: 'text-delta', text: r.reason ?? 'I could not read that idea.' };
      } else {
        yield { type: 'text-delta', text: `${r.card.headline} ${r.card.timeLine}. ${r.card.phoneLine}` };
      }
      yield { type: 'done' };
    },
  };
}
