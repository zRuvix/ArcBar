//! Placement and ordering rules for widgets on the bar.

use crate::settings::Settings;
use serde::{Deserialize, Serialize};

/// One item on the bar after the apps: what it is and which part of the bar
/// it sits in. Drag any of them to any place, in any order.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct WidgetPlace {
    /// A widget from Settings ("spotify") or a built-in item ("tray", "battery", "clock").
    pub kind: String,
    /// "left" (after the apps) | "center" | "right"
    pub zone: String,
}

/// Widgets you add and remove in Settings.
const WIDGET_KINDS: &[&str] = &[
    "spotify", "system", "network", "focus",
    "weather", "github", "battery-clear", "recent-apps",
    // More clocks (widgets/builtin/Clocks.tsx): each style with and without the date.
    "digital-clock", "digital-clock-date", "analog-clock", "analog-clock-date",
    "flip-clock", "flip-clock-date", "condensed-clock", "condensed-clock-date",
    "serif-clock", "serif-clock-date", "mono-clock", "mono-clock-date",
    "handwritten-clock", "handwritten-clock-date",
    // widgets/builtin/Cleaner.tsx: temp files and dev-tool junk.
    "cleaner",
];
const LIMIT_WIDGETS: [&str; 4] = ["claude-limits", "codex-limits", "grok-limits", "antigravity-limits"];
/// Items on the bar by default, in their default order at the right end.
/// Like any widget they can be moved or removed (and added back) in Settings.
const BUILTIN_KINDS: &[&str] = &["tray", "battery", "clock"];
pub const ZONES: &[&str] = &["left", "center", "right"];

fn is_builtin(kind: &str) -> bool {
    BUILTIN_KINDS.contains(&kind)
}

pub fn is_shipped_widget(kind: &str) -> bool {
    WIDGET_KINDS.contains(&kind) || LIMIT_WIDGETS.contains(&kind) || is_builtin(kind)
}

/// Put back any default item missing from the list (a file from before they
/// could move, or a hand-edited one), at the right end — unless it was removed
/// on purpose.
fn ensure_builtins(widgets: &mut Vec<WidgetPlace>, removed: &[String]) {
    for kind in BUILTIN_KINDS {
        if !widgets.iter().any(|w| w.kind == *kind) && !removed.iter().any(|r| r == kind) {
            widgets.push(WidgetPlace { kind: (*kind).into(), zone: "right".into() });
        }
    }
}

/// Add a widget at the right; a no-op if it's already there. A widget lands
/// just before the default items there (where widgets always have, before the
/// control button); a default item goes back into its default order.
pub fn add_widget(s: &mut Settings, kind: &str) {
    s.removed_defaults.retain(|r| r != kind);
    let widgets = &mut s.widgets;
    if widgets.iter().any(|w| w.kind == kind) { return; }
    let rank = |k: &str| BUILTIN_KINDS.iter().position(|b| *b == k);
    let at = match rank(kind) {
        // Before the first default item at the right that comes after it.
        Some(mine) => widgets.iter().position(|w| w.zone == "right" && rank(&w.kind).is_some_and(|r| r > mine)),
        None => widgets.iter().position(|w| w.zone == "right" && is_builtin(&w.kind)),
    };
    widgets.insert(at.unwrap_or(widgets.len()), WidgetPlace { kind: kind.into(), zone: "right".into() });
}

/// Take a widget off the bar. A default item is remembered as removed.
pub fn remove_widget(s: &mut Settings, kind: &str) {
    s.widgets.retain(|w| w.kind != kind);
    if is_builtin(kind) && !s.removed_defaults.iter().any(|r| r == kind) {
        s.removed_defaults.push(kind.into());
    }
}

/// Move a widget into `zone`, just before `before` (another widget's kind) or last.
pub fn move_widget(widgets: &mut Vec<WidgetPlace>, kind: &str, zone: &str, before: Option<&str>) {
    let Some(from) = widgets.iter().position(|w| w.kind == kind) else { return };
    let mut moved = widgets.remove(from);
    moved.zone = zone.into();
    let index = before
        .and_then(|b| widgets.iter().position(|w| w.kind == b && w.zone == zone))
        .unwrap_or(widgets.len());
    widgets.insert(index, moved);
}

pub(crate) fn defaults() -> Vec<WidgetPlace> {
    let mut widgets = Vec::new();
    ensure_builtins(&mut widgets, &[]);
    widgets
}

