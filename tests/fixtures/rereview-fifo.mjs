// Helper for tests/mvp-driver-rereview.test.mjs (DRV-65): a run in which a generated file app/package.json is a FIFO. Run as a child process
// because a blocked driver cannot be timed out from inside the same event loop. Prints "finished ..." when the driver returns.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { rig } from "./mvp-driver-kit.mjs";

globalThis.fetch = () => { throw new Error("network is off in tests"); };
const r = rig({ hooks: { after: async (stage, n) => {
  if (stage !== "build" || n !== 1) return;
  const app = join(r.root, "ideas", r.slug, "app");
  mkdirSync(app, { recursive: true });
  rmSync(join(app, "package.json"), { force: true });
  spawnSync("mkfifo", [join(app, "package.json")]);
} } });
const res = await r.run();
process.stdout.write(`finished ${JSON.stringify({ outcome: res.outcome, stop: res.stop_reason })}\n`);
