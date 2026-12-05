// FDP/M4.4: the run's result is its own bubble, apart from the live timeline bubble (see src/split-result.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { splitResult } from "../src/split-result.ts";

const part = (id, kind = "InfoCard") => ({ type: "component", kind, payload: {}, fallbackText: id, ...(id ? { id } : {}) });
const msg = (parts, status = "done") => ({ id: "m1", role: "assistant", parts, status, at: 1 });

test("FDP/M4.4 a finished run splits after the timeline card: timeline bubble, then a result bubble with its buttons under the headline", () => {
  const out = splitResult([msg([part(), part("timeline-1"), part(), part(), part(), part("r-buttons", "ChoiceButtons")])]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].parts.map((p) => p.id), [undefined, "timeline-1"]);
  assert.equal(out[1].id, "m1-result");
  assert.equal(out[1].parts[1].id, "r-buttons", "Copy sits right under the headline");
  assert.equal(out[1].parts.length, 4);
});

test("FDP/M4.4 while the reply is still streaming the result bubble is held back, so it arrives whole", () => {
  const out = splitResult([msg([part("timeline-1"), part()], "streaming")]);
  assert.equal(out.length, 1);
  assert.equal(out[0].status, "done");
});

test("FDP/M4.4 messages with no timeline, or nothing after it, are left alone", () => {
  const a = msg([part(), part()]);
  const b = msg([part("timeline-1")]);
  assert.deepEqual(splitResult([a, b]), [a, b]);
});
