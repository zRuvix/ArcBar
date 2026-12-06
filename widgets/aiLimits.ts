import claude from "./assets/limits/claude.svg";
import codex from "./assets/limits/codex.png";
import grok from "./assets/limits/grok.svg";
import antigravity from "./assets/limits/antigravity.svg";

export const LIMIT_PROVIDERS = {
  claude: { label: "Claude Code", logo: claude, color: "#efae8b" },
  codex: { label: "Codex", logo: codex, color: "#a6a4ff" },
  grok: { label: "Grok", logo: grok, color: "#e9edf5" },
  antigravity: { label: "Antigravity", logo: antigravity, color: "#a1c1ff" },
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

export function remaining(window: LimitWindow, now = Date.now()) {
  const reset = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
  if (window.resetSinceSnapshot || reset <= now || !Number.isFinite(window.usedPercent)) return null;
  return Math.round(Math.max(0, Math.min(100, 100 - window.usedPercent)));
}
