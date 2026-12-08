import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowDown2, Palette, SidebarBottom, Widget } from "reicon-react";
import { Button, Glass, SegmentedControl } from "glisse";
import { Duo } from "../../components/Duo";
import { useAppearance, useDock } from "../../shared/hooks";
import { AppearanceSettings, Slider } from "./AppearanceSettings";
import { Toggle } from "./Toggle";
import { WIDGET_ICONS, WidgetMarket, WidgetSearch, widgetCategories, type WidgetFilter } from "./WidgetMarket";
import { useWidgetState } from "../../../widgets/useWidgetState";
import "../../bar/Bar.css";
import "./Settings.css";
import "../../../widgets/widgets.css";

type Page = "appearance" | "dock" | "widgets";

const PAGES: { id: Page; name: string; icon: typeof Palette }[] = [
  { id: "appearance", name: "Appearance", icon: Palette },
  { id: "dock", name: "Dock", icon: SidebarBottom },
  { id: "widgets", name: "Widgets", icon: Widget },
];

export default function Settings() {
  const [page, setPage] = useState<Page>("appearance");
  // Widgets opens into its categories in the sidebar (an accordion).
  const [widgetsOpen, setWidgetsOpen] = useState(false);
  const [widgetFilter, setWidgetFilter] = useState<WidgetFilter>("all");
  const [widgetQuery, setWidgetQuery] = useState("");
  const widgetState = useWidgetState();
  const categories = widgetCategories(widgetState);
  const [look, saveLook] = useAppearance();
  const [error, setError] = useState("");
  const dock = useDock();
  const [startup, setStartup] = useState(true);
  useEffect(() => {
    invoke<boolean>("get_start_with_windows").then(setStartup).catch(() => {});
  }, []);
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

  // Bar size: dragging resizes the bar live (one update a frame); the release
  // saves it and reserves the new strip of screen.
  const [sizeDraft, setSizeDraft] = useState<number | null>(null);
  const sizeFrame = useRef(0);
  const previewSize = (size: number) => {
    setSizeDraft(size);
    cancelAnimationFrame(sizeFrame.current);
    sizeFrame.current = requestAnimationFrame(() => {
      invoke("set_bar_size", { size, save: false }).catch(() => {});
    });
  };
  const commitSize = (size: number) => {
    cancelAnimationFrame(sizeFrame.current);
    setSizeDraft(null);
    save(invoke("set_bar_size", { size, save: true }).catch((e) => {
      // Put the bar back at the saved size.
      invoke("set_bar_size", { size: dock.size, save: false }).catch(() => {});
      throw e;
    }));
  };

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

  const controls = (
    <div className="s-controls">
      <Button
        size="sm"
        className="s-ctl"
        onClick={minimize}
        title="Minimize"
        aria-label="Minimize"
        icon={
          <svg viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round">
            <path d="M2 6h8" />
          </svg>
        }
      />
      <Button
        size="sm"
        className="s-ctl s-ctl--close"
        onClick={close}
        title="Close (Esc)"
        aria-label="Close"
        icon={
          <svg viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round">
            <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
          </svg>
        }
      />
    </div>
  );

  return (
    <div className="settings" style={{ "--accent": look.accent } as React.CSSProperties}>
      <aside className="s-side" onMouseDown={drag}>
        <h1 className="s-brand">
          <img src="/arcbar-logo.png" alt="" width={26} height={26} draggable={false} />
          Settings
        </h1>
        <nav>
          {PAGES.map((p) =>
            p.id === "widgets" ? (
              <div key={p.id} className={`s-group${widgetsOpen ? " is-open" : ""}`}>
                <button
                  className={`s-nav s-nav--parent${page === "widgets" ? " is-current" : ""}`}
                  aria-expanded={widgetsOpen}
                  onClick={() => {
                    // Opening shows the widgets; the chevron folds it away again.
                    if (!widgetsOpen || page !== "widgets") {
                      setWidgetsOpen(true);
                      setPage("widgets");
                    } else {
                      setWidgetsOpen(false);
                    }
                  }}
                >
                  <Duo icon={p.icon} size={20} />
                  {p.name}
                  <ArrowDown2 size={14} className="s-nav-chevron" />
                </button>
                {/* The categories, joined to Widgets by a branching line;
                    the path to the chosen one is drawn in the accent. */}
                <div className="s-sub" inert={!widgetsOpen}>
                  <div className="s-sub-clip">
                    {categories.map((c, i) => {
                      const on = page === "widgets" && widgetFilter === c.id;
                      const chosen = categories.findIndex((x) => x.id === widgetFilter);
                      const path = page === "widgets" && i < chosen;
                      return (
                        <button
                          key={c.id}
                          className={`s-subnav${on ? " is-on" : ""}${path ? " is-path" : ""}`}
                          style={{ "--i": i } as React.CSSProperties}
                          aria-current={on ? "page" : undefined}
                          onClick={() => {
                            setWidgetFilter(c.id);
                            setPage("widgets");
                          }}
                        >
                          <span className="s-subnav-dot" aria-hidden />
                          <Duo icon={WIDGET_ICONS[c.id]} size={16} />
                          <span className="s-subnav-name">{c.name}</span>
                          <span className="s-subnav-count">{c.count}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <button
                key={p.id}
                className={`s-nav${page === p.id ? " is-on" : ""}`}
                onClick={() => setPage(p.id)}
              >
                <Duo icon={p.icon} size={20} />
                {p.name}
              </button>
            ),
          )}
        </nav>
      </aside>

      <main className="s-main">
        <header className="s-head" onMouseDown={drag}>
          <h2>
            {page === "widgets"
              ? categories.find((c) => c.id === widgetFilter)?.name ?? "Widgets"
              : PAGES.find((p) => p.id === page)?.name}
          </h2>
          {page === "widgets" && <WidgetSearch query={widgetQuery} onQuery={setWidgetQuery} />}
          {controls}
        </header>
        {error && <p className="action-error s-error" role="alert">{error}</p>}

        {page === "appearance" && <AppearanceSettings look={look} setLook={setLook} />}

        {page === "widgets" && (
          <WidgetMarket dockStyle={look.style} filter={widgetFilter} query={widgetQuery} state={widgetState} />
        )}

        {page === "dock" && (
          <div className="s-body">
            <h3>Position</h3>
            <Glass className="s-row">
              <span className="s-label">Screen edge</span>
              <SegmentedControl
                className="s-segmented"
                aria-label="Screen edge"
                items={[
                  { value: "top", label: "Top" },
                  { value: "bottom", label: "Bottom" },
                ]}
                value={dock.edge}
                onValueChange={(edge) => save(invoke("set_edge", { edge }))}
              />
            </Glass>

            <h3>Size</h3>
            <Slider
              label="Bar height"
              hint="Everything on the bar scales with it. 80 px is the default."
              min={56}
              max={104}
              step={4}
              value={sizeDraft ?? dock.size}
              unit="px"
              onDraft={previewSize}
              onCommit={commitSize}
            />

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

            <h3>Notifications</h3>
            <Toggle
              label="Use Arcbar's notification toasts"
              hint="Pop-ups in Arcbar's glass style at the end of the bar, with Windows' banners hidden. Off uses Windows' own. Calls and alarms always use Windows'."
              on={look.own_toasts}
              onChange={(v) => save(invoke("set_own_toasts", { on: v }))}
            />

            <h3>Windows taskbar</h3>
            <Toggle
              label="Hide the Windows taskbar"
              hint="Hides the taskbar on the primary display."
              on={dock.hide_taskbar}
              onChange={(v) => save(invoke("set_hide_taskbar", { hide: v }))}
            />

            <h3>Startup</h3>
            <Toggle
              label="Start with Windows"
              hint="Arcbar opens when you sign in. Opening it again while it runs brings up these settings."
              on={startup}
              onChange={(v) => {
                setStartup(v);
                save(invoke("set_start_with_windows", { on: v }).catch((e) => {
                  setStartup(!v);
                  throw e;
                }));
              }}
            />
          </div>
        )}

      </main>
    </div>
  );
}
