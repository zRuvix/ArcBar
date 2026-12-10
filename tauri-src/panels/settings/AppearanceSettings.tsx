import React, { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Glass, Input, Menu, SegmentedControl, Slider as GlassSlider } from "glisse";
import { I } from "../../shared/icons";
import { useCustomStartIcon, type Appearance, type CustomTheme, type DockStyle } from "../../shared/hooks";
import { customSlab } from "../../shared/theme";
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
  { id: "custom", name: "Custom" },
];

/** Starting points for your own theme: tap one, then adjust it. */
const THEME_PRESETS: { name: string; theme: Omit<CustomTheme, "opacity"> }[] = [
  { name: "Sunset", theme: { kind: "gradient", from: "#ff5f6d", to: "#ffc371", angle: 120 } },
  { name: "Lagoon", theme: { kind: "gradient", from: "#00c6ff", to: "#0072ff", angle: 120 } },
  { name: "Forest", theme: { kind: "gradient", from: "#11998e", to: "#38ef7d", angle: 120 } },
  { name: "Grape", theme: { kind: "gradient", from: "#8e2de2", to: "#4a00e0", angle: 120 } },
  { name: "Candy", theme: { kind: "gradient", from: "#ff6fd8", to: "#3813c2", angle: 135 } },
  { name: "Midnight", theme: { kind: "gradient", from: "#232526", to: "#414345", angle: 100 } },
  { name: "Graphite", theme: { kind: "solid", from: "#2c2c34", to: "#2c2c34", angle: 90 } },
  { name: "Rose", theme: { kind: "solid", from: "#c0365a", to: "#c0365a", angle: 90 } },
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
  // Drafts show in the preview while a slider or the colour area is being
  // dragged; Settings saves once, on release.
  const [accent, setAccent] = useState<string | null>(null);
  const [gap, setGap] = useState<number | null>(null);
  const [themeDraft, setThemeDraft] = useState<CustomTheme | null>(null);
  const shown = {
    ...look,
    accent: accent ?? look.accent,
    app_gap: gap ?? look.app_gap,
    custom_theme: themeDraft ?? look.custom_theme,
  };

  return (
    <div
      className="s-body ap"
      style={{ "--accent": shown.accent, "--custom-slab": customSlab(shown.custom_theme) } as CSSProperties}
    >
      <div className="ap-page">
        {/* The bar as it'll look. It stays at the top while the page scrolls,
            so every change below shows in it at once. */}
        <div className="ap-preview">
          <BarPreview look={shown} />
        </div>

        {/* ---------------------------------------------------------- bar */}
        <section className="ap-section">
          <SectionHead title="Bar" hint="The glass your bar is made of, and how apps sit on it." />
          <Glass className="ap-card">
            <div className="ap-themes" role="radiogroup" aria-label="Bar theme">
              {THEMES.map((t) => {
                const on = look.style === t.id;
                return (
                  <button
                    key={t.id}
                    role="radio"
                    aria-checked={on}
                    className={`ap-theme${on ? " is-on" : ""}`}
                    onClick={() => setLook({ style: t.id })}
                  >
                    <Glass interactive className="ap-theme-glass">
                      <span className="ap-theme-scene">
                        <span className="ap-theme-bar" data-style={t.id} style={{ "--focus": shown.accent } as CSSProperties} />
                      </span>
                      {on && (
                        <span className="ap-badge">
                          <Check />
                        </span>
                      )}
                    </Glass>
                    <span className="ap-theme-name">{t.name}</span>
                  </button>
                );
              })}
            </div>

            {/* Your own theme: opens under the themes while Custom is chosen. */}
            <div className={`ap-reveal${look.style === "custom" ? " is-open" : ""}`} inert={look.style !== "custom"}>
              <div className="ap-reveal-clip">
                <ThemeMaker
                  theme={shown.custom_theme}
                  onDraft={setThemeDraft}
                  onSave={(theme) => {
                    setThemeDraft(null);
                    setLook({ style: "custom", custom_theme: theme });
                  }}
                />
              </div>
            </div>

            <div className="ap-rows">
              <Toggle
                bare
                label="Tile behind app icons"
                hint="Off shows bigger icons straight on the glass."
                on={look.app_tiles}
                onChange={(v) => setLook({ app_tiles: v })}
              />
              <Slider
                bare
                label="Icon spacing"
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
              <Toggle
                bare
                label="Wallpaper behind widgets"
                hint="Widgets on the bar show your wallpaper, as if cut out of it."
                on={look.widget_wallpaper}
                onChange={(v) => setLook({ widget_wallpaper: v })}
              />
              <Toggle
                bare
                label="Live glass"
                hint="The bar's glass bends whatever is behind it, apps included. While on, the bar is left out of screenshots, recordings and screen sharing."
                on={look.live_glass}
                onChange={(v) => setLook({ live_glass: v })}
              />
            </div>
          </Glass>
        </section>

        {/* ---------------------------------------------------- start button */}
        <StartButtons selected={look.start_icon} onSelect={(id) => setLook({ start_icon: id })} />

        {/* ---------------------------------------------------------- accent */}
        <section className="ap-section">
          <SectionHead title="Accent" hint="Switches, sliders, selections and the bar's highlights." />
          <AccentPicker
            value={shown.accent}
            onDraft={setAccent}
            onPick={(value) => {
              setAccent(null);
              if (value.toLowerCase() !== look.accent.toLowerCase()) setLook({ accent: value });
            }}
          />
        </section>
      </div>
    </div>
  );
}

