# Arcbar

Arcbar is a Windows desktop bar built with Tauri and React.

| Folder | Contents |
| --- | --- |
| `tauri-src/` | React entry point in `app/`, the dock in `bar/`, window views in `panels/`, and reusable UI in `components/` |
| `rust-src/` | Tauri configuration and Rust modules for apps, the bar, panels, settings, system services, and widgets |
| `widgets/` | Built-in widget components, community widget runtime, and shareable examples |

The original dock design references live in `tauri-src/reference/dock/`.

## Run from source

```sh
npm ci
npm run tauri dev
```

Run `npm run build` to build the frontend or `npm run tauri build` to build the Windows installer. The Tauri commands build the taskbar recovery helper.

Run `cargo test --locked --manifest-path rust-src/Cargo.toml --lib` after building the helper with `node scripts/sidecar.mjs debug`.

## Install a widget

Open **Settings → Widgets → Install widget…** and choose a widget JSON file. Select **Add** on its card, then drag the widget to any bar zone. **Remove** takes it off the bar and keeps it available in Settings. **Uninstall** removes its card and placement.

Try the [UTC clock](widgets/examples/utc-clock.json) or [CPU meter](widgets/examples/cpu-meter.json). Anyone can create and share a widget by writing a JSON file. See [Widget authoring](widgets/README.md).

## AI limits and Spotify

Add **Claude Code limits**, **Codex limits**, **Grok limits**, or **Antigravity limits** from Settings → Widgets. Each widget can be placed and removed independently. The dock shows up to three usage windows with the percentage used and time until reset. Click a widget for the full list, local reset times, and last snapshot. An existing combined AI limits widget is replaced by the four individual widgets in the same dock zone.

Claude Code, Codex, and Antigravity use the [Genkai CLI](https://github.com/zRuvix/genkai). Antigravity also needs its signed-in `agy` CLI. Grok uses the billing snapshot written by Grok Build. Run `/usage` in Grok Build to update it, then click **Refresh** in Arcbar.

Click Spotify's cover or track name to expand playback controls. The track buttons on the dock still control playback directly.
