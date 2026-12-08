import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "glisse"; // its stylesheet: rows use Glisse's menu-row look
import { I, type Icon } from "../../shared/icons";
import { useAppearance, usePopupEvent } from "../../shared/hooks";
import "../../bar/Bar.css";
import "../../bar/themes.css";
import "./Menu.css";

/** A row sent by Rust (lib.rs `MenuEntry`); an empty id is a separator. */
type Entry = { id: string; label: string; icon: string; danger: boolean };

const ICONS: Record<string, Icon> = {
  settings: I.Settings,
  taskmgr: I.TaskManager,
  quit: I.Power,
  pin: I.Pin,
  unpin: I.PinOff,
  new: I.NewWindow,
  close: I.CloseWindow,
  endtask: I.EndTask,
};

/** Every Arcbar menu (bar, tray icon, app tiles): a small frosted popup in
 *  the Settings look, with filled icons. */
export default function Menu() {
  const [look] = useAppearance();
  const [items, setItems] = useState<Entry[]>([]);
  const [opened, setOpened] = useState(0); // replays the entrance each time it opens
  const root = useRef<HTMLDivElement>(null);

  usePopupEvent<Entry[]>("menu-opened", (next) => {
    // Nothing is pre-selected: drop focus left on a button from last time.
    (document.activeElement as HTMLElement | null)?.blur();
    setItems(next);
    setOpened((n) => n + 1);
  });

  // Once the new items are on the page, size the window to them and show it.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || opened === 0) return;
    // Layout size, not getBoundingClientRect: the entrance animation starts
    // at scale(0.97), which would size the window ~3% short and clip the
    // right/bottom padding. (.menu is border-box, so this includes padding.)
    const cs = getComputedStyle(el);
    invoke("fit_menu", { width: Math.ceil(parseFloat(cs.width)), height: Math.ceil(parseFloat(cs.height)) });
  }, [opened]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && invoke("menu_action", { id: "dismiss" });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      ref={root}
      key={opened}
      className="menu theme-surface"
      data-style={look.style}
      style={{ "--accent": look.accent } as React.CSSProperties}
      role="menu"
    >
      {items.map((item, i) => {
        if (!item.id) return <div key={`sep-${i}`} className="m-sep lg-menu-separator" role="separator" />;
        const Icon = ICONS[item.icon];
        return (
          <button
            key={item.id}
            className={`m-item lg-menu-item${item.danger ? " m-item--danger" : ""}`}
            data-destructive={item.danger ? "" : undefined}
            role="menuitem"
            onClick={() => invoke("menu_action", { id: item.id })}
          >
            <span className="lg-menu-icon">{Icon && <Icon size={18} className="m-icon" />}</span>
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
