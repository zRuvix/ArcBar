<p align="center">
  <img src="tauri-src/public/arcbar-logo.png" alt="" width="80" height="80">
</p>

<h1 align="center">Arcbar</h1>

<p align="center">
  A customizable Windows dock with glass themes, live window previews, and widgets.
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="#widgets">Widgets</a> ·
  <a href="#contributing">Contributing</a>
</p>

![Arcbar docked along the bottom of a Windows desktop, showing pinned apps, Spotify controls, network speed, Claude Code limits, battery, and the clock](docs/images/arcbar-desktop.png)

## Make it yours

- **Dock and apps.** Place the bar at the top or bottom of the screen. Pin and reorder apps, hover for live previews, and choose whether to show the Windows taskbar alongside it.
- **Appearance.** Pick a glass theme, set the accent color and icon spacing, and use your own Start icon.
- **Quick access.** Open sound, display, and connectivity controls from Quick settings. See your calendar and recent notifications in Today. Panels load on demand.

Open **Settings** by right-clicking the dock.

## Get started

On Windows, set up Rust with the MSVC toolchain, the Microsoft C++ build tools, and WebView2. Use Node.js 22.12 or newer. [Tauri setup](https://v2.tauri.app/start/prerequisites/) · [Vite requirements](https://vite.dev/guide/)

```powershell
git clone https://github.com/zRuvix/ArcBar.git
cd ArcBar
npm ci
npm run tauri dev
```

| Command | Result |
| --- | --- |
| `npm run build` | Builds the React frontend into `dist/`. |
| `npm run tauri build` | Packages the Windows installer under `rust-src/target/release/bundle/nsis/`. |

The Tauri dev and build commands also compile the taskbar recovery helper.

## Widgets

Use **Settings → Widgets** to add Spotify, system stats, network speed, a focus timer, or AI quota tiles. Drag widgets on the dock to reorder them or move them between zones.

- **Spotify.** Use the playback buttons on the dock or click the cover or track name to open expanded controls.
- **AI quotas.** Add Claude Code, Codex, Grok, and Antigravity independently. Each tile shows up to three usage windows with the percentage used and time until reset. Click a tile to see the full breakdown. Claude Code, Codex, and Antigravity use Genkai. Antigravity also requires a signed-in `agy` CLI. For Grok, run `/usage` in Grok Build and select **Refresh** in its Arcbar panel. [Genkai CLI](https://github.com/zRuvix/genkai)
- **Community widgets.** Use **Install widget…** to import a JSON file, then select **Add** to place it on the dock. Create and share your own from the included examples. [Widget authoring](widgets/README.md) · [UTC clock](widgets/examples/utc-clock.json) · [CPU meter](widgets/examples/cpu-meter.json)

## Contributing

Issues and pull requests are welcome, including bug fixes, dock and panel improvements, and new widget examples. Describe what changed and how you verified it. Include a screenshot for visual changes. [Issues](https://github.com/zRuvix/ArcBar/issues) · [Pull requests](https://github.com/zRuvix/ArcBar/pulls)

| Work on | Folder |
| --- | --- |
| The dock, panels, and shared React components | [`tauri-src/`](tauri-src/) |
| Tauri, Windows integrations, and backend widget services | [`rust-src/`](rust-src/) |
| Built-in widgets, community widget support, and examples | [`widgets/`](widgets/) |

Run the frontend build and Rust unit tests on Windows before submitting a code change.

```powershell
npm run build
node scripts/sidecar.mjs debug
cargo test --locked --manifest-path rust-src/Cargo.toml --lib
```

## License

Arcbar’s project license is pending. Third-party code and artwork are subject to their own terms.

The glass effect draws on Shu Ding’s displacement-map work. [Liquid Glass](https://github.com/shuding/liquid-glass)
