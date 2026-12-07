import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useCustomStartIcon, type Appearance, type DockStyle } from "../../shared/hooks";
import { START_ICONS, StartIcon } from "../../bar/StartIcons";
import { Toggle } from "./Toggle";
import "../../bar/themes.css";

/**
 * Settings › Appearance: a live preview of the bar on top, then the theme,
 * the accent colour and the app icons. Everything here is still pictures
 * and plain inputs: nothing polls or animates on its own.
 */

const THEMES: { id: DockStyle; name: string }[] = [
  { id: "liquid", name: "Clear" },
  { id: "frost", name: "Frost" },
  { id: "black", name: "Black" },
  { id: "tinted", name: "Tinted" },
  { id: "ocean", name: "Ocean" },
  { id: "aurora", name: "Aurora" },
  { id: "ember", name: "Ember" },
];

const PRESETS = [
  { name: "Blue", value: "#0a84ff" },
  { name: "Indigo", value: "#5e5ce6" },
  { name: "Purple", value: "#bf5af2" },
  { name: "Pink", value: "#ff375f" },
  { name: "Red", value: "#ff453a" },
  { name: "Orange", value: "#ff9f0a" },
  { name: "Yellow", value: "#ffd60a" },
  { name: "Green", value: "#30d158" },
  { name: "Teal", value: "#30b0c7" },
  { name: "Graphite", value: "#8e8e93" },
];

/** Sample app icons for the preview: plain colour shapes. */
const SAMPLE_APPS = ["#1ed760", "#5865f2", "#f4b400", "#fb542b", "#30b0c7"];

type Save = (patch: Partial<Appearance>) => void;

