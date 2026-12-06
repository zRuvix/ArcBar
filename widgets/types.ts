export type WidgetProps = { demo?: boolean };
export type Zone = "left" | "center" | "right";
export type WidgetPlace = { kind: string; zone: Zone };

export type WidgetState = { layout: WidgetPlace[] };
