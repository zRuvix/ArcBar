import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { I } from "../../shared/icons";
import { useEvent } from "../../shared/hooks";
import "./WidgetPanel.css";

type Panel = "spotify" | "ai-limits";

export function toggleWidgetPanel(panel: Panel, provider?: string) {
  return invoke("toggle_widget_panel", { panel, provider });
}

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

  useEvent<unknown>(`${panel}-opened`, (payload) => {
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

  return (
    <section className="widget-panel" role="dialog" aria-label={title} ref={root}>
      <header className="widget-panel-header">
        {logo && <span className="widget-panel-logo">{logo}</span>}
        <h1>{title}</h1>
        {actions}
        <button
          className="widget-panel-button widget-panel-close"
          aria-label="Close panel"
          onClick={() => { void invoke("dismiss_widget_panel", { panel }).catch(() => {}); }}
        >
          <I.Close size={16} />
        </button>
      </header>
      {children}
    </section>
  );
}
