// The ward components appear both inside the exam view (ex-* colours) and on app pages (app-* colours).

export type WardTheme = "app" | "exam";

export function wardTheme(t: WardTheme = "app") {
  return t === "exam"
    ? {
        border: "border-ex-border",
        panel: "bg-ex-panel",
        bg: "bg-ex-bg",
        muted: "text-ex-muted",
        text: "text-ex-text",
        accentBtn: "rounded-md bg-ex-nav-active px-3 py-1.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60",
        btn: "rounded-md border border-ex-border bg-ex-bg px-3 py-1.5 text-sm font-medium text-ex-text hover:brightness-95 disabled:opacity-60",
        chip: "rounded-full border border-ex-border bg-ex-bg px-2 py-0.5 text-xs",
        input: "w-full rounded border border-ex-border bg-ex-bg px-2 py-1.5 text-sm text-ex-text",
      }
    : {
        border: "border-app-border",
        panel: "bg-app-bg/60",
        bg: "bg-app-surface",
        muted: "text-app-muted",
        text: "text-app-text",
        accentBtn:
          "inline-flex items-center justify-center gap-2 rounded-lg bg-app-accent px-3 py-1.5 text-sm font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50",
        btn: "inline-flex items-center justify-center gap-2 rounded-lg border border-app-border bg-app-surface px-3 py-1.5 text-sm font-medium text-app-text hover:bg-app-bg disabled:opacity-50",
        chip: "rounded-full border border-app-border bg-app-surface px-2 py-0.5 text-xs",
        input: "w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text focus:border-app-accent focus:outline-none",
      };
}
