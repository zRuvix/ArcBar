import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AddSquare, CloseSquare, Pin, PinOff, Power, Setting2 } from "reicon-react";
import { useAppearance, useEvent } from "./lib/hooks";
import "./App.css";
import "./Menu.css";

/** A row sent by Rust (lib.rs `MenuEntry`); an empty id is a separator. */
type Entry = { id: string; label: string; icon: string; danger: boolean };

const ICONS: Record<string, typeof Setting2> = {
  settings: Setting2,
  quit: Power,
  pin: Pin,
  unpin: PinOff,
  new: AddSquare,
  close: CloseSquare,
};

/** Every Arcbar menu (bar, tray icon, app tiles): a small frosted popup in
 *  the Settings look, with filled icons. */
export default function Menu() {
  const [look] = useAppearance();
  const [items, setItems] = useState<Entry[]>([]);
  const [opened, setOpened] = useState(0); // replays the entrance each time it opens
  const root = useRef<HTMLDivElement>(null);

  useEvent<Entry[]>("menu-opened", (next) => {
    // Nothing is pre-selected: drop focus left on a button from last time.
    (document.activeElement as HTMLElement | null)?.blur();
    setItems(next);
    setOpened((n) => n + 1);
  });

  // Once the new items are on the page, size the window to them and show it.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || opened === 0) return;
    const r = el.getBoundingClientRect();
    invoke("fit_menu", { width: Math.ceil(r.width), height: Math.ceil(r.height) });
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
      className="menu"
      style={{ "--accent": look.accent } as React.CSSProperties}
      role="menu"
    >
      {items.map((item, i) => {
        if (!item.id) return <div key={`sep-${i}`} className="m-sep" role="separator" />;
        const Icon = ICONS[item.icon];
        return (
          <button
            key={item.id}
            className={`m-item${item.danger ? " m-item--danger" : ""}`}
            role="menuitem"
            onClick={() => invoke("menu_action", { id: item.id })}
          >
            {Icon && <Icon weight="Filled" size={18} className="m-icon" />}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
