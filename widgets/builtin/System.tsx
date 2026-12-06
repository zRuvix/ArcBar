import { invoke } from "@tauri-apps/api/core";
import { usePoll } from "../../tauri-src/shared/hooks";
import type { WidgetProps } from "../types";

type Stats = { cpu: number; mem: number; mem_used_gb: number; mem_total_gb: number };
const DEMO_STATS: Stats = { cpu: 23, mem: 62, mem_used_gb: 9.9, mem_total_gb: 16 };

/** One row: label, a thin bar filled to `pct`, the number. Amber, then red, when high. */
function StatRow({ label, pct }: { label: string; pct: number }) {
  const p = Math.min(100, Math.max(0, pct));
  const level = p >= 90 ? " is-hot" : p >= 75 ? " is-warm" : "";
  return (
    <span className={`stat-row${level}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-bar">
        <span style={{ width: `${p}%` }} />
      </span>
      <span className="stat-num">{Math.round(p)}%</span>
    </span>
  );
}

/** CPU over memory, as two thin bars. Click: Task Manager. */
export function SystemWidget({ demo }: WidgetProps) {
  const polled = usePoll<Stats>(demo ? null : "sys_stats", 2000);
  const s = demo ? DEMO_STATS : polled;
  return (
    <button
      className="cell widget-pill sys is-button"
      title={
        s
          ? `CPU ${Math.round(s.cpu)}%
Memory ${s.mem_used_gb.toFixed(1)} of ${s.mem_total_gb.toFixed(1)} GB
Open Task Manager`
          : "Open Task Manager"
      }
      onClick={() => !demo && invoke("open_task_manager")}
    >
      <StatRow label="CPU" pct={s?.cpu ?? 0} />
      <StatRow label="RAM" pct={s?.mem ?? 0} />
    </button>
  );
}
