/**
 * HTML escaping for the few places that hand a string to an HTML renderer
 * (chart tooltips). Sensor data is attacker-controlled: anyone in radio range
 * chooses their SSID, and 32 bytes is room for a script-running tag.
 */
const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

/**
 * JSON for a value embedded in an inline <script>. JSON alone is not enough
 * there: "</script>" ends the element early, and U+2028/U+2029 broke string
 * literals in older engines. Each risky character becomes its \u escape,
 * which parses back to the same value.
 */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>\/\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}
