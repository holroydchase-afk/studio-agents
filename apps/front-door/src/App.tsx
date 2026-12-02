import React, { useMemo } from 'react';
import { Linking, Pressable, StyleSheet, useColorScheme, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { SPACE, ThemeProvider, Txt, useTheme } from '@holroyd/building-blocks/native';
import { ChatScreen, createChat, createComponentRegistry, registerBuiltIns, type ChatStore } from '@holroyd/building-blocks/chat';
import { fakeRunner } from '../../../tools/mvp-front-door.mjs';
import { createFrontDoorAdapter, openingMessage } from './front-door.adapter';
import { demoSlowdown } from './demo-pace';
import { loadRunnerConfig, makeRunner, NOT_SET_UP, type RunnerLike } from './runner-config';
import runnerConfigFile from '../runner.config.json';

const SENDER = 'demo';
const HOME = 'https://chaseholroyd.com';
// A pretend run: no key, no network, no queue. Labeled as a demo on the first screen.
// The runner comes from runner.config.json through runner-config.ts; this is the only screen file that builds one.
const RUNNER_FACTORIES: Record<string, () => RunnerLike> = {
  claude: () => pretendRunner(), llama: () => pretendRunner(), qwen: () => pretendRunner(),
};
function pretendRunner(): RunnerLike {
  return fakeRunner({ script: ['queued', 'specifying', 'building', 'checking', 'done'], card: RECEIPT }) as RunnerLike;
}
const RECEIPT = {
  idea: 'demo', outcome: 'complete', stopped: false, stop_reason: null, totals: { tokens: 0, rounds: null },
  // No invented time, rounds or checks (UX-R13): the flow reads pretend: true and shows a pretend-run card instead.
  elapsed_min: null, dependencies_added: [], outcome_reason: 'demo', gates: [], pretend: true,
};

/** A slim top bar (UX-R6): the way back, what this page does, and one line about it. The page's own title is in app.json. */
function TopBar() {
  const { c } = useTheme();
  const top = useSafeAreaInsets().top;
  // react-native-web draws a link with an href as a real anchor; native ignores the extra prop and uses onPress.
  const anchor = { href: HOME } as object;
  return (
    <View style={[styles.bar, { paddingTop: top + SPACE.xs, backgroundColor: c.bg, borderBottomColor: c.line }]}>
      <Pressable accessibilityRole="link" accessibilityLabel="Back to chaseholroyd.com" onPress={() => { void Linking.openURL(HOME); }} style={styles.back} {...anchor}>
        <View style={[styles.chevron, { borderColor: c.muted }]} />
        <Txt variant="subheadline" tone="muted">Back to chaseholroyd.com</Txt>
      </Pressable>
      <Txt variant="title3" role="header" level={1}>Turn an idea into an app</Txt>
      <Txt variant="subheadline" tone="muted">Describe an app. Watch a pretend build.</Txt>
    </View>
  );
}

export default function App() {
  // The phone's light or dark setting. Building Blocks' ThemeProvider does not read it: its `dark` prop defaults to false.
  const dark = useColorScheme() === 'dark';
  const made = useMemo(() => makeRunner(loadRunnerConfig(JSON.stringify(runnerConfigFile)), { fakeFactories: RUNNER_FACTORIES }), []);
  const chat = useMemo(() => {
    if (!made.ok) return null;
    const registry = createComponentRegistry();
    registerBuiltIns(registry);
    const options = {
      runner: made.runner,
      sender: SENDER, allowedSenders: [SENDER], now: () => Date.now(), sleep: demoSlowdown(), settings: {},
    };
    // The chat opens on the first card. This store keeps nothing: it only supplies that opening message (FDS-23).
    const store: ChatStore = { load: async () => [openingMessage(options, 'opening')], save: async () => undefined, clear: async () => undefined };
    return { registry, chat: createChat({ adapter: createFrontDoorAdapter(options), registry, store, now: () => Date.now(), newId: () => `m${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }) };
  }, [made]);
  return (
    <SafeAreaProvider>
      <ThemeProvider dark={dark}>
        <Page>
          <TopBar />
          {chat ? <ChatScreen chat={chat.chat} registry={chat.registry} composerPlaceholder="Describe your idea" /> : <NotSetUpNotice />}
        </Page>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

/** A bad runner config: one visible message and no composer, so nothing can be submitted. */
function NotSetUpNotice() {
  return (
    <View style={styles.notice} accessibilityRole="alert">
      <Txt variant="body">{NOT_SET_UP}</Txt>
    </View>
  );
}

/** The page: the bar over the chat, on the theme's page colour so dark mode has no light strip. */
function Page({ children }: { children: React.ReactNode }) {
  const { c } = useTheme();
  return <View style={[styles.page, { backgroundColor: c.bg }]}>{children}</View>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  notice: { padding: SPACE.md },
  // Slim on purpose: the chat pins a new reply to the bottom of the list, so a taller bar pushes the restate card under it at 360 by 640.
  bar: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  chevron: { width: 8, height: 8, borderLeftWidth: 2, borderBottomWidth: 2, transform: [{ rotate: '45deg' }], marginLeft: 3, marginRight: SPACE.xs },
  back: { minHeight: 44, flexDirection: 'row', alignItems: 'center' },
});
