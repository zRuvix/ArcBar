mod apps;
mod bar;
mod panels;
mod settings;
mod system;
mod widgets;

use apps::{discord, preview, shell_hook};
use bar::{appbar, taskbar};
use panels::{flyout, menu, notifications};
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, RunEvent, WindowEvent,
};

fn restore_desktop() {
    appbar::unregister();
    // Windows' notification banners come back while Arcbar isn't running.
    system::banners::shutdown();
    // The recovery process restores the taskbar when this process closes its pipe.
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            bar::get_edge,
            bar::set_edge,
            system::get_battery,
            apps::commands::taskbar_items,
            apps::commands::get_icon,
            apps::commands::activate_app,
            apps::commands::launch_app,
            apps::commands::place_pin,
            apps::commands::set_row,
            panels::settings::settings_ready,
            panels::menu::app_menu,
            apps::commands::open_start,
            panels::menu::show_menu,
            panels::menu::menu_action,
            panels::menu::fit_menu,
            apps::preview::preview_open,
            apps::preview::preview_fit,
            apps::preview::preview_leave,
            apps::preview::preview_pointer,
            apps::preview::preview_hide,
            apps::preview::preview_activate,
            apps::preview::preview_close_window,
            panels::today::toggle_today,
            panels::quick::toggle_quick,
            panels::quick::fit_quick,
            panels::quick::quick_state,
            panels::quick::set_volume,
            panels::quick::set_mute,
            panels::quick::set_brightness,
            panels::quick::sound_outputs,
            panels::quick::set_sound_output,
            panels::quick::sound_mixer,
            panels::quick::set_app_volume,
            panels::quick::set_app_mute,
            panels::quick::set_radio,
            panels::quick::bt_devices,
            panels::quick::bt_connect,
            panels::quick::open_system,
            panels::today::fit_today,
            panels::today::get_notes,
            panels::today::open_note,
            panels::window::system_panel,
            panels::quick::get_tray_apps,
            panels::quick::tray_open,
            panels::quick::tray_quit,
            panels::window::close_panel,
            panels::window::minimize_panel,
            panels::settings::open_settings_window,
            panels::settings::get_appearance,
            panels::settings::set_appearance,
            panels::toasts::fit_toasts,
            panels::toasts::open_toast,
            panels::toasts::set_own_toasts,
            panels::toasts::send_test_toast,
            panels::settings::get_custom_start_icon,
            panels::settings::set_custom_start_icon,
            panels::settings::remove_custom_start_icon,
            bar::get_dock,
            bar::set_hide_taskbar,
            widgets::get_widget_state,
            bar::set_side_gap,
            bar::get_side_gap,
            widgets::add_widget,
            widgets::remove_widget,
            widgets::move_widget,
            widgets::install_widget,
            widgets::uninstall_widget,
            widgets::limits::get_ai_limit,
            panels::widgets::toggle_widget_panel,
            panels::widgets::fit_widget_panel,
            panels::widgets::dismiss_widget_panel,
            widgets::media::spotify_state,
            widgets::media::spotify_control,
            system::sys_stats,
            system::net_speed,
            system::open_task_manager,
            widgets::media::open_spotify,
            system::wallpaper::wallpaper_info,
            system::wallpaper::wallpaper_image
        ])
        .setup(|app| {
            apps::install_foreground_hook(); // for the Start button toggle
            let cfg = settings::load(app.handle());

            // Hide the native taskbar first, so our bar takes its edge.
            if cfg.hide_taskbar && let Err(error) = taskbar::hide() {
                eprintln!("[arcbar] {error}");
            }

            let bar = app.get_webview_window("bar").expect("bar window missing");
            appbar::set_side_gap(cfg.side_gap);
            appbar::register(&bar, cfg.edge)?;
            // Anything that asks the bar to close (Windows shutting down, a
            // polite `taskkill`) quits Arcbar properly, so the Windows taskbar
            // and the screen space always come back.
            let handle = app.handle().clone();
            bar.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    handle.exit(0);
                }
            });
            if let Some(h) = appbar::bar_hwnd() {
                shell_hook::install(app.handle(), h); // live window / attention events
            }
            // Windows' banners: restore any a previous run left off, then hide
            // them again if Arcbar's own toasts are on.
            system::banners::start(app.handle(), cfg.appearance.own_toasts);
            notifications::start(app.handle()); // toasts and badges → red dot on the app
            discord::start(); // Discord's unread mentions → red count on its icon
            bar.show()?;

            menu::create_popup_menu(app.handle())?;
            flyout::create_flyout(app.handle(), "today", "Arcbar today")?;
            flyout::create_flyout(app.handle(), "quick", "Arcbar quick settings")?;
            flyout::create_flyout(app.handle(), "spotify", "Arcbar Spotify")?;
            flyout::create_flyout(app.handle(), "ai-limits", "Arcbar AI limits")?;
            preview::create(app.handle())?;
            panels::toasts::create(app.handle())?;

            // Pin / unpin / close on app tiles still use the native context menu.
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Arcbar")
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left | MouseButton::Right,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        menu::open_bar_menu(tray.app_handle());
                    }
                })
                .build(app)?;

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| {
            // Give the screen space and the Windows taskbar back.
            if let RunEvent::Exit = event {
                restore_desktop();
            }
        });
}
