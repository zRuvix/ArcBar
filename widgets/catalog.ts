import { createElement, type ComponentType } from "react";
import { LIMIT_PROVIDERS, isLimitProvider } from "./aiLimits";
import { AiLimitWidget } from "./builtin/AiLimits";
import { BatteryWidget } from "./builtin/Battery";
import { BatteryClearWidget } from "./builtin/BatteryClear";
import { CleanerWidget } from "./builtin/Cleaner";
import { ClockWidget } from "./builtin/Clock";
import { MORE_CLOCKS } from "./builtin/Clocks";
import { ControlButton } from "./builtin/ControlButton";
import { FocusWidget } from "./builtin/Focus";
import { GitHubWidget } from "./builtin/GitHub";
import { NetworkWidget } from "./builtin/Network";
import { RecentAppsWidget } from "./builtin/RecentApps";
import { SpotifyWidget } from "./builtin/Spotify";
import { SystemWidget } from "./builtin/System";
import { WeatherWidget } from "./builtin/Weather";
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
  { id: "weather", name: "Weather", description: "The weather now, on a sky of its own. Set the place in Settings › Widgets.", category: "productivity", view: WeatherWidget },
  { id: "github", name: "GitHub activity", description: "Your last 18 weeks of contributions, a dot a day. Set your username in Settings › Widgets.", category: "productivity", view: GitHubWidget },
  { id: "battery-clear", name: "Battery (clear)", description: "The battery level standing right on the bar, with no tile behind it.", category: "system", view: BatteryClearWidget },
  { id: "cleaner", name: "Cleaner", description: "Temp files and Node.js, Python and Rust junk: caches and old build folders. Click to review and clean. Pick project folders in Settings › Widgets.", category: "system", view: CleanerWidget },
  { id: "recent-apps", name: "Recent apps", description: "The apps you used last, closed ones too. Click one to open it again.", category: "system", view: RecentAppsWidget },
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
