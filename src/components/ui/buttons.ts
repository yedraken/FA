export const btn = {
  primary:
    "inline-flex items-center justify-center gap-2 rounded-lg bg-app-accent px-4 py-2 text-sm font-semibold text-white shadow-sm hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50",
  secondary:
    "inline-flex items-center justify-center gap-2 rounded-lg border border-app-border bg-app-surface px-4 py-2 text-sm font-medium text-app-text hover:bg-app-bg disabled:cursor-not-allowed disabled:opacity-50",
  ghost:
    "inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-app-muted hover:bg-app-bg hover:text-app-text disabled:opacity-50",
  danger:
    "inline-flex items-center justify-center gap-2 rounded-lg border border-app-bad/30 bg-app-bad-soft px-3 py-1.5 text-sm font-medium text-app-bad hover:brightness-95",
};

export const card = "rounded-xl border border-app-border bg-app-surface shadow-sm";
export const inputBase =
  "rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text placeholder:text-app-muted/70 focus:border-app-accent focus:outline-none focus:ring-2 focus:ring-app-accent/20";
export const input = `w-full ${inputBase}`;
