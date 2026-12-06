import { useMemo, useState, type CSSProperties } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { toggleWidgetPanel } from "../../tauri-src/panels/widgets/WidgetPanel";
import { useClock, useEvent, usePoll } from "../../tauri-src/shared/hooks";
import { LIMIT_PROVIDERS, orderQuotaWindows, quotaLabel, quotaUsed, type LimitWindow, type ProviderId, type ProviderLimits } from "../aiLimits";
import type { WidgetProps } from "../types";

const SAMPLES: Record<ProviderId, [label: string, used: number, minutes: number][]> = {
  claude: [["Session (5h)", 34, 29], ["Weekly", 70, 2_885], ["Weekly · Sonnet", 35, 2_885]],
  codex: [["Session (5h)", 43, 72], ["Weekly", 66, 5_960]],
  grok: [["Monthly", 72, 18_740]],
  antigravity: [["Gemini Pro · 5-hour", 82, 48], ["Gemini Flash · 5-hour", 37, 114]],
};

function sampleWindows(provider: ProviderId, now: number): LimitWindow[] {
  return SAMPLES[provider].map(([label, usedPercent, minutes]) => ({
    label,
    usedPercent,
    resetsAt: new Date(now + minutes * 60_000).toISOString(),
    resetSinceSnapshot: false,
  }));
}

function shortLabel(label: string) {
  const [name, detail] = label.split(" · ", 2);
  if (name === "Weekly" && detail) return detail;
  if (detail) {
    const group = name.replace(/^Gemini (?:[\d.]+ )?/i, "");
    const period = detail === "5-hour" ? "5h" : detail === "Weekly" ? "7d" : detail;
    return `${group} ${period}`;
  }
  return name.replace(/^Session \((\d+)h\)$/, "$1-hour");
}

function timeUntilReset(value: string | null, now: number) {
  const minutes = Math.ceil((Date.parse(value ?? "") - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

export function AiLimitWidget({ demo, provider }: WidgetProps & { provider: ProviderId }) {
  const args = useMemo(() => ({ provider }), [provider]);
  const [refresh, setRefresh] = useState(0);
  const now = useClock().getTime();
  useEvent<ProviderId>("ai-limit-updated", (updated) => {
    if (!demo && updated === provider) setRefresh((count) => count + 1);
  });
  const data = usePoll<ProviderLimits>(demo || !isTauri() ? null : "get_ai_limit", 120_000, refresh, args);
  const { label, logo } = LIMIT_PROVIDERS[provider];
  const windows = demo ? sampleWindows(provider, now) : data?.windows ?? [];
  const rows = orderQuotaWindows(provider, windows).slice(0, 3).map((window) => {
    const used = quotaUsed(window, now);
    const reset = used === null ? null : timeUntilReset(window.resetsAt, now);
    const summary = used === null ? "awaiting a fresh snapshot" : `${used}% used${reset ? `, resets in ${reset}` : ""}`;
    const name = provider === "grok" ? "Credits" : shortLabel(window.label);
    return { name, used, reset, summary: `${quotaLabel(provider, window.label)}: ${summary}` };
  });
  const status = data ? "Limits unavailable" : "Checking limits…";
  const details = rows.map(({ summary }) => summary);

  return (
    <button
      className="cell ai-limit-widget is-button"
      data-provider={provider}
      aria-label={`Open ${label} limits. ${details.join(". ") || status}`}
      aria-haspopup="dialog"
      title={[label, ...(details.length ? details : [data?.error ?? status])].join("\n")}
      onClick={() => { if (!demo) void toggleWidgetPanel("ai-limits", provider).catch(() => {}); }}
    >
      <span className="ai-limit-mark" data-provider={provider}><img src={logo} alt="" draggable={false} /></span>
      <span className="ai-limit-rows">
        {rows.map(({ name, used, reset, summary }, index) => (
          <span className="ai-limit-row" key={index}>
            <span className="ai-limit-name" title={summary}>{name}</span>
            <span className="ai-limit-progress" aria-hidden style={{ "--quota-used": `${used ?? 0}%` } as CSSProperties}><span /></span>
            <span className="ai-limit-reset">{reset}</span>
            <b className="ai-limit-value">{used === null ? "—" : `${used}%`}</b>
          </span>
        ))}
        {!rows.length && (
          <span className="ai-limit-status">
            <b>{label}</b>
            <small>{status}</small>
          </span>
        )}
      </span>
    </button>
  );
}
