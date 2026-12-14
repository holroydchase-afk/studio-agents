// roster-preset: the shipped roster (hosts/roster.preset.json) is the single source of truth for seats, model ids,
// families, labels and price ceilings (D7). An override file layers over it; nothing here touches the network.
// Pure Node, only node: imports. Exports: loadPreset, mergeRoster, resolveSeat, cardFamilies, loadRoster.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PRESET_FILE = fileURLToPath(new URL("../hosts/roster.preset.json", import.meta.url));
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;
const PROVIDER_NAMES = { google: 1, openrouter: 1, dashscope: 1, xai: 1, anthropic: 1 };
const NAME = /^[a-z][a-z0-9-]*$/;
// Which environment variables hold each provider's key (first one set wins). Shared with model-call so there is one list.
export const KEY_ENVS = { google: ["GEMINI_API_KEY"], openrouter: ["OPENROUTER_API_KEY"], dashscope: ["DASHSCOPE_API_KEY"], xai: ["XAI_API_KEY"], anthropic: ["ANTHROPIC_API_KEY", "ANTHROPIC_MVP_API_KEY"] };
const BANNED = new Set(["__proto__", "constructor", "prototype"]);
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const bad = (why) => { throw new Error(`roster: ${why}`); };
const safeKey = (k) => { if (BANNED.has(k)) bad(`key ${k} is not allowed`); return k; };

function checkCeiling(c, partial = false) {
  if (!plain(c)) bad("ceiling_usd_per_m must be an object");
  const o = {};
  for (const [k, v] of Object.entries(c)) {
    if (!["in", "out"].includes(k) || typeof v !== "number" || !Number.isFinite(v) || v < 0.01 || v > 1000) bad("ceiling_usd_per_m in/out must be between 0.01 and 1000 dollars per million tokens");
    o[k] = v;
  }
  if (!partial && (o.in === undefined || o.out === undefined)) bad("a route ceiling needs both in and out");
  return o;
}

export const loadPreset = () => clone(JSON.parse(readFileSync(PRESET_FILE, "utf8")));

// Layers an override over a preset and returns a new roster; either side is left untouched. Anything unknown or
// malformed throws before a single field is applied.
export function mergeRoster(preset, override) {
  if (!plain(override)) bad("override must be a JSON object");
  const out = clone(preset);
  for (const k of Object.keys(override)) if (!["seats", "roles", "ceiling_usd_per_m", "version", "note"].includes(k)) bad(`unknown override key ${k}`);
  if (override.version !== undefined && override.version !== out.version) bad(`override version ${JSON.stringify(override.version)} does not match preset version ${out.version}`);
  if (override.note !== undefined && typeof override.note !== "string") bad("note must be text");
  if (override.seats !== undefined && !plain(override.seats)) bad("seats must be an object");
  if (override.ceiling_usd_per_m !== undefined) Object.assign(out.ceiling_usd_per_m, checkCeiling(override.ceiling_usd_per_m, true));
  for (const [role, seats] of Object.entries(override.roles ?? {})) {
    safeKey(role);
    if (!Array.isArray(seats) || seats.length === 0 || seats.some((n) => typeof n !== "string" || !Object.hasOwn(out.seats, n))) bad(`role ${role} must list known seats`);
    (out.roles ??= {})[role] = [...seats];
  }
  for (const [name, patch] of Object.entries(override.seats ?? {})) {
    safeKey(name);
    if (!Object.hasOwn(out.seats, name)) bad(`unknown seat ${name}`);
    if (!plain(patch)) bad(`seat ${name} must be an object`);
    const seat = out.seats[name];
    for (const [k, v] of Object.entries(patch)) {
      if (k === "family") { if (typeof v !== "string" || !NAME.test(v)) bad(`seat ${name} family must be a short lowercase name`); seat.family = v; }
      else if (k === "label") { if (typeof v !== "string" || !/^by:[a-z0-9-]+$/.test(v)) bad(`seat ${name} label must look like by:name`); seat.label = v; }
      else if (k === "home") { if (typeof v !== "string" || !Object.hasOwn(PROVIDER_NAMES, v) || !Object.hasOwn(seat.routes, v)) bad(`seat ${name} home must be one of its routes`); seat.home = v; }
      else if (k === "prefer") { if (!Array.isArray(v) || v.some((p) => typeof p !== "string" || !Object.hasOwn(PROVIDER_NAMES, p))) bad(`seat ${name} prefer must list provider names`); seat.prefer = [...v]; }
      else if (k === "routes") {
        if (!plain(v)) bad(`seat ${name} routes must be an object`);
        for (const [prov, r] of Object.entries(v)) {
          safeKey(prov);
          if (!Object.hasOwn(PROVIDER_NAMES, prov)) bad(`unknown provider ${prov}`);
          if (!plain(r)) bad(`route ${prov} must be an object`);
          const isNew = !Object.hasOwn(seat.routes, prov);
          const cur = isNew ? (seat.routes[prov] = { verified: false }) : seat.routes[prov];
          for (const [rk, rv] of Object.entries(r)) {
            if (rk === "model_id") { if (typeof rv !== "string" || !MODEL_ID.test(rv) || rv.includes("..")) bad(`bad model id for ${name}/${prov}`); cur.model_id = rv; }
            else if (rk === "verified") { if (typeof rv !== "boolean") bad("verified must be true or false"); if (rv && isNew) bad(`route ${name}/${prov} is new, so it cannot claim verified`); cur.verified = rv; }
            else if (rk === "ceiling_usd_per_m") { cur.ceiling_usd_per_m = checkCeiling(rv); }
            else bad(`unknown route key ${rk}`);
          }
          if (!Object.hasOwn(cur, "model_id")) bad(`route ${name}/${prov} needs a model_id`);
        }
      } else bad(`unknown seat key ${k}`);
    }
  }
  return out;
}

