import { createElement, type ComponentType } from "react";
import { LIMIT_PROVIDERS, isLimitProvider } from "./aiLimits";
import { AiLimitWidget } from "./builtin/AiLimits";
import { BatteryWidget } from "./builtin/Battery";
import { ClockWidget } from "./builtin/Clock";
import { MORE_CLOCKS } from "./builtin/Clocks";
import { ControlButton } from "./builtin/ControlButton";
import { FocusWidget } from "./builtin/Focus";
import { NetworkWidget } from "./builtin/Network";
import { SpotifyWidget } from "./builtin/Spotify";
import { SystemWidget } from "./builtin/System";
import type { WidgetManifest, WidgetProps, WidgetState } from "./types";

/** Where a widget sits in Settings' widget marketplace (widgets/categories.ts). */
export type WidgetCategory = "clocks" | "productivity" | "system" | "media" | "ai" | "installed";

type BuiltinWidget = {
  id: string;
  name: string;
  description: string;
  category: Exclude<WidgetCategory, "installed">;
  view: ComponentType<WidgetProps>;
  default?: true;
};

export type WidgetDefinition = BuiltinWidget | WidgetManifest;

export const builtinWidgets: readonly BuiltinWidget[] = [
  { id: "tray", name: "Control button", description: "Opens the Quick panel.", category: "system", view: ControlButton, default: true },
  { id: "battery", name: "Battery", description: "Battery level and charging on PCs with a battery.", category: "system", view: BatteryWidget, default: true },
  { id: "clock", name: "Clock", description: "Day, date and time. Click for the Today panel.", category: "clocks", view: ClockWidget, default: true },
  ...MORE_CLOCKS,
  { id: "spotify", name: "Spotify", description: "The song that's playing, with playback controls.", category: "media", view: SpotifyWidget },
  { id: "system", name: "System stats", description: "CPU and memory use. Click to open Task Manager.", category: "system", view: SystemWidget },
  { id: "network", name: "Network speed", description: "Download and upload speed.", category: "system", view: NetworkWidget },
  { id: "focus", name: "Focus timer", description: "Click to start or pause. Scroll to change the length.", category: "productivity", view: FocusWidget },
  ...Object.keys(LIMIT_PROVIDERS).filter(isLimitProvider).map((provider) => {
    const { label } = LIMIT_PROVIDERS[provider];
    return {
      id: `${provider}-limits`,
      name: `${label} limits`,
      description: `${label} quota used. Click to see usage windows and resets.`,
      category: "ai" as const,
      view: (props: WidgetProps) => createElement(AiLimitWidget, { ...props, provider }),
    };
  }),
];

export const previewWidgetState: WidgetState = {
  layout: builtinWidgets.filter((widget) => widget.default).map(({ id }) => ({ kind: id, zone: "right" })),
  installed: [],
};
