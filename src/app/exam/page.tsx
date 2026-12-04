"use client";

import { Suspense } from "react";
import { ExamView } from "@/components/simulator/ExamView";

// /exam?id=<blockId>[&q=<questionId>] — a query-string route so the app can be statically exported
// for the Android and Windows builds.
export default function ExamPage() {
  return (
    <Suspense fallback={<div className="grid min-h-screen place-items-center text-app-muted">Loading block…</div>}>
      <ExamView />
    </Suspense>
  );
}
