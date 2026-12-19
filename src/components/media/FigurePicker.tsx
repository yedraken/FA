"use client";
import { parseValues } from "@/lib/media/examFigures";
import { useMemo, useState } from "react";
import {
  catalog,
  findTemplates,
  hideLabels,
  type Template,
} from "@/lib/media/figureCatalog";
import { svgTextRuns, type CustomSvgResult } from "@/lib/media/customSvgAi";
import { svgToDataUrl } from "@/lib/media/svgPrimitives";
import { addFlashcards } from "@/lib/notes";
import { btn, input } from "../ui/buttons";
import { ZoomImage } from "./ZoomImage";
import type { OrganSystem } from "@/lib/types";

const groups = [...new Set(catalog.map((t) => t.group))];
function Walkthrough({ lesson }: { lesson: NonNullable<Template["lesson"]> }) {
  const [i, move] = useState(0);
  const a = lesson.steps[i],
    next =
      lesson.steps[i + 1] ??
      (lesson.topology === "cycle" ? lesson.steps[0] : null);
  return (
    <section className="space-y-2 rounded-xl bg-app-bg p-3 text-sm [overflow-wrap:anywhere]">
      <p>{lesson.summary}</p>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className={btn.secondary}
          disabled={!i}
          onClick={() => move(i - 1)}
        >
          ← Back
        </button>
        <b className="text-xs">
          Step {i + 1} of {lesson.steps.length}
        </b>
        <button
          type="button"
          className={btn.secondary}
          disabled={i === lesson.steps.length - 1}
          onClick={() => move(i + 1)}
        >
          Next →
        </button>
      </div>
      <div aria-live="polite" className="space-y-1">
        <p className="font-semibold">
          {a.metabolite}
          {next ? " → " + next.metabolite : ""}
        </p>
        {a.enzyme && (
          <p className="font-semibold text-app-accent">{a.enzyme}</p>
        )}
        <p>
          {[a.entry && "In · " + a.entry, a.exit && "Out · " + a.exit]
            .filter(Boolean)
            .join("  /  ")}
        </p>
        {a.defect && <b className="text-app-bad">{a.defect}</b>}
        <p>{a.reason}</p>
      </div>
      <details>
        <summary className="cursor-pointer font-medium text-app-accent">
          {lesson.question}
        </summary>
        <p>{lesson.answer}</p>
      </details>
    </section>
  );
}
export function FigurePicker({
  load,
  compact,
}: {
  load: (t: Template, r: CustomSvgResult, variant: number) => void;
  compact: boolean;
}) {
  const [q, search] = useState(""),
    [group, filter] = useState(""),
    [choice, pick] = useState(0),
    [variant, set] = useState(0);
  const matches = useMemo(() => findTemplates(q, group), [q, group]);
  const t = matches[choice];
  const [raw, enter] = useState("");
  const values = useMemo(
    () => (t?.input && raw.trim() ? parseValues(t.input, raw) : undefined),
    [t, raw],
  );
  const result = useMemo(() => {
    try {
      return t?.build(variant, values ?? undefined);
    } catch {
      return null;
    }
  }, [t, variant, values]);
  function reset() {
    enter("");
    pick(0);
    set(0);
  }
  return (
    <details
      open={!compact}
      className="min-w-0 space-y-3 rounded-xl border border-app-border bg-app-surface p-3 text-sm"
    >
      <summary className="cursor-pointer font-semibold">
        Diagram library · {catalog.length} templates · No AI
      </summary>
      <div className="flex flex-wrap gap-2">
        <input
          className={input + " min-w-0 flex-1 basis-48"}
          type="search"
          placeholder="Find CTG, ECG, nephron, optic pathway…"
          aria-label="Find a diagram"
          value={q}
          onChange={(e) => {
            search(e.target.value);
            reset();
          }}
        />
        <select
          aria-label="Diagram category"
          className={input + " max-w-full sm:w-auto"}
          value={group}
          onChange={(e) => {
            filter(e.target.value);
            reset();
          }}
        >
          <option value="">All categories</option>
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
      </div>
      {t ? (
        <div
          className={
            compact
              ? "space-y-3"
              : "grid min-w-0 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
          }
        >
          <div className="min-w-0">
            <p className="mb-1 text-xs text-app-muted">
              {matches.length} matches
            </p>
            <div className="max-h-40 space-y-1 overflow-y-auto overscroll-contain lg:max-h-96">
              {matches.map((m, i) => (
                <button
                  key={i}
                  type="button"
                  aria-pressed={i === choice}
                  className={
                    "block w-full rounded-lg p-2 text-left " +
                    (i === choice
                      ? "bg-app-accent-soft text-app-accent"
                      : "hover:bg-app-bg")
                  }
                  onClick={() => {
                    enter("");
                    pick(i);
                    set(0);
                  }}
                >
                  <span className="block text-xs text-app-muted">
                    {m.group} · {m.system}
                  </span>
                  <b>{m.name}</b>
                </button>
              ))}
            </div>
          </div>
          <div className="min-w-0 space-y-2">
            {result ? (
              <>
                <div className="relative overflow-hidden rounded-lg border border-app-border bg-white">
                  <img
                    src={result.dataUrl}
                    alt={t.name}
                    className={
                      t.lesson || t.teaching
                        ? "max-h-[65vh] w-full object-contain"
                        : "max-h-80 w-full object-contain"
                    }
                  />
                  <ZoomImage title={t.name} src={result.dataUrl} />
                </div>
                {t.lesson && <Walkthrough key={t.name} lesson={t.lesson} />}
                {t.teaching && (
                  <p className="rounded-lg bg-app-bg p-3">{t.teaching}</p>
                )}
                {t.variants && (
                  <div className="flex flex-wrap items-center gap-2">
                    {t.variants.map((_, i) => (
                      <button
                        type="button"
                        className={
                          !values && i === variant ? btn.primary : btn.secondary
                        }
                        aria-pressed={!values && variant === i}
                        key={i}
                        onClick={() => {
                          enter("");
                          set(i);
                        }}
                      >
                        {t.variantNames ? t.variants?.[i] : `Case ${String.fromCharCode(65 + i)}`}
                      </button>
                    ))}
                  </div>
                )}
                {t.input && (
                  <details
                    key={t.name}
                    className="rounded-lg border border-app-border p-2 text-sm"
                  >
                    <summary className="cursor-pointer font-medium">
                      Plot your own values
                    </summary>
                    <p className="my-2">
                      {t.input.hint}. Enter {t.input.count}{" "}
                      {t.input.integers ? "whole numbers" : "values"} from 0 to{" "}
                      {t.input.max}.
                    </p>
                    <textarea
                      aria-label="Plot values"
                      value={raw}
                      placeholder={t.input.example}
                      className={input}
                      onChange={(e) => enter(e.target.value)}
                    />
                    {values === null && (
                      <p role="alert">
                        Check the count and range. Showing the example until all
                        values are valid.
                      </p>
                    )}
                    {values && <p role="status">Plot updated · Custom data</p>}
                  </details>
                )}
                {t.prompt && (
                  <div className="text-sm">
                    <p>{t.prompt}</p>
                    {!values && (
                      <details key={t.name + variant}>
                        <summary className="cursor-pointer text-app-accent">
                          Reveal pattern
                        </summary>
                        {t.variants?.[variant]}
                      </details>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className={btn.primary + " w-full"}
                  disabled={values === null}
                  onClick={() => load(t, result, values ? -1 : variant)}
                >
                  Open in editor →
                </button>
              </>
            ) : (
              <p>Preview unavailable. Choose another figure.</p>
            )}
          </div>
        </div>
      ) : (
        <p>
          No matches.{" "}
          <button
            type="button"
            className="text-app-accent"
            onClick={() => {
              search("");
              filter("");
              reset();
            }}
          >
            Clear filters
          </button>
        </p>
      )}
    </details>
  );
}

export function LabelPractice({
  svg,
  title,
  system,
  save,
}: {
  svg: string;
  title: string;
  system: OrganSystem;
  save: (s: string) => Promise<void>;
}) {
  const labels = useMemo(
    () =>
      [...new Set(svgTextRuns(svg).map((r) => r.text))].filter(
        (t) => t !== "?",
      ),
    [svg],
  );
  const [hidden, set] = useState<string[]>([]),
    [msg, status] = useState(""),
    [busy, work] = useState(false);
  const masked = useMemo(() => hideLabels(svg, new Set(hidden)), [svg, hidden]);
  if (!labels.length) return null;
  async function run(cards: boolean) {
    work(true);
    status("");
    try {
      if (cards) {
        const added = await addFlashcards(
          hidden.map((a) => ({
            front: "Which label belongs at ?",
            back: a,
            diagram: svgToDataUrl(hideLabels(svg, new Set([a]))),
          })),
          { topic: title, system, deck: "qbank" },
        );
        status(added.length + " cards added to Quick Study");
      } else {
        await save(masked);
        status("Question exhibit saved");
      }
    } catch (e) {
      status(String(e));
    } finally {
      work(false);
    }
  }
  return (
    <details className="space-y-3 rounded-xl border border-app-border bg-app-surface p-3 text-sm">
      <summary className="cursor-pointer font-semibold">
        Hide labels · Create exam exhibits or Quick Study cards
      </summary>
      <p>
        Choose up to 12 labels. Matching text is hidden everywhere. Check the
        preview for other clues before saving.
      </p>
      <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
        {labels.map((l) => (
          <button
            type="button"
            key={l}
            aria-pressed={hidden.includes(l)}
            disabled={busy || (hidden.length >= 12 && !hidden.includes(l))}
            className={
              (hidden.includes(l) ? btn.primary : btn.secondary) +
              " max-w-full whitespace-normal break-all text-xs"
            }
            onClick={() => {
              status("");
              set(
                hidden.includes(l)
                  ? hidden.filter((a) => a !== l)
                  : [...hidden, l],
              );
            }}
          >
            {l}
          </button>
        ))}
      </div>
      {hidden.length > 0 && (
        <>
          <div className="relative bg-white">
            <img
              className="mx-auto max-h-96 w-full object-contain"
              src={svgToDataUrl(masked)}
              alt="Masked figure"
            />
            <ZoomImage src={svgToDataUrl(masked)} title="Masked figure" />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={btn.primary}
              disabled={busy}
              onClick={() => void run(true)}
            >
              Create {hidden.length} recall{" "}
              {hidden.length === 1 ? "card" : "cards"}
            </button>
            <button
              type="button"
              className={btn.secondary}
              disabled={busy}
              onClick={() => void run(false)}
            >
              Save masked exhibit
            </button>
            <button
              type="button"
              className={btn.ghost}
              disabled={busy}
              onClick={() => {
                set([]);
                status("");
              }}
            >
              Clear
            </button>
          </div>
        </>
      )}
      <p role="status">{msg}</p>
    </details>
  );
}
