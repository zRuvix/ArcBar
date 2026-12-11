import { invoke } from "@tauri-apps/api/core";
import { formatBytes, GROUPS, suggestedBytes, useCleanerReport } from "../cleaner";
import type { WidgetProps } from "../types";

/** A broom over a little spark: Cleaner's mark (also in its panel). */
export function CleanerMark({ size = 22 }: { size?: number }) {
  return (
    <svg className="cleaner-mark" viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <path d="M15.5 3.2 11 10.9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
      <path d="M7.4 10.6c2.1-1.2 5.2-.4 6.4 1.7l.4.7-8.3 4.8-.4-.7c-1.2-2.1-.3-5.3 1.9-6.5Z" fill="currentColor" opacity="0.95" />
      <path d="m5.9 17.8-1.2 3M8.6 16.2l-.6 4.9M11.3 14.7l.3 4.8M13.9 13.2l1.4 4.3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M19.5 8.5v3M18 10h3" stroke="var(--cleaner-spark, #7fe0ff)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** How much can go (temp files, dev caches, stale build folders). Click: the Cleaner panel. */
export function CleanerWidget({ demo }: WidgetProps) {
  const { report, scanning } = useCleanerReport(!demo);
  const total = suggestedBytes(report);
  const clean = report !== null && total < 1_000_000;
  const value = report === null ? "…" : clean ? "Clean" : formatBytes(total);
  const parts = GROUPS.map(({ id, label }) => {
    const bytes = report?.items.filter((i) => i.group === id && i.suggested).reduce((sum, i) => sum + i.bytes, 0) ?? 0;
    return bytes > 0 ? `${label}: ${formatBytes(bytes)}` : null;
  }).filter(Boolean);
  const summary = report === null ? "Looking for junk…" : clean ? "Nothing to clean right now." : `${formatBytes(total)} can go`;
  return (
    <button
      className={`cell widget-pill cleaner-widget is-button${scanning ? " is-scanning" : ""}${clean ? " is-clean" : ""}`}
      aria-haspopup="dialog"
      aria-label={`Open Cleaner. ${summary}`}
      title={["Cleaner", summary, ...parts, "Click to review and clean"].join("\n")}
      onClick={() => {
        if (!demo) void invoke("toggle_widget_panel", { panel: "cleaner" }).catch(() => {});
      }}
    >
      <CleanerMark />
      <span className="cleaner-widget-text">
        <b>{value}</b>
        <small>{clean ? "all tidy" : "to clean"}</small>
      </span>
    </button>
  );
}
