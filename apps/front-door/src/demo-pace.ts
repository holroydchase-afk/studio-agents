// A way to slow the pretend run down, for the screenshot script only (docs/evals/front-door-topbar). Opening the page with
// "?pace=<milliseconds>" makes the run wait that long on every polled state, so a camera can catch a row mid-run. Without the
// flag nothing changes. It reads the page address only, stores nothing, and caps the wait.
const MAX_PACE_MS = 5000;

export function demoSlowdown(search: string | undefined = (globalThis as { location?: { search?: string } }).location?.search): ((ms: number) => Promise<void>) | undefined {
  const ms = Number(new URLSearchParams(search ?? '').get('pace'));
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  const wait = Math.min(ms, MAX_PACE_MS);
  return (pause: number) => new Promise<void>((resolve) => { setTimeout(resolve, pause > 0 ? wait : 0); });
}
