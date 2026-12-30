"use client";

import Link from "next/link";
import { Capacitor, registerPlugin, type Plugin } from "@capacitor/core";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { ApiKeyModal } from "@/components/settings/ApiKeyModal";
import { FileSyncWatcher } from "@/components/sync/FileSyncWatcher";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { PROVIDER_LABELS } from "@/lib/ai/providers";
import { getAll } from "@/lib/db/qbankDb";
import { setExam, useExam } from "@/lib/exam";
import { dismissBackgroundJob, useBackgroundJobs } from "@/lib/jobs/jobStore";
import { protectStorage } from "@/lib/storageSafety";
import { EXAM_LABELS, type Exam } from "@/lib/types";

type NavSectionId = "Home" | "Learn" | "Practise" | "Review" | "Progress";
type NavIconId =
  | "home"
  | "learn"
  | "practise"
  | "review"
  | "progress"
  | "create"
  | "import"
  | "media"
  | "pdf"
  | "sync"
  | "blocks"
  | "library"
  | "notes"
  | "ward"
  | "recall"
  | "quick";

interface NavItem {
  href: string;
  label: string;
  shortLabel?: string;
  icon: NavIconId;
  section: NavSectionId;
}

const SECTION_META: { id: NavSectionId; primaryHref: string; icon: NavIconId; subtitle: string }[] = [
  { id: "Home", primaryHref: "/", icon: "home", subtitle: "Daily plan, progress, resume" },
  { id: "Learn", primaryHref: "/pdf/", icon: "learn", subtitle: "First Aid, PDFs, diagrams, notes" },
  { id: "Practise", primaryHref: "/blocks/", icon: "practise", subtitle: "Create, imports, blocks, library, ward" },
  { id: "Review", primaryHref: "/review/", icon: "review", subtitle: "FSRS, mistakes, quick recall" },
  { id: "Progress", primaryHref: "/stats/", icon: "progress", subtitle: "Analytics, mastery map, timetable" },
];

const NAV_ITEMS: NavItem[] = [
  // Home
  { href: "/", label: "Today's Dashboard", shortLabel: "Home", icon: "home", section: "Home" },
  // Learn
  { href: "/pdf/", label: "First Aid & PDFs", shortLabel: "PDFs", icon: "pdf", section: "Learn" },
  { href: "/media/", label: "Diagrams & Media", shortLabel: "Media", icon: "media", section: "Learn" },
  { href: "/notes/", label: "Notes", shortLabel: "Notes", icon: "notes", section: "Learn" },
  // Practise
  { href: "/blocks/", label: "Blocks & Mock", shortLabel: "Blocks", icon: "blocks", section: "Practise" },
  { href: "/create/", label: "Create Questions", shortLabel: "Create", icon: "create", section: "Practise" },
  { href: "/import/", label: "Import Bank", shortLabel: "Import", icon: "import", section: "Practise" },
  { href: "/library/", label: "Library", shortLabel: "Library", icon: "library", section: "Practise" },
  { href: "/ward/", label: "Ward Simulation", shortLabel: "Ward", icon: "ward", section: "Practise" },
  // Review
  { href: "/review/", label: "FSRS & Mistakes", shortLabel: "FSRS", icon: "review", section: "Review" },
  { href: "/recall/", label: "Quick Recall", shortLabel: "Recall", icon: "recall", section: "Review" },
  { href: "/quick/", label: "Timed Retest", shortLabel: "Timed", icon: "quick", section: "Review" },
  // Progress
  { href: "/stats/", label: "Mastery & Analytics", shortLabel: "Progress", icon: "progress", section: "Progress" },
];

const STUDIO_THEME_KEY = "fa-qbank:studio-theme";

export const OPEN_SETTINGS_EVENT = "fa-qbank:open-settings";
export const DECK_CHANGED_EVENT = "fa-qbank:deck-changed";

export function openSettings() {
  window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
}

