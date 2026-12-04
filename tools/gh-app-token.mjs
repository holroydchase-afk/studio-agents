#!/usr/bin/env node
// A GitHub App's installation token, minted with node:crypto only (SPEC-REPO-SETTINGS, RSA-18 to RSA-20).
// createAppJwt signs an RS256 App JWT (life 9 minutes, issued 60 s in the past for clock drift).
// mintInstallationToken looks up the App's installation on one repo and mints a one-hour token limited to that repo.
// Errors name APP_ID or APP_PRIVATE_KEY, never their values. Plain Node, no dependencies.
import { createPrivateKey, sign } from "node:crypto";

const API = "https://api.github.com";
const b64url = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");

/** Accepts a PEM with real newlines or with the two characters backslash and n (how a secret store often keeps it). */
function loadKey(raw) {
  if (typeof raw !== "string" || raw.trim() === "") throw new Error("APP_PRIVATE_KEY is empty");
  try {
    const key = createPrivateKey(raw.trim().replace(/\\n/g, "\n"));
    if (key.asymmetricKeyType !== "rsa") throw new Error("not rsa");
    return key;
  } catch {
    throw new Error("APP_PRIVATE_KEY is not a valid RSA private key in PEM form");
  }
}

export function createAppJwt({ appId, privateKey, now = Date.now }) {
  if (appId === undefined || appId === null || String(appId).trim() === "") throw new Error("APP_ID is missing");
  const key = loadKey(privateKey);
  const sec = Math.floor(now() / 1000);
  const head = b64url({ alg: "RS256", typ: "JWT" });
  const body = b64url({ iat: sec - 60, exp: sec + 540, iss: String(appId).trim() });
  const sig = sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key).toString("base64url");
  return `${head}.${body}.${sig}`;
}

export async function mintInstallationToken({ appId, privateKey, owner, repo, fetch = globalThis.fetch, now = Date.now, onSecret = () => {} }) {
  const jwt = createAppJwt({ appId, privateKey, now });
  onSecret(jwt);
  const headers = { Authorization: `Bearer ${jwt}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const look = await fetch(`${API}/repos/${owner}/${repo}/installation`, { method: "GET", headers });
  if (look.status === 404) throw new Error(`app not installed on ${owner}/${repo}`);
  if (look.status === 401) throw new Error("GitHub rejected the App credentials: check APP_ID and APP_PRIVATE_KEY (HTTP 401)");
  if (!look.ok) throw new Error(`installation lookup for ${owner}/${repo} failed (HTTP ${look.status})`);
  const inst = await look.json();
  if (!inst || !inst.id) throw new Error(`installation lookup for ${owner}/${repo} returned no id`);
  const res = await fetch(`${API}/app/installations/${inst.id}/access_tokens`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ repositories: [repo] }),
  });
  if (res.status === 401) throw new Error("GitHub rejected the App credentials: check APP_ID and APP_PRIVATE_KEY (HTTP 401)");
  if (!res.ok) throw new Error(`token mint for ${owner}/${repo} failed (HTTP ${res.status})`);
  const out = await res.json();
  if (!out || typeof out.token !== "string" || !out.token) throw new Error(`token mint for ${owner}/${repo} returned no token`);
  onSecret(out.token);
  return out.token;
}
