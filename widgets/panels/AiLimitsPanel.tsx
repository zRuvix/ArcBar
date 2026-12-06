import { useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { WidgetPanel } from "../../tauri-src/panels/widgets/WidgetPanel";
import { LIMIT_PROVIDERS, isLimitProvider, remaining, type ProviderId, type ProviderLimits } from "../aiLimits";

function formatTime(value: string | null) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toLocaleString([], {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }) : null;
}

export default function AiLimitsPanel() {
  type Entry = { data?: ProviderLimits; loading?: boolean; error?: string };
  const [selected, setSelected] = useState<ProviderId>("claude");
  const [entries, setEntries] = useState<Partial<Record<ProviderId, Entry>>>({});
  const pending = useRef(new Set<ProviderId>());
  const { data, loading, error } = entries[selected] ?? {};
  const { label, color, logo } = LIMIT_PROVIDERS[selected];
  const checked = formatTime(data?.checkedAt ?? null);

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
      logo={<img data-provider={selected} src={logo} alt="" draggable={false} />}
      onOpen={(provider) => {
        if (!isLimitProvider(provider)) return;
        setSelected(provider);
        void load(provider);
      }}
      actions={<button className="widget-panel-button" disabled={loading} onClick={() => { void load(selected, true); }}>
        {loading ? "Refreshing…" : "Refresh"}
      </button>}
    >
      {error && <p className="widget-panel-note" role="alert">{error}</p>}
      <section className="ai-limit-card" aria-busy={loading} style={{ "--quota-color": color } as CSSProperties}>
        {data?.plan && <small className="ai-limit-plan">{data.plan}</small>}
        {data?.windows.map((window, index) => {
          const left = remaining(window);
          const reset = formatTime(window.resetsAt);
          return (
            <div className="ai-limit-window" key={`${window.label}-${index}`}>
              <div><span>{window.label}</span><b>{left === null ? "Awaiting new snapshot" : `${left}% left`}</b></div>
              <div className="ai-limit-progress" aria-hidden style={{ "--quota-left": `${left ?? 0}%` } as CSSProperties}><span /></div>
              {reset && left !== null && <small>Resets {reset}</small>}
            </div>
          );
        })}
        {!data?.windows.length && <p className="widget-panel-note">
          {loading ? "Checking limits…" : data?.error ?? data?.notes[0] ?? "No limits available."}
        </p>}
        {checked && <small className="ai-limit-checked">Checked {checked}</small>}
      </section>
    </WidgetPanel>
  );
}
