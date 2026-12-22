"use client";
import Link from "next/link";
import { openSettings } from "@/components/AppShell";
import { StorageStatus } from "@/components/BackupReminder";
import { RetentionPicker } from "@/components/review/RetentionPicker";
import { Usage } from "@/components/Usage";
import { buildLabel } from "@/lib/buildInfo";
import { GuidelineStyleToggle } from "@/components/ui/GuidelineCheckBadge";
import { setLabUnits, useLabUnits } from "@/lib/units";
import { btn, card } from "@/components/ui/buttons";

export default function Settings() {
  const units = useLabUnits();
  const row = card + " block w-full p-4 text-left hover:border-app-accent";
  return (
    <main className="mx-auto max-w-2xl space-y-4 pb-10 text-sm">
      <Link className="text-app-accent" href="/">
        ← Home
      </Link>
      <h1 className="text-2xl font-bold">Settings</h1>
      <Link className={row} href="/sync/">
        <strong>Backup &amp; Sync →</strong>
        <p className="text-app-muted">Export, restore or sync across devices</p>
        <StorageStatus />
      </Link>
      <section className={card + " space-y-4 p-4"}>
        <h2 className="font-semibold">Study preferences</h2>
        <Link className="block text-app-accent" href="/#goals">
          Exam date &amp; daily target →
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          Lab units{" "}
          {(["uk", "us"] as const).map((u) => (
            <button
              key={u}
              aria-pressed={units === u}
              className={units === u ? btn.primary : btn.secondary}
              onClick={() => setLabUnits(u)}
            >
              {u === "uk" ? "UK · SI" : "US"}
            </button>
          ))}
        </div>
        <GuidelineStyleToggle />
        <div>
          <RetentionPicker />
          <p className="mt-1 text-app-muted">How likely you want to be to remember a card when it comes back. Changes apply from each card&apos;s next review.</p>
        </div>
      </section>
      <button className={row} onClick={openSettings}>
        <strong>AI models &amp; API keys →</strong>
        <span className="block text-app-muted">
          Providers, helpers and image reading
        </span>
      </button>
      <Usage />
      <button
        className={row}
        onClick={() => window.dispatchEvent(new Event("fa:theme-toggle"))}
      >
        Switch light / dark appearance
      </button>
      <p className="text-center text-xs text-app-muted">{buildLabel()}</p>
    </main>
  );
}
