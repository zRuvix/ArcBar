# Changelog

## [0.3.0] - 2026-12-16

### Added

- **Live glass**: the dock's glass bends whatever is really behind it, including windows you drag under it. It's on by default. While it's on, the dock is left out of screenshots, recordings, and screen sharing; turn it off in **Settings → Appearance** to have the dock show up in them.
- **Cleaner** widget: see how much space temp files, package caches (Node.js, Python, Rust, and Go), and old project build folders take up, then tick what to delete. Choose your project folders from the gear on its tile in **Settings → Widgets**. Deleted files don't go to the Recycle Bin.
- Wi-Fi networks in **Quick settings**: select **Wi-Fi** to see the networks in range, join one with its password, or disconnect. Windows only lists networks while Location is on; the panel tells you when it's off and links to the setting.
- **Night light**, **Dark mode**, and **Stay awake** switches in **Quick settings**, plus **Screenshot** and **Lock** shortcuts.

### Changed

- The dock's glass is clearer and curves like a lens, so what's behind it stays crisp instead of blurring into a tint.
- At startup, the dock opens from the middle as real liquid glass. The Start button appears first and glides into place, and the app icons and widgets drop in without fading.
- Arcbar does less work while the dock sits idle, and the battery, weather, and hover animations are lighter.

## [0.2.0] - 2026-12-08

### Added

- Make your own bar theme in **Settings → Appearance**: choose **Custom**, then pick a preset or a solid color or gradient, and set its direction and strength.
- **Weather**, **GitHub activity**, **Recent apps**, and **Battery (clear)** widgets. Set the weather city and GitHub username from the gear on their tiles in **Settings → Widgets**.
- App icons show one dot for one open window, two dots for two or more, and a short line under the app you're using.
- The Spotify panel adds a seek bar, shuffle, repeat, and Spotify's own volume.
- Resize the Settings window by dragging any edge or corner.
- Turn on **Show Arcbar on Discord** in **Settings → Dock** to show that you're using Arcbar on your Discord profile. It's off by default.
- See which version of Arcbar you're running at the bottom of the Settings sidebar, with a link to what's new.

### Changed

- Switches, sliders, buttons, and fields use liquid glass with squircle corners. Outlines, edge lines, and glows are gone.
- Every panel, menu, toast, and tooltip, plus Settings, takes on the dock's theme and glass.
- **Settings → Appearance**, **Dock**, and **Widgets** are redesigned around live previews of the bar.
- Panels open instantly, as one piece, and the Quick and Today panels no longer stutter.
- Notifications slide out of the dock with a squash-and-stretch animation and play it in reverse when they leave.
- The Spotify panel is a compact card with the song's cover, title, and controls.
- **Wallpaper behind widgets** now applies to widgets on the dock only. Widget panels always show the wallpaper, like the dock.

### Removed

- Window previews when you hover over an app on the dock.

## [0.1.2] - 2026-12-07

### Added

- Search widgets, browse categories, and preview tiles in **Settings → Widgets**. Select a tile to add it to the dock or remove it.
- Choose from digital, analog, flip, and four typeface clock styles in the widget catalog.

### Changed

- Spotify animates as the widget expands and when the track changes.
- Cleared notifications animate out of Today and the toast stack.
- Widget panels scale with the dock height, and Settings opens at a consistent size.

### Fixed

- Apps launched from Arcbar can come to the foreground and keep running after Arcbar closes.

## [0.1.1] - 2026-12-07

### Added

- Adjust the dock from 56 to 104 px with **Bar height** in **Settings → Dock**. App icons and widgets scale with it, and the bar resizes as you move the slider.
- Use **Wallpaper behind widgets** in **Settings → Appearance → Widgets** to choose between a view of your wallpaper and plain glass for widgets and their panels.

### Changed

- Widgets stay together at the end of the dock. The row rearranges as you drag, and pressing **Esc** restores the original order.
- At startup, the dock expands from a small center pill and fades in the app icons and widgets as it opens.

### Fixed

- Widget dragging follows the pointer along the dock, keeping the drop position aligned as other tiles move.
