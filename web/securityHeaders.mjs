/**
 * Response headers for every console route. The CSP is the backstop behind
 * escaping: sensor strings (SSIDs, device names) are attacker-chosen, so even
 * if one ever reached markup, script could not load from elsewhere or phone
 * home anywhere but the sensor API.
 *
 * script-src keeps 'unsafe-inline' because Next streams inline bootstrap
 * scripts and the theme is applied by an inline script before first paint; a
 * nonce would force every page to render dynamically. 'unsafe-eval' is added
 * only for the dev server (React debugging needs it).
 * Author: gurvinny
 */

/** http(s) origin of the sensor API, plus its WebSocket twin. */
export function apiOrigins(apiBase) {
  const u = new URL(apiBase);
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error(`API base must be http(s): ${apiBase}`);
  }
  return [u.origin, `${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}`];
}

export function contentSecurityPolicy(apiBase, { dev = false } = {}) {
  const directives = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...apiOrigins(apiBase)],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`).join("; ");
}

export function securityHeaders(apiBase, opts = {}) {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(apiBase, opts) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), usb=(), serial=(), bluetooth=()" },
  ];
}
