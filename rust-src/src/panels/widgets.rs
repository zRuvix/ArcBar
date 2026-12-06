use super::flyout::{fit_flyout, toggle_flyout, toggle_flyout_selection};
use crate::widgets::limits::LimitProvider;
use tauri::{AppHandle, Manager};

#[derive(serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum WidgetPanel {
    Spotify,
    AiLimits,
}

impl WidgetPanel {
    fn window(&self) -> (&'static str, &'static str) {
        match self {
            Self::Spotify => ("spotify", "spotify-opened"),
            Self::AiLimits => ("ai-limits", "ai-limits-opened"),
        }
    }
}

#[tauri::command]
pub(crate) async fn toggle_widget_panel(
    app: AppHandle,
    panel: WidgetPanel,
    provider: Option<LimitProvider>,
) -> Result<(), &'static str> {
    let (label, event) = panel.window();
    match panel {
        WidgetPanel::Spotify => toggle_flyout(&app, label, event),
        WidgetPanel::AiLimits => {
            let provider = provider.ok_or("Choose an AI limits widget.")?;
            toggle_flyout_selection(&app, label, event, Some(provider.id()));
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn fit_widget_panel(
    app: AppHandle,
    panel: WidgetPanel,
    width: f64,
    height: f64,
    show: bool,
) {
    fit_flyout(&app, panel.window().0, width, height, show);
}

#[tauri::command]
pub(crate) async fn dismiss_widget_panel(app: AppHandle, panel: WidgetPanel) {
    if let Some(window) = app.get_webview_window(panel.window().0) {
        let _ = window.hide();
    }
}
