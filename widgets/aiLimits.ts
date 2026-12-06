import claude from "./assets/limits/claude.svg";
import codex from "./assets/limits/codex.png";
import grok from "./assets/limits/grok.svg";
import antigravity from "./assets/limits/antigravity.svg";

export const LIMIT_PROVIDERS = {
  claude: { label: "Claude Code", logo: claude, color: "#efae8b", sample: 64 },
  codex: { label: "Codex", logo: codex, color: "#a6a4ff", sample: 42 },
  grok: { label: "Grok", logo: grok, color: "#e9edf5", sample: 81 },
  antigravity: { label: "Antigravity", logo: antigravity, color: "#a1c1ff", sample: 76 },
} as const;

export type ProviderId = keyof typeof LIMIT_PROVIDERS;

export function isLimitProvider(value: unknown): value is ProviderId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(LIMIT_PROVIDERS, value);
}

export type LimitWindow = {
  label: string;
  usedPercent: number;
  resetsAt: string | null;
  resetSinceSnapshot: boolean;
};

export type ProviderLimits = {
  provider: ProviderId;
  plan: string | null;
  checkedAt: string | null;
  windows: LimitWindow[];
  notes: string[];
  error: string | null;
};

export function remaining(window: LimitWindow) {
  const reset = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
  if (window.resetSinceSnapshot || reset <= Date.now() || !Number.isFinite(window.usedPercent)) return null;
  return Math.round(Math.max(0, Math.min(100, 100 - window.usedPercent)));
}

export function tightestRemaining(windows: LimitWindow[]) {
  const limits = windows.map(remaining).filter((value) => value !== null);
  return limits.length ? Math.min(...limits) : null;
}
