import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAppearance, useEdge, useEvent, usePopupEvent } from "../../shared/hooks";
import "../../shared/tooltip.css";
import "../../bar/themes.css";

/** One tip to show (panels/tip.rs `TipShow`). */
type TipShow = { seq: number; text: string };

/** Room around the tip for its shadow; the window is fitted to the tip plus this. */
const PAD = 10;

/**
 * The bar's tooltips (shared/tooltip.ts, "window" mode): the bar is a thin
 * strip with no room for one, so each opens here, in a click-through window
 * just outside the bar that never takes focus (panels/tip.rs).
 */
export default function Tip() {
  const [look] = useAppearance();
  const { edge } = useEdge();
  const [tip, setTip] = useState<TipShow | null>(null);
  const [on, setOn] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  usePopupEvent<TipShow>("tip-show", (next) => {
    setOn(false);
    setTip(next);
  });
  useEvent("tip-hide", () => setOn(false));

  // Measured: fit the window to it and show it, then spring it in.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    void invoke("fit_tip", { seq: tip.seq, width: el.offsetWidth + PAD * 2, height: el.offsetHeight + PAD * 2 })
      .then((shown) => shown && requestAnimationFrame(() => setOn(true)))
      .catch(() => {});
  }, [tip]);

  useEffect(() => {
    document.body.style.background = "transparent";
  }, []);

  return (
    <div style={{ padding: PAD, width: "max-content" }}>
      {tip && (
        <div
          ref={box}
          role="tooltip"
          // Below a bar at the top, above one at the bottom: it grows out of the bar.
          className={`arc-tip${edge === "top" ? " is-below" : ""}${on ? " is-on" : ""}`}
          data-style={look.style}
        >
          {tip.text}
        </div>
      )}
    </div>
  );
}