function NavIcon({ id, className = "h-[18px] w-[18px]" }: { id: NavIconId; className?: string }) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className,
    "aria-hidden": true,
  };
  switch (id) {
    case "home":
      return (
        <svg {...common}>
          <path d="M3 10.5L12 3l9 7.5" />
          <path d="M5 9.5V20h14V9.5" />
        </svg>
      );
    case "learn":
    case "pdf":
      return (
        <svg {...common}>
          <path d="M4 19V5a2 2 0 012-2h5v16H6a2 2 0 00-2 2z" />
          <path d="M20 19V5a2 2 0 00-2-2h-5v16h5a2 2 0 012 2z" />
        </svg>
      );
    case "practise":
    case "blocks":
      return (
        <svg {...common}>
          <rect x="3" y="4" width="8" height="7" rx="1.5" />
          <rect x="13" y="4" width="8" height="7" rx="1.5" />
          <rect x="3" y="13" width="8" height="7" rx="1.5" />
          <path d="M15 16.5l2 2 4-4" />
        </svg>
      );
    case "create":
      return (
        <svg {...common}>
          <path d="M12 4v16M4 12h16" />
          <circle cx="12" cy="12" r="9" />
        </svg>
      );
    case "import":
      return (
        <svg {...common}>
          <path d="M12 3v12m0 0l-4-4m4 4l4-4" />
          <path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
        </svg>
      );
    case "media":
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M7 15l3.5-4 3 3 2-2.5L19 15" />
          <circle cx="8.5" cy="8.5" r="1.2" />
        </svg>
      );
    case "sync":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <circle cx="12" cy="12" r="8" />
          <path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2" />
        </svg>
      );
    case "library":
      return (
        <svg {...common}>
          <path d="M6 3h9l4 4v14H6z" />
          <path d="M15 3v4h4M9 12h6M9 16h4" />
        </svg>
      );
    case "review":
    case "recall":
      return (
        <svg {...common}>
          <rect x="4" y="5" width="14" height="14" rx="2" />
          <path d="M9 12l2 2 4-4" />
          <path d="M18 8h1a2 2 0 012 2v9a2 2 0 01-2 2H9a2 2 0 01-2-2v-1" />
        </svg>
      );
    case "quick":
      return (
        <svg {...common}>
          <circle cx="12" cy="13" r="8" />
          <path d="M12 9v4l2.5 2.5M9 2h6" />
        </svg>
      );
    case "notes":
      return (
        <svg {...common}>
          <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" />
          <path d="M14 3v5h5M9 13h6M9 17h6" />
        </svg>
      );
    case "progress":
      return (
        <svg {...common}>
          <path d="M4 20h16" />
          <path d="M7 16v-5M12 16V7M17 16v-8" />
        </svg>
      );
    case "ward":
      return (
        <svg {...common}>
          <path d="M3 20V9l9-5 9 5v11" />
          <path d="M12 9v6M9 12h6" />
          <path d="M9 20v-3h6v3" />
        </svg>
      );
  }
}

function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/" || pathname === "";
  const base = href.replace(/\/$/, "");
  return pathname === base || pathname.startsWith(`${base}/`);
}

function activeSectionOf(pathname: string): NavSectionId {
  if (pathname === "/" || pathname === "") return "Home";
  if (pathname.startsWith("/pdf") || pathname.startsWith("/media") || pathname.startsWith("/notes")) return "Learn";
  if (
    pathname.startsWith("/blocks") ||
    pathname.startsWith("/create") ||
    pathname.startsWith("/import") ||
    pathname.startsWith("/library") ||
    pathname.startsWith("/ward") ||
    pathname.startsWith("/report")
  )
    return "Practise";
  if (pathname.startsWith("/review") || pathname.startsWith("/recall") || pathname.startsWith("/quick")) return "Review";
  if (pathname.startsWith("/stats") || pathname.startsWith("/focus")) return "Progress";
  return "Home";
}

