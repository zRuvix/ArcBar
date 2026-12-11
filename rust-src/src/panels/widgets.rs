use super::flyout::{dismiss_flyout, fit_flyout, toggle_flyout, toggle_flyout_selection};
use crate::widgets::limits::LimitProvider;
use tauri::AppHandle;

#[derive(serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum WidgetPanel {
    Spotify,
    AiLimits,
    Cleaner,
}

impl WidgetPanel {
    fn window(&self) -> (&'static str, &'static str) {
        match self {
            Self::Spotify => ("spotify", "spotify-opened"),
            Self::AiLimits => ("ai-limits", "ai-limits-opened"),
            Self::Cleaner => ("cleaner", "cleaner-opened"),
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
        WidgetPanel::Spotify | WidgetPanel::Cleaner => toggle_flyout(&app, label, event),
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
    dismiss_flyout(&app, panel.window().0);
}
