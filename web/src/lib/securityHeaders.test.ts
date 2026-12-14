/**
 * Console response headers: the CSP confines script and network to the console
 * and its sensor API.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { apiOrigins, contentSecurityPolicy, securityHeaders } from "../../securityHeaders.mjs";

const directive = (csp: string, name: string): string[] => {
  const d = csp.split("; ").find((p) => p.split(" ")[0] === name);
  assert.ok(d, `missing ${name}`);
  return d.split(" ").slice(1);
};

test("the API origin and its websocket are the only extra connect targets", () => {
  assert.deepEqual(apiOrigins("http://192.0.2.5:8100/ignored/path"), ["http://192.0.2.5:8100", "ws://192.0.2.5:8100"]);
  assert.deepEqual(apiOrigins("https://spectre.example"), ["https://spectre.example", "wss://spectre.example"]);
  const csp = contentSecurityPolicy("http://192.0.2.5:8100");
  assert.deepEqual(directive(csp, "connect-src"), ["'self'", "http://192.0.2.5:8100", "ws://192.0.2.5:8100"]);
});

test("a non-http API base is refused", () => {
  assert.throws(() => apiOrigins("javascript:alert(1)"));
  assert.throws(() => apiOrigins("ftp://192.0.2.5"));
});

test("no framing, plugins, foreign scripts or base rewrites", () => {
  const csp = contentSecurityPolicy("http://192.0.2.5:8100");
  assert.deepEqual(directive(csp, "default-src"), ["'self'"]);
  assert.deepEqual(directive(csp, "frame-ancestors"), ["'none'"]);
  assert.deepEqual(directive(csp, "object-src"), ["'none'"]);
  assert.deepEqual(directive(csp, "base-uri"), ["'self'"]);
  assert.deepEqual(directive(csp, "form-action"), ["'self'"]);
  assert.deepEqual(directive(csp, "script-src"), ["'self'", "'unsafe-inline'"]);
});

test("eval is allowed only on the dev server", () => {
  assert.ok(!contentSecurityPolicy("http://h:1").includes("unsafe-eval"));
  assert.ok(directive(contentSecurityPolicy("http://h:1", { dev: true }), "script-src").includes("'unsafe-eval'"));
});

test("hardening headers ride along with the CSP", () => {
  const h = Object.fromEntries(securityHeaders("http://h:1").map((x: { key: string; value: string }) => [x.key, x.value]));
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.equal(h["X-Frame-Options"], "DENY");
  assert.equal(h["Referrer-Policy"], "no-referrer");
  assert.equal(h["Cross-Origin-Opener-Policy"], "same-origin");
  assert.match(h["Permissions-Policy"], /camera=\(\)/);
  assert.match(h["Permissions-Policy"], /microphone=\(\)/);
  assert.match(h["Permissions-Policy"], /geolocation=\(\)/);
  assert.equal(h["Content-Security-Policy"], contentSecurityPolicy("http://h:1"));
});
