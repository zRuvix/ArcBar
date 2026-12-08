import { useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "glisse";
import { WidgetPanel } from "../../tauri-src/panels/widgets/WidgetPanel";
import "../widgets.css";
import { useClock } from "../../tauri-src/shared/hooks";
import { LIMIT_PROVIDERS, isLimitProvider, orderQuotaWindows, quotaLabel, quotaUsed, type ProviderId, type ProviderLimits } from "../aiLimits";

function formatTime(value: string | null) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toLocaleString([], {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }) : null;
}

function formatReset(value: string | null, now: Date) {
  const timestamp = Date.parse(value ?? "");
  if (!Number.isFinite(timestamp)) return null;
  const reset = new Date(Math.ceil(timestamp / 60_000) * 60_000);
  const time = reset.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (reset.toDateString() === now.toDateString()) return `Resets at ${time}`;

  const nextWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  const day = reset.toLocaleDateString([], reset < nextWeek ? { weekday: "short" } : { month: "short", day: "numeric" });
  return `Resets ${day} ${time}`;
}

export default function AiLimitsPanel() {
  type Entry = { data?: ProviderLimits; loading?: boolean; error?: string };
  const [selected, setSelected] = useState<ProviderId>("claude");
  const [entries, setEntries] = useState<Partial<Record<ProviderId, Entry>>>({});
  const pending = useRef(new Set<ProviderId>());
  const { data, loading, error } = entries[selected] ?? {};
  const { label, color, logo } = LIMIT_PROVIDERS[selected];
  const checked = formatTime(data?.checkedAt ?? null);
  const now = useClock();
  const windows = orderQuotaWindows(selected, data?.windows ?? []);

  function update(provider: ProviderId, entry: Entry) {
    setEntries((previous) => ({ ...previous, [provider]: { ...previous[provider], ...entry } }));
  }

  async function load(provider: ProviderId, refresh = false) {
    if (pending.current.has(provider)) return;
    pending.current.add(provider);
    update(provider, { loading: true, error: undefined });
    try {
      const data = await invoke<ProviderLimits>("get_ai_limit", { provider, refresh });
      update(provider, { data });
    } catch {
      update(provider, { error: "Could not refresh the limit." });
    } finally {
      pending.current.delete(provider);
      update(provider, { loading: false });
    }
  }

  return (
    <WidgetPanel
      panel="ai-limits"
      title={`${label} limits`}
      logo={<span className="ai-limit-mark" data-provider={selected}><img src={logo} alt="" draggable={false} /></span>}
      onOpen={(provider) => {
        if (!isLimitProvider(provider)) return;
        setSelected(provider);
        void load(provider);
      }}
      actions={<Button size="sm" className="widget-panel-button" loading={loading} onClick={() => { void load(selected, true); }}>
        {loading ? "Refreshing" : "Refresh"}
      </Button>}
    >
      {error && <p className="widget-panel-note" role="alert">{error}</p>}
      <section className="ai-limit-card" aria-busy={loading} style={{ "--quota-color": color } as CSSProperties}>
        {windows.map((window, index) => {
          const used = quotaUsed(window, now.getTime());
          const name = quotaLabel(selected, window.label);
          const reset = used === null ? null : formatReset(window.resetsAt, now);
          return (
            <div className="ai-limit-window" key={`${window.label}-${index}`}>
              <div className="ai-limit-window-heading">
                <span className="ai-limit-window-name" title={name}>{name}</span>
                <small className="ai-limit-window-reset">
                  {used === null ? "Awaiting snapshot" : reset && <time dateTime={window.resetsAt ?? undefined}>{reset}</time>}
                </small>
                <b title={used === null ? undefined : `${used}% used`}>{used === null ? "—" : `${used}%`}</b>
              </div>
              <div
                className="ai-limit-progress"
                role={used === null ? undefined : "meter"}
                aria-hidden={used === null}
                aria-label={used === null ? undefined : `${name} used`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={used ?? undefined}
                style={{ "--quota-used": `${used ?? 0}%` } as CSSProperties}
              ><span /></div>
            </div>
          );
        })}
        {!windows.length && <p className="widget-panel-note">
          {loading ? "Checking limits…" : data?.error ?? data?.notes[0] ?? "No limits available."}
        </p>}
        {(data?.plan || checked) && (
          <footer className="ai-limit-card-footer">
            {data?.plan && <span>{data.plan}</span>}
            {checked && <span className="ai-limit-checked">Checked {checked}</span>}
          </footer>
        )}
      </section>
    </WidgetPanel>
  );
}