export function AppearanceSettings({ look, setLook }: { look: Appearance; setLook: Save }) {
  // Drafts show in the previews while a slider or the colour area is being
  // dragged; Settings saves once, on release.
  const [accent, setAccent] = useState<string | null>(null);
  const [gap, setGap] = useState<number | null>(null);
  const shown = { ...look, accent: accent ?? look.accent, app_gap: gap ?? look.app_gap };

  return (
    <div className="s-body ap" style={{ "--accent": shown.accent } as CSSProperties}>
      <h3>Theme</h3>
      {/* The bar as it'll look, and the theme bar under it: one bar split
          into the themes, each segment painted in that theme's glass. */}
      <div className="ap-card ap-studio">
        <BarPreview look={shown} />
        <div className="ap-palette ap-theme-bar" role="radiogroup" aria-label="Bar theme">
          {THEMES.map((t) => {
            const on = look.style === t.id;
            return (
              <button
                key={t.id}
                role="radio"
                aria-checked={on}
                title={t.name}
                className={`ap-seg ap-tseg${on ? " is-on" : ""}`}
                data-style={t.id}
                style={{ "--focus": shown.accent } as CSSProperties}
                onClick={() => setLook({ style: t.id })}
              >
                {on && <Check />}
                <span className="ap-tseg-name">{t.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <h3>Start button</h3>
      {/* Square artwork that fills the row at any width; the chosen one is
          ringed and badged. */}
      <div className="ap-card">
        <div className="ap-icons" role="radiogroup" aria-label="Start button artwork">
          {START_ICONS.map((icon) => {
            const on = look.start_icon === icon.id;
            return (
              <button
                key={icon.id}
                role="radio"
                aria-checked={on}
                aria-label={icon.name}
                title={icon.name}
                className={`ap-icon-pick${on ? " is-on" : ""}`}
                onClick={() => setLook({ start_icon: icon.id })}
              >
                <StartIcon id={icon.id} size={48} />
                {on && (
                  <span className="ap-icon-badge">
                    <Check />
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <CustomIcon selected={look.start_icon === "custom"} onSelect={() => setLook({ start_icon: "custom" })} />
      </div>

      <h3>Accent colour</h3>
      <AccentPicker
        value={shown.accent}
        onDraft={setAccent}
        onPick={(value) => {
          setAccent(null);
          if (value.toLowerCase() !== look.accent.toLowerCase()) setLook({ accent: value });
        }}
      />

      <h3>App icons</h3>
      <Toggle
        label="Tile behind app icons"
        hint="Off shows bigger icons straight on the glass."
        on={look.app_tiles}
        onChange={(v) => setLook({ app_tiles: v })}
      />
      <Slider
        label="Spacing"
        hint="Space between app icons."
        min={0}
        max={20}
        value={shown.app_gap}
        unit="px"
        onDraft={setGap}
        onCommit={(v) => {
          setGap(null);
          if (v !== look.app_gap) setLook({ app_gap: v });
        }}
      />

      <h3>Widgets</h3>
      <Toggle
        label="Wallpaper behind widgets"
        hint="Widgets on the bar and their panels show your wallpaper, as if cut out of it. Off gives them plain glass."
        on={look.widget_wallpaper}
        onChange={(v) => setLook({ widget_wallpaper: v })}
      />
    </div>
  );
}

/* ------------------------------------------------------------- custom icon */

/** Saved icons are this many pixels square. */
const ICON_PX = 256;
/** Smaller pictures would look blurry on the bar. */
const MIN_PX = 128;

/**
 * Your own Start icon: pick a picture, and it's cropped to a square from the
 * middle, scaled to 256 × 256 and saved as PNG (settings.rs). Click the
 * thumbnail to use it again after picking another icon.
 */
function CustomIcon({ selected, onSelect }: { selected: boolean; onSelect: () => void }) {
  const url = useCustomStartIcon();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (file: File) => {
    setError("");
    setBusy(true);
    try {
      await invoke("set_custom_start_icon", { dataUrl: await squarePng(file) });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ap-custom">
      <button
        className={`ap-icon-pick ap-custom-thumb${selected && url ? " is-on" : ""}${url ? "" : " is-empty"}`}
        title={url ? "Use your icon" : "Upload an icon"}
        aria-label={url ? "Use your icon" : "Upload an icon"}
        onClick={() => (url ? onSelect() : input.current?.click())}
      >
        {url ? (
          <img className="start-art" src={url} alt="" draggable={false} />
        ) : (
          <svg viewBox="0 0 12 12" width="14" height="14" aria-hidden className="ap-seg-plus">
            <path d="M6 2v8M2 6h8" />
          </svg>
        )}
        {selected && url && (
          <span className="ap-icon-badge">
            <Check />
          </span>
        )}
      </button>
      <span className="s-text">
        <span className="s-label">Your own icon</span>
        <span className="s-hint">
          {error || `Square PNG, JPG, WebP or SVG · ${ICON_PX} × ${ICON_PX} px or larger`}
        </span>
      </span>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) upload(file);
        }}
      />
      {url && (
        <button className="s-button s-button--quiet" onClick={() => invoke("remove_custom_start_icon").catch((e) => setError(String(e)))}>
          Remove
        </button>
      )}
      <button className="s-button" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Saving…" : url ? "Replace" : "Upload"}
      </button>
    </div>
  );
}

/** Crop a picture to a centred square and draw it at ICON_PX as a PNG data URL. */
async function squarePng(file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error("That file is too large. Use an image under 20 MB.");
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode().catch(() => {
      throw new Error("Couldn't open that image. Try a PNG, JPG, WebP or SVG.");
    });
    // SVGs without a size report 0: draw them at full size.
    const w = img.naturalWidth || ICON_PX;
    const h = img.naturalHeight || ICON_PX;
    const side = Math.min(w, h);
    if (side < MIN_PX) throw new Error(`That image is ${w} × ${h} px. Use one at least ${ICON_PX} × ${ICON_PX} px.`);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = ICON_PX;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Couldn't prepare the image.");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, ICON_PX, ICON_PX);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(src);
  }
}

/* ------------------------------------------------------------- preview */

/** The bar as it'll look: theme, accent, tiles and spacing, over a still scene. */
function BarPreview({ look }: { look: Appearance }) {
  return (
    <div className="ap-hero" aria-label="Preview of the bar">
      <div
        className={`ap-bar${look.app_tiles ? "" : " is-bare"}`}
        data-style={look.style}
        style={{ "--focus": look.accent, "--app-gap": `${look.app_gap}px` } as CSSProperties}
      >
        <span className="ap-start">
          <StartIcon id={look.start_icon} size={34} />
        </span>
        <span className="ap-apps">
          {SAMPLE_APPS.map((color, i) => (
            <span key={color} className={`ap-app${i === 1 ? " is-active" : ""}`}>
              <span className="ap-icon" style={{ "--c": color } as CSSProperties} />
              <span className="ap-dot" />
            </span>
          ))}
        </span>
        <span className="ap-fill" />
        <span className="ap-chip">
          <span className="ap-switch" />
        </span>
        <span className="ap-clock">
          <b>9:41</b>
          <small>SUN · JAN 4</small>
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- accent picker */

/**
 * Preset swatches, then a rainbow swatch for any colour: it opens a colour
 * area (saturation × brightness), a hue strip and a hex field.
 */
function AccentPicker({
  value,
  onDraft,
  onPick,
}: {
  value: string;
  onDraft: (v: string | null) => void;
  onPick: (v: string) => void;
}) {
  const preset = PRESETS.find((p) => p.value.toLowerCase() === value.toLowerCase());
  const [open, setOpen] = useState(!preset);

  return (
    <div className="ap-card">
      {/* One palette bar split into colours; the chosen one widens and is
          checked. The last segment is the custom colour. */}
      <div className="ap-palette" role="radiogroup" aria-label="Accent colour">
        {PRESETS.map((p) => (
          <button
            key={p.value}
            role="radio"
            aria-checked={preset === p}
            aria-label={p.name}
            title={p.name}
            className={`ap-seg${preset === p ? " is-on" : ""}`}
            style={{ "--c": p.value } as CSSProperties}
            onClick={() => onPick(p.value)}
          >
            {preset === p && <Check />}
          </button>
        ))}
        <button
          role="radio"
          aria-checked={!preset}
          aria-expanded={open}
          aria-label="Custom colour"
          title={open ? "Hide custom colour" : "Custom colour"}
          className={`ap-seg ap-seg--custom${!preset ? " is-on" : ""}${open ? " is-open" : ""}`}
          style={{ "--c": preset ? "transparent" : value } as CSSProperties}
          onClick={() => setOpen((o) => !o)}
        >
          {preset ? (
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden className="ap-seg-plus">
              <path d="M6 2v8M2 6h8" />
            </svg>
          ) : (
            <Check />
          )}
        </button>
      </div>
      {open && <ColorArea value={value} onDraft={onDraft} onPick={onPick} />}
    </div>
  );
}

function ColorArea({
  value,
  onDraft,
  onPick,
}: {
  value: string;
  onDraft: (v: string | null) => void;
  onPick: (v: string) => void;
}) {
  // Hue is kept apart so dragging to grey (no saturation) doesn't lose it.
  const [hsv, setHsv] = useState(() => hexToHsv(value) ?? { h: 210, s: 0.96, v: 1 });
  const [hex, setHex] = useState(value.replace("#", "").toUpperCase());
  const dragging = useRef(false);
  const latest = useRef(hsv);
  latest.current = hsv;

  // Follow outside changes (a preset picked) while not dragging.
  useEffect(() => {
    if (dragging.current) return;
    const next = hexToHsv(value);
    if (next && hsvToHex(next).toLowerCase() !== hsvToHex(hsv).toLowerCase()) {
      setHsv((old) => ({ ...next, h: next.s === 0 ? old.h : next.h }));
    }
    setHex(value.replace("#", "").toUpperCase());
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  const show = (next: { h: number; s: number; v: number }) => {
    latest.current = next;
    setHsv(next);
    const c = hsvToHex(next);
    setHex(c.slice(1).toUpperCase());
    onDraft(c);
  };

  /** A pointer drag over `el`, reporting x / y as 0–1. */
  const track =
    (apply: (x: number, y: number) => void) => (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      dragging.current = true;
      const at = (ev: { clientX: number; clientY: number }) => {
        const r = el.getBoundingClientRect();
        apply(
          Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)),
          Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)),
        );
      };
      at(e);
      const move = (ev: PointerEvent) => at(ev);
      const up = () => {
        dragging.current = false;
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
        onPick(hsvToHex(latest.current));
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    };

  const nudge = (e: React.KeyboardEvent, apply: (dx: number, dy: number) => void) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (!d[e.key]) return;
    e.preventDefault();
    apply(...d[e.key]);
  };
  const clamp = (n: number) => Math.min(1, Math.max(0, n));

  const commitHex = () => {
    const c = normalizeHex(hex);
    if (!c) return setHex(hsvToHex(hsv).slice(1).toUpperCase());
    const next = hexToHsv(c)!;
    setHsv({ ...next, h: next.s === 0 ? hsv.h : next.h });
    onPick(c);
  };

  return (
    <div className="ap-picker">
      <div
        className="ap-sv"
        style={{ "--hue": `hsl(${hsv.h} 100% 50%)` } as CSSProperties}
        onPointerDown={track((x, y) => show({ ...hsv, s: x, v: 1 - y }))}
        tabIndex={0}
        role="slider"
        aria-label="Saturation and brightness"
        aria-valuetext={`${Math.round(hsv.s * 100)}% saturation, ${Math.round(hsv.v * 100)}% brightness`}
        onKeyDown={(e) => nudge(e, (dx, dy) => show({ ...hsv, s: clamp(hsv.s + dx), v: clamp(hsv.v - dy) }))}
        onKeyUp={() => onPick(hsvToHex(hsv))}
      >
        <span className="ap-sv-knob" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
      </div>
      <div className="ap-picker-side">
        <div
          className="ap-hue"
          onPointerDown={track((x) => show({ ...hsv, h: x * 360 }))}
          tabIndex={0}
          role="slider"
          aria-label="Hue"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(hsv.h)}
          onKeyDown={(e) => nudge(e, (dx) => show({ ...hsv, h: (hsv.h + dx * 360 + 360) % 360 }))}
          onKeyUp={() => onPick(hsvToHex(hsv))}
        >
          <span className="ap-hue-knob" style={{ left: `${(hsv.h / 360) * 100}%` }} />
        </div>
        <div className="ap-hex-row">
          <span className="ap-chip-color" style={{ background: hsvToHex(hsv) }} />
          <label className="ap-hex">
            <span>#</span>
            <input
              value={hex}
              maxLength={6}
              spellCheck={false}
              aria-label="Hex colour"
              onChange={(e) => setHex(e.target.value.replace(/[^0-9a-f]/gi, "").toUpperCase())}
              onBlur={commitHex}
              onKeyDown={(e) => e.key === "Enter" && commitHex()}
            />
          </label>
        </div>
      </div>
    </div>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden className="ap-check">
      <path d="M2.5 6.2 5 8.6l4.5-5" />
    </svg>
  );
}

/* ------------------------------------------------------------- slider */

/** A labelled range with its value; drags preview live and save on release. */
export function Slider({
  label,
  hint,
  min,
  max,
  step = 1,
  value,
  unit,
  onDraft,
  onCommit,
}: {
  label: string;
  hint?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  unit: string;
  onDraft: (v: number) => void;
  onCommit: (v: number) => void;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="s-row ap-slider-row">
      <span className="s-text">
        <span className="s-label">{label}</span>
        {hint && <span className="s-hint">{hint}</span>}
      </span>
      <input
        type="range"
        className="ap-range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--pct": `${pct}%` } as CSSProperties}
        aria-label={label}
        onChange={(e) => onDraft(Number(e.target.value))}
        onPointerUp={(e) => onCommit(Number(e.currentTarget.value))}
        onKeyUp={(e) => onCommit(Number(e.currentTarget.value))}
      />
      <span className="ap-value">
        {value}
        <small>{unit}</small>
      </span>
    </div>
  );
}

/* ------------------------------------------------------------- colour maths */

function normalizeHex(input: string): string | null {
  const h = input.replace("#", "").trim();
  if (/^[0-9a-f]{3}$/i.test(h)) return `#${h.split("").map((c) => c + c).join("")}`.toLowerCase();
  if (/^[0-9a-f]{6}$/i.test(h)) return `#${h}`.toLowerCase();
  return null;
}

function hexToHsv(hex: string): { h: number; s: number; v: number } | null {
  const c = normalizeHex(hex);
  if (!c) return null;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

function hsvToHex({ h, s, v }: { h: number; s: number; v: number }): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${[f(5), f(3), f(1)]
    .map((x) => Math.round(x * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}
