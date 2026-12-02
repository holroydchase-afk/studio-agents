import React, { useMemo } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '@holroyd/building-blocks/native';
import { ChatScreen, createChat, createComponentRegistry, registerBuiltIns, type ChatStore } from '@holroyd/building-blocks/chat';
import { fakeRunner } from '../../../tools/mvp-front-door.mjs';
import { createFrontDoorAdapter, openingMessage } from './front-door.adapter';

const SENDER = 'demo';
// A pretend run: no key, no network, no queue. Labeled as a demo on the first screen.
const RECEIPT = {
  idea: 'demo', outcome: 'complete', stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 5 },
  elapsed_min: 5, dependencies_added: [], outcome_reason: 'demo',
  // The runner hands back the receipt with its gates; the flow builds the morning card from it (spec 3.2).
  gates: ['typecheck', 'tests', 'web-load'].map((name) => ({ name, status: 'pass', detail: 'demo' })).concat([{ name: 'phone-proof', status: 'pending', detail: '' }]),
};

export default function App() {
  const chat = useMemo(() => {
    const registry = createComponentRegistry();
    registerBuiltIns(registry);
    const options = {
      runner: fakeRunner({ script: ['queued', 'specifying', 'building', 'checking', 'done'], card: RECEIPT }),
      sender: SENDER, allowedSenders: [SENDER], now: () => Date.now(),
    };
    // The chat opens on the first card. This store keeps nothing: it only supplies that opening message (FDS-23).
    const store: ChatStore = { load: async () => [openingMessage(options, 'opening')], save: async () => undefined, clear: async () => undefined };
    return { registry, chat: createChat({ adapter: createFrontDoorAdapter(options), registry, store, now: () => Date.now(), newId: () => `m${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }) };
  }, []);
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <ChatScreen chat={chat.chat} registry={chat.registry} title="Front door · demo" />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
