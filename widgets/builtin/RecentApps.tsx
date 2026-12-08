import { useEffect, useMemo, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useIcons, usePoll, type RunningApp } from "../../tauri-src/shared/hooks";
import { usePref } from "../prefs";
import type { WidgetProps } from "../types";

/** An app you've used, most recent first. */
type Recent = { path: string; name: string };

const KEY = "arcbar.recent.apps";
/** Remember this many. */
const KEEP = 8;
/** Show this many. */
const SHOW = 4;

const DEMO: { name: string; color: string }[] = [
  { name: "Code", color: "#2f80ed" },
  { name: "Figma", color: "#a259ff" },
  { name: "Notion", color: "#e8e8e8" },
  { name: "Photos", color: "#ff9f0a" },
];

/**
 * The apps you used last, apart from the one you're in: closed ones too, so
 * it's a quick way back to what you were doing. Arcbar notes the app in the
 * foreground as you switch (it never looks at what's inside an app), and
 * keeps the last few on this PC. Click one to bring it back or start it again.
 */
export function RecentAppsWidget({ demo }: WidgetProps) {
  const items = usePoll<RunningApp[]>(demo ? null : "taskbar_items", 2000);
  const [recent, setRecent] = usePref<Recent[]>(KEY, []);

  // Whatever's in front now goes to the head of the list.
  const active = items?.find((a) => a.active);
  useEffect(() => {
    if (!active || recent[0]?.path.toLowerCase() === active.path.toLowerCase()) return;
    const rest = recent.filter((r) => r.path.toLowerCase() !== active.path.toLowerCase());
    setRecent([{ path: active.path, name: active.name }, ...rest].slice(0, KEEP));
  }, [active?.path]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = recent.filter((r) => r.path.toLowerCase() !== active?.path.toLowerCase()).slice(0, SHOW);
  const iconSources = useMemo(() => shown.map((r) => ({ path: r.path }) as RunningApp), [shown.map((r) => r.path).join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const icons = useIcons(demo ? null : iconSources);

  const open = (r: Recent) => {
    const running = items?.find((a) => a.path.toLowerCase() === r.path.toLowerCase() && a.windows.length);
    void (running ? invoke("activate_app", { hwnd: running.windows[0] }) : invoke("launch_app", { path: r.path })).catch(() => {});
  };

  if (demo) {
    return (
      <div className="cell widget-pill recent-apps">
        {DEMO.map((d) => (
          <span key={d.name} className="recent-app">
            <span className="recent-letter" style={{ background: d.color }}>{d.name[0]}</span>
          </span>
        ))}
      </div>
    );
  }
  return (
    <div className="cell widget-pill recent-apps" aria-label="Recent apps">
      {shown.length === 0 ? (
        <span className="recent-empty" title="The apps you switch between show up here.">Recent</span>
      ) : (
        shown.map((r, i) => {
          const icon = icons[r.path];
          return (
            <button
              key={r.path}
              className="recent-app is-button"
              style={{ "--i": i } as CSSProperties}
              title={`${r.name}\nOpen again`}
              aria-label={`Open ${r.name}`}
              onClick={() => open(r)}
            >
              {icon ? (
                <img src={icon} alt="" draggable={false} />
              ) : (
                <span className="recent-letter">{r.name.charAt(0).toUpperCase()}</span>
              )}
            </button>
          );
        })
      )}
    </div>
  );
}
