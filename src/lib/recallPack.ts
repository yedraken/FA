import { getAll } from "./db/qbankDb";
import { loadStudy, planStudy } from "./planner";
import { pack } from "./micro";
import type { Exam, MissReason } from "./types";
export function prepare(plan: ReturnType<typeof planStudy>, exam: Exam, reasons: Record<string, MissReason>) {
  const days = new Set(plan.logs.map((l) => new Date(l.reviewedAt).toDateString()));
  const day = new Date();
  day.setDate(day.getDate() - 1);
  let previous = 0;
  while (days.has(day.toDateString())) {
    previous++;
    day.setDate(day.getDate() - 1);
  }
  return getAll("notes").then((notes) => ({
    previous,
    pool: pack(plan, exam, reasons, Date.now(), notes),
    today: plan.logs.filter((l) => new Date(l.reviewedAt).toDateString() === new Date().toDateString())
      .length,
  }));
}
// One-use, in-memory handoff. Never persist a second copy of private questions.
let warm: { exam: Exam; at: number; data: ReturnType<typeof prepare> } | undefined;
export function prefetchRecall(plan: ReturnType<typeof planStudy>, exam: Exam) {
  try {
    const reasons = JSON.parse(localStorage.getItem("fa:recall:" + exam + ":why") || "{}");
    const data = prepare(plan, exam, reasons);
    const entry = (warm = { exam, at: Date.now(), data });
    const clear = () => {
      if (warm === entry) warm = undefined;
    };
    data.catch(clear);
    window.addEventListener("fa-qbank:deck-changed", clear, { once: true });
    window.setTimeout(() => {
      clear();
      window.removeEventListener("fa-qbank:deck-changed", clear);
    }, 45000);
  } catch {
    warm = undefined;
  }
}
export async function openPack(exam: Exam, reasons: Record<string, MissReason>) {
  const cache = warm;
  warm = undefined;
  if (cache?.exam === exam && Date.now() - cache.at < 45000) {
    try {
      return await cache.data;
    } catch {
      /* refresh the source */
    }
  }
  return prepare(planStudy(await loadStudy(), exam), exam, reasons);
}
