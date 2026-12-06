import type { Cpu } from "reicon-react";

type ReIcon = typeof Cpu;

/**
 * Duotone Reicon: the Filled shape as a soft base tone, the Outline drawn on
 * top at full strength. Both inherit `currentColor`.
 */
export function Duo({ icon: Icon, size = 20, className }: { icon: ReIcon; size?: number; className?: string }) {
  return (
    <span className={`duo${className ? " " + className : ""}`} style={{ width: size, height: size }} aria-hidden>
      <Icon weight="Filled" size={size} className="duo-base" />
      <Icon weight="Outline" size={size} className="duo-line" />
    </span>
  );
}