pub(crate) fn normalize(settings: &mut Settings) {
    if let Some(index) = settings.widgets.iter().position(|widget| widget.kind == "ai-limits") {
        let zone = settings.widgets[index].zone.clone();
        let replacements: Vec<_> = LIMIT_WIDGETS.into_iter()
            .filter(|kind| !settings.widgets.iter().any(|widget| widget.kind == *kind))
            .map(|kind| WidgetPlace { kind: kind.into(), zone: zone.clone() })
            .collect();
        settings.widgets.splice(index..=index, replacements);
    }
    // Drop unknown widgets and duplicates, and repair bad zones.
    let mut seen = Vec::new();
    let installed = &settings.installed_widgets;
    settings.widgets.retain(|w| {
        let known = is_shipped_widget(&w.kind) || installed.iter().any(|widget| widget.id == w.kind);
        let keep = known && !seen.contains(&w.kind);
        seen.push(w.kind.clone());
        keep
    });
    // Widgets sit packed together at the bar's end (WidgetLayout.tsx), so
    // every one goes in "right". Layouts from when they could spread across
    // three zones keep the order they showed in, left to right.
    let rank = |zone: &str| ZONES.iter().position(|z| *z == zone).unwrap_or(ZONES.len() - 1);
    settings.widgets.sort_by_key(|w| rank(&w.zone));
    for w in &mut settings.widgets {
        w.zone = "right".into();
    }
    settings.removed_defaults.retain(|r| is_builtin(r));
    ensure_builtins(&mut settings.widgets, &settings.removed_defaults);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn combined_limits_migrate_in_place_and_keep_existing_provider_placements() {
        let mut settings = Settings::default();
        settings.widgets = vec![
            WidgetPlace { kind: "spotify".into(), zone: "center".into() },
            WidgetPlace { kind: "ai-limits".into(), zone: "center".into() },
            WidgetPlace { kind: "codex-limits".into(), zone: "left".into() },
        ];
        normalize(&mut settings);
        assert_eq!(
            settings.widgets.iter().take(5).map(|widget| (widget.kind.as_str(), widget.zone.as_str())).collect::<Vec<_>>(),
            [("codex-limits", "right"), ("spotify", "right"), ("claude-limits", "right"),
             ("grok-limits", "right"), ("antigravity-limits", "right")],
        );
        let migrated = settings.widgets.clone();
        normalize(&mut settings);
        assert_eq!(settings.widgets, migrated);
    }

    #[test]
    fn the_new_clocks_can_be_added() {
        let mut s = Settings { widgets: Vec::new(), ..Settings::default() };
        for style in ["digital", "analog", "flip", "condensed", "serif", "mono", "handwritten"] {
            for kind in [format!("{style}-clock"), format!("{style}-clock-date")] {
                assert!(is_shipped_widget(&kind), "{kind}");
                add_widget(&mut s, &kind);
            }
        }
        normalize(&mut s);
        assert!(s.widgets.iter().any(|w| w.kind == "analog-clock"), "normalize keeps them");
    }

    #[test]
    fn widgets_add_once_and_move_between_zones() {
        let mut s = Settings { widgets: Vec::new(), ..Settings::default() };
        add_widget(&mut s, "spotify");
        add_widget(&mut s, "spotify");
        let widgets = &mut s.widgets;
        assert_eq!(widgets.len(), 1);
        assert_eq!(widgets[0].zone, "right");
        move_widget(widgets, "spotify", "center", None);
        assert_eq!(widgets[0].zone, "center");
        move_widget(widgets, "missing", "left", None);
        assert_eq!(widgets[0].zone, "center");
    }

    #[test]
    fn defaults_move_freely_and_can_be_removed_and_added_back() {
        let mut s = Settings::default();
        let kinds = |s: &Settings| s.widgets.iter().map(|x| x.kind.clone()).collect::<Vec<_>>();
        assert_eq!(kinds(&s), ["tray", "battery", "clock"]);
        // A new widget lands before the defaults, as it always has.
        add_widget(&mut s, "spotify");
        assert_eq!(kinds(&s), ["spotify", "tray", "battery", "clock"]);
        // Any order: the clock to the middle, the battery before Spotify.
        move_widget(&mut s.widgets, "clock", "center", None);
        move_widget(&mut s.widgets, "battery", "right", Some("spotify"));
        assert_eq!(kinds(&s), ["battery", "spotify", "tray", "clock"]);
        assert_eq!(s.widgets[3].zone, "center");
        // Removing a default sticks…
        remove_widget(&mut s, "tray");
        remove_widget(&mut s, "spotify");
        assert_eq!(kinds(&s), ["battery", "clock"]);
        let mut widgets = s.widgets.clone();
        ensure_builtins(&mut widgets, &s.removed_defaults);
        assert_eq!(widgets.len(), 2);
        // …until it's added back, into its default place at the right.
        move_widget(&mut s.widgets, "battery", "right", None);
        add_widget(&mut s, "tray");
        assert_eq!(kinds(&s), ["clock", "tray", "battery"]);
        assert!(s.removed_defaults.is_empty());
    }
}
