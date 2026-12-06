import { useCustomStartIcon } from "../shared/hooks";

/**
 * Artwork for the Start button: one SVG file each in public/start-icons/,
 * picked in Settings › Appearance. The ids match settings/mod.rs START_ICONS.
 *
 * Drawn as <img>, so each file stays self-contained (its gradients and clips
 * can't clash with another copy on the page) and the browser caches it.
 */

export const START_ICONS: { id: string; name: string }[] = [
  // Defaults: Arcbar's black tile and Windows' own marks over the years.
  { id: "classic", name: "Arcbar Black" },
  { id: "windows-11", name: "Windows 11" },
  { id: "windows-10", name: "Windows 10" },
  { id: "windows-8", name: "Windows 8" },
  { id: "windows-7", name: "Windows 7" },
  { id: "windows-xp", name: "Windows XP" },
  { id: "windows-98", name: "Windows 98" },
  // Theme collection.
  { id: "fluent-blue", name: "Fluent Blue" },
  { id: "midnight", name: "Midnight" },
  { id: "porcelain", name: "Porcelain" },
  { id: "manga-burst", name: "Manga Burst" },
  { id: "opal-cloud", name: "Opal Cloud" },
  { id: "walnut", name: "Walnut" },
  { id: "field-camo", name: "Field Camo" },
  { id: "sunset-drive", name: "Sunset Drive" },
  { id: "deep-space", name: "Deep Space" },
  { id: "liquid-cosmos", name: "Liquid Cosmos" },
  { id: "confetti-party", name: "Confetti Party" },
  { id: "candy-wave", name: "Candy Wave" },
  { id: "slime-lab", name: "Slime Lab" },
  { id: "circuit-board", name: "Circuit Board" },
  { id: "hypnotic-ink", name: "Hypnotic Ink" },
  { id: "sweetheart", name: "Sweetheart" },
  { id: "magma-flow", name: "Magma Flow" },
  { id: "cloud-nine", name: "Cloud Nine" },
  { id: "prism-stripe", name: "Prism Stripe" },
  { id: "pixel-quest", name: "Pixel Quest" },
  { id: "blueprint", name: "Blueprint" },
  { id: "terrazzo", name: "Terrazzo" },
  { id: "liquid-chrome", name: "Liquid Chrome" },
  { id: "alpine-ink", name: "Alpine Ink" },
  { id: "racing-club", name: "Racing Club" },
];

/** One Start icon at `size` px. "custom" is your own picture. */
export function StartIcon({ id, size }: { id: string; size: number }) {
  if (id === "custom") return <CustomStartIcon size={size} />;
  return <BuiltinStartIcon id={id} size={size} />;
}

/** Your own icon; the default one until it has loaded (or if it's gone). */
function CustomStartIcon({ size }: { size: number }) {
  const url = useCustomStartIcon();
  if (!url) return <BuiltinStartIcon id="classic" size={size} />;
  return <img className="start-art" src={url} width={size} height={size} alt="" draggable={false} />;
}

function BuiltinStartIcon({ id, size }: { id: string; size: number }) {
  const icon = START_ICONS.find((i) => i.id === id) ?? START_ICONS[0];
  return (
    <img
      className="start-art"
      src={`/start-icons/${icon.id}.svg`}
      width={size}
      height={size}
      alt=""
      draggable={false}
    />
  );
}
