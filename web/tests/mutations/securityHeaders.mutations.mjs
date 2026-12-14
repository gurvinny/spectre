// Console response headers: CSP and hardening headers on every route.
export const TARGET = "securityHeaders.mjs";
export const TESTS = "src/lib/securityHeaders.test.ts";
export const MUTATIONS = [
  ["no-scheme-check", '  if (u.protocol !== "http:" && u.protocol !== "https:") {', "  if (false) {", "a non-http API base is refused"],
  ["ws-always", '`${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}`', '`ws://${u.host}`', "the API origin and its websocket are the only extra connect targets"],
  ["connect-anywhere", '"connect-src": ["\'self\'", ...apiOrigins(apiBase)],', '"connect-src": ["\'self\'", "*", ...apiOrigins(apiBase)],', "the API origin and its websocket are the only extra connect targets"],
  ["default-wide", '"default-src": ["\'self\'"],', '"default-src": ["*"],', "no framing, plugins, foreign scripts or base rewrites"],
  ["framable", '"frame-ancestors": ["\'none\'"],', '"frame-ancestors": ["*"],', "no framing, plugins, foreign scripts or base rewrites"],
  ["objects", '"object-src": ["\'none\'"],', '"object-src": ["\'self\'"],', "no framing, plugins, foreign scripts or base rewrites"],
  ["no-base", '    "base-uri": ["\'self\'"],\n', "", "no framing, plugins, foreign scripts or base rewrites"],
  ["no-form-action", '    "form-action": ["\'self\'"],\n', "", "no framing, plugins, foreign scripts or base rewrites"],
  ["eval-always", "...(dev ? [\"'unsafe-eval'\"] : [])", "\"'unsafe-eval'\"", "eval is allowed only on the dev server"],
  ["eval-never", "...(dev ? [\"'unsafe-eval'\"] : [])", "...[]", "eval is allowed only on the dev server"],
  ["no-nosniff", '    { key: "X-Content-Type-Options", value: "nosniff" },\n', "", "hardening headers ride along with the CSP"],
  ["no-xfo", '    { key: "X-Frame-Options", value: "DENY" },\n', "", "hardening headers ride along with the CSP"],
  ["referrer-leak", '"no-referrer"', '"unsafe-url"', "hardening headers ride along with the CSP"],
  ["no-coop", '    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },\n', "", "hardening headers ride along with the CSP"],
  ["camera-open", "camera=(), ", "", "hardening headers ride along with the CSP"],
  ["csp-ignores-opts", "contentSecurityPolicy(apiBase, opts)", "contentSecurityPolicy(apiBase, { dev: true })", "hardening headers ride along with the CSP"],
];
