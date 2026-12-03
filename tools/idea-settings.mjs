// idea-settings: the three run settings an idea file can carry (docs/product/SPEC-FRONT-DOOR-SETTINGS.md, R1 and R2;
// docs/product/SPEC-MVP-DRIVER.md). Pure module: imports nothing, no I/O, no runtime globals (browser-safe, like secret-patterns).
// One list, never copied: mvp-intake (check), mvp-front-door (submit) and mvp-driver (receipt echo) all read it.
//
// The section: "## Settings" then up to three lines "output: V", "stack: V", "hosting: V", V being a code below.
// The front door's own cards write the same section with the card labels ("Output: Full app"); a label is accepted too, and a
// section written in labels must carry all three lines (the flow always writes all three). A refusal reason is a fixed line that
// names the setting and never repeats the value, so a key pasted into a setting appears nowhere.
export const SETTING_KEYS = ["output", "stack", "hosting"];
export const SETTING_CODES = { output: ["full-app", "web-prototype"], stack: ["expo", "html", "nextjs"], hosting: ["ours"] };
// Offered on the cards but not built: refused with the words "coming later" until the driver can run them.
export const COMING_LATER = { output: ["prototype-first"], hosting: ["rented-box"] };
export const SETTING_LABELS = {
  output: { "full-app": "Full app", "web-prototype": "Quick web prototype", "prototype-first": "Prototype first, then full app" },
  stack: { expo: "Expo / React Native", html: "Plain HTML", nextjs: "Next.js" },
  hosting: { ours: "Hosted by us", "rented-box": "Rented box" },
};

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const later = (key) => `Settings: ${key} is coming later: pick ${SETTING_CODES[key].join(" or ")}`;
const notOne = (key) => `Settings: ${key} is not one of ${SETTING_CODES[key].join(", ")}`;

// A value as the code it stands for: { code, labelled } or { error }. A code is the lowercase word; a label is the card text,
// compared without case. Never echoes the value.
export function settingCode(key, raw) {
  if (!SETTING_KEYS.includes(key) || typeof raw !== "string") return { error: notOne(SETTING_KEYS.includes(key) ? key : "output") };
  const v = raw.trim();
  const codes = [...SETTING_CODES[key], ...(COMING_LATER[key] || [])];
  let code = codes.includes(v) ? v : null;
  let labelled = false;
  if (!code) {
    code = codes.find((c) => SETTING_LABELS[key][c].toLowerCase() === v.toLowerCase()) || null;
    labelled = code !== null;
  }
  if (!code) return { error: notOne(key) };
  if ((COMING_LATER[key] || []).includes(code)) return { error: later(key) };
  return { code, labelled };
}

// The lines of a "## Settings" section (blank lines allowed) as { settings } or { error }. An empty section is no settings.
export function parseSettingsLines(lines) {
  const settings = {};
  let form = null; // true = card labels, false = codes; a section uses one or the other
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = /^(output|stack|hosting)[ \t]*:[ \t]*(.*)$/i.exec(line.trim());
    if (!m) return { error: "Settings: each line must be output, stack or hosting, as 'key: value'" };
    const key = m[1].toLowerCase();
    if (has(settings, key)) return { error: `Settings: ${key} appears more than once` };
    const r = settingCode(key, m[2]);
    if (r.error) return { error: r.error };
    if (form !== null && form !== r.labelled) return { error: `Settings: ${key} mixes card labels with codes: use one or the other` };
    form = r.labelled;
    settings[key] = r.code;
  }
  if (form === true && Object.keys(settings).length !== SETTING_KEYS.length) return { error: "Settings: give all three lines (output, stack, hosting)" };
  return { settings: Object.keys(settings).length ? settings : null };
}

// A settings object a caller passes to submit(): a plain object of codes, picked keys only. { settings } (null = none) or { error }.
export function checkSettingsObject(value) {
  if (value === undefined || value === null) return { settings: null };
  if (typeof value !== "object" || Array.isArray(value)) return { error: "Settings must be a plain object of output, stack and hosting" };
  const settings = {};
  for (const key of Object.keys(value)) {
    if (!SETTING_KEYS.includes(key)) return { error: "Settings: only output, stack and hosting are allowed" };
  }
  for (const key of SETTING_KEYS) {
    if (!has(value, key) || value[key] === undefined) continue;
    const r = settingCode(key, value[key]);
    if (r.error) return { error: r.error };
    if (r.labelled) return { error: notOne(key) };
    settings[key] = r.code;
  }
  return { settings: Object.keys(settings).length ? settings : null };
}

// "## Settings" and the picked lines, in a fixed order, no trailing newline. Input must already be checked.
export function settingsSection(settings) {
  return ["## Settings", ...SETTING_KEYS.filter((k) => has(settings, k)).map((k) => `${k}: ${settings[k]}`)].join("\n");
}
