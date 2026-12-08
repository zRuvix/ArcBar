/**
 * The toast's one motion, "liquid drop", played forward to arrive and the
 * very same backwards to leave:
 *
 * 1. its place in the stack opens (the others glide aside);
 * 2. the card squeezes out of the bar as a small flat pill, stretches past
 *    its size like a drop of liquid and settles with a little wobble;
 * 3. its icon pops and its text rises into place.
 *
 * Leaving runs the same frames in reverse: the text sinks, the icon shrinks,
 * the card pulls back into a pill and is drawn into the bar, and its place
 * closes. Everything is transform and opacity (plus the slot's height), so it
 * stays smooth over the glass.
 */

/** Which way the bar is from the toast: +1 below it (bar at the bottom), -1 above. */
export type Toward = 1 | -1;

const IN_MS = 820;
const OUT_MS = 620;

// The stages are paced by the keyframes' offsets, and each step between two
// keyframes eases on its own (a keyframe's `easing` is the step after it), so
// every stage gets its share of time: one easing over the whole run would
// rush the pill past in a frame.
const OUT = "cubic-bezier(0.22, 0.75, 0.3, 1)";
const INOUT = "cubic-bezier(0.45, 0, 0.35, 1)";

/** Card: from a pill squeezed against the bar, stretching out, settling. */
function cardFrames(toward: Toward): Keyframe[] {
  return [
    // A flat pill pressed against the bar…
    { opacity: 0, transform: `translateY(${toward * 22}px) scale(0.3, 0.12)`, offset: 0, easing: OUT },
    { opacity: 1, transform: `translateY(${toward * 14}px) scale(0.46, 0.2)`, offset: 0.14, easing: INOUT },
    // …squeezes out and stretches, taller than it will be…
    { transform: `translateY(${toward * 2}px) scale(0.86, 0.74)`, offset: 0.36, easing: OUT },
    { transform: `translateY(${toward * -3}px) scale(1.04, 1.09)`, offset: 0.56, easing: INOUT },
    // …and settles with a little wobble.
    { transform: "translateY(0) scale(0.985, 0.97)", offset: 0.74, easing: INOUT },
    { transform: "translateY(0) scale(1.006, 1.008)", offset: 0.88, easing: INOUT },
    { opacity: 1, transform: "none", offset: 1 },
  ];
}

/** Icon: pops in with a little turn once the card has nearly opened. */
const ICON: Keyframe[] = [
  { opacity: 0, transform: "scale(0.4) rotate(-14deg)", offset: 0 },
  { opacity: 0, transform: "scale(0.4) rotate(-14deg)", offset: 0.4, easing: OUT },
  { opacity: 1, transform: "scale(1.16) rotate(4deg)", offset: 0.66, easing: INOUT },
  { opacity: 1, transform: "scale(0.96) rotate(-1deg)", offset: 0.84, easing: INOUT },
  { opacity: 1, transform: "none", offset: 1 },
];

/** Text and controls: rise into place last. */
function textFrames(toward: Toward): Keyframe[] {
  return [
    { opacity: 0, transform: `translateY(${toward * 7}px)`, offset: 0 },
    { opacity: 0, transform: `translateY(${toward * 7}px)`, offset: 0.5, easing: OUT },
    { opacity: 1, transform: "none", offset: 1 },
  ];
}

/** The slot: opens to the card's height first, so the stack makes room. */
function slotFrames(height: number): Keyframe[] {
  return [
    { height: "0px", paddingTop: "0px", paddingBottom: "0px", offset: 0, easing: INOUT },
    { height: `${height}px`, paddingTop: "3px", paddingBottom: "3px", offset: 0.46 },
    { height: `${height}px`, paddingTop: "3px", paddingBottom: "3px", offset: 1 },
  ];
}

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function play(slot: HTMLElement, toward: Toward, out: boolean): Promise<void> {
  const card = slot.firstElementChild as HTMLElement | null;
  if (!card) return Promise.resolve();
  card.style.transformOrigin = toward === 1 ? "88% 100%" : "88% 0%";
  const timing: KeyframeAnimationOptions = {
    duration: out ? OUT_MS : IN_MS,
    // Backwards for leaving: the same path, from the end to the start.
    direction: out ? "reverse" : "normal",
    easing: "linear",
    fill: out ? "forwards" : "backwards",
  };
  const runs = [
    slot.animate(slotFrames(card.offsetHeight), timing),
    card.animate(cardFrames(toward), timing),
    ...[...card.querySelectorAll<HTMLElement>(".t-icon")].map((el) => el.animate(ICON, timing)),
    ...[...card.querySelectorAll<HTMLElement>(".t-text, .t-close")].map((el) => el.animate(textFrames(toward), timing)),
  ];
  return Promise.all(runs.map((run) => run.finished.catch(() => {}))).then(() => {});
}

/** A new toast arrives (call before it's painted). */
export function toastIn(slot: HTMLElement, toward: Toward): void {
  if (reduced()) return;
  void play(slot, toward, false);
}

/** A toast leaves; resolves once it has gone, to remove it then. */
export function toastOut(slot: HTMLElement, toward: Toward): Promise<void> {
  slot.style.pointerEvents = "none";
  if (reduced()) return Promise.resolve();
  // A toast dismissed while still arriving: drop the arrival, leave from whole.
  slot.getAnimations({ subtree: true }).forEach((run) => run.cancel());
  return play(slot, toward, true);
}
