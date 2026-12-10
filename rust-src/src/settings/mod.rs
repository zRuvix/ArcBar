//! Persisted Arcbar preferences and defaults.

mod store;

pub(crate) use store::{is_first_run, load, try_update, update};

use crate::{
    bar::appbar::{self, Edge},
    widgets::{layout::{self, WidgetPlace}, manifest::WidgetManifest},
};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub edge: Edge,
    /// Hide the native Windows taskbar while Arcbar runs.
    pub hide_taskbar: bool,
    /// Start Arcbar when you sign in to Windows (system/autostart.rs). On by
    /// default: the first run sets it up.
    pub start_with_windows: bool,
    pub appearance: Appearance,
    /// Pinned app exe paths, in bar order.
    pub pinned: Vec<String>,
    /// Empty space at each end of the bar, as a fraction of the screen width.
    pub side_gap: f64,
    /// Bar height in logical pixels (`appbar::MIN_BAR_SIZE`–`MAX_BAR_SIZE`).
    pub bar_size: u32,
    /// Widgets on the bar, in order within each zone.
    pub widgets: Vec<WidgetPlace>,
    #[serde(deserialize_with = "crate::widgets::manifest::deserialize_installed")]
    pub installed_widgets: Vec<WidgetManifest>,
    /// Default items (control button, battery, clock) taken off the bar in
    /// Settings, so loading the file doesn't put them back.
    pub removed_defaults: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Appearance {
    /// The bar's theme: one of `THEMES` (anything else, e.g. a retired one,
    /// reads as "liquid").
    pub style: String,
    /// CSS colour used for selection, active app, focus.
    pub accent: String,
    /// Draw a glass tile behind each app icon. Off = bigger bare icons.
    pub app_tiles: bool,
    /// Clicking the clock opens Arcbar's Today panel (calendar + notifications);
    /// off = Windows' own notification centre.
    pub own_panel: bool,
    /// Clicking the battery opens Arcbar's Quick panel (volume, brightness,
    /// Wi-Fi…); off = Windows' Quick Settings.
    pub own_quick: bool,
    /// Notifications pop up as Arcbar's own toasts, with Windows' banners
    /// switched off (system/banners.rs); off = Windows' own banners. Changed
    /// only through `set_own_toasts`, which switches the banners too.
    pub own_toasts: bool,
    /// Space between app icons: "normal" | "compact". Kept for files from
    /// before `app_gap`; `app_gap` decides.
    pub app_spacing: String,
    /// Space between app icons in pixels (0–`MAX_APP_GAP`). Missing in older
    /// files: then taken from `app_spacing`.
    pub app_gap: Option<u32>,
    /// The Start button's artwork: one of `START_ICONS`.
    pub start_icon: String,
    /// Widgets on the bar and their panels show the desktop wallpaper behind
    /// them; off = plain tinted glass.
    pub widget_wallpaper: bool,
    /// Live glass: the bar's glass bends what's really behind it, apps
    /// included (system/backdrop.rs), instead of a copy of the wallpaper. The
    /// bar is then left out of screen captures.
    pub live_glass: bool,
    /// Your own theme (style "custom"): a solid colour or a gradient.
    pub custom_theme: CustomTheme,
    /// Show "Using Arcbar" on your Discord profile (system/discord_rpc.rs).
    /// Off unless you turn it on.
    pub discord_presence: bool,
}

/// A theme made in Settings › Appearance: the glass tinted with one colour,
/// or with a gradient between two.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct CustomTheme {
    /// "solid" or "gradient".
    pub kind: String,
    /// The solid colour, or where the gradient starts: "#rrggbb".
    pub from: String,
    /// Where the gradient ends: "#rrggbb".
    pub to: String,
    /// Which way the gradient runs, in degrees (0–359; 90 is left to right).
    pub angle: u32,
    /// How strongly the colour tints the glass, in percent (`MIN_THEME_OPACITY`–100).
    pub opacity: u32,
}

pub const MIN_THEME_OPACITY: u32 = 20;

impl Default for CustomTheme {
    fn default() -> Self {
        CustomTheme { kind: "gradient".into(), from: "#5e5ce6".into(), to: "#ff375f".into(), angle: 110, opacity: 70 }
    }
}

