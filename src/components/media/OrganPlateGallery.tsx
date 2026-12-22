"use client";

// Organ plates in the Media atlas: one card per organ with its disease states. Opens the mechanism viewer.

import { useMemo, useState } from "react";
import { card } from "@/components/ui/buttons";
import { ORGAN_PLATES, renderOrganPlate } from "@/lib/media/organPlates";
import { svgToDataUrl } from "@/lib/media/svgPrimitives";
import { MechanismViewer } from "@/components/media/MechanismViewer";

export function OrganPlateGallery() {
  const [open, setOpen] = useState<{ plateId: string; stateId: string } | null>(null);
  const thumbs = useMemo(() => Object.fromEntries(ORGAN_PLATES.map((p) => [p.id, svgToDataUrl(renderOrganPlate(p.id, "normal", { labels: false }))])), []);
  return (
    <div className={`${card} space-y-3 p-4`} data-testid="organ-plates">
      <div>
        <h2 className="text-base font-semibold">Organ plates · normal vs disease</h2>
        <p className="mt-0.5 text-xs text-app-muted">
          Labelled plates of nine organs, each with its common diseases and what happens step by step ($0 API). The normal plates are also built-in
          references for “Compare with normal”.
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {ORGAN_PLATES.map((p) => (
          <li key={p.id} className="space-y-2 rounded-lg border border-app-border p-2">
            <button type="button" className="block w-full overflow-hidden rounded border border-app-border/60" onClick={() => setOpen({ plateId: p.id, stateId: "normal" })} aria-label={`Open the ${p.organ.toLowerCase()} plate`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={thumbs[p.id]} alt={`${p.title}, normal`} className="aspect-[25/18] w-full bg-white object-contain" loading="lazy" />
            </button>
            <p className="text-sm font-medium">{p.organ}</p>
            <div className="flex flex-wrap gap-1.5">
              {p.states
                .filter((s) => s.kind === "disease")
                .map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setOpen({ plateId: p.id, stateId: s.id })}
                    className="min-h-9 rounded-full border border-app-border px-3 text-xs hover:border-app-accent hover:text-app-accent"
                  >
                    {s.name}
                  </button>
                ))}
            </div>
          </li>
        ))}
      </ul>
      {open && <MechanismViewer plateId={open.plateId} initialState={open.stateId} onClose={() => setOpen(null)} />}
    </div>
  );
}
