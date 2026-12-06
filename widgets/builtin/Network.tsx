import { I } from "../../tauri-src/shared/icons";
import { usePoll } from "../../tauri-src/shared/hooks";
import type { WidgetProps } from "../types";

type NetSpeed = { down: number; up: number };

/** 1234567 → "1.2 MB/s"; under 1 KB/s shows as "0 KB/s". */
function rate(bytes: number) {
  const kb = bytes / 1024;
  if (kb < 1000) return `${kb < 10 ? kb.toFixed(1).replace(/\.0$/, "") : Math.round(kb)} KB/s`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB/s`;
}

/** Download over upload, updated every second. */
export function NetworkWidget({ demo }: WidgetProps) {
  const polled = usePoll<NetSpeed>(demo ? null : "net_speed", 1000);
  const n = demo ? { down: 1.6 * 1024, up: 0.3 * 1024 } : polled;
  return (
    <div className="cell widget-pill net" title="Network speed (all connected adapters)">
      <span className="net-row">
        <I.Download size={13} className="net-down" />
        <span className="net-val">{rate(n?.down ?? 0)}</span>
      </span>
      <span className="net-row">
        <I.Upload size={13} className="net-up" />
        <span className="net-val">{rate(n?.up ?? 0)}</span>
      </span>
    </div>
  );
}