/** A section's title and one quiet line under it, with room on the right. */
export function SectionHead({ title, hint, children }: { title: string; hint?: string; children?: React.ReactNode }) {
  return (
    <header className="ap-head">
      <span className="ap-head-text">
        <h3>{title}</h3>
        {hint && <p>{hint}</p>}
      </span>
      {children}
    </header>
  );
}

/* ------------------------------------------------------------- your own theme */

/**
 * Make your own theme: start from a preset or from scratch, pick a solid
 * colour or a gradient of two, its direction and how strongly it tints the
 * glass. Everything shows in the preview as you drag; it's saved on release.
 */
function ThemeMaker({
  theme,
  onDraft,
  onSave,
}: {
  theme: CustomTheme;
  onDraft: (theme: CustomTheme | null) => void;
  onSave: (theme: CustomTheme) => void;
}) {
  // The colour being picked: the solid one / where the gradient starts, or where it ends.
  const [editing, setEditing] = useState<"from" | "to" | null>(null);
  const gradient = theme.kind === "gradient";
  const pick = (end: "from" | "to") => setEditing((current) => (current === end ? null : end));
  // A solid theme has one colour: picking it keeps both ends the same.
  const withColour = (end: "from" | "to", hex: string): CustomTheme =>
    gradient ? { ...theme, [end]: hex } : { ...theme, from: hex, to: hex };

  return (
    <div className="ap-maker">
      <div className="ap-maker-presets" role="list" aria-label="Theme presets">
        {THEME_PRESETS.map((preset) => (
          <button
            key={preset.name}
            role="listitem"
            className="ap-preset"
            title={preset.name}
            aria-label={`${preset.name} theme`}
            style={{ "--p": customSlab({ ...preset.theme, opacity: 100 }) } as CSSProperties}
            onClick={() => {
              setEditing(null);
              onSave({ ...preset.theme, opacity: theme.opacity });
            }}
          >
            <span className="ap-preset-name">{preset.name}</span>
          </button>
        ))}
      </div>

      <div className="ap-rows">
        <div className="s-row is-bare">
          <span className="s-text">
            <span className="s-label">Fill</span>
            <span className="s-hint">One colour, or a blend of two.</span>
          </span>
          <SegmentedControl
            className="s-segmented"
            aria-label="Theme fill"
            items={[
              { value: "solid", label: "Solid" },
              { value: "gradient", label: "Gradient" },
            ]}
            value={theme.kind}
            onValueChange={(kind) => {
              if (kind === "gradient" && theme.from === theme.to) {
                // From one colour to two: start the second a lighter shade of it.
                return onSave({ ...theme, kind: "gradient", to: shade(theme.from, 0.35) });
              }
              setEditing((current) => (kind === "solid" && current === "to" ? null : current));
              onSave({ ...theme, kind: kind as CustomTheme["kind"] });
            }}
          />
        </div>

        <div className="s-row is-bare">
          <span className="s-text">
            <span className="s-label">{gradient ? "Colours" : "Colour"}</span>
            <span className="s-hint">{gradient ? "Where the gradient starts and ends." : "The colour of the glass."}</span>
          </span>
          <span className="ap-wells">
            <button
              className={`ap-well${editing === "from" ? " is-on" : ""}`}
              style={{ "--c": theme.from } as CSSProperties}
              aria-label={gradient ? "Start colour" : "Colour"}
              aria-expanded={editing === "from"}
              onClick={() => pick("from")}
            />
            {gradient && (
              <>
                <span className="ap-wells-arrow" aria-hidden>
                  <I.ChevronRight size={14} />
                </span>
                <button
                  className={`ap-well${editing === "to" ? " is-on" : ""}`}
                  style={{ "--c": theme.to } as CSSProperties}
                  aria-label="End colour"
                  aria-expanded={editing === "to"}
                  onClick={() => pick("to")}
                />
              </>
            )}
          </span>
        </div>

        {/* The colour area for the chosen well, under the wells. */}
        <div className={`ap-reveal${editing ? " is-open" : ""}`} inert={!editing}>
          <div className="ap-reveal-clip">
            {editing && (
              <ColorArea
                key={editing}
                value={theme[editing]}
                onDraft={(hex) => hex && onDraft(withColour(editing, hex))}
                onPick={(hex) => onSave(withColour(editing, hex))}
              />
            )}
          </div>
        </div>

        {gradient && (
          <Slider
            bare
            label="Direction"
            hint="Which way the gradient runs."
            min={0}
            max={355}
            step={5}
            value={theme.angle}
            unit="°"
            onDraft={(angle) => onDraft({ ...theme, angle })}
            onCommit={(angle) => onSave({ ...theme, angle })}
          />
        )}
        <Slider
          bare
          label="Strength"
          hint="How much colour the glass takes on. Lower lets more of the wallpaper through."
          min={20}
          max={100}
          step={5}
          value={theme.opacity}
          unit="%"
          onDraft={(opacity) => onDraft({ ...theme, opacity })}
          onCommit={(opacity) => onSave({ ...theme, opacity })}
        />
      </div>
    </div>
  );
}

