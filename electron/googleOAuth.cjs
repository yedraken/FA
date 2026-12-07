// Google OAuth 2.0 Authorization Code + PKCE (S256) via system browser + 127.0.0.1 loopback server.
// Fully compliant with Google's OAuth 2.0 "secure-response-handling" policy for Desktop apps
// (no embedded WebView, no app:// origin, works directly with "Desktop app" OAuth Client IDs).

const http = require("node:http");
const crypto = require("node:crypto");

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const DEFAULT_SCOPE = "https://www.googleapis.com/auth/drive.file";

function base64UrlEncode(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createPkcePair() {
  const verifier = base64UrlEncode(crypto.randomBytes(32));
  const challenge = base64UrlEncode(crypto.createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

function buildAuthUrl({ clientId, redirectUri, scope, codeChallenge, state, prompt }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scope || DEFAULT_SCOPE,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    state,
    access_type: "offline",
    prompt: prompt || "select_account consent",
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

function htmlPage(title, body, ok) {
  const accent = ok ? "#16a34a" : "#dc2626";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title} — Medical Question Bank (MQB)</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; max-width: 460px; width: 100%; padding: 28px; box-shadow: 0 10px 25px rgba(15, 23, 42, 0.08); text-align: center; }
    .badge { display: inline-block; padding: 6px 12px; border-radius: 999px; font-weight: 600; font-size: 13px; color: #fff; background: ${accent}; margin-bottom: 14px; }
    h1 { font-size: 20px; margin: 0 0 10px; }
    p { font-size: 14px; color: #475569; line-height: 1.5; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${ok ? "Connected" : "Sign-in Failed"}</div>
    <h1>${title}</h1>
    <p>${body}</p>
  </div>
</body>
</html>`;
}

async function exchangeAuthCode({ clientId, clientSecret, code, codeVerifier, redirectUri }, fetchImpl) {
  const params = new URLSearchParams({
    client_id: clientId,
    code,
    code_verifier: codeVerifier,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
  });
  if (clientSecret && clientSecret.trim()) {
    params.set("client_secret", clientSecret.trim());
  }

  const res = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }

  if (!res.ok || !json.access_token) {
    const desc = json.error_description || json.error || text.slice(0, 200) || `HTTP ${res.status}`;
    if (/client_secret/i.test(desc)) {
      throw new Error(
        "Google requires your Desktop app Client Secret alongside the Client ID. Paste the Client Secret from Google Cloud Console (Credentials → your Desktop OAuth client) and try again.",
      );
    }
    throw new Error(`Google token exchange failed: ${desc}`);
  }

  const expiresIn = Number(json.expires_in) || 3500;
  return {
    accessToken: String(json.access_token),
    refreshToken: json.refresh_token ? String(json.refresh_token) : undefined,
    expiresAt: Date.now() + expiresIn * 1000,
    scope: json.scope ? String(json.scope) : undefined,
  };
}

async function refreshDesktopToken({ clientId, clientSecret, refreshToken }, deps = {}) {
  const fetchImpl = deps.fetch || globalThis.fetch;
  const cid = String(clientId || "").trim();
  const rt = String(refreshToken || "").trim();
  if (!cid || !rt) throw new Error("Missing clientId or refreshToken.");

  const params = new URLSearchParams({
    client_id: cid,
    refresh_token: rt,
    grant_type: "refresh_token",
  });
  if (clientSecret && String(clientSecret).trim()) {
    params.set("client_secret", String(clientSecret).trim());
  }

  const res = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }

  if (!res.ok || !json.access_token) {
    const desc = json.error_description || json.error || `HTTP ${res.status}`;
    throw new Error(`Google token refresh failed: ${desc}`);
  }
  const expiresIn = Number(json.expires_in) || 3500;
  return {
    accessToken: String(json.access_token),
    refreshToken: json.refresh_token ? String(json.refresh_token) : rt,
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

async function startDesktopOAuth(opts = {}, deps = {}) {
  const clientId = String(opts.clientId || "").trim();
  const clientSecret = String(opts.clientSecret || "").trim();
  const scope = String(opts.scope || DEFAULT_SCOPE).trim();
  const prompt = opts.prompt || "select_account consent";
  const timeoutMs = Math.min(300_000, Math.max(30_000, Number(opts.timeoutMs) || 180_000));

  if (!clientId) {
    throw new Error("Enter your Google OAuth Desktop Client ID first.");
  }
  const openExternal = deps.openExternal;
  const fetchImpl = deps.fetch || globalThis.fetch;
  if (typeof openExternal !== "function") {
    throw new Error("Desktop browser launcher is unavailable.");
  }

  const { verifier, challenge } = createPkcePair();
  const expectedState = base64UrlEncode(crypto.randomBytes(16));

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        server.close();
      } catch {
        /* ignore */
      }
      if (err) reject(err);
      else resolve(value);
    };

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        if (reqUrl.pathname !== "/oauth2callback") {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not found");
          return;
        }
        const error = reqUrl.searchParams.get("error");
        const errorDesc = reqUrl.searchParams.get("error_description");
        const code = reqUrl.searchParams.get("code");
        const state = reqUrl.searchParams.get("state");

        if (error) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(htmlPage("Google Sign-In Cancelled", `${errorDesc || error}. You can close this tab and return to MQB.`, false));
          finish(new Error(errorDesc || `Google sign-in returned: ${error}`));
          return;
        }
        if (!code || state !== expectedState) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(htmlPage("Invalid OAuth Response", "Security state mismatch or missing authorization code. Please try again from MQB.", false));
          finish(new Error("OAuth state mismatch or missing authorization code."));
          return;
        }

        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;

        try {
          const tokens = await exchangeAuthCode(
            { clientId, clientSecret, code, codeVerifier: verifier, redirectUri },
            fetchImpl,
          );
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            htmlPage(
              "Signed in to Medical Question Bank",
              "Google Drive is now connected. You can close this browser tab and return to MQB.",
              true,
            ),
          );
          finish(null, tokens);
        } catch (exchangeErr) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            htmlPage(
              "Could Not Complete Sign-In",
              `${exchangeErr.message || "Token exchange failed."}. Return to MQB for details.`,
              false,
            ),
          );
          finish(exchangeErr);
        }
      } catch (e) {
        finish(e);
      }
    });

    server.on("error", (err) => finish(err));

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr !== "object") {
        finish(new Error("Could not bind local OAuth callback port."));
        return;
      }
      const redirectUri = `http://127.0.0.1:${addr.port}/oauth2callback`;
      const authUrl = buildAuthUrl({
        clientId,
        redirectUri,
        scope,
        codeChallenge: challenge,
        state: expectedState,
        prompt,
      });

      timer = setTimeout(() => {
        finish(new Error("Google sign-in timed out. Complete sign-in in your browser and try again."));
      }, timeoutMs);

      Promise.resolve(openExternal(authUrl)).catch((err) => {
        finish(new Error(`Could not open system browser: ${err?.message || err}`));
      });
    });
  });
}

module.exports = {
  createPkcePair,
  buildAuthUrl,
  startDesktopOAuth,
  refreshDesktopToken,
};
