/**
 * The raw bedside exhibit for an order before its formal report: an unlabelled trace (ECG opens the full-screen
 * viewer) or a matched stock image to read, with a fallback when nothing matched.
 */
import { useEffect, useMemo, useState } from "react";
import { renderGraphSvg, svgToDataUrl } from "@/lib/media/graphEngine";
import { resolveBedsideImageExhibit } from "@/lib/ward/bedsideExhibits";
import type { WardEncounter, WardOrder } from "@/lib/ward/types";
import { StudyViewer } from "../StudyViewer";

export function BedsideExhibitVisual({
  order,
  truth,
  submitRead, onImageLoaded,
  onOpenEcg,
}: {
  order: WardOrder;
  truth: NonNullable<WardEncounter["truth"]>;
  submitRead?:(s:string)=>void; onImageLoaded?: (orderId: string, dataUrl: string) => void;
  onOpenEcg?: (orderId: string) => void;
}) {
  const [imgUrl, setImgUrl] = useState<string | null>(order.exhibitDataUrl ?? null);
  const [attr, setAttr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const svgUrl = useMemo(() => {
    if (!order.exhibitGraphSpec) return null;
    try {
      return svgToDataUrl(renderGraphSvg(order.exhibitGraphSpec));
    } catch {
      return null;
    }
  }, [order.exhibitGraphSpec]);

  useEffect(() => {
    if (svgUrl || imgUrl || !order.exhibitKind || order.exhibitKind === "ecg" || order.exhibitKind === "abg") return;
    let alive = true;
    setLoading(true);
    void resolveBedsideImageExhibit(order, truth)
      .then((res) => {
        if (!alive) return;
        if (res?.dataUrl) {
          setImgUrl(res.dataUrl);
          setAttr(res.attribution ?? null);
          onImageLoaded?.(order.id, res.dataUrl);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, order.exhibitKind, svgUrl]);

  if (svgUrl) {
    const isEcg = order.exhibitGraphSpec?.kind === "ecg";
    if (isEcg && onOpenEcg) {
      return (
        <div className="mt-1.5 space-y-1">
          <button
            type="button"
            onClick={() => onOpenEcg(order.id)}
            className="group block w-full overflow-hidden rounded border border-rose-300/80 bg-white p-1 text-left transition hover:border-app-accent focus:outline-none focus:ring-2 focus:ring-app-accent"
            title="Click to inspect full-screen 12-lead ECG with speed, gain, V4R/V8 and lead measurements"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={svgUrl} alt={`${order.label} unlabelled bedside trace`} className="w-full h-auto" />
            <div className="mt-1 flex items-center justify-between px-1 text-[10px] font-semibold text-app-accent group-hover:underline">
              <span>Inspect full-screen 12-lead ECG (calipers, speed/gain, V4R/V8) →</span>
              <span className="text-app-muted">25 mm/s</span>
            </div>
          </button>
        </div>
      );
    }
    return (
      <div className="mt-1.5 overflow-hidden rounded border border-app-border bg-white p-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={svgUrl} alt={`${order.label} unlabelled bedside trace`} className="w-full h-auto" />
      </div>
    );
  }
  if (imgUrl) {
    return (
      <div className="mt-1.5 overflow-hidden rounded border border-app-border bg-black/5">
        <StudyViewer src={imgUrl} label={order.label} source="Illustrative study · origin unverified" read={order.studentRead} submit={submitRead}/>
        <img src={imgUrl} alt={`${order.label} unlabelled bedside exhibit`} className="max-h-48 w-full object-contain bg-black" />
        {attr && <div className="px-2 py-0.5 text-[10px] text-app-muted truncate">{attr}</div>}
      </div>
    );
  }
  if (loading) {
    return <div className="mt-1.5 rounded bg-app-bg px-2 py-1.5 text-[11px] text-app-muted animate-pulse">Loading raw bedside exhibit…</div>;
  }
  return (
    <div className="mt-1.5 rounded border border-dashed border-app-border bg-app-bg/60 px-2 py-1.5 text-[11px] text-app-muted">
      Raw {order.label} exhibit available at bedside (offline/no matched stock image — inspect clinical picture &amp; enter your 1-line read below).
    </div>
  );
}
