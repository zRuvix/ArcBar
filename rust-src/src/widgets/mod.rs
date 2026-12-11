//! Widget library, placement, and cross-window commands.

pub(crate) mod cleaner;
pub(crate) mod layout;
pub(crate) mod limits;
pub(crate) mod manifest;
pub(crate) mod media;

use self::{layout::WidgetPlace, manifest::{WidgetManifest, valid_id}};
use crate::settings::{self, Settings};
use serde::Serialize;
use std::io;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
pub struct WidgetState {
    layout: Vec<WidgetPlace>,
    installed: Vec<WidgetManifest>,
}

impl From<&Settings> for WidgetState {
    fn from(settings: &Settings) -> Self {
        Self {
            layout: settings.widgets.clone(),
            installed: settings.installed_widgets.clone(),
        }
    }
}

#[tauri::command]
pub fn get_widget_state(app: AppHandle) -> WidgetState {
    WidgetState::from(&settings::load(&app))
}

fn change_widgets(
    app: &AppHandle,
    edit: impl FnOnce(&mut Settings) -> io::Result<()>,
) -> Result<(), String> {
    let state = settings::try_update(app, |settings| {
        edit(settings)?;
        Ok(WidgetState::from(&*settings))
    })?;
    let _ = app.emit("widgets-changed", state);
    Ok(())
}

fn install(settings: &mut Settings, manifest: WidgetManifest) {
    if let Some(existing) = settings
        .installed_widgets
        .iter_mut()
        .find(|w| w.id == manifest.id)
    {
        *existing = manifest;
    } else {
        settings.installed_widgets.push(manifest);
    }
}

fn uninstall(settings: &mut Settings, id: &str) {
    settings
        .installed_widgets
        .retain(|manifest| manifest.id != id);
    settings.widgets.retain(|place| place.kind != id);
}

#[tauri::command]
pub fn install_widget(app: AppHandle, contents: String) -> Result<(), String> {
    let manifest = WidgetManifest::parse(&contents)?;
    change_widgets(&app, |settings| {
        install(settings, manifest);
        Ok(())
    })
}

#[tauri::command]
pub fn uninstall_widget(app: AppHandle, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("Only installed widgets can be uninstalled.".into());
    }
    change_widgets(&app, |settings| {
        uninstall(settings, &id);
        Ok(())
    })
}

#[tauri::command]
pub fn add_widget(app: AppHandle, kind: String) -> Result<(), String> {
    change_widgets(&app, |config| {
        if !layout::is_shipped_widget(&kind)
            && !config
                .installed_widgets
                .iter()
                .any(|manifest| manifest.id == kind)
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("Unknown widget: {kind}"),
            ));
        }
        layout::add_widget(config, &kind);
        Ok(())
    })
}

#[tauri::command]
pub fn remove_widget(app: AppHandle, kind: String) -> Result<(), String> {
    change_widgets(&app, |config| {
        layout::remove_widget(config, &kind);
        Ok(())
    })
}

#[tauri::command]
pub fn move_widget(
    app: AppHandle,
    kind: String,
    zone: String,
    before: Option<String>,
) -> Result<(), String> {
    if !layout::ZONES.contains(&zone.as_str()) {
        return Err(format!("Unknown place on the bar: {zone}"));
    }
    change_widgets(&app, |config| {
        layout::move_widget(&mut config.widgets, &kind, &zone, before.as_deref());
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn importing_an_update_keeps_placement_and_uninstall_removes_it() {
        let mut config = Settings::default();
        let mut input: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"), "/../widgets/examples/utc-clock.json",
        ))).unwrap();
        let id = "example.utc-clock";
        install(
            &mut config,
            WidgetManifest::parse(&input.to_string()).unwrap(),
        );
        layout::add_widget(&mut config, id);
        layout::move_widget(&mut config.widgets, id, "center", None);

        input["name"] = json!("New clock");
        install(
            &mut config,
            WidgetManifest::parse(&input.to_string()).unwrap(),
        );
        assert_eq!(config.installed_widgets.len(), 1);
        assert_eq!(serde_json::to_value(&config.installed_widgets[0]).unwrap()["name"], "New clock");
        assert!(
            config
                .widgets
                .iter()
                .any(|place| place.kind == id && place.zone == "center")
        );

        uninstall(&mut config, id);
        assert!(config.installed_widgets.is_empty());
        assert!(config.widgets.iter().all(|place| place.kind != id));
    }
}
