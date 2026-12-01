// The app's own check: the production adapter turns an idea into one pretend result message, and never imports a fake chat adapter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPretendPipelineAdapter } from "../src/pretend-pipeline.adapter.ts";

test("adapter streams the pretend result and ends with done", async () => {
  const text = "A pantry list app for my wife. She can add items, check them off and share the list with me. She keeps forgetting what we already have at home.";
  const messages = [{ id: "1", role: "user", parts: [{ type: "text", text }], status: "done", at: 0 }];
  const events = [];
  for await (const e of createPretendPipelineAdapter().stream({ messages, signal: new AbortController().signal })) events.push(e);
  assert.equal(events.at(-1).type, "done");
  assert.match(events[0].text, /Built/);
});

test("adapter source never imports a fake", () => {
  const src = readFileSync(new URL("../src/pretend-pipeline.adapter.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /from\s+["'][^"']*fake[^"']*["']/i);
});
