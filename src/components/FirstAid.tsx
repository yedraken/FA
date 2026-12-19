"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Block, ItemState, PdfDoc, Question, Session } from "@/lib/types";
import { FirstAidAudit } from "./FirstAidAudit";
import { uid } from "@/lib/util/id";
import { getOne } from "@/lib/db/qbankDb";
import {
  mix,
  progress,
  presets,
  nextPage,
  type Weakness,
  type Preset,
  type Section,
} from "@/lib/firstAid/model";
import { generateSection, newSection } from "@/lib/firstAid/generate";
import { sourceRefPdfHref } from "@/lib/util/sourceRef";
import { markPdfPagesQuizzed, setPdfReadingStart } from "@/lib/pdf/pdfLibrary";
import { btn, card, inputBase } from "./ui/buttons";
import { Prediction } from "./Prediction";

const examLink = (b: Block) => "/exam/?id=" + encodeURIComponent(b.id);
/** Before reading progress synced, "start reading here" was kept per device under this key. */
const LEGACY_READING_KEY = "fa-qbank:reading.";
function Run({
  block,
  weak,
  label,
}: {
  block: Block;
  weak?: Weakness[];
  label: string;
}) {
  const router = useRouter(),
    controller = useRef<AbortController | null>(null);
  const [status, set] = useState(""),
    [error, fail] = useState("");
  useEffect(() => () => controller.current?.abort(), []);
  async function run() {
    if (controller.current) return;
    const ac = (controller.current = new AbortController());
    set("Preparing…");
    fail("");
    try {
      const saved = await getOne("blocks", block.id);
      const b = await generateSection(saved ?? block, set, ac.signal, weak);
      if (!b.questionIds.length)
        throw Error(
          "No verified questions. Review held items on Home or try another section.",
        );
      if (b.fa && !b.fa.retest) {
        // These pages now count as read and quizzed (synced), and "start reading here" is cleared
        await markPdfPagesQuizzed(b.fa.docId, b.fa.start, b.fa.end).catch(() => {});
        localStorage.removeItem(LEGACY_READING_KEY + b.fa.docId);
      }
      router.push(examLink(b));
    } catch (e) {
      fail(ac.signal.aborted ? "Paused. Continue from Home." : String(e));
    } finally {
      controller.current = null;
      set("");
    }
  }
  return (
    <div className="space-y-1">
      <button
        type="button"
        className={btn.primary}
        disabled={!!status}
        onClick={run}
      >
        {status || label}
      </button>
      {status && (
        <button
          className={btn.ghost}
          onClick={() => controller.current?.abort()}
        >
          Pause
        </button>
      )}
      {error && (
        <p role="alert">
          {error} <Link href="/">Home</Link>
        </p>
      )}
    </div>
  );
}
export function PageQuiz({
  doc,
  page,
  suggestedStart,
  readSinceQuiz = 0,
}: {
  doc: Omit<PdfDoc, "blob">;
  page: number;
  /** First page of the run you've read since your last quiz, ending at this page */
  suggestedStart?: number;
  /** How many pages you've read that no quiz has covered yet */
  readSinceQuiz?: number;
}) {
  const [start, from] = useState(page),
    [end, to] = useState(page),
    [target, count] = useState(5),
    [preset, tier] = useState<Preset>("Foundation"),
    [niche, rare] = useState(false);
  const [fixed, pin] = useState(false);
  // Restore the saved start once per book (it syncs with the document); the current page is read, not tracked.
  // A start saved by older versions in this browser's storage is moved onto the document once.
  const restoreStart = useEffectEvent((docId: string) => {
    let n = doc.readingStart ?? 0;
    const legacy = Number(localStorage.getItem(LEGACY_READING_KEY + docId));
    if (!doc.readingStartAt && legacy > 0) {
      n = legacy;
      void setPdfReadingStart(docId, legacy).then(() => localStorage.removeItem(LEGACY_READING_KEY + docId));
    }
    if (n > 0 && n <= page) {
      from(n);
      pin(true);
    }
  });
  useEffect(() => restoreStart(doc.id), [doc.id]);
  useEffect(() => {
    const stored = localStorage.getItem("fa-qbank:preset");
    if (stored && Object.hasOwn(presets, stored)) tier(stored as Preset);
  }, []);
  // Follow the reader's page; once the start is pinned only the end moves. Editing the start itself
  // must not snap the end back to the current page.
  // Unpinned, the range is what you've read since your last quiz up to this page.
  const followPage = useEffectEvent((current: number, pinned: boolean, suggested: number | undefined) => {
    if (!pinned) {
      from(suggested && suggested <= current ? suggested : current);
      to(current);
    } else if (current >= start) to(current);
  });
  useEffect(() => followPage(page, fixed, suggestedStart), [page, fixed, suggestedStart]);
  const [id] = useState(() => uid("fa"));
  const fa: Section = {
    docId: doc.id,
    edition: doc.fingerprint || doc.id,
    name: doc.name,
    pages: doc.pageCount,
    start,
    end,
    target,
    niche,
    preset,
    completedPages: [],
    facts: [],
    held: [],
    attempted: [],
  };
  const m = mix(target, preset, niche);
  const valid =
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start > 0 &&
    end >= start &&
    end <= doc.pageCount;
  return (
    <details className={card + " p-4 text-sm"}>
      <summary className="cursor-pointer font-semibold">
        First Aid · Test these pages
      </summary>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          className={btn.secondary}
          onClick={() => {
            from(page);
            to(page);
            pin(true);
            void setPdfReadingStart(doc.id, page);
          }}
        >
          Start reading here
        </button>
        {!fixed && start < end && (
          <span className="text-xs text-app-muted">Pages you&apos;ve read since your last quiz</span>
        )}
        {readSinceQuiz > 0 && (
          <span className="rounded bg-app-bg px-1.5 py-0.5 text-xs text-app-muted" title="Pages read that no quiz has covered yet">
            {readSinceQuiz} read, not yet quizzed
          </span>
        )}
        {["From", "Through"].map((v, i) => (
          <label key={v}>
            {v}{" "}
            <input
              className={inputBase + " w-20"}
              type="number"
              min={1}
              max={doc.pageCount}
              value={(i ? end : start) || ""}
              onChange={(e) => {
                pin(true);
                (i ? to : from)(Number(e.target.value));
              }}
            />
          </label>
        ))}
        <select
          aria-label="Question count"
          className={inputBase}
          value={target}
          onChange={(e) => count(+e.target.value)}
        >
          {[5, 6, 7, 8, 9, 10].map((n) => (
            <option value={n} key={n}>
              {n} questions
            </option>
          ))}
        </select>
        <select
          aria-label="Difficulty"
          className={inputBase}
          value={preset}
          onChange={(e) => {
            tier(e.target.value as Preset);
            localStorage.setItem("fa-qbank:preset", e.target.value);
          }}
        >
          {Object.keys(presets).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={niche}
            onChange={(e) => rare(e.target.checked)}
          />{" "}
          Include niche detail
        </label>
      </div>
      <p className="my-3">
        Target · {m.easy} foundation · {m.applied} applied · {m.detail} niche.
        Short sections may yield fewer questions. Uses AI for each page,
        question and independent check.
      </p>
      {valid ? (
        <>
          <Run
            key={[start, end, preset, niche, target].join()}
            block={{
              ...newSection(fa),
              id:
                id +
                "_" +
                [start, end, preset, Number(niche), target].join("_"),
            }}
            label="Mark read & test these pages"
          />
          <details className="mt-2">
            <summary>Optional Big Ideas · page {page}</summary>
            <Prediction docId={doc.id} page={page} />
          </details>
        </>
      ) : (
        <p>Choose a valid PDF page range.</p>
      )}
    </details>
  );
}
export function StudyHome({
  blocks,
  sessions,
  questions,
  recall,
}: {
  recall: number[];
  blocks: Block[];
  sessions: Map<string, Session>;
  questions: Map<string, Question>;
}) {
  const list = blocks.filter((b) => b.fa);
  const pending = list.find(
    (b) =>
      b.questionIds.length &&
      sessions.get(b.id)?.status !== "completed" &&
      b.fa?.ready,
  );
  const partial = list.find(
    (b) => !b.fa!.ready && !b.fa!.retest && !sessions.has(b.id),
  );
  const last = list.find((b) => !b.fa!.retest),
    fa = last?.fa;
  const p = progress(list, sessions, questions);
  const due = p.weak.filter((w) => w.due <= Date.now()).slice(0, 3);
  const held = list.flatMap((b) => b.fa!.held);
  const audit = list
    .slice()
    .reverse()
    .flatMap((b) => {
      const s = sessions.get(b.id);
      return !b.fa?.retest && s?.status === "completed"
        ? b.questionIds.flatMap((id) => {
            const q = questions.get(id);
            return q && s.items[id]?.answeredAt ? [{ q, s }] : [];
          })
        : [];
    });
  const [warmId] = useState(() => uid("fa"));
  const interrupted = list.find(
    (b) => b.fa!.retest && !b.fa!.ready && !sessions.has(b.id),
  );
  const [reading, bookmark] = useState<string>();
  useEffect(() => {
    if (!fa) return;
    void getOne("pdfDocs", fa.docId).then((d) => {
      if (
        d?.lastPage &&
        d.lastPage > fa.end &&
        d.updatedAt &&
        d.updatedAt > last!.createdAt
      )
        bookmark(
          "/pdf/?doc=" + encodeURIComponent(d.id) + "&page=" + d.lastPage,
        );
      else bookmark(undefined);
    });
  }, [fa, last]);
  return (
    <section className={card + " space-y-3 p-5"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-app-muted">
            First Aid · Step 1
          </p>
          <h2 className="text-xl font-semibold">
            {pending
              ? "Resume " + pending.title
              : partial
                ? "Finish preparing " + partial.title
                : fa
                  ? fa.name +
                    (reading
                      ? " · saved bookmark"
                      : fa.end < fa.pages
                        ? " · page " + (fa.end + 1)
                        : " · end of book")
                  : "Read a section, then test yourself"}
          </h2>
        </div>
        {pending ? (
          <Link className={btn.primary} href={examLink(pending)}>
            Resume quiz
          </Link>
        ) : partial ? (
          <Run block={partial} label="Continue generation" />
        ) : (
          <Link
            className={btn.primary}
            href={reading ?? (fa ? nextPage(fa) : "/pdf/")}
          >
            {fa ? "Continue reading" : "Open First Aid"}
          </Link>
        )}
      </div>
      {(pending || partial) && fa && (
        <Link className="underline" href={nextPage(fa)}>
          Skip for now · continue reading
        </Link>
      )}
      {fa && (
        <>
          <p className="text-sm">
            {p.read} pages read · {p.completed}/
            {list.filter((b) => !b.fa!.retest).length} sections tested ·{" "}
            {p.tested} objectives attempted ·{" "}
            {p.weak.filter((w) => w.stage === 4).length} through all retests
          </p>
          {due.length > 0 && !pending && (
            <Run
              label={"Optional warm-up · " + due.length + " fresh retests"}
              weak={due}
              block={
                interrupted ?? {
                  ...newSection({
                    ...fa,
                    ready: false,
                    firstReady: undefined,
                    retest: true,
                    held: [],
                    facts: [],
                    completedPages: [],
                    attempted: [],
                    target: due.length,
                  }),
                  id: warmId,
                }
              }
            />
          )}
          <details className="text-sm">
            <summary>Progress & misconception bank</summary>
            <p>
              Recall rated Good or Easy {recall.join("/")} · First attempts{" "}
              {p.correct}/{p.first} · Explained unaided {p.explained}/{p.checks}{" "}
              · Delayed application {p.passed}/{p.delayed}
            </p>
            <p>
              Flagged too hard ·{" "}
              {audit.filter(({ q, s }) => s.items[q.id]?.tooHard).length} · Too
              niche ·{" "}
              {audit.filter(({ q, s }) => s.items[q.id]?.tooNiche).length}
            </p>
            <FirstAidAudit items={audit} />
            <Link className="underline" href="/review/">
              Review recall cards
            </Link>
            {p.weak.map(({ q, item, due, stage }) => (
              <p className="mt-2" key={q.id}>
                <Link
                  className="underline"
                  href={examLink({ id: q.blockId } as Block) + "&q=" + q.id}
                >
                  {q.sourceFact.title}
                </Link>{" "}
                · {item.missReason ?? "uncertain"} ·{" "}
                {q.choices.find((c) => c.id === item.selected)?.text} →{" "}
                {q.choices.find((c) => c.id === q.correctChoiceId)?.text} ·{" "}
                {stage}/4 ·{" "}
                {isFinite(due)
                  ? new Date(due).toLocaleDateString()
                  : "retained"}
              </p>
            ))}
            <details>
              <summary>Untested objectives</summary>
              {list
                .filter((b) => !b.fa!.retest)
                .map((b) => {
                  const attempted = new Set(
                    b.questionIds
                      .filter((id) => sessions.get(b.id)?.items[id]?.selected)
                      .map((id) => questions.get(id)?.sourceFact.factId),
                  );
                  return (
                    <p key={b.id}>
                      {b.title} ·{" "}
                      {b
                        .fa!.facts.filter((f) => !attempted.has(f.id))
                        .map((f) => f.title)
                        .join(" · ") || "All attempted"}
                    </p>
                  );
                })}
            </details>
            {list
              .filter((b) => !b.fa!.retest)
              .map((b) => (
                <p className="mt-2" key={b.id}>
                  {b.title} · {b.questionIds.length} verified of{" "}
                  {b.fa!.facts.length} extracted ·{" "}
                  {b.fa!.firstReady
                    ? Math.round((b.fa!.firstReady - b.createdAt) / 1000) +
                      "s to first item"
                    : "pending"}{" "}
                  {b.questionIds.length > 0 && (
                    <Link className="underline" href={examLink(b)}>
                      Open
                    </Link>
                  )}
                </p>
              ))}
          </details>
        </>
      )}
      {held.length > 0 && (
        <details>
          <summary>
            {held.length} held for review · excluded from scoring
          </summary>
          {held.map(({ question: q, reason }, i) => (
            <details key={i}>
              <summary>{reason}</summary>
              {q && (
                <p>
                  {q.stem} {q.leadIn}{" "}
                  {q.choices.map((c) => c.id + ". " + c.text).join(" ")} · Key{" "}
                  {q.correctChoiceId} · Source {q.sourceFact.fact}
                </p>
              )}
            </details>
          ))}
        </details>
      )}
    </section>
  );
}
export function Finish({
  block,
  session,
  questions,
}: {
  block: Block;
  session: Session;
  questions: Question[];
}) {
  const fa = block.fa!;
  const correct = questions.filter(
    (q) => session.items[q.id]?.selected === q.correctChoiceId,
  ).length;
  const misses = questions.filter((q) => {
    const i = session.items[q.id];
    return (
      i?.selected &&
      (i.selected !== q.correctChoiceId || i.confidence === "low" || i.hinted)
    );
  });
  return (
    <section className="m-3 space-y-2 rounded-xl border border-ex-border p-4">
      <strong>
        {correct}/{questions.length} correct · {misses.length} to revisit
      </strong>
      <p>
        {fa.held.length} held out of scoring.{" "}
        {misses.length > 0 ? "Fresh retests start tomorrow." : ""}
      </p>
      {!fa.retest && fa.end < fa.pages && (
        <Link className={btn.primary} href={nextPage(fa)}>
          Read next section
        </Link>
      )}{" "}
      <Link href="/" className={btn.secondary}>
        Finish for today
      </Link>
    </section>
  );
}
export function ReviewIdea({
  q,
  item,
  update,
}: {
  q: Question;
  item: ItemState;
  update: (patch: Partial<ItemState>) => void;
}) {
  const href = sourceRefPdfHref(q.sourceFact.ref);
  const choice = q.explanation.choiceBreakdown.find(
    (c) => c.choiceId === item.selected,
  );
  const [prior, set] = useState<Question>();
  useEffect(() => {
    if (q.originalId) void getOne("questions", q.originalId).then(set);
  }, [q]);
  return (
    <div className="m-3 space-y-2 rounded-xl border border-ex-border p-4 text-sm">
      <strong>Big Ideas · {q.sourceFact.title}</strong>
      {href && (
        <Link className="ml-2 underline" href={href}>
          Reopen passage
        </Link>
      )}
      {prior && <p>Previously tested · {prior.leadIn}</p>}
      <Prediction
        q={q}
        page={q.sourceFact.ref?.pdfPage ?? 1}
        docId={q.sourceFact.ref?.docId ?? ""}
        selected={item.selected}
      />
      {choice && item.selected !== q.correctChoiceId && (
        <details>
          <summary>Why my choice failed</summary>
          {choice.text}
        </details>
      )}
      <p>
        {
          {
            knowledge: "Recall the missing fact in Review.",
            misread: "Find the decisive clue in the stem.",
            trap: "Contrast the two closest options.",
            second_guessed: "Identify the evidence that made you switch.",
          }[item.missReason ?? "trap"]
        }
      </p>
      {(["tooHard", "tooNiche", "hinted"] as const).map((k, i) => (
        <label key={k} className="mr-4">
          <input
            type="checkbox"
            checked={!!item[k]}
            onChange={(e) => update({ [k]: e.target.checked })}
          />{" "}
          {["Too hard", "Too niche", "Used a hint"][i]}
        </label>
      ))}
      <p>
        Could you explain the rule unaided?{" "}
        {[true, false].map((x) => (
          <button
            key={String(x)}
            className={item.explained === x ? btn.primary : btn.ghost}
            onClick={() => update({ explained: x })}
          >
            {x ? "Yes" : "Not yet"}
          </button>
        ))}
      </p>
    </div>
  );
}
