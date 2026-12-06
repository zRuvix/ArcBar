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

export function quotaUsed(window: LimitWindow, now: number) {
  const reset = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
  if (window.resetSinceSnapshot || reset <= now || !Number.isFinite(window.usedPercent)) return null;
  return Math.round(Math.max(0, Math.min(100, window.usedPercent)));
}

const CLAUDE_WINDOW_LABELS = new Map([
  ["Session (5h)", "5-hour limit"],
  ["Weekly", "Weekly · all models"],
]);
const CLAUDE_WINDOW_ORDER = [...CLAUDE_WINDOW_LABELS.keys()];

export function quotaLabel(provider: ProviderId, label: string) {
  return provider === "claude" ? CLAUDE_WINDOW_LABELS.get(label) ?? label : label;
}

export function orderQuotaWindows(provider: ProviderId, windows: LimitWindow[]) {
  if (provider !== "claude") return windows;
  const rank = (window: LimitWindow) => {
    const index = CLAUDE_WINDOW_ORDER.indexOf(window.label);
    return index === -1 ? CLAUDE_WINDOW_ORDER.length : index;
  };
  return [...windows].sort((a, b) => rank(a) - rank(b));
}
