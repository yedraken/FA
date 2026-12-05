"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ApiKeyModal } from "@/components/settings/ApiKeyModal";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { PROVIDER_LABELS } from "@/lib/ai/providers";
import { getAll } from "@/lib/db/qbankDb";
import { setExam, useExam } from "@/lib/exam";
import { EXAM_LABELS, type Exam } from "@/lib/types";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/create", label: "Create" },
  { href: "/import", label: "Import" },
  { href: "/pdf", label: "PDFs" },
  { href: "/library", label: "Library" },
  { href: "/notes", label: "Notes" },
  { href: "/review", label: "Review" },
  { href: "/stats", label: "Stats" },
];

export const OPEN_SETTINGS_EVENT = "fa-qbank:open-settings";
export const DECK_CHANGED_EVENT = "fa-qbank:deck-changed";

export function openSettings() {
  window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const settings = useAiSettings();
  const exam = useExam();
  const [open, setOpen] = useState(false);
  const [due, setDue] = useState(0);

  useEffect(() => {
    const h = () => setOpen(true);
    window.addEventListener(OPEN_SETTINGS_EVENT, h);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, h);
  }, []);

  useEffect(() => {
    let alive = true;
    const refresh = () =>
      getAll("cards")
        .then((cs) => alive && setDue(cs.filter((c) => !c.suspended && c.due <= Date.now()).length))
        .catch(() => undefined);
    refresh();
    window.addEventListener(DECK_CHANGED_EVENT, refresh);
    const t = window.setInterval(refresh, 60_000);
    return () => {
      alive = false;
      window.removeEventListener(DECK_CHANGED_EVENT, refresh);
      window.clearInterval(t);
    };
  }, [pathname]);

  if (pathname === "/exam" || pathname.startsWith("/exam/")) {
    return (
      <>
        {children}
        <ApiKeyModal open={open} onClose={() => setOpen(false)} />
      </>
    );
  }

  const keyed = hasKey(settings);
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-app-border bg-app-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-3 sm:gap-6 sm:px-4">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-app-accent text-xs font-bold text-white">{exam === "step2ck" ? "CK" : "S1"}</span>
            <span className="hidden lg:inline">USMLE QBank Studio</span>
          </Link>
          <div className="flex shrink-0 rounded-lg bg-app-bg p-0.5 text-xs font-semibold" role="radiogroup" aria-label="Exam">
            {(["step1", "step2ck"] as Exam[]).map((e) => (
              <button
                key={e}
                role="radio"
                aria-checked={exam === e}
                onClick={() => setExam(e)}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 ${exam === e ? "bg-app-surface text-app-accent shadow-sm" : "text-app-muted hover:text-app-text"}`}
              >
                {EXAM_LABELS[e]}
              </button>
            ))}
          </div>
          <nav className="flex flex-1 items-center gap-1 overflow-x-auto text-sm">
            {NAV.map((n) => {
              const active = n.href === "/" ? pathname === "/" : pathname.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1.5 ${active ? "bg-app-accent-soft font-semibold text-app-accent" : "text-app-muted hover:bg-app-bg hover:text-app-text"}`}
                >
                  {n.label}
                  {n.href === "/review" && due > 0 && (
                    <span className="ml-1.5 rounded-full bg-app-bad px-1.5 py-0.5 text-[10px] font-bold text-white">{due}</span>
                  )}
                </Link>
              );
            })}
          </nav>
          <button
            onClick={() => setOpen(true)}
            className={`flex items-center gap-2 whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm ${keyed ? "border-app-border text-app-muted hover:bg-app-bg" : "border-app-amber/40 bg-app-amber-soft text-app-amber"}`}
          >
            <span className={`h-2 w-2 rounded-full ${keyed ? "bg-app-good" : "bg-app-amber"}`} />
            <span className="hidden max-w-44 truncate xl:max-w-60 md:inline">{keyed ? `${PROVIDER_LABELS[settings.provider]} · ${settings.models[settings.provider]}` : "Add API key"}</span>
            <span className="md:hidden">{keyed ? "AI" : "Key"}</span>
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-3 py-4 sm:px-4 sm:py-6">{children}</main>
      <ApiKeyModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
