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
