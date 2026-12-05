import type { Chat, ChatMessage, ChatPart, ChatState } from '@holroyd/building-blocks/chat';

/** FDP/M4.4: a run's result is its own bubble, apart from the live timeline bubble.
 *  The adapter streams one reply (restate, timeline, result, buttons). This view splits that reply after the timeline card (the part whose
 *  id starts "timeline-"), so the timeline bubble stays one live card and the result bubble (headline, idea file, Copy, buttons) comes
 *  after it. Why: Building Blocks pins a bubble taller than the list by its bottom, which left the result headline off screen; a separate
 *  result bubble is scrolled to the list top instead. Pure view: nothing is stored and the adapter's events are unchanged. */
/** The result's own buttons (id ends "-buttons") go right under the headline, ahead of the idea file and the note. The result bubble is
 *  taller than the list (about 930 px against 385), so the kit shows its start: with the buttons last, Copy idea file sat 500 px below
 *  the list bottom. Under the headline, the headline and the Copy button are both on screen (UX-R1, K1). Flagged for staff-pm: a
 *  display order change, partsOf and the flow keep the order FDP-4 pins. */
function buttonsUnderHeadline(parts: ChatPart[]): ChatPart[] {
  const at = parts.findIndex((p) => p.type === 'component' && typeof p.id === 'string' && p.id.endsWith('-buttons'));
  if (at < 2) return parts;
  return [parts[0] as ChatPart, parts[at] as ChatPart, ...parts.slice(1, at), ...parts.slice(at + 1)];
}

export function splitResult(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    const at = m.role === 'assistant' ? m.parts.findIndex((p) => p.type === 'component' && typeof p.id === 'string' && p.id.startsWith('timeline-')) : -1;
    if (at < 0 || at === m.parts.length - 1) { out.push(m); continue; }
    // The timeline bubble is done as soon as its result starts; the result bubble carries the reply's real status.
    out.push({ ...m, parts: m.parts.slice(0, at + 1), status: 'done' });
    // The result bubble appears whole, once the reply is done: a bubble taller than the list that arrives complete is scrolled to its
    // START by the kit, so the headline shows. Part by part it would be followed to its last card, leaving the headline above the list.
    if (m.status === 'streaming') continue;
    out.push({ ...m, id: `${m.id}-result`, parts: buttonsUnderHeadline(m.parts.slice(at + 1)) });
  }
  return out;
}

/** The same chat with the split view of its messages; state is memoised so subscribers see a stable value until the chat changes. */
export function withSplitResult(chat: Chat): Chat {
  let from: ChatState | undefined;
  let to: ChatState = chat.getState();
  return {
    ...chat,
    getState: () => {
      const s = chat.getState();
      if (s !== from) { from = s; to = { ...s, messages: splitResult(s.messages) }; }
      return to;
    },
  };
}
