// roster-preset: the shipped roster (hosts/roster.preset.json) is the single source of truth for seats, model ids,
// families, labels and price ceilings (D7). An override file layers over it; nothing here touches the network.
// Pure Node, only node: imports. Exports: loadPreset, mergeRoster, resolveSeat, cardFamilies, loadRoster.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PRESET_FILE = fileURLToPath(new URL("../hosts/roster.preset.json", import.meta.url));
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const NAME = /^[a-z][a-z0-9-]*$/;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const bad = (why) => { throw new Error(`roster: ${why}`); };

export const loadPreset = () => clone(JSON.parse(readFileSync(PRESET_FILE, "utf8")));

// Layers an override over a preset and returns a new roster; either side is left untouched. Anything unknown or
// malformed throws before a single field is applied.
export function mergeRoster(preset, override) {
  if (!plain(override)) bad("override must be a JSON object");
  const out = clone(preset);
  for (const k of Object.keys(override)) if (!["seats", "ceiling_usd_per_m", "version", "note"].includes(k)) bad(`unknown override key ${k}`);
  if (override.ceiling_usd_per_m !== undefined) {
    const c = override.ceiling_usd_per_m;
    if (!plain(c)) bad("ceiling_usd_per_m must be an object");
    for (const [k, v] of Object.entries(c)) {
      if (!["in", "out"].includes(k) || typeof v !== "number" || !Number.isFinite(v) || v <= 0) bad("ceiling_usd_per_m in/out must be positive numbers");
      out.ceiling_usd_per_m[k] = v;
    }
  }
  for (const [name, patch] of Object.entries(override.seats ?? {})) {
    if (!Object.hasOwn(out.seats, name)) bad(`unknown seat ${name}`);
    if (!plain(patch)) bad(`seat ${name} must be an object`);
    const seat = out.seats[name];
    for (const [k, v] of Object.entries(patch)) {
      if (k === "family") { if (typeof v !== "string" || !NAME.test(v)) bad(`seat ${name} family must be a short lowercase name`); seat.family = v; }
      else if (k === "label") { if (typeof v !== "string" || !/^by:[a-z0-9-]+$/.test(v)) bad(`seat ${name} label must look like by:name`); seat.label = v; }
      else if (k === "prefer") { if (!Array.isArray(v) || v.some((p) => typeof p !== "string")) bad(`seat ${name} prefer must be a list`); seat.prefer = [...v]; }
      else if (k === "routes") {
        if (!plain(v)) bad(`seat ${name} routes must be an object`);
        for (const [prov, r] of Object.entries(v)) {
          if (!plain(r)) bad(`route ${prov} must be an object`);
          const cur = (seat.routes[prov] ??= { verified: false });
          for (const [rk, rv] of Object.entries(r)) {
            if (rk === "model_id") { if (typeof rv !== "string" || !MODEL_ID.test(rv) || rv.includes("..")) bad(`bad model id for ${name}/${prov}`); cur.model_id = rv; }
            else if (rk === "verified") { if (typeof rv !== "boolean") bad("verified must be true or false"); cur.verified = rv; }
            else bad(`unknown route key ${rk}`);
          }
          if (!cur.model_id) bad(`route ${name}/${prov} needs a model_id`);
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
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { bad("override file could not be read as JSON"); }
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