const launches = registerPlugin<Plugin>("RecallLaunch");

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;
    const listener = launches.addListener("openRecall", () => router.push("/recall/")).catch(() => undefined);
    return () => {
      void listener.then((handle) => handle?.remove());
    };
  }, [router]);
  const pathname = usePathname() ?? "/";
  const settings = useAiSettings();
  const exam = useExam();
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const [due, setDue] = useState(0);
  const bgJobs = useBackgroundJobs();

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STUDIO_THEME_KEY) === "dark";
      setDark(saved);
      document.documentElement.dataset.studioTheme = saved ? "dark" : "light";
    } catch {
      /* ignore */
    }
  }, []);

  const toggleDark = () => {
    const next = !dark;
    setDark(next);
    try {
      localStorage.setItem(STUDIO_THEME_KEY, next ? "dark" : "light");
    } catch {
      /* ignore */
    }
    document.documentElement.dataset.studioTheme = next ? "dark" : "light";
  };

  const onThemeToggle = useEffectEvent(() => toggleDark());
  useEffect(() => {
    const h = () => setOpen(true);
    const t = () => onThemeToggle();
    window.addEventListener("fa:theme-toggle", t);
    window.addEventListener(OPEN_SETTINGS_EVENT, h);
    return () => {
      window.removeEventListener("fa:theme-toggle", t);
      window.removeEventListener(OPEN_SETTINGS_EVENT, h);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const refresh = () =>
      getAll("cards")
        .then((cs) => {
          if (cs.length) void protectStorage();
          return cs;
        })
        .then((cs) => alive && setDue(cs.filter((c) => !!c.flashcardId && !c.suspended && c.due <= Date.now()).length))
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

  if (pathname === "/recall" || pathname.startsWith("/recall/") || pathname === "/exam" || pathname.startsWith("/exam/")) {
    return (
      <>
        {children}
        <ApiKeyModal open={open} onClose={() => setOpen(false)} />
        <FileSyncWatcher />
      </>
    );
  }

  const keyed = hasKey(settings);
  const currentSection = activeSectionOf(pathname);
  const sectionSubItems = NAV_ITEMS.filter((n) => n.section === currentSection);
  const settingsActive = isRouteActive(pathname, "/settings/") || isRouteActive(pathname, "/sync/");

  return (
    <div className="min-h-screen bg-app-bg text-app-text">
      {/* Desktop Left Sidebar — consolidated into 5 main sections + Settings */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-app-border bg-app-sidebar lg:flex">
        <div className="flex items-center gap-2.5 border-b border-app-border px-4 py-3.5">
          <Link href="/" prefetch={false} className="flex items-center gap-2.5 font-semibold tracking-tight">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-app-accent text-xs font-bold text-white shadow-xs">
              FA
            </span>
            <span className="leading-tight">
              <span className="block text-sm font-bold text-app-text">FA Study Studio</span>
              <span className="block text-[11px] font-medium text-app-muted">{EXAM_LABELS[exam]}</span>
            </span>
          </Link>
        </div>

        <div className="px-3 pt-3">
          <div className="grid grid-cols-3 rounded-lg border border-app-border bg-app-bg p-0.5 text-[11px] font-semibold" role="radiogroup" aria-label="Exam">
            {(["step1", "step2ck", "msra_cps"] as Exam[]).map((e) => (
              <button
                key={e}
                type="button"
                role="radio"
                aria-checked={exam === e}
                onClick={() => setExam(e)}
                className={`rounded-md py-1.5 transition ${
                  exam === e ? "bg-app-surface text-app-accent shadow-xs" : "text-app-muted hover:text-app-text"
                }`}
              >
                {e === "msra_cps" ? "MSRA" : EXAM_LABELS[e]}
              </button>
            ))}
          </div>
        </div>

        <nav className="thin-scroll flex-1 space-y-4 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
          {SECTION_META.map((sec) => {
            const items = NAV_ITEMS.filter((n) => n.section === sec.id);
            return (
              <div key={sec.id}>
                <div className="mb-1 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-app-muted">{sec.id}</div>
                <div className="space-y-0.5">
                  {items.map((n) => {
                    const active = isRouteActive(pathname, n.href);
                    return (
                      <Link
                        key={n.href}
                        href={n.href}
                        prefetch={false}
                        className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors ${
                          active
                            ? "bg-app-accent-soft font-semibold text-app-accent"
                            : "font-medium text-app-muted hover:bg-app-surface/70 hover:text-app-text"
                        }`}
                      >
                        <NavIcon id={n.icon} className="h-[17px] w-[17px] shrink-0" />
                        <span className="flex-1 truncate">{n.label}</span>
                        {n.href === "/review/" && due > 0 && (
                          <span className="rounded-full bg-app-bad px-1.5 py-0.5 text-[10px] font-bold text-white">{due}</span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-app-border p-3">
          {bgJobs.length > 0 && (
            <div className="space-y-1.5" aria-label="Background tasks">
              {bgJobs.slice(0, 3).map((job) => (
                <div
                  key={job.id}
                  className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                    job.status === "running"
                      ? "border-app-accent/40 bg-app-accent-soft/70 text-app-accent"
                      : job.status === "done"
                        ? "border-app-good/40 bg-app-good-soft text-app-good"
                        : "border-app-bad/40 bg-red-500/10 text-app-bad"
                  }`}
                >
                  <span
                    className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                      job.status === "running"
                        ? "animate-pulse bg-app-accent"
                        : job.status === "done"
                          ? "bg-app-good"
                          : "bg-app-bad"
                    }`}
                  />
                  <Link href={job.href} prefetch={false} className="min-w-0 flex-1 hover:underline">
                    <span className="block truncate font-semibold">{job.title}</span>
                    <span className="block truncate text-[11px] opacity-85">{job.detail}</span>
                  </Link>
                  {job.status !== "running" && (
                    <button
                      type="button"
                      onClick={() => dismissBackgroundJob(job.id)}
                      className="-my-1 inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded px-1 text-current opacity-70 hover:opacity-100"
                      aria-label={`Dismiss ${job.title}`}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          <Link
            href="/settings/"
            prefetch={false}
            className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
              settingsActive
                ? "bg-app-accent-soft font-semibold text-app-accent"
                : "text-app-muted hover:bg-app-surface hover:text-app-text"
            }`}
          >
            <NavIcon id="sync" className="h-4 w-4 shrink-0" />
            <span className="flex-1 truncate">Settings, Sync &amp; Backups</span>
          </Link>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
              keyed
                ? "border-app-border bg-app-surface text-app-text hover:border-app-accent/50"
                : "border-app-amber/50 bg-app-amber-soft text-app-amber"
            }`}
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${keyed ? "bg-app-good" : "bg-app-amber"}`} />
            <span className="min-w-0 flex-1 truncate font-medium">
              {keyed ? `${PROVIDER_LABELS[settings.provider]} · ${settings.models[settings.provider]}` : "Add AI API key"}
            </span>
          </button>
          <button
            type="button"
            onClick={toggleDark}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-app-muted hover:bg-app-surface hover:text-app-text"
          >
            <span>Appearance</span>
            <span>{dark ? "Dark" : "Light"}</span>
          </button>
        </div>
      </aside>

      {/* Mobile / Tablet Compact Top Bar */}
      <header className="pt-safe sticky top-0 z-30 border-b border-app-border bg-app-surface/95 backdrop-blur lg:hidden">
        <div className="mx-auto flex h-13 max-w-5xl items-center gap-2 px-3">
          <Link href="/" prefetch={false} className="flex shrink-0 items-center gap-2 font-semibold">
            <span className="grid h-7 px-2 place-items-center rounded-md bg-app-accent text-[11px] font-bold text-white">
              FA
            </span>
            <span className="hidden text-sm font-bold sm:inline">FA Study Studio</span>
          </Link>

          <div className="flex shrink-0 rounded-lg bg-app-bg p-0.5 text-[11px] font-semibold" role="radiogroup" aria-label="Exam">
            {(["step1", "step2ck", "msra_cps"] as Exam[]).map((e) => (
              <button
                key={e}
                type="button"
                role="radio"
                aria-checked={exam === e}
                onClick={() => setExam(e)}
                className={`min-h-7 whitespace-nowrap rounded-md px-1.5 py-1 ${
                  exam === e ? "bg-app-surface text-app-accent shadow-xs" : "text-app-muted"
                }`}
              >
                {e === "msra_cps" ? "MSRA" : e === "step2ck" ? "Step 2" : "Step 1"}
              </button>
            ))}
          </div>

          <div className="flex-1" />

          <Link
            href="/settings/"
            prefetch={false}
            aria-label="Settings"
            className={`inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs font-medium ${
              settingsActive ? "border-app-accent bg-app-accent-soft text-app-accent" : "border-app-border bg-app-surface text-app-muted"
            }`}
          >
            <NavIcon id="sync" className="h-4 w-4" />
          </Link>

          <button
            type="button"
            onClick={() => setOpen(true)}
            className={`flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium ${
              keyed ? "border-app-border text-app-text" : "border-app-amber/50 bg-app-amber-soft text-app-amber"
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${keyed ? "bg-app-good" : "bg-app-amber"}`} />
            <span>{keyed ? "AI" : "Key"}</span>
          </button>
        </div>
        {/* Section sub-navigation strip on mobile/tablet when section has multiple tools */}
        {sectionSubItems.length > 1 && (
          <div className="thin-scroll flex gap-1.5 overflow-x-auto border-t border-app-border/70 bg-app-bg/70 px-3 py-1.5">
            {sectionSubItems.map((n) => {
              const active = isRouteActive(pathname, n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  prefetch={false}
                  className={`inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition ${
                    active ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"
                  }`}
                >
                  <span>{n.shortLabel ?? n.label}</span>
                </Link>
              );
            })}
          </div>
        )}
        {bgJobs.length > 0 && (
          <div className="border-t border-app-border bg-app-bg/90 px-3 py-1.5">
            {bgJobs.slice(0, 1).map((job) => (
              <div key={job.id} className="mx-auto flex max-w-5xl items-center gap-2 text-xs">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    job.status === "running" ? "animate-pulse bg-app-accent" : job.status === "done" ? "bg-app-good" : "bg-app-bad"
                  }`}
                />
                <Link href={job.href} prefetch={false} className="min-w-0 flex-1 truncate font-medium text-app-text">
                  {job.title}: <span className="text-app-muted">{job.detail}</span>
                </Link>
                {bgJobs.length > 1 && (
                  <span className="shrink-0 rounded-full bg-app-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-accent">
                    +{bgJobs.length - 1}
                  </span>
                )}
                {job.status !== "running" && (
                  <button
                    type="button"
                    className="-my-1.5 inline-flex min-h-8 min-w-8 items-center justify-center rounded text-app-muted"
                    onClick={() => dismissBackgroundJob(job.id)}
                    aria-label="Dismiss"
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </header>

      {/* Main Content */}
      <div className="lg:pl-60">
        <main className="mx-auto max-w-6xl px-3 py-4 pb-24 sm:px-5 sm:py-6 lg:px-8 lg:pb-10">{children}</main>
      </div>

      {/* Mobile / Tablet 5-Area Bottom Tab Bar: Home, Learn, Practise, Review, Progress */}
      <nav
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-app-border bg-app-surface/95 backdrop-blur lg:hidden"
        aria-label="Mobile navigation"
      >
        <div className="mx-auto grid h-15 max-w-lg grid-cols-5">
          {SECTION_META.map((sec) => {
            const active = currentSection === sec.id && !settingsActive;
            return (
              <Link
                key={sec.id}
                href={sec.primaryHref}
                prefetch={false}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${sec.id === "Review" ? "study-quick" : ""} ${
                  active ? "font-semibold text-app-accent" : "text-app-muted"
                }`}
              >
                <NavIcon id={sec.icon} className="h-5 w-5" />
                <span>{sec.id}</span>
                {sec.id === "Review" && due > 0 && (
                  <span className="absolute right-2 top-1 rounded-full bg-app-bad px-1.5 text-[10px] font-bold text-white" aria-label={`${due} due`}>
                    {due > 99 ? "99+" : due}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </nav>

      <ApiKeyModal open={open} onClose={() => setOpen(false)} />
      <FileSyncWatcher />
    </div>
  );
}
