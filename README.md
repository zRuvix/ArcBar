<div align="center">
  <img src="tauri-src/public/arcbar-logo.png" alt="" width="72" height="72">
  <h1>Arcbar</h1>
  <p><strong>A glass dock for Windows.</strong> Keep your apps, system controls, and widgets within reach.</p>
  <p>
    <a href="https://github.com/zRuvix/ArcBar/releases">Windows releases</a> ·
    <a href="#appearance">Appearance</a> ·
    <a href="#widgets">Widgets</a> ·
    <a href="CHANGELOG.md">Changelog</a> ·
    <a href="#verify-the-source">Source</a>
  </p>
</div>

![Arcbar along the bottom of a Windows desktop, with pinned apps, Spotify controls, network speed, Claude Code quota, battery, and the clock](docs/images/arcbar-desktop.png)

## The dock

Pin your apps and drag to reorder them. A dot under an app means one open window, two dots mean two or more, and a short line marks the app you're using. Place Arcbar at the top or bottom of the screen and choose whether to show the Windows taskbar alongside it.

**Quick settings** brings sound, display, and connectivity controls to the dock: join a Wi-Fi network, connect Bluetooth headphones, or switch on flight mode, Night light, and dark mode. **Today** shows your calendar and recent notifications. Both panels open on demand.

## Appearance

Right-click the dock and choose **Settings → Appearance** to preview themes, make your own with a solid color or gradient, change the accent color, and pick a built-in Start icon or upload your own. Panels, menus, notifications, and tooltips take on the dock's theme.

![Arcbar Appearance settings showing the theme preview, Start icon gallery, custom icon, and accent colors, with the dock visible below](docs/images/arcbar-appearance.png)

Use **Settings → Dock → Bar height** to resize Arcbar from 56 to 104 px. Toggle **Wallpaper behind widgets** in Appearance to switch between showing your wallpaper and using plain glass for widgets on the dock.

**Live glass** bends whatever is behind the dock, including other windows. While it's on, the dock is left out of screenshots, recordings, and screen sharing. Turn it off in Appearance to include the dock.

## Widgets

Search and preview widgets from **Settings → Widgets**. Select a tile to add it to the dock or remove it, or use the gear on a tile to set the widget up. Widgets sit together at the end of the dock and rearrange as you drag them.

| Widget | On the dock |
| --- | --- |
| **Spotify** | See the current track and control playback. Click its cover or track name for a seek bar, shuffle, repeat, and Spotify's volume. |
| **Weather** | See the temperature and today's high and low on a sky that matches the weather. Set your city with the tile's gear. |
| **GitHub activity** | See today's and this week's contributions, your streak, and the last 24 days. Set your username with the tile's gear. |
| **Recent apps** | Reopen the last apps you used, including ones you've closed. |
| **Battery (clear)** | See the battery level with no tile behind it. |
| **Cleaner** | See how much space temp files, package caches, and old project build folders take up, and choose what to delete. |
| **Clocks** | Choose a digital, analog, flip, or typeface clock. |
| **System stats, network speed, and focus timer** | See CPU and memory usage, check connection speeds, or start a focus session. |
| **AI quotas** | Track Claude Code, Codex, Grok, and Antigravity independently. Each tile shows usage and reset time for up to three windows. Click a tile for the full breakdown. |
| **Community widgets** | Import a JSON manifest with **Install widget…**, then select its tile to place it on the dock. |

<details>
<summary>AI quota setup</summary>

Claude Code, Codex, and Antigravity use Genkai. Antigravity also requires a signed-in `agy` CLI. For Grok, run `/usage` in Grok Build and select **Refresh** in its Arcbar panel. [Genkai CLI](https://github.com/zRuvix/genkai)

</details>

Inspect the community widget format and two sample manifests. [Widget format](widgets/README.md) · [UTC clock](widgets/examples/utc-clock.json) · [CPU meter](widgets/examples/cpu-meter.json)

## Verify the source

Arcbar’s source is public for inspection and verification. Report findings and bugs through GitHub Issues. [Issues](https://github.com/zRuvix/ArcBar/issues)

| Source | Folder |
| --- | --- |
| The dock, panels, and shared React components | [`tauri-src/`](tauri-src/) |
| Tauri, Windows integrations, and backend widget services | [`rust-src/`](rust-src/) |
| Built-in widgets, community widget support, and examples | [`widgets/`](widgets/) |

<details>
<summary>Build and test commands for authorized developers</summary>

On Windows, set up Rust with the MSVC toolchain, the Microsoft C++ build tools, and WebView2. Use Node.js 22.12 or newer. [Tauri setup](https://v2.tauri.app/start/prerequisites/) · [Vite requirements](https://vite.dev/guide/)

Start Arcbar from the repository root.

```powershell
npm ci
npm run tauri dev
```

Build the frontend and run the Rust unit tests.

```powershell
npm run build
node scripts/sidecar.mjs debug
cargo test --locked --manifest-path rust-src/Cargo.toml --lib
```

Use `npm run tauri build` to package a Windows installer under `rust-src/target/release/bundle/nsis/`. The Tauri dev and build commands also compile the taskbar recovery helper.

</details>

## License

**All rights reserved.** Use, copying, modification, and redistribution of Arcbar require prior written permission, subject to applicable law and GitHub’s Terms of Service. See [LICENSE](LICENSE).

GitHub’s terms permit viewing and forking public repositories on GitHub. [GitHub Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#5-license-grant-to-other-users)

The glass effect draws on Shu Ding’s displacement-map work. [Liquid Glass](https://github.com/shuding/liquid-glass)
