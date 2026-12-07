<p align="center">
  <img src="tauri-src/public/arcbar-logo.png" alt="" width="80" height="80">
</p>

<h1 align="center">Arcbar</h1>

<p align="center">
  A customizable Windows dock with glass themes, live window previews, and widgets.
</p>

<p align="center">
  <a href="#widgets">Widgets</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="#verify-the-source">Verify the source</a> ·
  <a href="#license">License</a>
</p>

![Arcbar docked along the bottom of a Windows desktop, showing pinned apps, Spotify controls, network speed, Claude Code limits, battery, and the clock](docs/images/arcbar-desktop.png)

## Features

- **Dock and apps.** Place the bar at the top or bottom of the screen. Pin and reorder apps, hover for live previews, and choose whether to show the Windows taskbar alongside it.
- **Appearance.** Pick a glass theme, set the dock height, accent color, and icon spacing, and use your own Start icon.
- **Quick access.** Open sound, display, and connectivity controls from Quick settings. See your calendar and recent notifications in Today. Panels load on demand.

Open **Settings** by right-clicking the dock.

## Widgets

Use **Settings → Widgets** to add Spotify, system stats, network speed, a focus timer, or AI quota tiles. Widgets sit together at the end of the dock and rearrange as you drag them.

- **Spotify.** Use the playback buttons on the dock or click the cover or track name to open expanded controls.
- **AI quotas.** Add Claude Code, Codex, Grok, and Antigravity independently. Each tile shows up to three usage windows with the percentage used and time until reset. Click a tile to see the full breakdown. Claude Code, Codex, and Antigravity use Genkai. Antigravity also requires a signed-in `agy` CLI. For Grok, run `/usage` in Grok Build and select **Refresh** in its Arcbar panel. [Genkai CLI](https://github.com/zRuvix/genkai)
- **Community widgets.** Use **Install widget…** to import a JSON file, then select **Add** to place it on the dock. The manifest reference and examples show how Arcbar reads widget definitions. [Widget format](widgets/README.md) · [UTC clock](widgets/examples/utc-clock.json) · [CPU meter](widgets/examples/cpu-meter.json)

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
