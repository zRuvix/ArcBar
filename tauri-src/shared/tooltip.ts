import { invoke } from "@tauri-apps/api/core";
import "../bar/themes.css";
import "./tooltip.css";

/**
 * Arcbar's tooltips, for every window: anything with a `title` shows a small
 * glass tip in the bar's theme instead of Windows' own yellow-grey box.
 *
 * Nothing needs changing where tooltips are written: an element's `title` is
 * taken over the first time the pointer reaches it (moved to `data-tip`, so
 * the native tooltip never shows; an icon-only button keeps it as its
 * accessible name). A tip shows after a short rest, and once one is showing,
 * moving to a neighbour shows the next at once, as macOS does.
 *
 * "page": the tip is drawn in this window, above the element (below it when
 * there's no room). "window": the window is too small for it (the bar is a
 * thin strip), so the tip opens in its own window just outside the bar
 * (panels/tip.rs, panels/tip/Tip.tsx).
 */
export type TipMode = "page" | "window";

/** Rest this long on something before its tip shows. */
const DELAY_MS = 450;
/** After a tip hides, the next one within this long shows without waiting. */
const WARM_MS = 400;

let mode: TipMode = "page";
let target: HTMLElement | null = null;
let timer = 0;
let warmUntil = 0;
let tip: HTMLDivElement | null = null;

/** The element's tip text, taking over its `title`. */
function tipText(el: HTMLElement): string {
  const title = el.getAttribute("title");
  if (title !== null) {
    el.removeAttribute("title");
    if (title) {
      el.dataset.tip = title;
      // An icon-only control was named by its title alone: keep the name.
      if (!el.hasAttribute("aria-label") && !el.textContent?.trim()) el.setAttribute("aria-label", title);
    } else {
      delete el.dataset.tip;
    }
  }
  return el.dataset.tip ?? "";
}

function show(el: HTMLElement) {
  const text = tipText(el);
  if (!text || !el.isConnected) return;
  if (mode === "window") {
    const r = el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    void invoke("show_tip", {
      text,
      left: r.left * dpr,
      top: r.top * dpr,
      right: r.right * dpr,
      bottom: r.bottom * dpr,
    }).catch(() => {});
    return;
  }
  tip ??= document.body.appendChild(Object.assign(document.createElement("div"), { className: "arc-tip is-page" }));
  tip.setAttribute("role", "tooltip");
  tip.dataset.style = document.documentElement.dataset.barStyle ?? "liquid";
  tip.textContent = text;
  tip.classList.remove("is-on", "is-below");
  // Measure, then place: above the element, centred, kept inside the window.
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const gap = 8;
  const margin = 6;
  const below = r.top - h - gap < margin;
  const x = Math.min(Math.max(r.left + r.width / 2 - w / 2, margin), window.innerWidth - w - margin);
  const y = below ? Math.min(r.bottom + gap, window.innerHeight - h - margin) : r.top - h - gap;
  tip.style.left = `${Math.round(x)}px`;
  tip.style.top = `${Math.round(y)}px`;
  tip.classList.toggle("is-below", below);
  // Next frame, so it springs in from where it starts.
  requestAnimationFrame(() => tip?.classList.add("is-on"));
}

function hide() {
  // Only a tip that was on screen makes the next one quick.
  const wasShowing = target !== null && timer === 0;
  window.clearTimeout(timer);
  timer = 0;
  if (!target) return;
  target = null;
  if (wasShowing) warmUntil = performance.now() + WARM_MS;
  if (mode === "window") void invoke("hide_tip").catch(() => {});
  else tip?.classList.remove("is-on");
}

function enter(el: HTMLElement) {
  if (el === target) return;
  const wasShowing = target !== null && timer === 0;
  window.clearTimeout(timer);
  target = el;
  // Take the title now, before the native tooltip's own delay runs out.
  tipText(el);
  if (wasShowing || performance.now() < warmUntil) {
    timer = 0;
    show(el);
  } else {
    timer = window.setTimeout(() => {
      timer = 0;
      if (target === el) show(el);
    }, DELAY_MS);
  }
}

/** Use Arcbar's tooltips in this window. Call once. */
export function installTooltips(as: TipMode) {
  mode = as;
  document.addEventListener(
    "pointerover",
    (event) => {
      const el = (event.target as Element | null)?.closest<HTMLElement>("[title], [data-tip]");
      if (el && (el.hasAttribute("title") || el.dataset.tip)) enter(el);
      else hide();
    },
    true,
  );
  document.addEventListener(
    "pointerout",
    (event) => {
      if (!target) return;
      const next = event.relatedTarget as Node | null;
      if (!next || !target.contains(next)) hide();
    },
    true,
  );
  // A press, a scroll or the keyboard puts the tip away.
  for (const type of ["pointerdown", "wheel", "keydown"] as const) document.addEventListener(type, hide, true);
  window.addEventListener("blur", hide);
}
