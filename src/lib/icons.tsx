/**
 * The panels' icons: Kubai Icons (MIT, https://github.com/kubai087/kubai-icons).
 * The Settings window keeps its own duotone Reicon icons (lib/Duo.tsx).
 *
 * - Line style, two-tone variant — small glyphs in menus and controls.
 * - Two-tone solid style — the bigger icons (orbs, sliders, chips, devices).
 *
 * Every icon draws in the surrounding text colour, so the stylesheets decide
 * it: the accent from Settings on panels, white on accent-filled backgrounds
 * (a hovered menu row, a lit orb). Each plays its hover motion when its
 * button is hovered. Icons are imported one module each, so a page only
 * loads the icons it uses.
 */
import type { KubaiIconComponent, KubaiIconProps } from "kubai-icons-react";

// line, two-tone variant
import LineArrowLeft from "kubai-icons-react/line/icons/arrow-left";
import LineArrowUpRight from "kubai-icons-react/line/icons/arrow-up-right";
import LineChevronLeft from "kubai-icons-react/line/icons/chevron-left";
import LineChevronRight from "kubai-icons-react/line/icons/chevron-right";
import LinePin from "kubai-icons-react/line/icons/pin";
import LinePinOff from "kubai-icons-react/line/icons/pin-off";
import LinePlusSquare from "kubai-icons-react/line/icons/plus-square";
import LinePower from "kubai-icons-react/line/icons/power";
import LineSettings from "kubai-icons-react/line/icons/settings";
import LineSquareX from "kubai-icons-react/line/icons/square-x";
import LineX from "kubai-icons-react/line/icons/x";

// two-tone solid
import DuoAccessibility from "kubai-icons-react/duotone/icons/accessibility";
import DuoBluetooth from "kubai-icons-react/duotone/icons/bluetooth";
import DuoCast from "kubai-icons-react/duotone/icons/cast";
import DuoHeadphones from "kubai-icons-react/duotone/icons/headphones";
import DuoKeyboard from "kubai-icons-react/duotone/icons/keyboard";
import DuoLaptop from "kubai-icons-react/duotone/icons/laptop";
import DuoMonitor from "kubai-icons-react/duotone/icons/monitor";
import DuoMoon from "kubai-icons-react/duotone/icons/moon";
import DuoPlane from "kubai-icons-react/duotone/icons/plane";
import DuoSettings from "kubai-icons-react/duotone/icons/settings";
import DuoSmartphone from "kubai-icons-react/duotone/icons/smartphone";
import DuoSpeaker from "kubai-icons-react/duotone/icons/speaker";
import DuoSun from "kubai-icons-react/duotone/icons/sun";
import DuoVolume from "kubai-icons-react/duotone/icons/volume";
import DuoVolumeLow from "kubai-icons-react/duotone/icons/volume-1";
import DuoVolumeMute from "kubai-icons-react/duotone/icons/volume-x";
import DuoWifi from "kubai-icons-react/duotone/icons/wifi";
import DuoWifiOff from "kubai-icons-react/duotone/icons/wifi-off";

export type IconProps = Omit<KubaiIconProps, "color" | "variant">;
export type Icon = (props: IconProps) => React.JSX.Element;

/** Line icon in its two-tone variant, hover motion driven by the parent. */
const line =
  (C: KubaiIconComponent): Icon =>
  ({ size = 18, ...p }) => <C size={size} variant="line-duo" trigger="parent" {...p} />;

/** Two-tone solid icon, hover motion driven by the parent. */
const solid =
  (C: KubaiIconComponent): Icon =>
  ({ size = 20, ...p }) => <C size={size} trigger="parent" {...p} />;

export const I = {
  // menus and small controls
  Settings: line(LineSettings),
  Power: line(LinePower),
  Pin: line(LinePin),
  PinOff: line(LinePinOff),
  NewWindow: line(LinePlusSquare),
  CloseWindow: line(LineSquareX),
  Close: line(LineX),
  Back: line(LineArrowLeft),
  Open: line(LineArrowUpRight),
  ChevronLeft: line(LineChevronLeft),
  ChevronRight: line(LineChevronRight),

  // panels
  Wifi: solid(DuoWifi),
  WifiOff: solid(DuoWifiOff),
  Bluetooth: solid(DuoBluetooth),
  Plane: solid(DuoPlane),
  Moon: solid(DuoMoon),
  Accessibility: solid(DuoAccessibility),
  Cast: solid(DuoCast),
  Gear: solid(DuoSettings),
  Speaker: solid(DuoSpeaker),
  Volume: solid(DuoVolume),
  VolumeLow: solid(DuoVolumeLow),
  VolumeMute: solid(DuoVolumeMute),
  Sun: solid(DuoSun),
  Headphones: solid(DuoHeadphones),
  Keyboard: solid(DuoKeyboard),
  Laptop: solid(DuoLaptop),
  Phone: solid(DuoSmartphone),
  Monitor: solid(DuoMonitor),
};
