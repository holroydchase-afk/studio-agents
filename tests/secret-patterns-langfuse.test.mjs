// OT-S8 (P2): Langfuse key shapes (pk-lf-<uuid>, sk-lf-<uuid>) are caught by the shared secret list and by check-private.
// Fixtures are assembled at runtime so this file holds nothing key-shaped.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = (n) => import(pathToFileURL(path.join(ROOT, "tools", n)).href);
const uuid = () => ["0f3a9c21", "7b4d", "4e1a", "9c55", "d2e8a1b6c3f4"].join("-");
const pk = () => ["pk", "lf", uuid()].join("-");
const sk = () => ["sk", "lf", uuid()].join("-");

test("OT-S8 SECRET_LINE flags pk-lf- and sk-lf- Langfuse keys, bare and in prose, and not look-alikes", async () => {
  const { SECRET_LINE } = await mod("secret-patterns.mjs");
  const hit = (s) => SECRET_LINE.some((re) => re.test(s));
  for (const k of [pk(), sk()]) {
    assert.ok(hit(k), "bare " + k.slice(0, 6));
    assert.ok(hit(`see ${k} for the project`), "in prose " + k.slice(0, 6));
    assert.ok(hit(`"${k}"`), "quoted " + k.slice(0, 6));
  }
  for (const ok of ["pk-lf-short", "the pk-lf- prefix", "spk-lf-" + "a".repeat(8), "tsk-lf-" + "a".repeat(8)]) assert.ok(!hit(ok), "look-alike " + ok);
});

test("OT-S8 check-private scanText flags both Langfuse key shapes with a masked match", async () => {
  const { scanText } = await mod("check-private.mjs");
  for (const k of [pk(), sk()]) {
    const f = scanText(`LANGFUSE_KEY_NOTE ${k}\n`, {});
    assert.ok(f.length >= 1, "flagged " + k.slice(0, 6));
    assert.equal(f[0].line, 1);
    assert.ok(!JSON.stringify(f).includes(uuid()), "match is masked");
  }
  assert.deepEqual(scanText("pk-lf-short and nothing else\n", {}), []);
});
