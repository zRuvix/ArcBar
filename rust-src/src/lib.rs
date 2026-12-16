mod apps;
mod bar;
mod panels;
mod settings;
mod system;
mod widgets;

use apps::{discord, shell_hook};
use bar::{appbar, taskbar};
use panels::{menu, notifications, popup};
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
        // One Arcbar at a time. Opening it again while it runs (Start menu,
        // desktop shortcut, the installer's "Run Arcbar") opens Settings in
        // the running one. Must be the first plugin.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // Async: making a window from this callback directly would block WebView2.
            let app = app.clone();
            tauri::async_runtime::spawn(async move { panels::settings::open_settings(&app) });
        }))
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
            popup::popup_ready,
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
            panels::quick::set_quick_toggle,
            panels::quick::wifi_networks,
            panels::quick::wifi_connect,
            panels::quick::wifi_disconnect,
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
            system::discord_rpc::discord_presence_available,
            panels::settings::get_appearance,
            panels::settings::set_appearance,
            panels::toasts::fit_toasts,
            panels::tip::show_tip,
            panels::tip::fit_tip,
            panels::tip::hide_tip,
            panels::toasts::open_toast,
            panels::toasts::set_own_toasts,
            panels::settings::get_custom_start_icon,
            panels::settings::set_custom_start_icon,
            panels::settings::remove_custom_start_icon,
            bar::get_dock,
            system::get_start_with_windows,
            system::set_start_with_windows,
            bar::set_hide_taskbar,
            widgets::get_widget_state,
            bar::set_side_gap,
            bar::set_bar_size,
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
            widgets::cleaner::cleaner_scan,
            widgets::cleaner::cleaner_last,
            widgets::cleaner::cleaner_clean,
            widgets::cleaner::cleaner_pick_folder,
            system::wallpaper::wallpaper_info,
            system::wallpaper::wallpaper_image,
            system::backdrop::backdrop_watch,
            system::backdrop::backdrop_stop,
            system::backdrop::backdrop_ack
        ])
        .setup(|app| {
            apps::install_foreground_hook(); // for the Start button toggle
            // First run for this user: save the defaults (Windows taskbar
            // hidden, Arcbar's bar shown, start with Windows), so they're in
            // place from now on and this run sets the desktop up with them.
            if settings::is_first_run(app.handle()) && let Err(error) = settings::update(app.handle(), |_| ()) {
                eprintln!("[arcbar] {error}");
            }
            let cfg = settings::load(app.handle());
            // Keep the startup entry pointing at this program (installed builds only).
            if let Err(error) = system::autostart::apply(cfg.start_with_windows) {
                eprintln!("[arcbar] {error}");
            }

            // Hide the native taskbar first, so our bar takes its edge.
            if cfg.hide_taskbar && let Err(error) = taskbar::hide() {
                eprintln!("[arcbar] {error}");
            }

            let bar = app.get_webview_window("bar").expect("bar window missing");
            appbar::set_side_gap(cfg.side_gap);
            // Size before registering, so the first strip is already right.
            bar::apply_bar_size(app.handle(), cfg.bar_size, false);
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
            system::discord_rpc::start(cfg.appearance.discord_presence); // "Using Arcbar" on Discord, if on
            notifications::start(app.handle()); // toasts and badges → red dot on the app
            discord::start(); // Discord's unread mentions → red count on its icon
            bar.show()?;

            popup::prewarm(app.handle()); // build every panel once, hidden, and keep it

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
        .run(|app, event| {
            // Give the screen space and the Windows taskbar back.
            match event {
                RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } => {
                    popup::window_destroyed(app, &label);
                }
                // Alt+F4 on Settings hides it rather than throwing the page away.
                RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. }
                    if label == "settings" =>
                {
                    api.prevent_close();
                    panels::settings::hide_settings(app);
                }
                RunEvent::Exit => restore_desktop(),
                _ => {}
            }
        });
}
