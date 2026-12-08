function svg(bg: string, body: string) {
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${bg}"/>${body}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(markup)}`;
}

export const icons = {
  explorer: svg("#f5c451", `<path d="M14 24h14l4 5h18v19a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3V24z" fill="#ffe7a3"/><path d="M14 22h12l3 4H14v-4z" fill="#fff4d2"/>`),
  edge: svg("#0f766e", `<circle cx="32" cy="32" r="16" fill="none" stroke="#d1fae5" stroke-width="4"/><path d="M32 16a16 16 0 0 1 12 26H28a8 8 0 0 1 0-16h16" fill="none" stroke="#99f6e4" stroke-width="4" stroke-linecap="round"/>`),
  code: svg("#1d4ed8", `<path d="M24 22 14 32l10 10M40 22l10 10-10 10M36 18 28 46" fill="none" stroke="#dbeafe" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`),
  discord: svg("#4f46e5", `<path d="M22 24c4-2 16-2 20 0l2 14c-4 3-8 4-12 4l-1-3h-2l-1 3c-4 0-8-1-12-4l2-14z" fill="#c7d2fe"/><circle cx="26" cy="33" r="2.2" fill="#312e81"/><circle cx="38" cy="33" r="2.2" fill="#312e81"/>`),
  spotify: svg("#16a34a", `<circle cx="32" cy="32" r="16" fill="#052e16"/><path d="M20 28c8-3 16-2 22 2M22 34c6-2 12-1.4 17 1.6M24 40c5-1.6 9-1 13 1" fill="none" stroke="#4ade80" stroke-width="2.4" stroke-linecap="round"/>`),
  terminal: svg("#111827", `<rect x="14" y="16" width="36" height="32" rx="4" fill="#0b1220" stroke="#9ca3af" stroke-width="2"/><path d="M20 28l6 4-6 4M30 38h12" fill="none" stroke="#86efac" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`),
  figma: svg("#111827", `<circle cx="26" cy="22" r="6" fill="#f87171"/><circle cx="38" cy="22" r="6" fill="#fb923c"/><circle cx="26" cy="34" r="6" fill="#a78bfa"/><circle cx="38" cy="34" r="6" fill="#34d399"/><circle cx="26" cy="46" r="6" fill="#60a5fa"/>`),
  settings: svg("#0f172a", `<circle cx="32" cy="32" r="8" fill="none" stroke="#e2e8f0" stroke-width="3"/><path d="M32 14v6M32 44v6M14 32h6M44 32h6M19 19l4 4M41 41l4 4M45 19l-4 4M23 41l-4 4" stroke="#e2e8f0" stroke-width="3" stroke-linecap="round"/>`),
  cloud: svg("#0284c7", `<path d="M24 42h18a8 8 0 0 0 1-16 12 12 0 0 0-23-3 8 8 0 0 0 4 19z" fill="#e0f2fe"/>`),
  buds: svg("#be185d", `<path d="M22 26v8a6 6 0 0 0 6 6h2M42 26v8a6 6 0 0 1-6 6h-2" fill="none" stroke="#fce7f3" stroke-width="3" stroke-linecap="round"/><rect x="18" y="20" width="8" height="12" rx="3" fill="#fbcfe8"/><rect x="38" y="20" width="8" height="12" rx="3" fill="#fbcfe8"/>`),
  mouse: svg("#44403c", `<rect x="26" y="16" width="12" height="28" rx="6" fill="#e7e5e4"/><path d="M32 16v10" stroke="#44403c" stroke-width="2"/>`),
  phone: svg("#0f766e", `<rect x="22" y="14" width="20" height="36" rx="4" fill="#ccfbf1"/><circle cx="32" cy="44" r="2" fill="#115e59"/>`),
} as const;
