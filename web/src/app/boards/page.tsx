/**
 * Boards — per-board firmware, radio plan and health, plus board commands
 * when the sensor runs with SPECTRE_BOARD_CONTROL=true. Author: gurvinny
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw, RefreshCw, Power, Send } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { usePoll } from "@/hooks/usePoll";
import { Empty, Panel, Pill, Screen, SectionHeader } from "@/components/ui";
import { Sparkline } from "@/components/viz/Sparkline";
import { bandColor, compact, fmtUptime, timeAgo } from "@/lib/format";
import {
  ackText, boardLink, buildSetCommand, fmtPct, levelColor, linkStat, linkText, liveness, lossLevel,
  malformedLevel, pushSample, rxRates, type RxSample, type SetForm,
} from "@/lib/boards";
import type { Board, BoardAck, BoardsResponse } from "@/lib/types";

export default function BoardsPage() {
  const { data, error, refresh } = usePoll<BoardsResponse>("/api/boards", 5000);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, []);

  const boards = data?.boards ?? [];
  // Received-frame counter readings per board, for the rate sparkline.
  const history = useRef<Map<string, RxSample[]>>(new Map());
  const [series, setSeries] = useState<Map<string, number[]>>(new Map());
  useEffect(() => {
    if (!data) return;
    const t = Date.now() / 1000;
    const next = new Map<string, number[]>();
    for (const b of data.boards) {
      const rx = b.health.rx_total;
      const prev = history.current.get(b.sensor_id) ?? [];
      const h = rx != null ? pushSample(prev, { t, rx }) : prev;
      history.current.set(b.sensor_id, h);
      next.set(b.sensor_id, rxRates(h));
    }
    setSeries(next);
  }, [data]);
  const control = data?.control_enabled ?? false;

  return (
    <Screen>
      <SectionHeader
        title="Boards"
        sub="Sniffer health"
        right={
          <Pill color={control ? "var(--color-rf-amber)" : "var(--color-ink-mute)"}>
            Control {control ? "on" : "off"}
          </Pill>
        }
      />
      {!control && data && (
        <p className="text-sm text-muted">
          Read only. Board commands need SPECTRE_BOARD_CONTROL=true on the sensor.
        </p>
      )}
      {error && (
        <p className="font-mono text-xs text-alert">could not load boards: {error.message}</p>
      )}
      {data && boards.length === 0 && (
        <Panel><Empty>No board has reported yet.</Empty></Panel>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 xl:gap-[var(--cc-gap)] items-start xl:min-h-0 xl:overflow-y-auto">
        {boards.map((b) => (
          <BoardCard key={b.sensor_id} board={b} now={now} rates={series.get(b.sensor_id) ?? []}
            control={control && b.controllable} onChange={refresh} />
        ))}
      </div>
    </Screen>
  );
}

function BoardCard({ board, now, rates, control, onChange }: {
  board: Board; now: number; rates: number[]; control: boolean; onChange: () => void;
}) {
  const current = rates.length ? rates[rates.length - 1] : null;
  const live = liveness(board.last_seen, now);
  const h = board.health;
  const fw = board.firmware;
  const loss = lossLevel(h.loss_pct);
  const link = linkStat(board);

  return (
    <div data-testid="board-card" data-board={board.sensor_id}>
      <Panel
        bodyClassName="pt-2 md:pt-3"
        title={board.sensor_id}
        right={
          <span className="flex items-center gap-1.5">
            {board.band && <Pill color={bandColor(board.band)}>{board.band}</Pill>}
            <Pill color={levelColor(live)} filled>
              {live}{board.last_seen != null && ` · ${timeAgo(board.last_seen)}`}
            </Pill>
          </span>
        }
      >
        <div className="mb-4 pb-4 border-b border-line">
          <div className="flex items-baseline justify-between gap-3 mb-2">
            <span className="eyebrow">Received frames / s</span>
            <span className="font-mono text-sm font-medium tabular-nums text-text">
              {current != null ? Math.round(current).toLocaleString() : "—"}
            </span>
          </div>
          <Sparkline
            values={rates}
            color={board.band ? bandColor(board.band) : undefined}
            className="w-full h-14"
            label={`${board.sensor_id} received frames per second, recent history`}
          />
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
          <Stat label="Firmware"
            value={fw?.ver ? `${fw.ver}` : fw ? "original" : "—"}
            color={fw?.boot_missed ? levelColor("warn") : undefined}
            sub={fw?.elf_sha ? `${fw.elf_sha.slice(0, 8)} · ${linkText(board)}`
              : fw?.baud || boardLink(board) === "usb" ? linkText(board) : fw ? "no telemetry" : undefined} />
          <Stat label="Channels" value={board.plan.channels ?? "—"}
            sub={board.plan.dwell_ms != null ? `${board.plan.dwell_ms} ms dwell` : undefined} />
          <Stat label="Pinned" value={board.plan.pin ? `ch ${board.plan.pin}` : "no"} />
          <Stat label="Uptime"
            value={h.uptime_ms != null ? fmtUptime(h.uptime_ms / 1000) : "—"}
            sub={fw?.reset ? `reset: ${fw.reset}` : undefined} />
          <Stat label="Received" value={h.rx_total != null ? compact(h.rx_total) : "—"} />
          <Stat label="Emitted" value={h.emitted != null ? compact(h.emitted) : "—"} />
          <Stat label="Lost" value={fmtPct(h.loss_pct, 2)} color={levelColor(loss)}
            testId="board-loss"
            sub={h.lost != null ? `${compact(h.lost)} frames` : undefined} />
          <Stat label={link.label} value={link.value} testId="board-link"
            color={link.level === "none" ? undefined : levelColor(link.level)} sub={link.sub} />
          <Stat label="Heap min" value={h.heap_min != null ? `${compact(h.heap_min)}B` : "—"} />
          <Stat label="Temp" value={h.temp_c != null ? `${h.temp_c.toFixed(1)}°C` : "—"} />
          <Stat label="Bad lines" testId="board-malformed"
            value={board.malformed_lines != null ? compact(board.malformed_lines) : "—"}
            color={levelColor(malformedLevel(board.malformed_lines ?? null))}
            sub="since sensor start" />
        </dl>
        {fw?.boot_missed && (
          <p data-testid="boot-missed" className="mt-3 text-xs" style={{ color: levelColor("warn") }}>
            Boot line missed: this board restarted while nothing was reading its port.
            Version is from telemetry; reset reason, baud and plan may be from an earlier boot.
            Reboot the board with the sensor running to refresh them.
          </p>
        )}
        {control && <BoardControls board={board} onChange={onChange} />}
      </Panel>
    </div>
  );
}

function Stat({ label, value, sub, color, testId }: {
  label: string; value: string; sub?: string; color?: string; testId?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <dt className="eyebrow">{label}</dt>
      <dd className="font-mono text-sm font-medium tabular-nums break-words" data-testid={testId}
        style={{ color: color ?? "var(--spectre-text)" }}>{value}</dd>
      {sub && <dd className="font-mono text-xs text-muted break-words">{sub}</dd>}
    </div>
  );
}

/** How long "Confirm reboot" stays armed before it reverts to "Reboot". */
const REBOOT_ARM_MS = 5000;