// The preset, with the file named by STUDIO_ROSTER_OVERRIDE (if any) layered on top. A named file that cannot be
// read or applied throws: a roster that quietly falls back would hide which model actually ran.
export function loadRoster(env = {}) {
  const preset = loadPreset();
  const file = String(env?.STUDIO_ROSTER_OVERRIDE ?? "").trim();
  if (file === "") return preset;
  let raw;
  let text;
  try { text = readFileSync(file, "utf8"); } catch { bad("override file not found or cannot be read"); }
  try { raw = JSON.parse(text); } catch { bad("override file is not valid JSON"); }
  return mergeRoster(preset, raw);
}

export const resolveSeat = (roster, seat) => (typeof seat === "string" && Object.hasOwn(roster.seats, seat) ? roster.seats[seat] : null);

// Families come from the seats actually picked (owner and reviewer), never from which keys happen to be set.
export function cardFamilies(roster, seatNames) {
  if (!Array.isArray(seatNames) || seatNames.length === 0) bad("cardFamilies needs at least one seat");
  const families = [];
  for (const n of seatNames) {
    const s = resolveSeat(roster, n);
    if (!s) bad(`unknown seat ${n}`);
    if (!families.includes(s.family)) families.push(s.family);
  }
  return { families, cross_family: families.length > 1 };
}

// Is a seat usable with these keys, and through which provider? Its own provider first (prefer order), then any route whose key is set.
export function seatProvider(seat, env = {}) {
  const has = (p) => (KEY_ENVS[p] ?? []).some((n) => String(env?.[n] ?? "").trim() !== "");
  const order = [...seat.prefer, ...Object.keys(seat.routes)].filter((p) => Object.hasOwn(seat.routes, p));
  return order.find(has) ?? null;
}

// Asks for a role, not a vendor. Picks the first seat in the role's list that has a usable key and, when ownerFamily is given,
// is from a different family; falls back to a same-family seat (flagged) and to absent. Never invents a seat.
export function resolveRole(roster, role, env = {}, { ownerFamily } = {}) {
  if (typeof role !== "string" || !Object.hasOwn(roster.roles ?? {}, role)) bad(`unknown role ${role}`);
  const usable = roster.roles[role].map((name) => ({ name, seat: roster.seats[name], provider: seatProvider(roster.seats[name], env) })).filter((c) => c.provider);
  if (usable.length === 0) return { absent: true, role };
  const has = typeof ownerFamily === "string" && ownerFamily !== "";
  const pick = (has && usable.find((c) => c.seat.family !== ownerFamily)) || usable[0];
  const same = has && pick.seat.family === ownerFamily;
  return { role, seat: pick.name, provider: pick.provider, family: pick.seat.family, same_family: same, cross_family: has && !same };
}
