"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  actions,
  focusHref,
  loadStudy,
  planStudy,
  type Plan,
  type Topic,
} from "@/lib/planner";
import { useExam } from "@/lib/exam";
import { EXAM_LABELS } from "@/lib/types";
import { sourceRefPdfHref } from "@/lib/util/sourceRef";
import { btn, card } from "./ui/buttons";
const pct = (v: number | null) => (v == null ? "—" : v + "%");
function pdf(t: Topic) {
  return sourceRefPdfHref(
    t.qs.find((q) => q.sourceFact.ref?.docId)?.sourceFact.ref,
  );
}
function reason(t: Topic) {
  if (t.fading) return "Recall slipped after three successful delayed reviews.";
  if (t.action === "read") return t.misread + " recent misreads";
  if (t.action === "timed") return t.slow + " correct answers over target time";
  if (t.action === "ward")
    return "Latest case " + t.cases[0].evaluation!.score + "/100";
  if (t.action === "recall")
    return t.due.length + " due · delayed recall " + pct(t.recall);
  if (t.action === "explore") return "Untested in your bank";
  if (t.action === "maintain") return "Strong recent results";
  return (
    t.failed.length + " recent misses · " + t.unique + " distinct questions"
  );
}
function Next({ t }: { t: Topic }) {
  return (
    <Link
      href={focusHref(t)}
      className="block min-w-0 rounded-lg border border-app-border p-3 hover:border-app-accent"
    >
      <strong className="block break-words">{t.title}</strong>
      <span className="block text-xs text-app-muted">{reason(t)}</span>
      <span className="mt-2 block text-sm font-semibold text-app-accent">
        {actions[t.action]} →
      </span>
    </Link>
  );
}
export function Dashboard({ plan: p }: { plan: Plan }) {
  const [filter, set] = useState("All"),
    [query, search] = useState(""),
    [limit, more] = useState(20);
  const rows = p.rows.filter(
    (t) =>
      (filter === "All" ||
        (filter === "Blind spots" && !t.unique && t.qs.length) ||
        (filter === "Slipping" && t.fading) ||
        (filter === "Overconfident" && t.confident) ||
        (filter === "Repeated lapses" &&
          t.reviews.filter((l) => l.rating === 1).length >= 2)) &&
      (t.title + " " + t.system)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const [top] = p.rows;
  const solid = p.rows.filter(
    (t) => !t.sparse && t.action === "maintain",
  ).length;
  const tested = p.rows.filter((t) => t.unique).length;
  const cells = [
    ["First attempts", pct(p.first), p.firstCount + " distinct questions"],
    [
      "Repeats",
      pct(p.repeat),
      p.attempts.length - p.firstCount + " later attempts",
    ],
    [
      "Recovered",
      p.missed ? Math.round((100 * p.recovered) / p.missed) + "%" : "—",
      p.recovered + " of " + p.missed + " misses now correct",
    ],
    ["High confidence misses", p.confident, "Since confidence tracking began"],
  ];
  return (
    <section className="space-y-4">
      <div className={card + " space-y-4 p-4"}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Today’s priorities</h2>
          {top && (
            <Link className={btn.primary} href={focusHref(top, "mixed")}>
              Fix my weaknesses →
            </Link>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {p.rows.slice(0, 3).map((t) => (
            <Next t={t} key={t.key} />
          ))}
        </div>
        <p className="text-sm">
          Bank coverage <b>{p.coverage}%</b> · {solid} strong topics out of{" "}
          {tested} tested ·{" "}
          {p.rows.filter((t) => t.qs.length && t.sparse).length} topics with
          fewer than 3 distinct questions.
        </p>
        <div className="h-2 overflow-hidden rounded-full bg-app-border">
          <div
            className="h-full bg-app-accent"
            style={{ width: p.coverage + "%" }}
          />
        </div>
        <p className="text-sm">
          Last 7 days <b>{pct(p.thisWeek)}</b> ({p.weeklyN[0]} answers) ·
          Previous 7 days {pct(p.lastWeek)} ({p.weeklyN[1]}){" "}
          {p.thisWeek != null &&
            p.lastWeek != null &&
            " · " +
              (p.thisWeek > p.lastWeek ? "+" : "") +
              (p.thisWeek - p.lastWeek) +
              " percentage points"}
        </p>
        <details className="text-xs text-app-muted">
          <summary>How reliable is this?</summary>
          <p className="mt-2">
            Study indicators cover saved records only. They cannot predict an
            exam result. Recent errors, fading recall, due cards and case
            performance drive suggestions. Repeat answers carry less weight.
            Strong topics require at least three distinct questions. A dash
            means missing evidence. Unassigned cards appear under All exams.
          </p>
        </details>
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {cells.map(([label, value, desc]) => (
          <div className={card + " p-3"} key={label}>
            <div className="text-xs">{label}</div>
            <b className="text-xl">{value}</b>
            <div className="text-xs text-app-muted">{desc}</div>
          </div>
        ))}
      </div>
      <div className={card + " space-y-3 p-4"}>
        <h2 className="font-semibold">Concept heatmap</h2>
        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            aria-label="Search concepts"
            placeholder="Topic or system"
            value={query}
            onChange={(e) => search(e.target.value)}
            className="min-w-0 flex-1 rounded border border-app-border bg-app-bg p-2"
          />
          <select
            aria-label="Study signal"
            className="rounded border border-app-border bg-app-bg p-2"
            value={filter}
            onChange={(e) => set(e.target.value)}
          >
            {[
              "All",
              "Blind spots",
              "Slipping",
              "Overconfident",
              "Repeated lapses",
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        <p className="text-xs text-app-muted">
          Core and detail use the last 12 answers. Recall counts delayed Good or
          Easy reviews. Application combines clinical items and recent Ward
          scores.
        </p>
        {rows.slice(0, limit).map((t) => (
          <div
            className="grid items-center gap-2 border-t border-app-border pt-3 md:grid-cols-[1fr_2fr_1fr]"
            key={t.key}
          >
            <div className="min-w-0 text-sm">
              <b className="break-words">{t.title}</b>
              <div className="text-xs text-app-muted">
                {t.system} · {EXAM_LABELS[t.exam]} · {t.unique} Q{" "}
                {t.sparse ? "· limited data" : ""}
              </div>
              {t.change !== null && (
                <div className="text-xs">
                  7-day accuracy {t.change > 0 ? "+" : ""}
                  {t.change} pp vs prior week
                </div>
              )}
              {pdf(t) && (
                <Link className="text-app-accent" href={pdf(t)!}>
                  Open PDF →
                </Link>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  ["Core", t.core],
                  ["Detail", t.precision],
                  ["Recall", t.recall],
                  ["Apply", t.application],
                ] as const
              ).map(([label, v]) => (
                <div
                  className={
                    "rounded py-2 text-center text-xs " +
                    (v == null
                      ? "bg-app-bg"
                      : v < 60
                        ? "bg-red-500/15"
                        : v < 80
                          ? "bg-amber-500/15"
                          : "bg-emerald-500/15")
                  }
                  key={label}
                >
                  {label}
                  <b className="block text-sm">{pct(v)}</b>
                </div>
              ))}
            </div>
            <Link
              className="text-sm font-semibold text-app-accent"
              href={focusHref(t)}
            >
              {actions[t.action]} →
            </Link>
          </div>
        ))}
        {!rows.length && <p>No topics match this filter.</p>}
        {rows.length > limit && (
          <button className={btn.secondary} onClick={() => more(limit + 20)}>
            More topics
          </button>
        )}
      </div>
    </section>
  );
}
export function Suggestion({
  place,
  apply,
}: {
  place: "home" | "blocks" | "ward" | "review" | "pdf" | "create" | "quick";
  apply?: (n: number) => void;
}) {
  const exam = useExam();
  const [plan, set] = useState<Plan>();
  useEffect(() => {
    let live = true;
    void loadStudy()
      .then((d) => {
        if (live) set(planStudy(d, exam));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [exam]);
  if (!plan || plan.exam !== exam) return null;
  const t = plan.rows.find((x) =>
    place === "pdf"
      ? pdf(x) && x.failed.length
      : place === "review"
        ? x.due.length
        : place === "ward"
          ? x.action === "ward" || x.failed.length >= 2
          : place === "create"
            ? x.failed.length
            : place === "blocks"
              ? x.qs.length
              : x.tries.length || x.cases.length || x.due.length,
  );
  if (!t) return null;
  const share = t.action === "detail" ? 80 : t.action === "core" ? 20 : 40;
  return (
    <aside
      className={
        card + " flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
      }
    >
      <div className="min-w-0">
        <b className="break-words">{t.title}</b>
        <p className="text-xs text-app-muted">{reason(t)}</p>
      </div>
      {place === "create" && apply && exam === "step1" ? (
        <button
          type="button"
          className={btn.secondary}
          onClick={() => apply(share)}
        >
          Use {100 - share}% core · {share}% detail
        </button>
      ) : (
        <Link
          href={
            place === "pdf"
              ? pdf(t)!
              : focusHref(
                  t,
                  place === "ward"
                    ? "ward"
                    : place === "review"
                      ? "recall"
                      : place === "blocks"
                        ? "mixed"
                        : t.action,
                )
          }
          className="font-semibold text-app-accent"
        >
          {place === "pdf"
            ? "Review source"
            : place === "blocks"
              ? "Fix my weaknesses"
              : place === "ward"
                ? "Practise a case"
                : place === "review"
                  ? "Review due cards"
                  : actions[t.action]}{" "}
          →
        </Link>
      )}
      <Link className="text-xs underline" href="/stats/">
        All priorities
      </Link>
    </aside>
  );
}
