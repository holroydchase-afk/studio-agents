// The Messages protocol for tools/agent-runner.mjs (docs/product/SPEC-MVP-ANTHROPIC.md 3.1, 3.2, section 10): request and reply shape only.
// agent-runner.mjs stays free of vendor and model words (RC-11: providers swap by config), so everything that names this vendor lives here and
// the runner reaches it through the registry in agent-protocols.mjs by the provider's `protocol` string.
// A protocol object: name, family, toolSpec(tool), url(base), headers(key), body({config, messages}), usage(body), parse(body, {stripThink}),
// assistantMessage(text, calls), cut(reason), cutField, toolResults([{id, content, isError}]), systemInMessages, checkModel(model, family, bad).
export const NAME = "anthropic-messages";
export const FAMILY = "anthropic";
export const DEFAULT_MAX_TOKENS = 8192;
// UNVERIFIED value (DRV-96): the Messages API has used this version string.
const VERSION = "2023-06-01";
const MODEL_PREFIX = "claude-";

const count = (v) => Number.isInteger(v) && v >= 0;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const inputOf = (a) => { try { const v = typeof a === "string" ? JSON.parse(a || "{}") : a; return isObj(v) ? v : {}; } catch { return {}; } };

// Usage as { input, output } whole token counts, or null (a reply with no usable usage is "no-usage", never a free call).
// Cache token counts, when present, are charged as input: reads at the plain price (they cost less, so that overstates), and cache WRITES at twice
// the plain price (the dearest write multiplier, the 1-hour cache; PS-R27: a plain-input charge would undercharge them). The request never asks for caching.
export function messagesUsage(body) {
  const u = body && body.usage;
  if (!u || !count(u.input_tokens) || !count(u.output_tokens)) return null;
  let input = u.input_tokens;
  for (const [k, mult] of [["cache_creation_input_tokens", 2], ["cache_read_input_tokens", 1]]) if (u[k] !== undefined && u[k] !== null) { if (!count(u[k])) return null; input += mult * u[k]; }
  return { input, output: u.output_tokens };
}

export const protocol = {
  name: NAME,
  family: FAMILY,
  systemInMessages: false,
  cutField: "stop_reason",
  toolSpec: (t) => ({ name: t.name, description: t.description, input_schema: t.parameters }),
  url: (base) => `${base}/v1/messages`,
  headers: (key) => ({ "Content-Type": "application/json", "x-api-key": key, "anthropic-version": VERSION }),
  body: ({ config, messages }) => ({ model: config.model, max_tokens: config.max_tokens ?? DEFAULT_MAX_TOKENS, ...(config.system_prompt ? { system: config.system_prompt } : {}), messages }),
  usage: messagesUsage,
  // -> { text, calls, reason } with calls shaped {id, type, function: {name, arguments}}, or { error } (a fixed word, never reply text).
  parse(body, { stripThink }) {
    const blocks = Array.isArray(body.content) ? body.content.filter((b) => b && typeof b === "object") : null;
    if (!blocks) return { error: "no message" };
    // thinking blocks are dropped like <think> text; only text and tool_use blocks are kept
    const text = stripThink(blocks.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join(""));
    const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: b.input } }));
    return { text, calls, reason: body.stop_reason };
  },
  assistantMessage: (text, calls) => ({
    role: "assistant",
    content: [...(text ? [{ type: "text", text }] : []), ...calls.map((c) => ({ type: "tool_use", id: c.id, name: c.function && c.function.name, input: inputOf(c.function && c.function.arguments) }))],
  }),
  cut: (reason) => reason === "max_tokens" || reason === "refusal",
  // Every tool_result of one step goes back in ONE user message.
  toolResults: (items) => [{ role: "user", content: items.map((x) => ({ type: "tool_result", tool_use_id: x.id, content: x.content, ...(x.isError ? { is_error: true } : {}) })) }],
  // A claude- model id under any declared family but this one is a mislabel (DRV-93): refused, so the grader family check can be trusted.
  checkModel(model, family, bad) {
    if (typeof model === "string" && model.startsWith(MODEL_PREFIX) && family !== undefined && family !== FAMILY) bad(`a ${MODEL_PREFIX} model is family ${FAMILY}, not "${String(family).replace(/[^\w.-]/g, "?").slice(0, 40)}"`);
  },
};
export default protocol;
