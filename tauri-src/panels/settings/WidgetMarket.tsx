import { useEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ArrowDown2, Category, Clock, Cpu, Headphones, MagicStar, Puzzle, Timer } from "reicon-react";
import { Button, Combobox, Glass, Input, SearchField } from "glisse";
import { GITHUB_USER, githubUsername, usePref, WEATHER_PLACE, type Place } from "../../../widgets/prefs";
import { SectionHead } from "./AppearanceSettings";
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

  // The bar's widgets, in their order on it.
  const placed = (state?.layout ?? [])
    .map(({ kind }) => widgets.find((widget) => widget.id === kind))
    .filter((widget): widget is WidgetDefinition => !!widget);

  return (
    <div className="s-body ap wm-body">
      <div className="ap-page">
        {/* -------------------------------------------------- on your bar */}
        <section className="ap-section ap-section--first">
          <SectionHead
            title="On your bar"
            hint={`${placed.length} of ${widgets.length} widgets · drag them along the bar to put them in order.`}
          >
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
            <Button variant="filled" size="sm" disabled={!canEdit} loading={busy} onClick={() => picker.current?.click()}>
              Install widget…
            </Button>
          </SectionHead>
          {/* The bar's widgets as they draw on it, on the wallpaper scene.
              Each comes off with its × (or by clicking its tile below). */}
          <Glass className="ap-card">
            <div className="wm-stage" data-glisse-backdrop="">
              <div className="wm-strip" data-style={dockStyle}>
                {placed.length === 0 ? (
                  <span className="wm-strip-empty">{state ? "Nothing here yet. Pick widgets below." : "Loading…"}</span>
                ) : (
                  placed.map((widget) => (
                    <span key={widget.id} className="wm-strip-item">
                      <span className="w-bar" data-style={dockStyle} inert>
                        <WidgetView widget={widget} demo />
                      </span>
                      <button
                        className="wm-strip-x"
                        disabled={!canEdit}
                        aria-label={`Remove ${widget.name}`}
                        title={`Remove ${widget.name}`}
                        onClick={() => toggle(widget)}
                      >
                        <svg viewBox="0 0 12 12" width="8" height="8" aria-hidden>
                          <path d="M3 3l6 6M9 3l-6 6" />
                        </svg>
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>
          </Glass>
          {error && <p className="action-error wm-note" role="alert">{error}</p>}
          {status && <p className="wm-note wm-status" role="status">{status}</p>}
        </section>

        {(onBar.has("weather") || onBar.has("github")) && (
          <section className="ap-section" id="widget-settings">
            <SectionHead title="Widget settings" hint="For the widgets on your bar that need a little to go on." />
            <Glass className="ap-card">
              <div className="ap-rows">
                {onBar.has("weather") && <WeatherPlace />}
                {onBar.has("github") && <GitHubUser />}
              </div>
            </Glass>
          </section>
        )}

        {state && sections.length === 0 && (
          <p className="wm-empty">{needle ? `No widgets match “${query.trim()}”.` : "No widgets here yet."}</p>
        )}

        {/* ---------------------------------------------- categories
            Keyed by the filter, so picking another category fades in. */}
        <div className="wm-sections" key={filter}>
          {sections.map((section) => {
            const foldable = filter === "all" && !needle;
            const open = !foldable || !closed.has(section.id);
            return (
              <section key={section.id} className={`ap-section wm-section${open ? " is-open" : ""}`}>
                <SectionHead
                  title={section.name}
                  hint={`${CATEGORY_HINTS[section.id]} · ${section.shown.length} ${section.shown.length === 1 ? "widget" : "widgets"}`}
                >
                  {foldable && (
                    <Button
                      size="sm"
                      className="wm-fold"
                      aria-expanded={open}
                      aria-label={`${open ? "Hide" : "Show"} ${section.name}`}
                      title={open ? "Hide" : "Show"}
                      icon={<ArrowDown2 size={16} />}
                      onClick={() => flip(section.id)}
                    />
                  )}
                </SectionHead>
                {/* Opens and closes by animating its row from 0fr to 1fr. */}
                <div className="wm-section-body" inert={!open}>
                  <div className="wm-section-clip">
                    <Glass className="ap-card wm-card-group">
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
                    </Glass>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- widget settings */

type Found = { name: string; admin1?: string; country?: string; latitude: number; longitude: number };

/** The weather's place: type a city, pick it from what Open-Meteo finds. */
function WeatherPlace() {
  const [place, setPlace] = usePref<Place | null>(WEATHER_PLACE, null);
  const [text, setText] = useState(place?.name ?? "");
  const [found, setFound] = useState<Found[]>([]);
  useEffect(() => {
    const name = text.trim();
    if (name.length < 2 || name === place?.name) return setFound([]);
    const id = window.setTimeout(() => {
      fetch(`https://geocoding-api.open-meteo.com/v1/search?count=6&name=${encodeURIComponent(name)}`)
        .then((r) => r.json())
        .then((json: { results?: Found[] }) => setFound(json.results ?? []))
        .catch(() => setFound([]));
    }, 250);
    return () => window.clearTimeout(id);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = (f: Found) => [f.name, f.admin1, f.country].filter(Boolean).join(", ");
  return (
    <div className="s-row is-bare">
      <span className="s-text">
        <span className="s-label">Weather place</span>
        <span className="s-hint">{place ? `Showing ${place.name}.` : "Until you pick one, the city of your time zone."}</span>
      </span>
      <Combobox
        className="wm-pref-field"
        size="sm"
        aria-label="Weather place"
        placeholder="Search a city"
        items={found.map((f) => ({ value: `${f.latitude},${f.longitude}`, label: label(f) }))}
        filter={() => true}
        empty={text.trim().length < 2 ? "Type a city" : "No places found"}
        inputValue={text}
        onInputValueChange={setText}
        onValueChange={(value) => {
          const hit = found.find((f) => `${f.latitude},${f.longitude}` === value);
          if (!hit) return;
          setPlace({ name: hit.name, lat: hit.latitude, lon: hit.longitude });
          setText(hit.name);
          setFound([]);
        }}
      />
    </div>
  );
}

/** Whose GitHub activity to show: a username, an @name or a profile link. */
function GitHubUser() {
  const [user, setUser] = usePref<string | null>(GITHUB_USER, null);
  const [text, setText] = useState(user ?? "");
  const [problem, setProblem] = useState("");
  useEffect(() => setText(user ?? ""), [user]);
  const save = () => {
    if (!text.trim()) {
      setProblem("");
      return setUser(null);
    }
    const name = githubUsername(text);
    if (!name) return setProblem("That isn't a GitHub username.");
    setProblem("");
    setText(name);
    if (name !== user) setUser(name);
  };
  return (
    <div className="s-row is-bare">
      <span className="s-text">
        <span className="s-label">GitHub username</span>
        <span className={`s-hint${problem ? " is-problem" : ""}`} role={problem ? "alert" : undefined}>
          {problem || (user ? `Showing github.com/${user}. Public activity only.` : "Your username or profile link. Public activity only; no sign-in.")}
        </span>
      </span>
      <Input
        id="github-user"
        className="wm-pref-field"
        size="sm"
        aria-label="GitHub username"
        placeholder="username"
        spellCheck={false}
        value={text}
        onValueChange={(v) => {
          setText(v);
          setProblem("");
        }}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && (save(), (e.currentTarget as HTMLInputElement).blur())}
      />
    </div>
  );
}

/** One quiet line under each category's title. */
const CATEGORY_HINTS: Record<WidgetCategory, string> = {
  clocks: "Time and date, in many faces",
  productivity: "Timers and focus sessions",
  system: "Battery, network and how hard your PC is working",
  media: "What's playing, with its controls",
  ai: "How much of your AI plans you've used",
  installed: "Widgets you added from a file",
};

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
        <span className={`wm-badge${added ? " ap-badge" : ""}`} aria-hidden>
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
