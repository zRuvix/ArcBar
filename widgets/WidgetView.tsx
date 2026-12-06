import type { WidgetDefinition } from "./catalog";
import type { WidgetProps } from "./types";

export function WidgetView({ widget, demo }: WidgetProps & { widget: WidgetDefinition }) {
  const View = widget.view;
  return <View demo={demo} />;
}
