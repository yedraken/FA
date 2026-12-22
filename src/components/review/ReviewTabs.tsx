"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/review/", label: "Due cards" },
  { href: "/quick/", label: "Timed session" },
  { href: "/recall/", label: "Quick Recall" },
];

/** The three ways to review share one place in the menu; this switches between them. */
export function ReviewTabs() {
  const path = (usePathname() ?? "").replace(/\/$/, "");
  return (
    <nav aria-label="Ways to review" className="grid max-w-xl grid-cols-3 rounded-xl border border-app-border bg-app-bg p-1 text-sm font-semibold">
      {TABS.map((t) => {
        const active = path === t.href.replace(/\/$/, "");
        return (
          <Link
            key={t.href}
            href={t.href}
            prefetch={false}
            aria-current={active ? "page" : undefined}
            className={`grid min-h-11 place-items-center rounded-lg px-2 text-center ${active ? "bg-app-surface text-app-accent shadow-xs" : "text-app-muted hover:text-app-text"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
