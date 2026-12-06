"use client";

import { Suspense } from "react";
import { WardHub } from "@/components/ward/WardHub";

// /ward/ — encounters, the DDx & causal explorer and quick drills. Query-string routes (?id=, ?start=1&…) keep the
// app statically exportable for the Windows and Android builds.
export default function WardPage() {
  return (
    <Suspense fallback={<div className="grid min-h-[40vh] place-items-center text-app-muted">Loading the ward…</div>}>
      <WardHub />
    </Suspense>
  );
}
