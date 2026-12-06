export type WidgetProps = { demo?: boolean };
export type Zone = "left" | "center" | "right";
export type WidgetPlace = { kind: string; zone: Zone };

export type WidgetDisplay =
  | { type: "text"; value: string }
  | { type: "clock"; utc: boolean }
  | { type: "battery" }
  | { type: "cpu" }
  | { type: "memory" }
  | { type: "json"; url: string; field: string; sample: string; refreshSeconds: number };

export type WidgetManifest = {
  version: 1;
  id: string;
  name: string;
  description: string;
  display: WidgetDisplay;
  link?: string;
};

export type WidgetState = { layout: WidgetPlace[]; installed: WidgetManifest[] };
