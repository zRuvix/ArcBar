/**
 * Animate items out of a list before they're removed: each slides aside and
 * fades, then folds its height (and the gap after it) to nothing, so the
 * items below close up smoothly instead of jumping. Resolves once every item
 * has gone; remove them from state then. Reduced motion: resolves at once.
 */
export function leave(
  items: HTMLElement[],
  { gap = 0, stagger = 0, distance = 28 }: { gap?: number; stagger?: number; distance?: number } = {},
): Promise<void> {
  if (!items.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
  return Promise.all(
    items.map((el, i) => {
      const style = getComputedStyle(el);
      const height = `${el.offsetHeight}px`;
      const pad = { paddingTop: style.paddingTop, paddingBottom: style.paddingBottom };
      // The gap to the next item goes too, except after the last one.
      const fold = el.nextElementSibling ? `${-gap}px` : "0px";
      el.style.overflow = "hidden";
      el.style.pointerEvents = "none";
      const shown = { opacity: 1, transform: "translateX(0)", height, ...pad, marginBottom: "0px" };
      const aside = { opacity: 0, transform: `translateX(${distance}px)`, height, ...pad, marginBottom: "0px" };
      const gone = { opacity: 0, transform: `translateX(${distance}px)`, height: "0px", paddingTop: "0px", paddingBottom: "0px", marginBottom: fold };
      return el
        .animate([shown, { ...aside, offset: 0.45 }, gone], {
          duration: 480,
          delay: i * stagger,
          easing: "cubic-bezier(0.4, 0, 0.2, 1)",
          fill: "forwards",
        })
        .finished.then(
          () => {},
          () => {},
        );
    }),
  ).then(() => {});
}
