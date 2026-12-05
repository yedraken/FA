"use client";

import Link from "next/link";
import { useEffect } from "react";
import { btn, card } from "@/components/ui/buttons";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("Studio runtime error:", error);
  }, [error]);

  return (
    <div className="mx-auto my-12 max-w-lg px-4">
      <div className={`${card} space-y-4 p-6`}>
        <h2 className="text-lg font-semibold text-app-text">Something went wrong</h2>
        <p className="text-sm text-app-muted">{error?.message || "An unexpected error occurred in the interface."}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn.primary} onClick={() => reset()}>
            Try again
          </button>
          <Link href="/" prefetch={false} className={btn.secondary}>
            Back to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
