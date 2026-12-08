import { useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ArrowDown2, Category, Clock, Cpu, Headphones, MagicStar, Puzzle, Timer } from "reicon-react";
import { Button, Glass, SearchField } from "glisse";
import { Duo } from "../../components/Duo";
import { builtinWidgets, type WidgetCategory, type WidgetDefinition } from "../../../widgets/catalog";
import { CATEGORIES } from "../../../widgets/categories";
import { WidgetView } from "../../../widgets/WidgetView";
import type { WidgetState } from "../../../widgets/types";
import type { DockStyle } from "../../shared/hooks";

/**
 * Settings › Widgets: a marketplace of every widget Arcbar has. The sidebar's
 * Widgets entry opens into the categories (Settings.tsx); the page shows the
 * chosen one, or every category as a collapsible section, each a grid of live
 * previews. Clicking a preview adds it to the bar or takes it off. Widgets on
 * the bar are ringed in the accent colour and ticked.
 */

export type WidgetFilter = "all" | WidgetCategory;

export const WIDGET_ICONS: Record<WidgetFilter, typeof Clock> = {
  all: Category,
  clocks: Clock,
  productivity: Timer,
  system: Cpu,
  media: Headphones,
  ai: MagicStar,
  installed: Puzzle,
};

const categoryOf = (widget: WidgetDefinition): WidgetCategory => ("category" in widget ? widget.category : "installed");

const allWidgets = (state: WidgetState | null): WidgetDefinition[] => [...builtinWidgets, ...(state?.installed ?? [])];

/** The categories that hold any widget, with how many: the sidebar's entries. */
export function widgetCategories(state: WidgetState | null) {
  const widgets = allWidgets(state);
  return [
    { id: "all" as WidgetFilter, name: "All Widgets", count: widgets.length },
    ...CATEGORIES.map((c) => ({ id: c.id as WidgetFilter, name: c.name, count: widgets.filter((w) => categoryOf(w) === c.id).length })).filter(
      (c) => c.count > 0,
    ),
  ];
}

/** The page's search box, for the header's right side. */
export function WidgetSearch({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
  return (
    <SearchField
      className="wm-search"
      size="sm"
      value={query}
      placeholder="Search widgets"
      spellCheck={false}
      aria-label="Search widgets"
      onValueChange={onQuery}
      onKeyDown={(event) => {
        // Escape clears the search first (and only then closes the window).
        if (event.key === "Escape" && query) {
          event.stopPropagation();
          onQuery("");
        }
      }}
    />
  );
}

export function WidgetMarket({
  dockStyle,
  filter,
  query,
  state,
}: {
  dockStyle: DockStyle;
  filter: WidgetFilter;
  query: string;
  /** The widget state Settings already holds (useWidgetState). */
  state: WidgetState | null;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [closed, setClosed] = useState<Set<WidgetCategory>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const canEdit = isTauri() && !!state && !busy;

  const widgets = useMemo(() => allWidgets(state), [state]);
  const onBar = new Set(state?.layout.map(({ kind }) => kind) ?? []);
  const needle = query.trim().toLowerCase();
  const matches = (widget: WidgetDefinition) =>
    !needle || widget.name.toLowerCase().includes(needle) || widget.description.toLowerCase().includes(needle);

  const sections = CATEGORIES.map((category) => ({
    ...category,
    shown: widgets.filter((widget) => categoryOf(widget) === category.id && matches(widget)),
  })).filter((section) => (filter === "all" || section.id === filter) && section.shown.length > 0);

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
    void change(() => invoke(onBar.has(widget.id) ? "remove_widget" : "add_widget", { kind: widget.id }));
  };

  const flip = (id: WidgetCategory) =>
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="s-body wm-body">
      <div className="wm-summary">
        <span className="wm-count">{widgets.length}</span>
        <span className="wm-onbar">widgets · {onBar.size} in bar</span>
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
        <Button variant="filled" className="wm-install" disabled={!canEdit} loading={busy} onClick={() => picker.current?.click()}>
          Install widget…
        </Button>
      </div>
      {error && <p className="action-error wm-error" role="alert">{error}</p>}
      {status && <p className="wm-status" role="status">{status}</p>}

      {!state && <p className="wm-empty">Loading widgets…</p>}
      {state && sections.length === 0 && (
        <p className="wm-empty">{needle ? `No widgets match “${query.trim()}”.` : "No widgets here yet."}</p>
      )}
      {/* Keyed by the filter, so picking another category fades the page in. */}
      <div className="wm-sections" key={filter}>
        {sections.map((section) => {
          const open = !closed.has(section.id) || !!needle;
          return (
            <section key={section.id} className={`wm-section${open ? " is-open" : ""}`}>
              <button className="wm-section-head" aria-expanded={open} onClick={() => flip(section.id)}>
                <Duo icon={WIDGET_ICONS[section.id]} size={18} />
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
      </div>
      <p className="wm-hint">Drag any widget along the bar to put them in order.</p>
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
      {/* Not a <button>: the preview inside has buttons of its own, and a
          button can't hold buttons. Behaves as one (click, Enter, Space). */}
      <Glass
        interactive={!disabled}
        className="wm-card"
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-pressed={added}
        aria-label={`${added ? "Remove" : "Add"} ${widget.name}`}
        title={widget.description}
        onClick={() => !disabled && onToggle()}
        onKeyDown={(event) => {
          if (disabled || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          onToggle();
        }}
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
      </Glass>
      <span className="wm-name">{widget.name}</span>
      {host && <span className="wm-meta">Data from {host}</span>}
      {onUninstall && (
        <Button size="sm" destructive className="wm-uninstall" disabled={disabled} onClick={onUninstall} aria-label={`Uninstall ${widget.name}`}>
          Uninstall
        </Button>
      )}
    </div>
  );
}
