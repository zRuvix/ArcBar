import { forwardRef, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useAppearance } from "../shared/hooks";
import { useWallpaperBackdrop } from "../shared/wallpaper";
import "../bar/themes.css";
import "./PanelSurface.css";

/**
 * The glass a bar panel (Today, Quick) is made of: the desktop wallpaper
 * where the window sits, frosted as Glisse's regular glass is, tinted with
 * the bar's theme, with squircle corners and a soft shadow. Drawn by the page, not by
 * Windows, so the surface and everything on it open as one piece: hidden
 * while `open` is false, and when it turns true the panel rises out of the
 * bar and settles with a spring.
 *
 * The outer element (`ref`) is what the window is fitted to: the panel plus
 * room around it for its shadow.
 */
export const PanelSurface = forwardRef<
  HTMLDivElement,
  {
    open: boolean;
    edge: "top" | "bottom";
    /** Classes for the panel itself (the glass). */
    className: string;
    style?: CSSProperties;
    /** No wallpaper behind it, only the theme's tint (Settings › Wallpaper behind widgets off). */
    plain?: boolean;
    surfaceRef?: React.Ref<HTMLDivElement>;
    children: ReactNode;
  }
>(function PanelSurface({ open, edge, className, style, plain = false, surfaceRef, children }, ref) {
  const wall = useWallpaperBackdrop(!plain);
  const [look] = useAppearance();
  // Glisse's controls bend what's behind them, which costs a frame's work for
  // each of them on every frame the panel moves. While it opens they keep
  // their frost and light but don't bend; they bend again once it has
  // settled. (The opening lasts 0.5 s: PanelSurface.css.)
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!open) return setSettled(false);
    const id = window.setTimeout(() => setSettled(true), 520);
    return () => window.clearTimeout(id);
  }, [open]);
  return (
    <div
      ref={ref}
      className={`panel-shell panel-shell--${edge}${open ? " is-open" : ""}`}
      style={style}
      data-glisse-refraction={settled ? "on" : "off"}
    >
      <div
        ref={surfaceRef}
        className={`panel-glass theme-surface${wall ? "" : " is-plain"} ${className}`}
        data-style={look.style}
        style={wall}
      >
        {children}
      </div>
    </div>
  );
});
