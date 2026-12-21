import type { WardEncounter, WardOrder } from "./types";
import { orderDef } from "./orderCatalog";
export function reportKind(label: string) {
  const def = orderDef(label);
  return def?.id === "abg"
    ? "ABG"
    : def?.id === "vbg"
      ? "VBG"
      : def?.category === "Imaging"
        ? "Radiology"
        : null;
}
export const PENDING_REPEAT_RESULT = "Pending case-grounded repeat report.";

export function isPendingRepeatOrder(o: WardOrder): boolean {
  return o.result === PENDING_REPEAT_RESULT;
}

export function missingReport(o: WardOrder) {
  if (isPendingRepeatOrder(o)) return true;
  return (
    !!reportKind(o.label) &&
    (!o.result ||
      [
        "No report supplied for this case.",
        "Within normal limits.",
        "No acute abnormality reported.",
      ].includes(o.result))
  );
}
export function attachReport(
  enc: WardEncounter,
  id: string,
  report: { result: string; abnormal: boolean; trendNote?: string },
) {
  const order = enc.orders.find((o) => o.id === id);
  if (
    !enc.truth ||
    !order ||
    order.readyAtMin > enc.clockMin ||
    !missingReport(order) ||
    enc.status === "done" ||
    !report.result.trim()
  )
    return enc;

  const isRepeat = isPendingRepeatOrder(order) || (order.repeatNumber ?? 1) > 1;
  if (isRepeat) {
    const cleanTrend = report.trendNote?.trim() || (order.repeatNumber ? `Repeat #${order.repeatNumber} (case-grounded)` : order.trendNote);
    const repeatTag = order.repeatNumber && order.repeatNumber > 1 ? ` (#${order.repeatNumber})` : "";
    return {
      ...enc,
      orders: enc.orders.map((o) =>
        o.id === id
          ? {
              ...o,
              result: report.result,
              abnormal: report.abnormal,
              ...(cleanTrend ? { trendNote: cleanTrend } : {}),
            }
          : o,
      ),
      turns: enc.turns.map((t) =>
        t.kind === "system" && t.input === "result:" + id
          ? {
              ...t,
              reply: `${order.label}${repeatTag}: ${report.result}`,
              ...(report.abnormal ? { revealed: [`${order.label}${repeatTag}: ${report.result}`] } : {}),
            }
          : t,
      ),
    };
  }

  const update = enc.orders.filter(
    (o) => o.label === order.label && !isPendingRepeatOrder(o) && (o.repeatNumber ?? 1) <= 1 && missingReport(o),
  );
  const ids = new Set(update.map((o) => "result:" + o.id));
  return {
    ...enc,
    truth: {
      ...enc.truth,
      results: [
        { order: order.label, result: report.result, abnormal: report.abnormal },
        ...enc.truth.results.filter((r) => r.order !== order.label),
      ],
    },
    orders: enc.orders.map((o) =>
      update.includes(o) ? { ...o, result: report.result, abnormal: report.abnormal } : o,
    ),
    turns: enc.turns.map((t) =>
      t.kind === "system" && ids.has(t.input)
        ? { ...t, reply: order.label + ": " + report.result }
        : t,
    ),
  };
}
