import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "glisse";
import { I } from "../../shared/icons";
import { useAppearance, useEdge, usePopupEvent } from "../../shared/hooks";
import { PanelSurface } from "../../components/PanelSurface";
import "../../bar/themes.css";
import "./WidgetPanel.css";

type Panel = "spotify" | "ai-limits" | "cleaner";

/**
 * A widget's panel (Spotify, AI limits, Cleaner), on the same glass every Arcbar panel
 * is made of (components/PanelSurface): the frosted wallpaper under the bar's
 * theme, opening out of the bar as one piece. Like the dock, it always shows
 * the wallpaper (Settings › Wallpaper behind widgets is for the bar's
 * widgets only).
 *
 * `bare` leaves the header out, for a panel that draws its own (Spotify).
 */
export function WidgetPanel({ panel, title, logo, actions, onOpen, bare, className = "", children }: {
  panel: Panel;
  title: string;
  logo?: ReactNode;
  actions?: ReactNode;
  onOpen?: (payload: unknown) => void;
  bare?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const showNext = useRef(false);
  const [opens, setOpens] = useState(0);
  const [open, setOpen] = useState(false);
  const [look] = useAppearance();
  const { edge } = useEdge();

  usePopupEvent<unknown>(`${panel}-opened`, (payload) => {
    setOpen(false);
    showNext.current = true;
    setOpens((count) => count + 1);
    onOpen?.(payload);
  });

  // Leaving hides it; start the next opening from closed.
  useEffect(() => {
    const onBlur = () => setOpen(false);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !opens) return;
    const fit = () => {
      const show = showNext.current;
      showNext.current = false;
      const done = invoke("fit_widget_panel", { panel, width: element.offsetWidth, height: element.offsetHeight, show });
      // Shown (still closed): open it on the window's first frame.
      if (show) void done.finally(() => requestAnimationFrame(() => setOpen(true)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [opens, panel]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") void invoke("dismiss_widget_panel", { panel }).catch(() => {});
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [panel]);

  return (
    <PanelSurface
      ref={root}
      open={open}
      edge={edge}
      className={`widget-panel${open ? " is-open" : ""} ${className}`}
      style={{ "--focus": look.accent, "--accent": look.accent } as CSSProperties}
    >
      <section role="dialog" aria-label={title}>
        {!bare && (
          <header className="widget-panel-header">
            {logo && <span className="widget-panel-logo">{logo}</span>}
            <h1>{title}</h1>
            {actions}
            <Button
              size="sm"
              className="widget-panel-close"
              aria-label="Close panel"
              icon={<I.Close size={16} />}
              onClick={() => { void invoke("dismiss_widget_panel", { panel }).catch(() => {}); }}
            />
          </header>
        )}
        {children}
      </section>
    </PanelSurface>
  );
}

/** Close a widget panel (for panels that draw their own header). */
export const closeWidgetPanel = (panel: Panel) => void invoke("dismiss_widget_panel", { panel }).catch(() => {});
