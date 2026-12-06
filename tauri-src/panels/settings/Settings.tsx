import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Palette, SidebarBottom, Widget } from "reicon-react";
import { Duo } from "../../components/Duo";
import { useAppearance, useDock, type DockStyle } from "../../shared/hooks";
import { WidgetSettings } from "./WidgetSettings";
import "../../bar/Bar.css";
import "./Settings.css";

type Page = "appearance" | "dock" | "widgets";

const PAGES: { id: Page; name: string; icon: typeof Palette }[] = [
  { id: "appearance", name: "Appearance", icon: Palette },
  { id: "dock", name: "Dock", icon: SidebarBottom },
  { id: "widgets", name: "Widgets", icon: Widget },
];

const STYLES: { id: DockStyle; name: string }[] = [
  { id: "liquid", name: "Liquid" },
  { id: "black", name: "Black" },
];

const ACCENTS = [
  { name: "Blue", value: "#0a84ff" },
  { name: "Teal", value: "#30b0c7" },
  { name: "Green", value: "#30d158" },
  { name: "Yellow", value: "#ffd60a" },
  { name: "Orange", value: "#ff9f0a" },
  { name: "Red", value: "#ff453a" },
  { name: "Pink", value: "#ff375f" },
  { name: "Graphite", value: "#8e8e93" },
];

export default function Settings() {
  const [page, setPage] = useState<Page>("appearance");
  const [look, saveLook] = useAppearance();
  const [error, setError] = useState("");
  const dock = useDock();
  const close = () => invoke("close_panel", { label: "settings" });
  const minimize = () => invoke("minimize_panel", { label: "settings" });
  // Drag the window by the sidebar and header (not by their buttons). Done
  // here rather than with data-tauri-drag-region, whose double-click maximizes.
  const drag = (e: React.MouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    getCurrentWindow().startDragging().catch(() => {});
  };
  const save = (change: Promise<unknown>) => {
    setError("");
    change.catch((error) => setError(String(error)));
  };
  const setLook = (patch: Parameters<typeof saveLook>[0]) => save(saveLook(patch));

  // The window opens hidden; show it once this page has painted.
  useEffect(() => {
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => invoke("settings_ready"));
    });
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="settings" style={{ "--accent": look.accent } as React.CSSProperties}>
      <aside className="s-side" onMouseDown={drag}>
        <h1 className="s-brand">
          <img src="/arcbar-logo.png" alt="" width={26} height={26} draggable={false} />
          Settings
        </h1>
        <nav>
          {PAGES.map((p) => (
            <button key={p.id} className={`s-nav${page === p.id ? " is-on" : ""}`} onClick={() => setPage(p.id)}>
              <Duo icon={p.icon} size={20} />
              {p.name}
            </button>
          ))}
        </nav>
      </aside>

      <main className="s-main">
        <header className="s-head" onMouseDown={drag}>
          <h2>{PAGES.find((p) => p.id === page)?.name}</h2>
          <div className="s-controls">
            <button className="s-ctl" onClick={minimize} title="Minimize" aria-label="Minimize">
              <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
                <path d="M2 6h8" />
              </svg>
            </button>
            <button className="s-ctl s-ctl--close" onClick={close} title="Close (Esc)" aria-label="Close">
              <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
                <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
              </svg>
            </button>
          </div>
        </header>
        {error && <p className="action-error s-error" role="alert">{error}</p>}

        {page === "appearance" && (
          <div className="s-body">
            <h3>Dock style</h3>
            <div className="styles">
              {STYLES.map((s) => (
                <button
                  key={s.id}
                  className={`style-card${look.style === s.id ? " is-on" : ""}`}
                  onClick={() => setLook({ style: s.id })}
                >
                  <span className={`mini mini--${s.id}`}>
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="style-name">{s.name}</span>
                </button>
              ))}
            </div>

            <h3>Colour</h3>
            <div className="s-row">
              <span className="s-label">Accent</span>
              <div className="swatches" role="radiogroup" aria-label="Accent colour">
                {ACCENTS.map((a) => (
                  <button
                    key={a.value}
                    role="radio"
                    aria-checked={look.accent === a.value}
                    aria-label={a.name}
                    title={a.name}
                    className={`swatch${look.accent === a.value ? " is-on" : ""}`}
                    style={{ background: a.value }}
                    onClick={() => setLook({ accent: a.value })}
                  />
                ))}
              </div>
            </div>
            <p className="s-hint">The active app, selections and switches use it.</p>

            <h3>App icons</h3>
            <Toggle
              label="Tile behind app icons"
              hint="Off shows bigger icons straight on the glass."
              on={look.app_tiles}
              onChange={(v) => setLook({ app_tiles: v })}
            />
            <div className="s-row">
              <span className="s-label">Spacing</span>
              <div className="segmented">
                {(["normal", "compact"] as const).map((v) => (
                  <button
                    key={v}
                    className={look.app_spacing === v ? "is-on" : ""}
                    onClick={() => setLook({ app_spacing: v })}
                  >
                    {v === "normal" ? "Normal" : "Compact"}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {page === "dock" && (
          <div className="s-body">
            <h3>Position</h3>
            <div className="s-row">
              <span className="s-label">Screen edge</span>
              <div className="segmented">
                {(["top", "bottom"] as const).map((e) => (
                  <button
                    key={e}
                    className={dock.edge === e ? "is-on" : ""}
                    onClick={() => save(invoke("set_edge", { edge: e }))}
                  >
                    {e === "top" ? "Top" : "Bottom"}
                  </button>
                ))}
              </div>
            </div>

            <h3>Clock</h3>
            <Toggle
              label="Use Arcbar's Today panel"
              hint="Calendar and notifications in Arcbar's style. Off opens Windows' notification centre."
              on={look.own_panel}
              onChange={(v) => setLook({ own_panel: v })}
            />

            <h3>Quick settings</h3>
            <Toggle
              label="Use Arcbar's Quick panel"
              hint="Wi-Fi, Bluetooth, brightness and volume in Arcbar's style. Off opens Windows' Quick Settings."
              on={look.own_quick}
              onChange={(v) => setLook({ own_quick: v })}
            />

            <h3>Windows taskbar</h3>
            <Toggle
              label="Hide the Windows taskbar"
              hint="Hides the taskbar on the primary display."
              on={dock.hide_taskbar}
              onChange={(v) => save(invoke("set_hide_taskbar", { hide: v }))}
            />
          </div>
        )}

        {page === "widgets" && <WidgetSettings />}
      </main>
    </div>
  );
}

function Toggle({
  label,
  hint,
  on,
  onChange,
}: {
  label: string;
  hint?: string;
  on: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button className="s-row s-toggle" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span className="s-text">
        <span className="s-label">{label}</span>
        {hint && <span className="s-hint">{hint}</span>}
      </span>
      <span className={`switch${on ? " is-on" : ""}`}>
        <span className="knob" />
      </span>
    </button>
  );
}
