import { useMemo, useRef, useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ArrowDown2, ArrowLeft, Category, Clock, Cpu, Headphones, MagicStar, Puzzle, SearchNormal, Timer } from "reicon-react";
import { Duo } from "../../components/Duo";
import { builtinWidgets, type WidgetCategory, type WidgetDefinition } from "../../../widgets/catalog";
import { CATEGORIES } from "../../../widgets/categories";
import { useWidgetState } from "../../../widgets/useWidgetState";
import { WidgetView } from "../../../widgets/WidgetView";
import type { DockStyle } from "../../shared/hooks";

/**
 * Settings › Widgets: a marketplace of every widget Arcbar has. Categories and
 * search on the left; on the right, a collapsible section per category, each
 * a grid of live previews. Clicking a preview adds it to the bar or takes it
 * off. Widgets on the bar are ringed in the accent colour and ticked.
 */

type Filter = "all" | WidgetCategory;

const ICONS: Record<Filter, typeof Clock> = {
  all: Category,
  clocks: Clock,
  productivity: Timer,
  system: Cpu,
  media: Headphones,
  ai: MagicStar,
  installed: Puzzle,
};

const categoryOf = (widget: WidgetDefinition): WidgetCategory => ("category" in widget ? widget.category : "installed");

export function WidgetMarket({
  dockStyle,
  onBack,
  controls,
  onDrag,
}: {
  dockStyle: DockStyle;
  onBack: () => void;
  /** The window's minimize and close buttons. */
  controls: ReactNode;
  onDrag: (event: React.MouseEvent) => void;
}) {
  const state = useWidgetState();
  const picker = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Set<WidgetCategory>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const canEdit = isTauri() && !!state && !busy;

  const widgets = useMemo(() => [...builtinWidgets, ...(state?.installed ?? [])], [state?.installed]);
  const onBar = new Set(state?.layout.map(({ kind }) => kind) ?? []);
  const needle = query.trim().toLowerCase();
  const matches = (widget: WidgetDefinition) =>
    !needle || widget.name.toLowerCase().includes(needle) || widget.description.toLowerCase().includes(needle);

  // Each category with the widgets it holds (and, while searching, the ones that match).
  const sections = CATEGORIES.map((category) => {
    const all = widgets.filter((widget) => categoryOf(widget) === category.id);
    return { ...category, all, shown: all.filter(matches) };
  }).filter((section) => section.all.length > 0);
  const visible = sections.filter((section) => (filter === "all" || section.id === filter) && section.shown.length > 0);
  const total = widgets.length;
  const title = filter === "all" ? "All Widgets" : CATEGORIES.find((c) => c.id === filter)?.name ?? "Widgets";
  const count = filter === "all" ? total : sections.find((s) => s.id === filter)?.all.length ?? 0;

  const change = async (action: () => Promise<unknown>, message = "") => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
      setStatus(message);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  };

  const importFile = (file: File) => change(async () => {
    if (file.size > 16_384) throw new Error("Widget files must be 16 KiB or smaller.");
    await invoke("install_widget", { contents: await file.text() });
  }, "Widget installed.");

  const toggle = (widget: WidgetDefinition) => {
    if (!canEdit) return;
    const added = onBar.has(widget.id);
    void change(() => invoke(added ? "remove_widget" : "add_widget", { kind: widget.id }));
  };

  const flip = (id: WidgetCategory) =>
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="wm">
      <aside className="wm-side" onMouseDown={onDrag}>
        <label className="wm-search">
          <SearchNormal size={16} />
          <input
            value={query}
            placeholder="Search widgets"
            spellCheck={false}
            aria-label="Search widgets"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.stopPropagation();
                setQuery("");
              }
            }}
          />
        </label>
        <nav aria-label="Widget categories">
          {[{ id: "all" as Filter, name: "All Widgets", size: total }, ...sections.map((s) => ({ id: s.id as Filter, name: s.name, size: s.all.length }))].map(
            (item) => (
              <button
                key={item.id}
                className={`wm-nav${filter === item.id ? " is-on" : ""}`}
                aria-current={filter === item.id ? "page" : undefined}
                onClick={() => setFilter(item.id)}
              >
                <Duo icon={ICONS[item.id]} size={20} />
                <span className="wm-nav-name">{item.name}</span>
                <span className="wm-nav-count">{item.size}</span>
              </button>
            ),
          )}
        </nav>
        <button className="wm-back" onClick={onBack}>
          <ArrowLeft size={16} />
          Settings
        </button>
      </aside>

      <main className="wm-main">
        <header className="wm-head" onMouseDown={onDrag}>
          <h2>{title}</h2>
          <span className="wm-count">{count}</span>
          <span className="wm-onbar">{onBar.size} in bar</span>
          <input
            ref={picker}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void importFile(file);
            }}
          />
          <button className="s-button wm-install" disabled={!canEdit} onClick={() => picker.current?.click()}>
            Install widget…
          </button>
          {controls}
        </header>
        {error && <p className="action-error s-error" role="alert">{error}</p>}
        {status && <p className="wm-status" role="status">{status}</p>}

        <div className="wm-body">
          {!state && <p className="wm-empty">Loading widgets…</p>}
          {state && visible.length === 0 && (
            <p className="wm-empty">{needle ? `No widgets match “${query.trim()}”.` : "No widgets here yet."}</p>
          )}
          {visible.map((section) => {
            const open = !closed.has(section.id) || !!needle;
            return (
              <section key={section.id} className={`wm-section${open ? " is-open" : ""}`}>
                <button className="wm-section-head" aria-expanded={open} onClick={() => flip(section.id)}>
                  <Duo icon={ICONS[section.id]} size={18} />
                  <span className="wm-section-name">{section.name}</span>
                  <span className="wm-section-count">{section.shown.length}</span>
                  <ArrowDown2 size={16} className="wm-chevron" />
                </button>
                {/* Opens and closes by animating its row from 0fr to 1fr. */}
                <div className="wm-section-body" inert={!open}>
                  <div className="wm-section-clip">
                    <div className="wm-grid">
                      {section.shown.map((widget) => (
                        <Tile
                          key={widget.id}
                          widget={widget}
                          dockStyle={dockStyle}
                          added={onBar.has(widget.id)}
                          disabled={!canEdit}
                          onToggle={() => toggle(widget)}
                          onUninstall={
                            categoryOf(widget) === "installed"
                              ? () => void change(() => invoke("uninstall_widget", { id: widget.id }), "Widget uninstalled.")
                              : undefined
                          }
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            );
          })}
          <p className="wm-hint">Drag any widget along the bar to put them in order.</p>
        </div>
      </main>
    </div>
  );
}

function Tile({
  widget,
  dockStyle,
  added,
  disabled,
  onToggle,
  onUninstall,
}: {
  widget: WidgetDefinition;
  dockStyle: DockStyle;
  added: boolean;
  disabled: boolean;
  onToggle: () => void;
  onUninstall?: () => void;
}) {
  const host = !("view" in widget) && widget.display.type === "json" ? new URL(widget.display.url).hostname : null;
  return (
    <div className={`wm-tile${added ? " is-added" : ""}`}>
      <button
        className="wm-card"
        disabled={disabled}
        aria-pressed={added}
        aria-label={`${added ? "Remove" : "Add"} ${widget.name}`}
        title={widget.description}
        onClick={onToggle}
      >
        <span className="wm-preview" inert>
          <span className="w-bar" data-style={dockStyle}>
            <WidgetView widget={widget} demo />
          </span>
        </span>
        <span className="wm-badge" aria-hidden>
          {added ? (
            <svg viewBox="0 0 12 12" width="12" height="12"><path d="M2.5 6.2 5 8.6l4.5-5" /></svg>
          ) : (
            <svg viewBox="0 0 12 12" width="12" height="12"><path d="M6 2.5v7M2.5 6h7" /></svg>
          )}
        </span>
      </button>
      <span className="wm-name">{widget.name}</span>
      {host && <span className="wm-meta">Data from {host}</span>}
      {onUninstall && (
        <button className="wm-uninstall" disabled={disabled} onClick={onUninstall} aria-label={`Uninstall ${widget.name}`}>
          Uninstall
        </button>
      )}
    </div>
  );
}
