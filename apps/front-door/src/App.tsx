import React, { useMemo } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Banner, ThemeProvider } from '@holroyd/building-blocks/native';
import { ChatScreen, createChat } from '@holroyd/building-blocks/chat';
import { createPretendPipelineAdapter } from './pretend-pipeline.adapter';

export default function App() {
  const chat = useMemo(() => createChat({ adapter: createPretendPipelineAdapter(), now: () => Date.now(), newId: () => `m${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }), []);
  return (
    <SafeAreaProvider>
    <ThemeProvider>
      <Banner tone="info" text="Demo: this runs a pretend pipeline." />
      <ChatScreen chat={chat} title="Front door" />
    </ThemeProvider>
    </SafeAreaProvider>
  );
}
