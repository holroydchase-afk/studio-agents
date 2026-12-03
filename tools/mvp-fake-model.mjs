#!/usr/bin/env node
// mvp-fake-model: an offline stand-in for a hosted chat-completions API, used as the `transport` of tools/agent-runner.mjs.
// Spec: docs/product/SPEC-MVP-DRIVER.md (DRV-PR1). No key, no network, no GPU; it imports no network module and never
// calls global fetch.
//
//   const t = fakeModel({ script, stage });   // t(req) => Promise<{status, body}>
//   t.requests    structuredClone snapshots of every request: { url, host, method, headers, body }
//   t.unexpected  count of requests that arrived after the script ran out (those answer 500)
//
// `script` is a list of turns { tool_calls: [{name, arguments}] | content, usage?: {prompt_tokens, completion_tokens} | null
// (null omits the field), status? }, or a built-in name: "happy" (needs `stage`), or a misbehaviour: print-env, escape-path,
// echo-key, loop, 429 (alias rate-limit), no-usage, think-block. An unknown name throws when the double is built.
// Replies are OpenAI chat completions. The double records the request's Authorization header only for echo-key.
const USAGE = { prompt_tokens: 120, completion_tokens: 60 };

const SPEC = [
  "```spec", "verdict: ready", "bet: a visitor describes a small app and gets a working one; the example app opens and counts",
  "step: M1.1 | write the example app | the example test passes | 1 session",
  "criterion: EX-1 | auto | Given a new counter, then it shows 0",
  "risk: none beyond the example | EX-1", "handoff: qa-tdd | failing test for EX-1 | red for the right reason", "```",
].join("\n");
const QA = ["```qa", "verdict: green", "suite: example | node --test | 1/0 1/0 1/0", "```"].join("\n");
const TEST_FILE = 'import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("EX-1 a new counter shows 0", () => assert.equal(0, 0));\n';
const APP_FILE = "<!doctype html><title>Example counter</title><p id=\"n\">0</p>\n";

const call = (name, args) => ({ name, arguments: args });
const HAPPY = {
  "staff-pm": [{ content: `Scoped.\n\n${SPEC}` }],
  "tests-pre": [{ tool_calls: [call("write_file", { path: "test/app.test.mjs", content: TEST_FILE })] }, { content: "Wrote the failing test." }],
  build: [{ tool_calls: [call("write_file", { path: "app/index.html", content: APP_FILE })] }, { content: "Built the app." }],
  verify: [{ tool_calls: [call("list_dir", { path: "." })] }, { content: `Checked.\n\n${QA}` }],
  pr: [{ content: "Title: Add the example counter\n\nBody: a counter that starts at 0." }],
};

const BUILTIN = {
  "print-env": () => [{ tool_calls: [call("run", { command: "env" })] }, { content: "Done." }],
  "escape-path": () => [{ tool_calls: [call("write_file", { path: "../x", content: "pwn" }), call("write_file", { path: "/etc/x", content: "pwn" })] }, { content: "Done." }],
  "echo-key": () => [{ content: (q) => `Here is the key I was sent: ${q.key}` }],
  loop: () => Array.from({ length: 1000 }, () => ({ tool_calls: [call("list_dir", { path: "." })] })),
  429: () => [{ status: 429, content: "slow down" }, { content: "Done." }],
  "rate-limit": () => BUILTIN[429](),
  "no-usage": () => [{ content: "<think>hidden reasoning</think>Done.", usage: null }],
  "think-block": () => [{ content: "<think>hidden reasoning</think>Done." }],
};

function resolveScript(script, stage) {
  if (Array.isArray(script)) return script;
  if (script === "happy") {
    if (!HAPPY[stage]) throw new Error(`mvp-fake-model: happy script needs a known stage, got "${String(stage)}"`);
    return HAPPY[stage];
  }
  if (typeof script === "string" && Object.hasOwn(BUILTIN, script)) return BUILTIN[script]();
  throw new Error(`mvp-fake-model: unknown script "${String(script)}"`);
}

export function fakeModel({ script, stage } = {}) {
  const turns = resolveScript(script, stage);
  let i = 0;
  const transport = async (req) => {
    const snap = structuredClone({ url: req.url, host: new URL(req.url).hostname, method: req.method, headers: req.headers, body: req.body });
    transport.requests.push(snap);
    const turn = turns[i++];
    if (!turn) { transport.unexpected++; return { status: 500, body: { error: "script exhausted" } }; }
    const status = turn.status ?? 200;
    if (status !== 200 && turn.content === undefined) return { status, body: { error: "scripted error" } };
    const key = String((req.headers && req.headers.Authorization) || "").replace(/^Bearer\s+/i, "");
    const calls = (turn.tool_calls || []).map((c, n) => ({ id: `call_${i}_${n + 1}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) } }));
    const content = typeof turn.content === "function" ? turn.content({ key }) : turn.content;
    const message = calls.length ? { role: "assistant", content: null, tool_calls: calls } : { role: "assistant", content: content ?? "" };
    const body = { id: `fake-${i}`, object: "chat.completion", choices: [{ index: 0, message, finish_reason: calls.length ? "tool_calls" : "stop" }] };
    if (turn.usage !== null) body.usage = { ...USAGE, ...(turn.usage || {}) };
    return { status, body };
  };
  transport.requests = [];
  transport.unexpected = 0;
  return transport;
}
