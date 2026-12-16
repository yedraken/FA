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
export function missingReport(o: WardOrder) {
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
  report: { result: string; abnormal: boolean },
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
  const update = enc.orders.filter(
    (o) => o.label === order.label && missingReport(o),
  );
  const ids = new Set(update.map((o) => "result:" + o.id));
  return {
    ...enc,
    truth: {
      ...enc.truth,
      results: [
        { order: order.label, ...report },
        ...enc.truth.results.filter((r) => r.order !== order.label),
      ],
    },
    orders: enc.orders.map((o) =>
      update.includes(o) ? { ...o, ...report } : o,
    ),
    turns: enc.turns.map((t) =>
      t.kind === "system" && ids.has(t.input)
        ? { ...t, reply: order.label + ": " + report.result }
        : t,
    ),
  };
}