const inputCls =
  "h-9 font-mono text-sm bg-field border border-line rounded-[var(--spectre-control-radius)] px-2.5 text-text placeholder:text-muted outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 min-w-0";
const btnCls =
  "inline-flex items-center gap-1.5 h-9 px-3 rounded-[var(--spectre-control-radius)] text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50";
const btnSecondary = `${btnCls} border border-line text-text hover:bg-field`;
const btnDanger = `${btnCls} border border-[color-mix(in_oklab,var(--spectre-high)_45%,transparent)] text-high hover:bg-high-soft`;
const btnPrimary = `${btnCls} bg-primary text-on-primary font-semibold hover:brightness-110`;

function BoardControls({ board, onChange }: { board: Board; onChange: () => void }) {
  const [form, setForm] = useState<SetForm>({ channels: "", dwell: "", pin: "" });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), REBOOT_ARM_MS);
    return () => clearTimeout(id);
  }, [armed]);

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

  return (
    <div className="mt-4 pt-4 border-t border-line flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button className={btnSecondary} disabled={busy} data-testid="board-get-config"
          onClick={() => send({ cmd: "get_config" })}>
          <RefreshCw size={14} aria-hidden="true" /> Get config
        </button>
        <button className={btnSecondary} disabled={busy}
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
          <input className={inputCls} placeholder={board.band?.startsWith("5") ? "36, 40, 44" : "1, 6, 11"} value={form.channels}
            onChange={set("channels")} data-testid="board-set-channels" />
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className="eyebrow">Dwell (ms)</span>
          <input className={inputCls} inputMode="numeric" placeholder="e.g. 200"
            value={form.dwell} onChange={set("dwell")} data-testid="board-set-dwell" />
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className="eyebrow">Pin (0 = hop)</span>
          <input className={inputCls} inputMode="numeric" placeholder="e.g. 6"
            value={form.pin} onChange={set("pin")} data-testid="board-set-pin" />
        </label>
        <button className={`${btnPrimary} col-span-2 sm:col-span-1 justify-center`} disabled={busy}
          onClick={apply} data-testid="board-apply">
          <Send size={14} aria-hidden="true" /> Apply
        </button>
      </div>
      <p className="font-mono text-xs" data-testid="board-result" role="status"
        style={{ color: result ? (result.ok ? "var(--color-phosphor)" : "var(--color-alert)") : "var(--color-ink-mute)" }}>
        {result ? result.text
          : board.last_ack ? `${ackText(board.last_ack)} · ${timeAgo(board.last_ack.received_at)} ago`
          : "no command sent yet"}
      </p>
    </div>
  );
}