/** A colour mixed towards white by `amount` (0–1). */
function shade(hex: string, amount: number): string {
  const c = hexToHsv(hex);
  if (!c) return hex;
  return hsvToHex({ h: c.h, s: c.s * (1 - amount), v: c.v + (1 - c.v) * amount });
}

/* ------------------------------------------------------------- start button */

/** Grid columns that fill every row exactly, when some count between 8 and 12 does. */
function evenColumns(count: number) {
  for (let cols = 11; cols >= 8; cols--) if (count % cols === 0) return cols;
  return count % 12 === 0 ? 12 : 8;
}

/** Saved icons are this many pixels square. */
const ICON_PX = 256;
/** Smaller pictures would look blurry on the bar. */
const MIN_PX = 128;

/**
 * Every Start artwork in one grid, with your own icon as its last tile: a "+"
 * that uploads one, then your picture. Upload, Replace and Remove sit by the
 * section's title. Pictures are cropped to a centred square, scaled to
 * 256 × 256 and saved as PNG (settings.rs).
 */
function StartButtons({ selected, onSelect }: { selected: string; onSelect: (id: string) => void }) {
  const url = useCustomStartIcon();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pickFile = () => input.current?.click();

  const upload = async (file: File) => {
    setError("");
    setBusy(true);
    try {
      await invoke("set_custom_start_icon", { dataUrl: await squarePng(file) });
      onSelect("custom");
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const customOn = selected === "custom" && !!url;
  return (
    <section className="ap-section">
      <SectionHead title="Start button" hint={error || `Or your own: a square PNG, JPG, WebP or SVG, ${ICON_PX} px or larger.`}>
        {url ? (
          <Menu
            aria-label="Your icon"
            items={[
              { label: "Replace…", icon: <I.Open size={16} />, onSelect: pickFile },
              "separator",
              {
                label: "Remove",
                icon: <I.Close size={16} />,
                destructive: true,
                onSelect: () => void invoke("remove_custom_start_icon").catch((e) => setError(String(e))),
              },
            ]}
          />
        ) : (
          <Button variant="filled" size="sm" loading={busy} onClick={pickFile}>
            {busy ? "Saving" : "Upload"}
          </Button>
        )}
      </SectionHead>
      <Glass className="ap-card">
        <div
          className="ap-icons"
          role="radiogroup"
          aria-label="Start button artwork"
          style={{ "--cols": evenColumns(START_ICONS.length + 1) } as CSSProperties}
        >
          {START_ICONS.map((icon) => {
            const on = selected === icon.id;
            return (
              <button
                key={icon.id}
                role="radio"
                aria-checked={on}
                aria-label={icon.name}
                title={icon.name}
                className={`ap-icon-pick${on ? " is-on" : ""}`}
                onClick={() => onSelect(icon.id)}
              >
                <StartIcon id={icon.id} size={48} />
                {on && (
                  <span className="ap-badge">
                    <Check />
                  </span>
                )}
              </button>
            );
          })}
          <button
            role="radio"
            aria-checked={customOn}
            className={`ap-icon-pick ap-custom-tile${customOn ? " is-on" : ""}${url ? "" : " is-empty"}`}
            title={url ? "Your icon" : "Upload your own icon"}
            aria-label={url ? "Your icon" : "Upload your own icon"}
            onClick={() => (url ? onSelect("custom") : pickFile())}
          >
            {url ? (
              <img className="start-art" src={url} alt="" draggable={false} />
            ) : (
              <svg viewBox="0 0 12 12" width="16" height="16" aria-hidden className="ap-plus">
                <path d="M6 2v8M2 6h8" />
              </svg>
            )}
            {customOn && (
              <span className="ap-badge">
                <Check />
              </span>
            )}
          </button>
        </div>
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
      </Glass>
    </section>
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
    <div className="ap-hero" aria-label="Preview of the bar" data-glisse-backdrop="">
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
    <Glass className="ap-card">
      {/* Round swatches; the last one is any colour, and opens the picker
          inside this card. */}
      <div className="ap-swatches" role="radiogroup" aria-label="Accent colour">
        {PRESETS.map((p) => (
          <button
            key={p.value}
            role="radio"
            aria-checked={preset === p}
            aria-label={p.name}
            title={p.name}
            className={`ap-swatch${preset === p ? " is-on" : ""}`}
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
          className={`ap-swatch ap-swatch--custom${!preset ? " is-on" : ""}${open ? " is-open" : ""}`}
          style={{ "--c": preset ? "transparent" : value } as CSSProperties}
          onClick={() => setOpen((o) => !o)}
        >
          {preset ? (
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden className="ap-plus">
              <path d="M6 2v8M2 6h8" />
            </svg>
          ) : (
            <Check />
          )}
        </button>
        {!preset && <span className="ap-swatch-hex">{value.toUpperCase()}</span>}
      </div>
      {/* Opens by growing its row from 0fr to 1fr. */}
      <div className={`ap-reveal${open ? " is-open" : ""}`} inert={!open}>
        <div className="ap-reveal-clip">
          <ColorArea value={value} onDraft={onDraft} onPick={onPick} />
        </div>
      </div>
    </Glass>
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
          <Input
            className="ap-hex"
            size="sm"
            icon={<span className="ap-hex-hash">#</span>}
            value={hex}
            maxLength={6}
            spellCheck={false}
            aria-label="Hex colour"
            onValueChange={(v) => setHex(v.replace(/[^0-9a-f]/gi, "").toUpperCase())}
            onBlur={commitHex}
            onKeyDown={(e) => e.key === "Enter" && commitHex()}
          />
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
  bare,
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
  /** Inside a card already: a plain row, not glass of its own. */
  bare?: boolean;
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
  const Row = bare ? "div" : Glass;
  return (
    <Row className={`s-row ap-slider-row${bare ? " is-bare" : ""}`}>
      <span className="s-text">
        <span className="s-label">{label}</span>
        {hint && <span className="s-hint">{hint}</span>}
      </span>
      <GlassSlider
        className="ap-range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onValueChange={onDraft}
        onPointerUp={(e) => onCommit(Number(e.currentTarget.value))}
        onKeyUp={(e) => onCommit(Number(e.currentTarget.value))}
      />
      <span className="ap-value">
        {value}
        <small>{unit}</small>
      </span>
    </Row>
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
