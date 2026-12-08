import type { CustomTheme } from "./hooks";

/** "#rgb" / "#rrggbb" as [r, g, b], or null for anything else. */
function rgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

/**
 * Your own theme as the glass's tint (`--slab`, themes.css): one colour, or a
 * gradient between two, as see-through as its strength says.
 */
export function customSlab(theme: CustomTheme): string {
  const alpha = Math.min(100, Math.max(20, theme.opacity)) / 100;
  const colour = (hex: string) => {
    const c = rgb(hex) ?? [94, 92, 230];
    return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})`;
  };
  if (theme.kind === "solid") return colour(theme.from);
  return `linear-gradient(${theme.angle % 360}deg, ${colour(theme.from)}, ${colour(theme.to)})`;
}

/** Make the custom theme available to everything in this window. */
export function applyCustomTheme(theme: CustomTheme) {
  document.documentElement.style.setProperty("--custom-slab", customSlab(theme));
}
