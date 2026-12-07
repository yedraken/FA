"use client";
// Post-answer strip: take the question to the ward, or open a 60–90 s drill / a ward persona.

import { wardHref } from "@/lib/ward/links";
import type { WardPersona } from "@/lib/ward/types";
import type { WardTab } from "./WardDrawer";

export function WardLaunchBar({ questionId, topic, onOpenWard, onOpenPersona }: { questionId: string; topic: string; onOpenWard: (tab: WardTab) => void; onOpenPersona: (p: WardPersona) => void }) {
  const pill = "rounded-full border border-ex-border bg-ex-bg px-2.5 py-1 text-xs font-medium hover:brightness-95";
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm">
      <a href={wardHref({ q: questionId, topic, mode: "disclosure", modifier: "realistic" })} className="rounded-md bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:brightness-110">
        🏥 Take to the ward
      </a>
      <span className="text-xs text-ex-muted">a realistic encounter from this question — the twist (if any) is revealed at the debrief</span>
      <span className="basis-full" />
      <button type="button" className={pill} onClick={() => onOpenWard("links")}>
        🔗 Dominoes &amp; DDx
      </button>
      <button type="button" className={pill} onClick={() => onOpenWard("synthesis")}>
        ✍️ Write A&amp;P
      </button>
      <button type="button" className={pill} onClick={() => onOpenWard("sct")}>
        ⚖️ Ambiguity / SCT
      </button>
      <button type="button" className={pill} onClick={() => onOpenWard("bayes")}>
        📊 Pre/Post odds
      </button>
      <button type="button" className={pill} onClick={() => onOpenPersona("nurse_2am")}>
        📟 2 AM page
      </button>
      <a className={pill} href={wardHref({ q: questionId, topic, mode: "trajectory_48h", modifier: "realistic" })}>
        ⏱ 48h call shift
      </a>
      <a
        className={pill}
        href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/create/?tab=pdf&uworld=1&topic=${encodeURIComponent(topic)}`}
        title="Generate more UWorld-style questions on this concept from First Aid or any reference PDF in your library"
      >
        ✨ More UWorld Qs from PDF
      </a>
    </div>
  );
}
