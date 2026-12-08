import { useEffect, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Glass, SegmentedControl } from "glisse";
import type { Appearance, Dock } from "../../shared/hooks";
import { SectionHead, Slider } from "./AppearanceSettings";
import { Toggle } from "./Toggle";

/**
 * Settings › Dock, laid out like Appearance: a live picture of where the bar
 * sits, then three groups, each a title, one quiet line and a glass card:
 * Placement (edge and height), Arcbar panels (Today, Quick, toasts) and
 * Windows (its taskbar, starting with it). No outlines anywhere.
 */
export function DockSettings({
  dock,
  look,
  size,
  startup,
  setLook,
  save,
  onStartup,
  onSizeDraft,
  onSizeCommit,
}: {
  dock: Dock;
  look: Appearance;
  /** The bar height shown: the one being dragged, else the saved one. */
  size: number;
  startup: boolean;
  setLook: (patch: Partial<Appearance>) => void;
  save: (change: Promise<unknown>) => void;
  onStartup: (on: boolean) => void;
  onSizeDraft: (size: number) => void;
  onSizeCommit: (size: number) => void;
}) {
  return (
    <div className="s-body ap dk">
      <div className="ap-page">
        {/* ------------------------------------------------------ placement */}
        <section className="ap-section ap-section--first">
          <SectionHead title="Placement" hint="Which edge the bar sits on, and how tall it is." />
          <Glass className="ap-card">
            <PlacementPreview edge={dock.edge} size={size} taskbar={!dock.hide_taskbar} />
            <div className="ap-rows">
              <div className="s-row is-bare">
                <span className="s-text">
                  <span className="s-label">Screen edge</span>
                  <span className="s-hint">The bar reserves this strip, so windows never cover it.</span>
                </span>
                <SegmentedControl
                  className="s-segmented"
                  aria-label="Screen edge"
                  items={[
                    { value: "top", label: "Top" },
                    { value: "bottom", label: "Bottom" },
                  ]}
                  value={dock.edge}
                  onValueChange={(edge) => save(invoke("set_edge", { edge }))}
                />
              </div>
              <Slider
                bare
                label="Bar height"
                hint="Everything on the bar scales with it. 80 px is the default."
                min={56}
                max={104}
                step={4}
                value={size}
                unit="px"
                onDraft={onSizeDraft}
                onCommit={onSizeCommit}
              />
            </div>
          </Glass>
        </section>

        {/* ------------------------------------------------------ panels */}
        <section className="ap-section">
          <SectionHead title="Arcbar panels" hint="Use Arcbar's own glass panels, or Windows' when these are off." />
          <Glass className="ap-card">
            <div className="ap-rows">
              <Toggle
                bare
                label="Today panel"
                hint="Opens from the clock: calendar and notifications. Off opens Windows' notification centre."
                on={look.own_panel}
                onChange={(v) => setLook({ own_panel: v })}
              />
              <Toggle
                bare
                label="Quick panel"
                hint="Opens from the battery: Wi-Fi, Bluetooth, brightness and volume. Off opens Windows' Quick Settings."
                on={look.own_quick}
                onChange={(v) => setLook({ own_quick: v })}
              />
              <Toggle
                bare
                label="Notification toasts"
                hint="Pop-ups at the end of the bar, with Windows' banners hidden. Calls and alarms always use Windows'."
                on={look.own_toasts}
                onChange={(v) => save(invoke("set_own_toasts", { on: v }))}
              />
            </div>
          </Glass>
        </section>

        {/* ------------------------------------------------------ windows */}
        <section className="ap-section">
          <SectionHead title="Windows" hint="How Arcbar lives alongside Windows and your other apps." />
          <Glass className="ap-card">
            <div className="ap-rows">
              <Toggle
                bare
                label="Hide the Windows taskbar"
                hint="Hides the taskbar on the primary display."
                on={dock.hide_taskbar}
                onChange={(v) => save(invoke("set_hide_taskbar", { hide: v }))}
              />
              <Toggle
                bare
                label="Start with Windows"
                hint="Arcbar opens when you sign in. Opening it again while it runs brings up these settings."
                on={startup}
                onChange={onStartup}
              />
              <DiscordPresence on={look.discord_presence} onChange={(v) => setLook({ discord_presence: v })} />
            </div>
          </Glass>
        </section>
      </div>
    </div>
  );
}

/** Discord Rich Presence: "Using Arcbar" on your profile, through the
 *  Discord app on this PC. Off until you turn it on. */
function DiscordPresence({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    invoke<boolean>("discord_presence_available").then(setAvailable).catch(() => setAvailable(false));
  }, []);
  return (
    <Toggle
      bare
      label="Show Arcbar on Discord"
      hint={
        available
          ? "Your Discord profile shows you're using Arcbar, through the Discord app on this PC."
          : "Not available in this build of Arcbar."
      }
      on={on && available}
      disabled={!available}
      onChange={onChange}
    />
  );
}

/**
 * A small screen on the wallpaper scene with the bar where it'll be: it glides
 * between the top and bottom edge and grows with its height. Windows' own
 * taskbar shows along the bottom while it isn't hidden.
 */
function PlacementPreview({ edge, size, taskbar }: { edge: Dock["edge"]; size: number; taskbar: boolean }) {
  // 56–104 px on screen → 12–22 px here: exaggerated so the change reads.
  const height = Math.round(12 + ((size - 56) / 48) * 10);
  return (
    <div className="dk-stage" data-glisse-backdrop="" aria-label={`Preview: bar at the ${edge}, ${size} px tall`}>
      <div className={`dk-screen is-${edge}${taskbar ? " has-taskbar" : ""}`} style={{ "--h": `${height}px` } as CSSProperties}>
        <div className="dk-window" />
        <div className="dk-window dk-window--back" />
        <div className="dk-bar">
          <span className="dk-start" />
          <span className="dk-app" />
          <span className="dk-app" />
          <span className="dk-app" />
          <span className="dk-gap" />
          <span className="dk-clock" />
        </div>
        <div className="dk-taskbar" />
      </div>
    </div>
  );
}
