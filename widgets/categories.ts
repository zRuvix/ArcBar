import type { WidgetCategory } from "./catalog";

/** The marketplace's sections, in the order Settings shows them. Icons are
 *  Reicon names, resolved by the page that draws them. */
export const CATEGORIES: { id: WidgetCategory; name: string }[] = [
  { id: "clocks", name: "Clocks" },
  { id: "productivity", name: "Productivity" },
  { id: "system", name: "System" },
  { id: "media", name: "Media & Audio" },
  { id: "ai", name: "AI" },
  { id: "installed", name: "Installed" },
];
