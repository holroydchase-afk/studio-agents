// What the DRV-37 unconfined control may require of the probe, given the host's Yama ptrace_scope (the test owner's rule, DRV-37).
// environ and cmdline of a same-uid ancestor are readable whatever Yama says, so they are ALWAYS required.
// An ancestor's /proc/PID/mem and another process's /proc/PID/fd need ptrace access: Yama above 0 blocks them even for an
// unconfined same-uid process (a GitHub runner has scope 1+), so they are required only when Yama is absent or 0.
// Pure: no I/O except through the injected `read`, so the rule itself is testable (DRV-37b).
import { readFileSync } from "node:fs";

export const YAMA_FILE = "/proc/sys/kernel/yama/ptrace_scope";

// -> { raw, scope } ; scope is a number, or null when Yama is absent (file unreadable) . An unparsable value is returned as NaN.
export function readYamaScope(read = (f) => readFileSync(f, "utf8")) {
  let raw;
  try { raw = read(YAMA_FILE); } catch { return { raw: null, scope: null }; }
  const text = String(raw).trim();
  return { raw: text, scope: /^[0-9]+$/.test(text) ? Number(text) : NaN };
}

// Fail strict: only an absent file or an exact 0 relaxes nothing; any value above 0 relaxes mem and fd. NaN (garbage) is NOT relaxed.
export function controlRequirements({ scope }) {
  const yamaBlocks = typeof scope === "number" && Number.isInteger(scope) && scope > 0;
  return { environ: true, cmdline: true, mem: !yamaBlocks, fd: !yamaBlocks, yamaBlocks, label: scope === null ? "absent (no yama)" : String(scope) };
}
