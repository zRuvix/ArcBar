import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useClock, usePoll, type Battery } from "../tauri-src/shared/hooks";
import type { WidgetDefinition } from "./catalog";
import type { WidgetDisplay, WidgetProps } from "./types";

type JsonDisplay = Extract<WidgetDisplay, { type: "json" }>;

function ClockValue({ utc }: { utc: boolean }) {
  return useClock().toLocaleTimeString([], {
    hour: "2-digit", minute: "2-digit", timeZone: utc ? "UTC" : undefined,
  });
}

function MetricValue({ metric }: { metric: "battery" | "cpu" | "memory" }) {
  const battery = usePoll<Battery>(metric === "battery" ? "get_battery" : null, 5_000);
  const stats = usePoll<{ cpu: number; mem: number }>(metric === "battery" ? null : "sys_stats", 2_000);
  const value = metric === "battery" ? battery?.percent : metric === "cpu" ? stats?.cpu : stats?.mem;
  return value == null ? "—" : `${Math.round(value)}%`;
}

async function readJsonValue(url: string, field: string, signal: AbortSignal) {
  const response = await fetch(url, {
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal,
  });
  if (!response.ok || !response.body) throw new Error("Widget data is unavailable.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 65_536) throw new Error("Widget data exceeded 64 KiB.");
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }

  const data: unknown = JSON.parse(body + decoder.decode());
  if (typeof data !== "object" || !data || !Object.prototype.hasOwnProperty.call(data, field)) return "—";
  const value = (data as Record<string, unknown>)[field];
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value).slice(0, 48)
    : "—";
}

function JsonValue({ display }: { display: JsonDisplay }) {
  const { url, field, refreshSeconds } = display;
  const [value, setValue] = useState("—");
  useEffect(() => {
    let active = true;
    let next: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    const refresh = async () => {
      request = new AbortController();
      const timeout = setTimeout(() => request?.abort(), 8_000);
      try {
        const value = await readJsonValue(url, field, request.signal);
        if (active) setValue(value);
      } catch {
        if (active) setValue("—");
      } finally {
        clearTimeout(timeout);
        if (active) next = setTimeout(refresh, refreshSeconds * 1_000);
      }
    };
    setValue("—");
    void refresh();
    return () => {
      active = false;
      clearTimeout(next);
      request?.abort();
    };
  }, [url, field, refreshSeconds]);
  return value;
}

function DisplayValue({ display, demo }: { display: WidgetDisplay; demo?: boolean }) {
  switch (display.type) {
    case "text": return display.value;
    case "clock": return demo ? "09:41" : <ClockValue utc={display.utc} />;
    case "json": return demo ? display.sample : <JsonValue display={display} />;
    case "battery": return demo ? "80%" : <MetricValue metric="battery" />;
    case "cpu": return demo ? "23%" : <MetricValue metric="cpu" />;
    case "memory": return demo ? "62%" : <MetricValue metric="memory" />;
  }
}

export function WidgetView({ widget, demo }: WidgetProps & { widget: WidgetDefinition }) {
  if ("view" in widget) {
    const View = widget.view;
    return <View demo={demo} />;
  }

  const { name, display, description, link } = widget;
  const content = <>
    <span className="community-widget-name">{name}</span>
    <span className="community-widget-value"><DisplayValue display={display} demo={demo} /></span>
  </>;
  if (link && !demo) {
    return (
      <button
        className="cell widget-pill community-widget is-button"
        title={`${description} · ${new URL(link).hostname}`}
        onClick={() => { void openUrl(link).catch(console.error); }}
      >
        {content}
      </button>
    );
  }
  return <div className="cell widget-pill community-widget" title={description}>{content}</div>;
}
