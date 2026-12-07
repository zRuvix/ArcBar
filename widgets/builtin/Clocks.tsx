import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useClock } from "../../tauri-src/shared/hooks";
import type { WidgetProps } from "../types";
import { useOpenToday } from "./Clock";

/**
 * More clocks for the bar, each in two versions: the time alone, or the time
 * with the date. Styles: seven-segment digital, an analog face, flip cards,
 * and the time set in four of Windows' own typefaces. Each opens the Today
 * panel like the standard clock, and follows the 12 or 24 hour setting.
 */

type ClockProps = { now: Date; date: boolean; demo: boolean };

/** The Settings preview's time: fixed, so previews don't tick. */
const DEMO_TIME = new Date(2026, 0, 4, 9, 41, 27);

/** Now, updated every second (the minute clock's hook ticks once a minute). */
function useSeconds(on: boolean) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!on) return;
    let id: number;
    const tick = () => {
      setNow(new Date());
      id = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    };
    tick();
    return () => window.clearTimeout(id);
  }, [on]);
  return now;
}

/** "09:41" and "AM"/"PM" ("" in 24 hour time), as Windows' locale writes them. */
function timeParts(now: Date) {
  const parts = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit" }).formatToParts(now);
  const time = parts
    .filter((p) => p.type !== "dayPeriod")
    .map((p) => p.value)
    .join("")
    .trim();
  const period = parts.find((p) => p.type === "dayPeriod")?.value ?? "";
  const [hh = "", mm = ""] = time.split(/\D+/);
  return { time, period, hh, mm };
}

const weekday = (now: Date) => now.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase();
const dayMonth = (now: Date) => now.toLocaleDateString([], { day: "numeric", month: "short" });

/** The frosted pill every clock sits in; click opens the Today panel. */
function Pill({ style, now, demo, children }: { style: string; now: Date; demo: boolean; children: ReactNode }) {
  const openToday = useOpenToday();
  return (
    <button
      className={`cell widget-pill clock-x clock-${style} is-button`}
      title={now.toLocaleString([], { dateStyle: "full", timeStyle: "short" })}
      onClick={demo ? undefined : openToday}
    >
      {children}
    </button>
  );
}

/** The date beside a clock: weekday over day and month. */
function SideDate({ now }: { now: Date }) {
  return (
    <span className="clock-x-date">
      <span className="eyebrow">{weekday(now)}</span>
      <span className="clock-x-md">{dayMonth(now)}</span>
    </span>
  );
}

// ---------------------------------------------------------------- digital

/** Which of a seven-segment digit's segments (a–g) light up. */
const SEGMENTS: Record<string, string> = {
  "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc",
  "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg",
};

/** Segment shapes in a 12 × 22 box: three across (a, g, d), four down. */
const SHAPES: Record<string, string> = {
  a: "M2.2 1 H9.8 L8.6 2.6 H3.4 Z",
  b: "M10.4 1.6 V10 L9 9 V3 Z",
  c: "M10.4 12 V20.4 L9 19 V13 Z",
  d: "M2.2 21 H9.8 L8.6 19.4 H3.4 Z",
  e: "M1.6 12 V20.4 L3 19 V13 Z",
  f: "M1.6 1.6 V10 L3 9 V3 Z",
  g: "M2.4 11 L3.4 10.2 H8.6 L9.6 11 L8.6 11.8 H3.4 Z",
};

function Segment({ value }: { value: string }) {
  const lit = SEGMENTS[value] ?? "";
  return (
    <svg className="seg-digit" viewBox="0 0 12 22" aria-hidden>
      {Object.entries(SHAPES).map(([id, d]) => (
        <path key={id} d={d} className={lit.includes(id) ? "is-lit" : undefined} />
      ))}
    </svg>
  );
}

function Digital({ now, date, demo }: ClockProps) {
  const { time, period, hh, mm } = timeParts(now);
  return (
    <Pill style="digital" now={now} demo={demo}>
      {date && <SideDate now={now} />}
      <span className="seg-time" aria-label={`${time} ${period}`.trim()}>
        {hh.split("").map((d, i) => <Segment key={`h${i}`} value={d} />)}
        <span className={`seg-colon${now.getSeconds() % 2 ? " is-off" : ""}`} aria-hidden><i /><i /></span>
        {mm.split("").map((d, i) => <Segment key={`m${i}`} value={d} />)}
      </span>
      <span className="seg-side">
        <span className="seg-period">{period}</span>
        <span className="seg-seconds">{String(now.getSeconds()).padStart(2, "0")}</span>
      </span>
    </Pill>
  );
}

// ---------------------------------------------------------------- analog

function Analog({ now, date, demo }: ClockProps) {
  const s = now.getSeconds();
  const m = now.getMinutes() + s / 60;
  const h = (now.getHours() % 12) + m / 60;
  return (
    <Pill style="analog" now={now} demo={demo}>
      <svg className="analog-face" viewBox="0 0 40 40" aria-label={timeParts(now).time}>
        <circle cx="20" cy="20" r="18.5" className="analog-dial" />
        {Array.from({ length: 12 }, (_, i) => (
          <line
            key={i}
            x1="20"
            y1={i % 3 ? 4.2 : 3.4}
            x2="20"
            y2={i % 3 ? 6 : 7.4}
            className={i % 3 ? "analog-tick" : "analog-tick is-major"}
            transform={`rotate(${i * 30} 20 20)`}
          />
        ))}
        <line x1="20" y1="21.5" x2="20" y2="11" className="analog-hour" transform={`rotate(${h * 30} 20 20)`} />
        <line x1="20" y1="22" x2="20" y2="7" className="analog-minute" transform={`rotate(${m * 6} 20 20)`} />
        <line x1="20" y1="23.5" x2="20" y2="6" className="analog-second" transform={`rotate(${s * 6} 20 20)`} />
        <circle cx="20" cy="20" r="1.4" className="analog-pin" />
      </svg>
      {date && (
        <span className="analog-date">
          <span className="eyebrow">{weekday(now)}</span>
          <span className="analog-day">{now.getDate()}</span>
        </span>
      )}
    </Pill>
  );
}

