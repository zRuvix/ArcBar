/**
 * The panels' icons: reicon-react, Filled weight. (The Settings window keeps
 * its own duotone icons, lib/Duo.tsx.)
 *
 * Every icon draws in the surrounding text colour, so the stylesheets decide
 * it: the accent from Settings on panels, white on accent-filled backgrounds.
 * Each is imported on its own (`reicon-react/icons/…`), so a page only loads
 * the icons it uses, not the whole set.
 */
import type { IconComponent, IconProps } from "reicon-react/createIcon";

import Accessibility from "reicon-react/icons/Accessibility";
import AddSquare from "reicon-react/icons/AddSquare";
import Airplane from "reicon-react/icons/Airplane";
import ArrowDown from "reicon-react/icons/ArrowDown";
import ArrowLeft from "reicon-react/icons/ArrowLeft";
import ArrowUp from "reicon-react/icons/ArrowUp";
import ArrowUpRight from "reicon-react/icons/ArrowUpRight";
import Bluetooth from "reicon-react/icons/Bluetooth";
import ChartSquare from "reicon-react/icons/ChartSquare";
import ChevronLeft from "reicon-react/icons/ChevronLeft";
import ChevronRight from "reicon-react/icons/ChevronRight";
import Coffee from "reicon-react/icons/Coffee";
import CloseSquare from "reicon-react/icons/CloseSquare";
import ForbiddenCircle from "reicon-react/icons/ForbiddenCircle";
import Headphones from "reicon-react/icons/Headphones";
import Keyboard from "reicon-react/icons/Keyboard";
import Laptop from "reicon-react/icons/Laptop";
import Lock from "reicon-react/icons/Lock";
import Mobile from "reicon-react/icons/Mobile";
import Monitor from "reicon-react/icons/Monitor";
import MusicNote from "reicon-react/icons/MusicNote";
import Next from "reicon-react/icons/Next";
import Pause from "reicon-react/icons/Pause";
import Play from "reicon-react/icons/Play";
import Previous from "reicon-react/icons/Previous";
import Repeat from "reicon-react/icons/Repeat";
import RepeatOne from "reicon-react/icons/RepeatOne";
import Shuffle from "reicon-react/icons/Shuffle";
import Moon from "reicon-react/icons/Moon";
import Palette from "reicon-react/icons/Palette";
import Pin from "reicon-react/icons/Pin";
import PinOff from "reicon-react/icons/PinOff";
import Power from "reicon-react/icons/Power";
import Scissors from "reicon-react/icons/Scissors";
import Screencast from "reicon-react/icons/Screencast";
import Setting2 from "reicon-react/icons/Setting2";
import Sound from "reicon-react/icons/Sound";
import Sun from "reicon-react/icons/Sun";
import VolumeHigh from "reicon-react/icons/VolumeHigh";
import VolumeLow from "reicon-react/icons/VolumeLow";
import VolumeMute from "reicon-react/icons/VolumeMute";
import Wifi from "reicon-react/icons/Wifi";
import WifiOff from "reicon-react/icons/WifiOff";
import X from "reicon-react/icons/X";

export type { IconProps };
export type Icon = (props: IconProps) => React.JSX.Element;

/** The Filled weight of a reicon, 18px unless told otherwise. */
const filled =
  (C: IconComponent): Icon =>
  ({ size = 18, ...p }) => <C weight="Filled" size={size} {...p} />;

export const I = {
  // menus and small controls
  Settings: filled(Setting2),
  TaskManager: filled(ChartSquare),
  Power: filled(Power),
  Pin: filled(Pin),
  PinOff: filled(PinOff),
  NewWindow: filled(AddSquare),
  CloseWindow: filled(CloseSquare),
  EndTask: filled(ForbiddenCircle),
  Close: filled(X),
  Back: filled(ArrowLeft),
  Open: filled(ArrowUpRight),
  ChevronLeft: filled(ChevronLeft),
  ChevronRight: filled(ChevronRight),

  // panels
  Wifi: filled(Wifi),
  WifiOff: filled(WifiOff),
  Bluetooth: filled(Bluetooth),
  Plane: filled(Airplane),
  Moon: filled(Moon),
  DarkMode: filled(Palette),
  Coffee: filled(Coffee),
  Snip: filled(Scissors),
  Lock: filled(Lock),
  Accessibility: filled(Accessibility),
  Cast: filled(Screencast),
  Gear: filled(Setting2),
  Speaker: filled(Sound),
  Volume: filled(VolumeHigh),
  VolumeLow: filled(VolumeLow),
  VolumeMute: filled(VolumeMute),
  Sun: filled(Sun),
  Headphones: filled(Headphones),
  Keyboard: filled(Keyboard),
  Laptop: filled(Laptop),
  Phone: filled(Mobile),
  Monitor: filled(Monitor),

  // media
  Play: filled(Play),
  Pause: filled(Pause),
  Next: filled(Next),
  Prev: filled(Previous),
  Note: filled(MusicNote),
  Shuffle: filled(Shuffle),
  Repeat: filled(Repeat),
  RepeatOne: filled(RepeatOne),
  Download: filled(ArrowDown),
  Upload: filled(ArrowUp),
};