/// "#RGB" or "#RRGGBB" (any case) as "#rrggbb"; anything else is refused.
fn hex_colour(value: &str) -> Option<String> {
    let digits = value.strip_prefix('#')?;
    if !digits.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    match digits.len() {
        6 => Some(format!("#{}", digits.to_ascii_lowercase())),
        3 => Some(format!("#{}", digits.chars().flat_map(|c| [c, c]).collect::<String>().to_ascii_lowercase())),
        _ => None,
    }
}

impl CustomTheme {
    /// A theme as Settings sent it, made safe to keep: known kind, real
    /// colours, angle and opacity in range. `None` if it can't be used.
    fn checked(self) -> Option<Self> {
        if !matches!(self.kind.as_str(), "solid" | "gradient") {
            return None;
        }
        Some(CustomTheme {
            from: hex_colour(&self.from)?,
            to: hex_colour(&self.to)?,
            angle: self.angle % 360,
            opacity: self.opacity.clamp(MIN_THEME_OPACITY, 100),
            kind: self.kind,
        })
    }
}

/// Start button artwork Settings offers: tauri-src/public/start-icons/<id>.svg.
pub const START_ICONS: &[&str] = &[
    "classic", "windows-11", "windows-10", "windows-8", "windows-7", "windows-xp", "windows-98",
    "fluent-blue", "midnight", "porcelain", "manga-burst", "opal-cloud", "walnut", "field-camo",
    "sunset-drive", "deep-space", "liquid-cosmos", "confetti-party", "candy-wave", "slime-lab",
    "circuit-board", "hypnotic-ink", "sweetheart", "magma-flow", "cloud-nine", "prism-stripe",
    "pixel-quest", "blueprint", "terrazzo", "liquid-chrome", "alpine-ink", "racing-club",
    // Your own picture (start-icon.png in the settings folder).
    "custom",
];

/// The bar themes Settings offers (tauri-src/bar/themes.css draws them).
pub const THEMES: &[&str] = &["liquid", "black", "frost", "tinted", "ocean", "aurora", "ember", "custom"];
pub const DEFAULT_APP_GAP: u32 = 8;
pub const MAX_APP_GAP: u32 = 20;

#[derive(Deserialize)]
pub struct AppearancePatch {
    style: Option<String>,
    accent: Option<String>,
    app_tiles: Option<bool>,
    own_panel: Option<bool>,
    own_quick: Option<bool>,
    app_spacing: Option<String>,
    app_gap: Option<u32>,
    start_icon: Option<String>,
    widget_wallpaper: Option<bool>,
    live_glass: Option<bool>,
    custom_theme: Option<CustomTheme>,
    discord_presence: Option<bool>,
}

impl AppearancePatch {
    pub fn apply(self, appearance: &mut Appearance) {
        if let Some(style) = self.style.filter(|s| THEMES.contains(&s.as_str())) { appearance.style = style; }
        if let Some(accent) = self.accent { appearance.accent = accent; }
        if let Some(app_tiles) = self.app_tiles { appearance.app_tiles = app_tiles; }
        if let Some(own_panel) = self.own_panel { appearance.own_panel = own_panel; }
        if let Some(own_quick) = self.own_quick { appearance.own_quick = own_quick; }
        if let Some(spacing) = self.app_spacing { appearance.app_spacing = spacing; }
        if let Some(gap) = self.app_gap { appearance.app_gap = Some(gap.min(MAX_APP_GAP)); }
        if let Some(icon) = self.start_icon.filter(|i| START_ICONS.contains(&i.as_str())) { appearance.start_icon = icon; }
        if let Some(on) = self.widget_wallpaper { appearance.widget_wallpaper = on; }
        if let Some(on) = self.live_glass { appearance.live_glass = on; }
        if let Some(theme) = self.custom_theme.and_then(CustomTheme::checked) { appearance.custom_theme = theme; }
        if let Some(on) = self.discord_presence { appearance.discord_presence = on; }
    }
}