// ---------------------------------------------------------------- flip

/**
 * One flip card. When its digit changes, the top half of the old digit folds
 * down over the new one: the new digit's top shows at once, the old top leaf
 * turns away, then the new bottom leaf turns into place.
 */
function FlipCard({ value }: { value: string }) {
  const [shown, setShown] = useState(value);
  const [previous, setPrevious] = useState(value);
  const [flips, setFlips] = useState(0);
  const last = useRef(value);
  useEffect(() => {
    if (value === last.current) return;
    setPrevious(last.current);
    setShown(value);
    setFlips((n) => n + 1);
    last.current = value;
  }, [value]);
  return (
    <span className="flip-card" aria-hidden>
      <span className="flip-half flip-top"><span>{shown}</span></span>
      <span className="flip-half flip-bottom"><span>{flips ? previous : shown}</span></span>
      {flips > 0 && (
        <span key={flips} className="flip-leaves">
          <span className="flip-half flip-top flip-out"><span>{previous}</span></span>
          <span className="flip-half flip-bottom flip-in"><span>{shown}</span></span>
        </span>
      )}
    </span>
  );
}

function Flip({ now, date, demo }: ClockProps) {
  const { time, period, hh, mm } = timeParts(now);
  return (
    <Pill style="flip" now={now} demo={demo}>
      {date && <SideDate now={now} />}
      <span className="flip-time" aria-label={`${time} ${period}`.trim()}>
        <span className="flip-pair">{hh.split("").map((d, i) => <FlipCard key={`h${i}`} value={d} />)}</span>
        <span className="flip-pair">{mm.split("").map((d, i) => <FlipCard key={`m${i}`} value={d} />)}</span>
        {period && <span className="flip-period">{period}</span>}
      </span>
    </Pill>
  );
}

// ---------------------------------------------------------------- typefaces

type Face = "condensed" | "serif" | "mono" | "handwritten";

function Typeface({ now, date, demo, face }: ClockProps & { face: Face }) {
  const { time, period } = timeParts(now);
  const day = face === "serif"
    ? now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" })
    : now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  return (
    <Pill style={`font clock-font--${face}`} now={now} demo={demo}>
      <span className="font-time">
        {time}
        {period && <small>{period}</small>}
      </span>
      {date && <span className="font-day">{day}</span>}
    </Pill>
  );
}

// ---------------------------------------------------------------- the catalog's clocks

type Style = {
  id: string;
  name: string;
  description: string;
  /** Ticks every second (it shows seconds or flips); else once a minute. */
  seconds: boolean;
  view: ComponentType<ClockProps>;
};

const STYLES: Style[] = [
  { id: "digital", name: "Digital", description: "Seven-segment digits with a blinking colon and seconds.", seconds: true, view: Digital },
  { id: "analog", name: "Analog", description: "A clock face with a sweeping second hand.", seconds: true, view: Analog },
  { id: "flip", name: "Flip", description: "Flip cards that turn over as the minutes change.", seconds: false, view: Flip },
  { id: "condensed", name: "Condensed", description: "The time in tall, bold Bahnschrift.", seconds: false, view: (p) => <Typeface {...p} face="condensed" /> },
  { id: "serif", name: "Serif", description: "The time in Georgia italic.", seconds: false, view: (p) => <Typeface {...p} face="serif" /> },
  { id: "mono", name: "Mono", description: "The time in Cascadia Mono, like a terminal.", seconds: false, view: (p) => <Typeface {...p} face="mono" /> },
  { id: "handwritten", name: "Handwritten", description: "The time as if written by hand, in Ink Free.", seconds: false, view: (p) => <Typeface {...p} face="handwritten" /> },
];

function widget(style: Style, date: boolean): ComponentType<WidgetProps> {
  const View = style.view;
  return function ClockStyle({ demo }: WidgetProps) {
    const seconds = useSeconds(!demo && style.seconds);
    const minutes = useClock();
    const now = demo ? DEMO_TIME : style.seconds ? seconds : minutes;
    return <View now={now} date={date} demo={!!demo} />;
  };
}

/**
 * Every style twice: "<style>-clock" (time only) and "<style>-clock-date"
 * (with the date). rust-src/src/widgets/layout.rs lists the same ids.
 */
export const MORE_CLOCKS = STYLES.flatMap((style) => [
  {
    id: `${style.id}-clock`,
    name: `${style.name} Clock`,
    description: style.description,
    category: "clocks" as const,
    view: widget(style, false),
  },
  {
    id: `${style.id}-clock-date`,
    name: `${style.name} Clock + Date`,
    description: `${style.description} With the date.`,
    category: "clocks" as const,
    view: widget(style, true),
  },
]);
