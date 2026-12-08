import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "glisse";
import { I } from "../../shared/icons";
import { useAppearance, usePopupEvent } from "../../shared/hooks";
import { LiquidGlass } from "../../components/LiquidGlass";
import "../../bar/themes.css";
import "./WidgetPanel.css";

type Panel = "spotify" | "ai-limits";

export function WidgetPanel({ panel, title, logo, actions, onOpen, children }: {
  panel: Panel;
  title: string;
  logo?: ReactNode;
  actions?: ReactNode;
  onOpen?: (payload: unknown) => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const [opens, setOpens] = useState(0);
  const [look] = useAppearance();

  usePopupEvent<unknown>(`${panel}-opened`, (payload) => {
    setOpens((count) => count + 1);
    onOpen?.(payload);
  });

  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !opens) return;
    const fit = (show: boolean) => {
      void invoke("fit_widget_panel", {
        panel, width: element.offsetWidth, height: element.offsetHeight, show,
      }).catch(() => {});
    };
    fit(true);
    const observer = new ResizeObserver(() => fit(false));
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

  // The bar's own liquid glass (the wallpaper behind the window, bent at the
  // rim), tinted by the bar's theme; the panel sits on it. Settings ›
  // Appearance › Wallpaper behind widgets off: the tint alone.
  return (
    <div className="widget-panel-shell" data-style={look.style} style={{ "--focus": look.accent } as CSSProperties}>
      <LiquidGlass
        filterId={`arcbar-${panel}-glass`}
        radius={24}
        className="widget-panel-glass"
        fallbackBackground="var(--slab)"
        wallpaper={look.widget_wallpaper}
      >
    <section className="widget-panel" role="dialog" aria-label={title} ref={root}>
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
      {children}
    </section>
      </LiquidGlass>
    </div>
  );
}
