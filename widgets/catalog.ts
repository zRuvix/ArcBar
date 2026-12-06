import type { ComponentType } from "react";
import { BatteryWidget } from "./builtin/Battery";
import { ClockWidget } from "./builtin/Clock";
import { ControlButton } from "./builtin/ControlButton";
import { FocusWidget } from "./builtin/Focus";
import { NetworkWidget } from "./builtin/Network";
import { SpotifyWidget } from "./builtin/Spotify";
import { SystemWidget } from "./builtin/System";
import type { WidgetManifest, WidgetProps, WidgetState } from "./types";

type BuiltinWidget = {
  id: string;
  name: string;
  description: string;
  view: ComponentType<WidgetProps>;
  default?: true;
};

export type WidgetDefinition = BuiltinWidget | WidgetManifest;

export const builtinWidgets: readonly BuiltinWidget[] = [
  { id: "tray", name: "Control button", description: "Opens the Quick panel.", view: ControlButton, default: true },
  { id: "battery", name: "Battery", description: "Battery level and charging on PCs with a battery.", view: BatteryWidget, default: true },
  { id: "clock", name: "Clock", description: "Day, date and time. Click for the Today panel.", view: ClockWidget, default: true },
  { id: "spotify", name: "Spotify", description: "The song that's playing, with playback controls.", view: SpotifyWidget },
  { id: "system", name: "System stats", description: "CPU and memory use. Click to open Task Manager.", view: SystemWidget },
  { id: "network", name: "Network speed", description: "Download and upload speed.", view: NetworkWidget },
  { id: "focus", name: "Focus timer", description: "Click to start or pause. Scroll to change the length.", view: FocusWidget },
];

export const previewWidgetState: WidgetState = {
  layout: builtinWidgets.filter((widget) => widget.default).map(({ id }) => ({ kind: id, zone: "right" })),
  installed: [],
};
