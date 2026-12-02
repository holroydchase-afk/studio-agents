// The front door's three settings as pure data (docs/product/SPEC-FRONT-DOOR-SETTINGS.md, FDX-1 to FDX-7).
// No I/O, no clock, no React. Every refusal reason is a fixed line: a refused value is never echoed back, so a key pasted
// into a setting appears nowhere.

export type Output = 'full-app' | 'web-prototype' | 'prototype-first';
export type Stack = 'expo' | 'html' | 'nextjs';
export type Hosting = 'ours' | 'rented-box';
export type SettingKey = 'output' | 'stack' | 'hosting';
export interface Settings { output: Output; stack: Stack; hosting: Hosting; picked: SettingKey[] }
export interface SettingsOptions { capabilities?: readonly string[]; prototypeFirst?: boolean }
export interface ApplyResult { ok: boolean; settings: Settings; reason?: string }
export interface ValidateResult { ok: boolean; settings?: Settings; reason?: string }

export const KEYS: readonly SettingKey[] = ['output', 'stack', 'hosting'];
export const OUTPUTS: readonly Output[] = ['full-app', 'web-prototype', 'prototype-first'];
export const STACKS: readonly Stack[] = ['expo', 'html', 'nextjs'];
export const HOSTINGS: readonly Hosting[] = ['ours', 'rented-box'];

/** The labels on cards, in the idea file and (lower-cased where the spec says) in the settings line. */
export const LABEL: { output: Record<Output, string>; stack: Record<Stack, string>; hosting: Record<Hosting, string> } = {
  output: { 'full-app': 'Full app', 'web-prototype': 'Quick web prototype', 'prototype-first': 'Prototype first, then full app' },
  stack: { expo: 'Expo / React Native', html: 'Plain HTML', nextjs: 'Next.js' },
  hosting: { ours: 'Hosted by us', 'rented-box': 'Rented box' },
};
const LINE_LABEL = { stack: { expo: 'Expo / React Native', html: 'plain HTML', nextjs: 'Next.js' }, hosting: { ours: 'hosted by us', 'rented-box': 'rented box' } };

const NOT_OPTION = 'That is not one of the choices.';
const NOT_OBJECT = 'Settings must be a plain object.';
const NO_BUILD = 'The runner cannot build that stack yet.';
const LATER = (what: string): string => `${what} is coming later.`;

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const isPlain = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** The stack a given output starts with when nobody picked one. */
export const stackFor = (output: Output): Stack => (output === 'full-app' ? 'expo' : 'html');
/** The stacks the runner can build, in the order a card lists them for this output. Absent capabilities means all three. */
export function stacksFor(output: Output, capabilities?: readonly string[]): Stack[] {
  const order: Stack[] = output === 'full-app' ? ['expo', 'html', 'nextjs'] : ['html', 'expo', 'nextjs'];
  return order.filter((s) => canBuild(s, capabilities));
}
const canBuild = (s: Stack, capabilities?: readonly string[]): boolean => !Array.isArray(capabilities) || capabilities.includes(s);

const copy = (s: Settings): Settings => ({ output: s.output, stack: s.stack, hosting: s.hosting, picked: [...s.picked] });

/** Defaults for a partial object. Unknown or odd values are ignored; the stack follows the output unless one was given. */
export function defaultSettings(partial?: unknown): Settings {
  const p = isPlain(partial) ? partial : {};
  const picked: SettingKey[] = [];
  const output: Output = own(p, 'output') && oneOf(OUTPUTS, p.output) ? (picked.push('output'), p.output) : 'full-app';
  const stack: Stack = own(p, 'stack') && oneOf(STACKS, p.stack) ? (picked.push('stack'), p.stack) : stackFor(output);
  const hosting: Hosting = own(p, 'hosting') && oneOf(HOSTINGS, p.hosting) ? (picked.push('hosting'), p.hosting) : 'ours';
  return { output, stack, hosting, picked };
}

/** The reason a single value is not allowed now, or null. Fixed text only. */
function refusal(key: SettingKey, value: unknown, o: SettingsOptions): string | null {
  if (key === 'output') {
    if (!oneOf(OUTPUTS, value)) return NOT_OPTION;
    return value === 'prototype-first' && o.prototypeFirst !== true ? LATER(LABEL.output['prototype-first']) : null;
  }
  if (key === 'stack') {
    if (!oneOf(STACKS, value)) return NOT_OPTION;
    return canBuild(value, o.capabilities) ? null : NO_BUILD;
  }
  if (!oneOf(HOSTINGS, value)) return NOT_OPTION;
  return value === 'rented-box' ? LATER(LABEL.hosting['rented-box']) : null;
}

/** One choice applied to a copy of the settings. A refused choice returns the settings unchanged. Never throws. */
export function applyChoice(settings: unknown, key: unknown, value: unknown, options: SettingsOptions = {}): ApplyResult {
  const base = defaultSettings(settings);
  if (isPlain(settings) && Array.isArray(settings.picked)) base.picked = KEYS.filter((k) => (settings.picked as unknown[]).includes(k));
  const o = isPlain(options) ? options : {};
  if (!oneOf(KEYS, key)) return { ok: false, settings: base, reason: NOT_OPTION };
  const why = refusal(key, value, o);
  if (why) return { ok: false, settings: base, reason: why };
  const next = copy(base);
  (next as unknown as Record<string, unknown>)[key] = value;
  if (!next.picked.includes(key)) next.picked.push(key);
  if (key === 'output' && !next.picked.includes('stack')) next.stack = stackFor(next.output);
  return { ok: true, settings: next };
}

/** Checks a whole settings value. Missing keys are filled from the defaults; anything odd is refused with one fixed line. */
export function validateSettings(value: unknown, options: SettingsOptions = {}): ValidateResult {
  if (!isPlain(value)) return { ok: false, reason: NOT_OBJECT };
  const o = isPlain(options) ? options : {};
  const given: Record<string, unknown> = {};
  for (const k of KEYS) {
    if (!own(value, k) || value[k] === undefined) continue;
    const why = refusal(k, value[k], o);
    if (why) return { ok: false, reason: why };
    given[k] = value[k];
  }
  return { ok: true, settings: defaultSettings(given) };
}

/** "Settings: Full app, Expo / React Native, hosted by us." A bad value is never shown; the line then says nothing was set. */
export function settingsLine(settings: unknown): string {
  const v = validateSettings(isPlain(settings) ? { output: settings.output, stack: settings.stack, hosting: settings.hosting } : settings, { prototypeFirst: true });
  if (!v.ok || !v.settings) return 'Settings: not set.';
  const s = v.settings;
  return `Settings: ${LABEL.output[s.output]}, ${LINE_LABEL.stack[s.stack]}, ${LINE_LABEL.hosting[s.hosting]}.`;
}

/** The idea file's section: a blank line, the heading and exactly three labelled lines. */
export function settingsSection(settings: Settings): string {
  return `\n## Settings\nOutput: ${LABEL.output[settings.output]}\nStack: ${LABEL.stack[settings.stack]}\nHosting: ${LABEL.hosting[settings.hosting]}\n`;
}
