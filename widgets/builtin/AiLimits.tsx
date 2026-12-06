import { useMemo, useState, type CSSProperties } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { toggleWidgetPanel } from "../../tauri-src/panels/widgets/WidgetPanel";
import { useEvent, usePoll } from "../../tauri-src/shared/hooks";
import { LIMIT_PROVIDERS, tightestRemaining, type ProviderId, type ProviderLimits } from "../aiLimits";
import type { WidgetProps } from "../types";

export function AiLimitWidget({ demo, provider }: WidgetProps & { provider: ProviderId }) {
  const args = useMemo(() => ({ provider }), [provider]);
  const [refresh, setRefresh] = useState(0);
  useEvent<ProviderId>("ai-limit-updated", (updated) => {
    if (!demo && updated === provider) setRefresh((count) => count + 1);
  });
  const data = usePoll<ProviderLimits>(demo || !isTauri() ? null : "get_ai_limit", 120_000, refresh, args);
  const { label, logo, color, sample } = LIMIT_PROVIDERS[provider];
  const left = demo ? sample : tightestRemaining(data?.windows ?? []);
  const title = `${label}: ${left === null ? "limit unavailable" : `${left}% left`}`;

  return (
    <button
      className="cell widget-pill ai-limit-widget is-button"
      data-provider={provider}
      aria-label={`Open ${title}`}
      aria-haspopup="dialog"
      title={title}
      style={{ "--quota-color": color, "--quota-left": `${left ?? 0}%` } as CSSProperties}
      onClick={() => { if (!demo) void toggleWidgetPanel("ai-limits", provider).catch(() => {}); }}
    >
      <span className="ai-limit-mark"><img src={logo} alt="" draggable={false} /></span>
      <span className="ai-limit-name">{label}</span>
      <b className="ai-limit-value">{left === null ? "—" : `${left}%`}</b>
      <span className="ai-limit-progress" aria-hidden><span /></span>
    </button>
  );
}
