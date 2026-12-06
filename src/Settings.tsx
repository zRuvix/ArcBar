import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Palette, SidebarBottom, Widget, X } from "reicon-react";
import { Duo } from "./lib/Duo";
import { useAppearance, useDock, useWidgets, type DockStyle, type WidgetKind } from "./lib/hooks";
import { WIDGET_VIEWS } from "./Widgets";
import "./App.css";
import "./Settings.css";

type Page = "appearance" | "dock" | "widgets";

const PAGES: { id: Page; name: string; icon: typeof Palette }[] = [
  { id: "appearance", name: "Appearance", icon: Palette },
  { id: "dock", name: "Dock", icon: SidebarBottom },
  { id: "widgets", name: "Widgets", icon: Widget },
];

/** Widgets that can be added to the bar. */
const WIDGETS: { kind: WidgetKind; name: string; hint: string }[] = [
  { kind: "spotify", name: "Spotify", hint: "The song that's playing, with play, pause and skip." },
  { kind: "system", name: "System stats", hint: "CPU and memory use. Click to open Task Manager." },
  { kind: "network", name: "Network speed", hint: "Download and upload speed, every second." },
  { kind: "focus", name: "Focus timer", hint: "Click to start or pause. Scroll to change the length." },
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
  const widgets = useWidgets();
  const close = () => invoke("close_panel", { label: "settings" });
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
      <aside className="s-side" data-tauri-drag-region>
        <h1 className="s-brand" data-tauri-drag-region>
          <img src="/arcbar-logo.png" alt="" width={26} height={26} draggable={false} data-tauri-drag-region />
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
        <header className="s-head" data-tauri-drag-region>
          <h2 data-tauri-drag-region>{PAGES.find((p) => p.id === page)?.name}</h2>
          <button className="s-close" onClick={close} title="Close (Esc)">
            <X size={18} />
          </button>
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

        {page === "widgets" && (
          <div className="s-body">
            <h3>Add to the bar</h3>
            <div className="w-gallery">
              {WIDGETS.map((w) => {
                const added = widgets.some((x) => x.kind === w.kind);
                const View = WIDGET_VIEWS[w.kind];
                return (
                  <article key={w.kind} className={`w-card${added ? " is-added" : ""}`}>
                    {/* A still preview with sample data: nothing polls or moves here. */}
                    <div className="w-stage">
                      <div className="w-bar" inert>
                        <View demo />
                      </div>
                    </div>
                    <div className="w-info">
                      <span className="s-label" title={w.hint}>{w.name}</span>
                      <button
                        className={`s-button w-action${added ? " s-button--quiet" : ""}`}
                        onClick={() => save(invoke(added ? "remove_widget" : "add_widget", { kind: w.kind }))}
                      >
                        {added ? "Remove" : "Add"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
            <p className="s-hint">Drag widgets, the control button, battery and clock along the bar to arrange them in any order.</p>
          </div>
        )}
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
