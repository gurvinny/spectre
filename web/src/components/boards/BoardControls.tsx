/**
 * Board commands: get config, defaults, reboot and a set form. A silent board
 * keeps only Reboot, the one command that can bring it back. Author: gurvinny
 */
"use client";

import { useEffect, useState } from "react";
import { Power, RefreshCw, RotateCcw, Send } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { ackText, buildSetCommand, type SetForm } from "@/lib/boards";
import type { Board, BoardAck } from "@/lib/types";

/** How long "Confirm reboot" stays armed before it reverts to "Reboot". */
const REBOOT_ARM_MS = 5000;

const inputCls =
  "h-9 font-mono text-sm bg-field border border-line rounded-[var(--spectre-control-radius)] px-2.5 text-text placeholder:text-muted outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 min-w-0 disabled:opacity-50 disabled:cursor-not-allowed";
const btnCls =
  "inline-flex items-center gap-1.5 h-9 px-3 rounded-[var(--spectre-control-radius)] text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:cursor-not-allowed";
const btnSecondary = `${btnCls} border border-line text-text hover:bg-field`;
const btnDanger = `${btnCls} border border-[color-mix(in_oklab,var(--spectre-high)_45%,transparent)] text-high hover:bg-high-soft`;
const btnPrimary = `${btnCls} bg-primary text-on-primary font-semibold hover:brightness-110`;

export function BoardControls({ board, onChange, silent }: {
  board: Board; onChange: () => void; silent: boolean;
}) {
  const [form, setForm] = useState<SetForm>({ channels: "", dwell: "", pin: "" });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), REBOOT_ARM_MS);
    return () => clearTimeout(id);
  }, [armed]);
  // A result from before the board went silent no longer describes it.
  useEffect(() => {
    if (silent) setResult(null);
  }, [silent]);

  async function send(cmd: Record<string, unknown>) {
    setBusy(true);
    setArmed(false);
    try {
      const res = await api.post<{ id: string; ack: BoardAck | null }>(
        `/api/boards/${encodeURIComponent(board.sensor_id)}/cmd`, cmd);
      setResult({ text: ackText(res.ack), ok: res.ack?.ok === true });
      onChange();
    } catch (e) {
      setResult({ text: e instanceof ApiError ? e.message : String(e), ok: false });
    } finally {
      setBusy(false);
    }
  }

  function apply() {
    const built = buildSetCommand(form);
    if (!built.ok) {
      setResult({ text: built.error, ok: false });
      return;
    }
    send(built.value);
  }

  const set = (k: keyof SetForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const off = busy || silent;

  return (
    <div className="mt-4 pt-4 border-t border-line flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button className={btnSecondary} disabled={off} data-testid="board-get-config"
          onClick={() => send({ cmd: "get_config" })}>
          <RefreshCw size={14} aria-hidden="true" /> Get config
        </button>
        <button className={btnSecondary} disabled={off} data-testid="board-defaults"
          onClick={() => send({ cmd: "reset_config" })}>
          <RotateCcw size={14} aria-hidden="true" /> Defaults
        </button>
        <button className={`${btnDanger} ml-auto`} disabled={busy} data-testid="board-reboot"
          onClick={() => (armed ? send({ cmd: "reboot" }) : setArmed(true))}>
          <Power size={14} aria-hidden="true" /> {armed ? "Confirm reboot" : "Reboot"}
        </button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-[2fr_1fr_1fr_auto] gap-2 items-end">
        <label className="flex flex-col gap-1 min-w-0 col-span-2 sm:col-span-1">
          <span className="eyebrow">Channels</span>
          <input className={inputCls} placeholder={board.band?.startsWith("5") ? "36, 40, 44" : "1, 6, 11"}
            value={form.channels} onChange={set("channels")} disabled={silent}
            data-testid="board-set-channels" />
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className="eyebrow">Dwell (ms)</span>
          <input className={inputCls} inputMode="numeric" placeholder="e.g. 200" disabled={silent}
            value={form.dwell} onChange={set("dwell")} data-testid="board-set-dwell" />
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className="eyebrow">Pin (0 = hop)</span>
          <input className={inputCls} inputMode="numeric" placeholder="e.g. 6" disabled={silent}
            value={form.pin} onChange={set("pin")} data-testid="board-set-pin" />
        </label>
        <button className={`${btnPrimary} col-span-2 sm:col-span-1 justify-center`} disabled={off}
          onClick={apply} data-testid="board-apply">
          <Send size={14} aria-hidden="true" /> Apply
        </button>
      </div>
      <p className="font-mono text-xs" data-testid="board-result" role="status"
        style={{ color: result ? (result.ok ? "var(--color-phosphor)" : "var(--color-alert)") : "var(--color-ink-mute)" }}>
        {result ? result.text
          : silent ? "Board not reporting: only Reboot is available"
          : board.last_ack ? `${ackText(board.last_ack)} · ${timeAgo(board.last_ack.received_at)} ago`
          : "no command sent yet"}
      </p>
    </div>
  );
}
