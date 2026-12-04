// One-time setup page for the studio's repo-settings GitHub App (SPEC-REPO-SETTINGS, RSA-22, RSA-23).
// GitHub's "App manifest" flow: this page posts the manifest to GitHub, GitHub sends you back here with a one-time code,
// and the page trades the code for the App ID and private key. The key is never rendered: it is held in a closure and copied straight to the clipboard
// (PS-R3), so nothing that reads the page sees it. It goes nowhere else: not to storage, not to the console, not to any host but api.github.com.
// The manifest below must equal manifest.json (a test checks that); it is inline because the page may only talk to api.github.com.

export const MANIFEST = {
  name: "Studio repo settings",
  url: "https://github.com/holroydchase-afk/studio-agents",
  public: false,
  default_events: [],
  default_permissions: { administration: "write", pages: "write", environments: "write", contents: "read", metadata: "read" },
};
const STATE_KEY = "app-manifest-state";

export async function init({ document, location, fetch, sessionStorage, crypto, navigator, history }) {
  const $ = (id) => document.getElementById(id);
  const status = $("status");
  const say = (text) => { status.textContent = text; };
  const params = new URLSearchParams(location.search);
  const code = params.get("code");

  if (!code) {
    const gen = crypto ?? globalThis.crypto;
    const state = gen.randomUUID();
    sessionStorage.setItem(STATE_KEY, state);
    $("manifest").value = JSON.stringify({ ...MANIFEST, redirect_url: location.origin + location.pathname });
    $("start").setAttribute("action", `https://github.com/settings/apps/new?state=${encodeURIComponent(state)}`);
    $("start-box").hidden = false;
    $("result-box").hidden = true;
    say("Ready. Tap Create GitHub App.");
    return;
  }

  $("start-box").hidden = true;
  const saved = sessionStorage.getItem(STATE_KEY);
  const state = params.get("state");
  if (!state || !saved || state !== saved) {
    say("The state does not match, so nothing was sent. Reload this page without the code in the address and start again.");
    return;
  }
  let res;
  try {
    res = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, { method: "POST", headers: { Accept: "application/vnd.github+json" } });
  } catch {
    say("Could not reach GitHub. Check your connection and reload.");
    return;
  }
  if (res.status === 404) { say("That code was used or expired. Reload this page without the code in the address and start again."); return; }
  if (!res.ok) { say(`GitHub answered with an error (HTTP ${res.status}). Start again.`); return; }
  const app = await res.json();
  sessionStorage.removeItem?.(STATE_KEY);
  history?.replaceState?.(null, "", location.pathname);
  $("app-id").textContent = String(app.id);
  let pem = typeof app.pem === "string" ? app.pem : null;
  if (app.slug) $("install").setAttribute("href", `https://github.com/apps/${encodeURIComponent(app.slug)}/installations/new`);
  $("result-box").hidden = false;
  $("copy").addEventListener("click", async () => {
    if (!pem) { say("The key was already copied and cleared. If you lost it, delete this App in GitHub and start again."); return; }
    try {
      await navigator.clipboard.writeText(pem);
      pem = null;
      say("Key copied. Paste it into the APP_PRIVATE_KEY secret now, then clear your clipboard.");
    } catch {
      say("Your browser blocked the copy. Tap Copy the key again.");
    }
  });
  say("App created. Do steps 2 and 3 below.");
}

if (typeof document !== "undefined" && typeof document.getElementById === "function") {
  init({ document, location, fetch: globalThis.fetch.bind(globalThis), sessionStorage, crypto: globalThis.crypto, navigator, history });
}