impl Default for Appearance {
    fn default() -> Self {
        Appearance { style: "liquid".into(), accent: "#0a84ff".into(), app_tiles: true, own_panel: true, own_quick: true, own_toasts: false, app_spacing: "normal".into(), app_gap: Some(DEFAULT_APP_GAP), start_icon: "classic".into(), widget_wallpaper: true, live_glass: true, custom_theme: CustomTheme::default(), discord_presence: false }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            edge: Edge::Top,
            hide_taskbar: true,
            start_with_windows: true,
            appearance: Appearance::default(),
            pinned: Vec::new(),
            side_gap: appbar::DEFAULT_SIDE_GAP,
            bar_size: appbar::DEFAULT_BAR_SIZE,
            widgets: layout::defaults(),
            installed_widgets: Vec::new(),
            removed_defaults: Vec::new(),
        }
    }
}

/// Move one pin while preserving any other entries, including unavailable apps.
/// Only moves: an app that isn't pinned stays unpinned (pinning is an explicit
/// choice from the app's menu). Returns whether anything moved.
pub fn place_pin(pinned: &mut Vec<String>, path: String, before: Option<&str>) -> bool {
    if !pinned.iter().any(|entry| entry.eq_ignore_ascii_case(&path)) {
        return false;
    }
    pinned.retain(|entry| !entry.eq_ignore_ascii_case(&path));
    let index = before.and_then(|target| pinned.iter().position(|entry| entry.eq_ignore_ascii_case(target)));
    pinned.insert(index.unwrap_or(pinned.len()), path);
    true
}

#[cfg(test)]
mod tests {
    #[test]
    fn custom_theme_patches_are_checked() {
        let mut look = Appearance::default();
        let patch = |json: &str| serde_json::from_str::<AppearancePatch>(json).unwrap();
        patch(r##"{"custom_theme":{"kind":"solid","from":"#ABC","to":"#00FF88","angle":450,"opacity":5}}"##).apply(&mut look);
        assert_eq!(look.custom_theme, CustomTheme { kind: "solid".into(), from: "#aabbcc".into(), to: "#00ff88".into(), angle: 90, opacity: MIN_THEME_OPACITY });
        // Not a colour, or an unknown kind: ignored, the theme stays as it was.
        let before = look.custom_theme.clone();
        patch(r##"{"custom_theme":{"kind":"solid","from":"red;}","to":"#000000","angle":0,"opacity":50}}"##).apply(&mut look);
        patch(r##"{"custom_theme":{"kind":"radial","from":"#000000","to":"#000000","angle":0,"opacity":50}}"##).apply(&mut look);
        assert_eq!(look.custom_theme, before);
        patch(r##"{"style":"custom"}"##).apply(&mut look);
        assert_eq!(look.style, "custom");
    }

    use super::*;

    #[test]
    fn widget_wallpaper_is_on_for_old_files_and_patches() {
        let old: Appearance = serde_json::from_str(r#"{"style":"frost"}"#).unwrap();
        assert!(old.widget_wallpaper);
        let mut look = Appearance::default();
        let off: AppearancePatch = serde_json::from_str(r#"{"widget_wallpaper":false}"#).unwrap();
        off.apply(&mut look);
        assert!(!look.widget_wallpaper);
        // A patch without it leaves it alone.
        let other: AppearancePatch = serde_json::from_str(r##"{"accent":"#ff0000"}"##).unwrap();
        other.apply(&mut look);
        assert!(!look.widget_wallpaper);
    }

    #[test]
    fn live_glass_is_on_for_old_files_and_can_be_turned_off() {
        let old: Appearance = serde_json::from_str(r#"{"style":"frost"}"#).unwrap();
        assert!(old.live_glass);
        let mut look = Appearance::default();
        serde_json::from_str::<AppearancePatch>(r#"{"live_glass":false}"#).unwrap().apply(&mut look);
        assert!(!look.live_glass);
    }

    #[test]
    fn moving_one_pin_keeps_other_pins() {
        let mut pinned = vec!["unavailable.exe".into(), "b.exe".into(), "c.exe".into()];
        place_pin(&mut pinned, "C.exe".into(), Some("B.exe"));
        assert_eq!(pinned, ["unavailable.exe", "C.exe", "b.exe"]);
    }

    #[test]
    fn placing_an_unpinned_app_does_not_pin_it() {
        let mut pinned: Vec<String> = vec!["a.exe".into(), "b.exe".into()];
        assert!(!place_pin(&mut pinned, "new.exe".into(), Some("b.exe")));
        assert_eq!(pinned, ["a.exe", "b.exe"]);
    }
}
