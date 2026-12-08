import React, { useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Glass } from "glisse";
import { I } from "../../shared/icons";
import { useAppearance, useEdge, useEvent, usePopupEvent } from "../../shared/hooks";
import "../../bar/Bar.css";
import "../menu/Menu.css";
import "./Preview.css";

type Item = { hwnd: number; title: string; aspect: number; snapshot: string | null };
type Show = { seq: number; icon: string | null; items: Item[]; switching: boolean; dir: number };

/** Position of `el` inside `root` from layout offsets (ignores transforms). */
function offsetWithin(el: HTMLElement, root: HTMLElement) {
  let x = 0;
  let y = 0;
  for (let n: HTMLElement | null = el; n && n !== root; n = n.offsetParent as HTMLElement | null) {
    x += n.offsetLeft;
    y += n.offsetTop;
  }
  return { x, y };
}

/** Picture box height; width follows the window's shape. */
const THUMB_H = 118;
const thumbWidth = (aspect: number) => Math.round(Math.min(236, Math.max(150, THUMB_H * aspect)));

/**
 * Live previews of an app's windows (hover an app on the bar). The page lays
 * out a card per window and leaves an empty box where the picture goes; Rust
 * then has Windows draw the live window into that box (preview.rs).
 */
export default function Preview() {
  const [look] = useAppearance();
  const { edge } = useEdge();
  const [show, setShow] = useState<Show | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [snaps, setSnaps] = useState<{ seq: number; images: Record<number, string> } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const animate = useRef(true); // first layout of a new hover animates in
  const latest = useRef(0);

  usePopupEvent<Show>("preview-show", (next) => {
    if (next.seq <= latest.current) return;
    latest.current = next.seq;
    animate.current = true;
    setLeaving(false);
    setSnaps({ seq: next.seq, images: {} });
    setShow(next);
  });
  useEvent("preview-hide", () => setLeaving(true));

  // Fresh last-seen pictures arrive just after the cards (preview.rs). Kept
  // apart from `show` so they never trigger a re-layout of the live pictures.
  useEvent<{ seq: number; hwnd: number; url: string }>("preview-snapshot", ({ seq, hwnd, url }) => {
    setSnaps((current) => current?.seq === seq
      ? { seq, images: { ...current.images, [hwnd]: url } }
      : current);
  });

  // Report the layout: window size and where each picture goes.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !show) return;
    // Layout offsets, not getBoundingClientRect: the cards start their entrance
    // animation shifted and scaled, and the pictures must go where they land.
    const thumbs = Array.from(el.querySelectorAll<HTMLElement>("[data-hwnd]")).map((t) => {
      const { x, y } = offsetWithin(t, el);
      return { hwnd: Number(t.dataset.hwnd), x, y, w: t.offsetWidth, h: t.offsetHeight };
    });
    invoke("preview_fit", {
      seq: show.seq,
      width: el.offsetWidth,
      height: el.offsetHeight,
      thumbs,
      animate: animate.current,
      dir: show.dir,
    });
    animate.current = false;
  }, [show]);

  const closeWindow = (hwnd: number) => {
    invoke("preview_close_window", { hwnd });
    setShow((s) => {
      if (!s) return s;
      const items = s.items.filter((i) => i.hwnd !== hwnd);
      if (items.length === 0) {
        invoke("preview_hide");
        return s;
      }
      return { ...s, items };
    });
  };

  return (
    <div
      ref={root}
      key={show?.seq}
      className={`menu preview preview--from-${edge}${show?.switching ? " is-switching" : ""}${leaving ? " is-leaving" : ""}`}
      style={{ "--accent": look.accent, "--dir": show?.dir ?? 0 } as React.CSSProperties}
      onPointerEnter={() => invoke("preview_pointer", { inside: true })}
      onPointerLeave={() => invoke("preview_pointer", { inside: false })}
    >
      {show?.items.map((item, i) => {
        const snapshot = (snaps?.seq === show.seq ? snaps.images[item.hwnd] : undefined) ?? item.snapshot;
        return (
          <Glass
            key={item.hwnd}
            className="pv-card"
            style={{ "--i": i, width: thumbWidth(item.aspect) } as React.CSSProperties}
            onClick={() => invoke("preview_activate", { hwnd: item.hwnd })}
            title={item.title}
          >
            <div className="pv-head">
              {show.icon && <img className="pv-icon" src={show.icon} alt="" draggable={false} />}
              <span className="pv-title">{item.title}</span>
              <Button
                size="sm"
                destructive
                className="pv-close"
                title="Close window"
                aria-label="Close window"
                icon={<I.Close size={14} />}
                onClick={(e) => {
                  e.stopPropagation();
                  closeWindow(item.hwnd);
                }}
              />
            </div>
            {/* Layers, bottom to top: the app icon, the last-seen snapshot of the
                window, then the live picture Windows draws over both. An app
                that stopped drawing (covered Spotify, Chromium apps…) shows its
                snapshot; one that never could be captured shows its icon. */}
            <div className="pv-thumb" data-hwnd={item.hwnd} style={{ height: THUMB_H }}>
              {show.icon && <img className="pv-fallback" src={show.icon} alt="" draggable={false} />}
              {snapshot && <img className="pv-snap" src={snapshot} alt="" draggable={false} />}
            </div>
          </Glass>
        );
      })}
    </div>
  );
}
