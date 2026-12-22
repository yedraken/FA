"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { FlashcardMaker, type FlashcardSourceMeta } from "@/components/notes/FlashcardMaker";
import { GuidelineCheckBadge, GuidelineStyleToggle } from "@/components/ui/GuidelineCheckBadge";
import { Markdown } from "@/components/ui/Markdown";
import { ClinicalLinksButton } from "@/components/ward/ClinicalLinksButton";
import { SourceAnchorLink } from "@/components/ui/SourceAnchorLink";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { hasKey, helperAiConfig } from "@/lib/ai/client";
import { callText } from "@/lib/ai/providers";
import { conceptId } from "@/lib/conceptStore";
import { getAll } from "@/lib/db/qbankDb";
import { hasClozeSyntax, revealClozeAnswer } from "@/lib/flashcards/medicalPipeline";
import { conceptLabel } from "@/lib/media/semantic";
import { NOTES_CHANGED_EVENT, allNotes, createNote, deleteFlashcard, deleteNote, titleFrom, updateFlashcard, updateNote } from "@/lib/notes";
import { PDF_HIGHLIGHTS_CHANGED_EVENT } from "@/lib/pdf/pdfHighlights";
import { formatInterval } from "@/lib/srs/fsrs";
import {
  COGNITIVE_LEVEL_META,
  FLASHCARD_DECKS,
  FLASHCARD_TIERS,
  deckOfFlashcard,
  type Flashcard,
  type FlashcardDeck,
  type FlashcardTier,
  type Note,
  type PdfDoc,
  type PdfHighlight,
  type Question,
  type SrsCard,
} from "@/lib/types";

type Filter = "all" | "inbox" | "starred" | "pdf" | "highlights" | "user" | "tutor" | "insight" | "ward";
const SOURCE_LABEL: Record<Note["source"], string> = { user: "My note", tutor: "Tutor reply", insight: "Insight", ward: "Ward", pdf: "PDF note" };

function displayConceptTitle(cid: string, sample: Note): string {
  if (cid.startsWith("concept:")) {
    const lbl = conceptLabel(cid.slice(8));
    return lbl.charAt(0).toUpperCase() + lbl.slice(1);
  }
  return sample.topic || sample.chapterTitle || sample.title || "General";
}

export default function NotesPage() {
  const [tab, setTab] = useState<"notes" | "cards">("notes");
  const [notesView, setNotesView] = useState<"feed" | "concepts">("feed");
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<PdfHighlight[]>([]);
  const [pdfDocs, setPdfDocs] = useState<Map<string, PdfDoc>>(new Map());
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [cards, setCards] = useState<Map<string, SrsCard>>(new Map());
  const [questions, setQuestions] = useState<Map<string, Question>>(new Map());
  const [filter, setFilter] = useState<Filter>("all");
  const [deckFilter, setDeckFilter] = useState<FlashcardDeck | "all">("all");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [maker, setMaker] = useState<{ open: boolean; note?: Note; sourceMeta?: FlashcardSourceMeta }>({ open: false });
  const [newNote, setNewNote] = useState("");
  const [condensingCid, setCondensingCid] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [n, hls, docs, fc, cs, qs] = await Promise.all([
      allNotes(),
      getAll("pdfHighlights").catch(() => [] as PdfHighlight[]),
      getAll("pdfDocs").catch(() => [] as PdfDoc[]),
      getAll("flashcards"),
      getAll("cards"),
      getAll("questions"),
    ]);
    setNotes(n);
    setHighlights(hls.sort((a, b) => b.createdAt - a.createdAt));
    setPdfDocs(new Map(docs.map((d) => [d.id, d])));
    setFlashcards(fc.sort((a, b) => b.createdAt - a.createdAt));
    setCards(new Map(cs.filter((c) => c.flashcardId).map((c) => [c.flashcardId!, c])));
    setQuestions(new Map(qs.map((q) => [q.id, q])));
  }, []);
  useEffect(() => {
    void load();
    window.addEventListener(NOTES_CHANGED_EVENT, load);
    window.addEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, load);
    return () => {
      window.removeEventListener(NOTES_CHANGED_EVENT, load);
      window.removeEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, load);
    };
  }, [load]);

  const inboxCount = useMemo(() => notes.filter((n) => !n.flashcardIds?.length).length, [notes]);

  const shown = useMemo(() => {
    if (filter === "highlights") return [];
    const needle = query.trim().toLowerCase();
    return notes.filter((n) => {
      if (filter === "inbox" && n.flashcardIds?.length) return false;
      if (filter === "starred" && !n.starred) return false;
      if (!["all", "inbox", "starred", "highlights"].includes(filter) && n.source !== filter) return false;
      if (needle && !`${n.title} ${n.text} ${n.topic ?? ""} ${n.chapterTitle ?? ""} ${(n.tags ?? []).join(" ")} ${n.sourceRef?.docName ?? ""}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [notes, filter, query]);

  const shownHighlights = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return highlights.filter((h) => {
      if (!needle) return true;
      const docName = pdfDocs.get(h.docId)?.name ?? "";
      return `${h.text} ${h.note ?? ""} ${docName}`.toLowerCase().includes(needle);
    });
  }, [highlights, pdfDocs, query]);

  const conceptSheets = useMemo(() => {
    const bySystem = new Map<string, Map<string, { cid: string; label: string; system: string; items: Note[] }>>();
    for (const n of shown) {
      const sys = n.system || "General / Unsorted";
      const cid = conceptId(n);
      if (!bySystem.has(sys)) bySystem.set(sys, new Map());
      const sysMap = bySystem.get(sys)!;
      if (!sysMap.has(cid)) {
        sysMap.set(cid, { cid, label: displayConceptTitle(cid, n), system: sys, items: [] });
      }
      sysMap.get(cid)!.items.push(n);
    }
    return [...bySystem.entries()]
      .sort(([a], [b]) => (a === "General / Unsorted" ? 1 : b === "General / Unsorted" ? -1 : a.localeCompare(b)))
      .map(([system, map]) => ({
        system,
        concepts: [...map.values()].sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label)),
      }));
  }, [shown]);

  const condenseConcept = async (sheet: { cid: string; label: string; system: string; items: Note[] }) => {
    if (!hasKey()) {
      openSettings();
      return;
    }
    setCondensingCid(sheet.cid);
    try {
      const combined = sheet.items
        .slice(0, 12)
        .map((n, i) => `${i + 1}. [${SOURCE_LABEL[n.source]}] ${n.title}: ${n.text}`)
        .join("\n\n")
        .slice(0, 6000);
      const pearl = await callText(helperAiConfig(), {
        label: "notes:condense-concept",
        system:
          "You are a senior attending physician distilling a clinician's scattered study notes into ONE razor-sharp, board-ready Concept Pearl. Output <= 110 words in markdown with 3 short bullets: (1) Mechanism/Rule, (2) Key Discriminator vs Mimic, (3) Action/Exam Trap. Preserve exact numbers, drugs, and facts from the notes; never invent unsupported details.",
        prompt: `Concept: ${sheet.label} (${sheet.system})\n\nNotes to distill:\n${combined}`,
        maxTokens: 600,
        thinkingBudget: 0,
        reasoningEffort: "low",
      });
      if (pearl.trim()) {
        await createNote({
          title: `${sheet.label} — Distilled Pearl`,
          text: pearl.trim(),
          source: "insight",
          topic: sheet.label,
          system: sheet.items[0]?.system,
          sourceRef: sheet.items.find((n) => n.sourceRef)?.sourceRef,
          tags: ["distilled-pearl"],
          starred: true,
        });
        setMsg(`Created distilled clinical pearl for ${sheet.label}.`);
        setTimeout(() => setMsg(null), 3500);
      }
    } catch (e) {
      setMsg((e as Error).message || "Could not condense notes.");
    } finally {
      setCondensingCid(null);
    }
  };

  const deckCounts = useMemo(() => {
    const c: Record<FlashcardDeck, number> = { qbank: 0, clinical_pearls: 0, my_insights: 0, ward_dominoes: 0 };
    for (const f of flashcards) c[deckOfFlashcard(f)]++;
    return c;
  }, [flashcards]);

  const shownCards = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return flashcards.filter((f) => {
      if (deckFilter !== "all" && deckOfFlashcard(f) !== deckFilter) return false;
      if (needle && !`${f.front} ${f.back} ${f.topic ?? ""} ${f.context ?? ""}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [flashcards, deckFilter, query]);

  const startEdit = (n: Note) => {
    setEditing(n.id);
    setEditText(n.text);
    setEditTitle(n.title);
  };

  const chip = (active: boolean) => `rounded-full px-3 py-1 text-sm ${active ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notes &amp; flashcards</h1>
          <p className="mt-1 text-sm text-app-muted">Your First Aid page notes, PDF highlights, ward debriefs, and living Concept Sheets — linked to FSRS flashcards.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GuidelineStyleToggle />
          <button className={chip(tab === "notes")} onClick={() => setTab("notes")}>
            Notes ({notes.length})
          </button>
          <button className={chip(tab === "cards")} onClick={() => setTab("cards")}>
            Flashcards ({flashcards.length})
          </button>
        </div>
      </div>
      {msg && <p className="rounded-lg bg-app-accent-soft px-3 py-2 text-sm text-app-accent">{msg}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {tab === "notes" && (
          <>
            <div className="inline-flex overflow-hidden rounded-lg border border-app-border bg-app-surface text-xs" role="group" aria-label="Notes layout">
              <button
                type="button"
                onClick={() => setNotesView("feed")}
                className={`px-2.5 py-1.5 font-semibold ${notesView === "feed" ? "bg-app-accent text-white" : "text-app-muted hover:text-app-text"}`}
              >
                Feed
              </button>
              <button
                type="button"
                onClick={() => {
                  setNotesView("concepts");
                  if (filter === "highlights") setFilter("all");
                }}
                className={`border-l border-app-border px-2.5 py-1.5 font-semibold ${notesView === "concepts" ? "bg-app-accent text-white" : "text-app-muted hover:text-app-text"}`}
              >
                Concept Sheets
              </button>
            </div>
            {(
              [
                ["all", "All"],
                ["inbox", `Inbox · 0 cards (${inboxCount})`],
                ["starred", "★ Starred"],
                ["pdf", "PDF Notes"],
                ["highlights", `PDF Highlights (${highlights.length})`],
                ["ward", "Ward"],
                ["user", "My notes"],
                ["tutor", "Tutor replies"],
                ["insight", "Insights"],
              ] as [Filter, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                className={chip(filter === id)}
                onClick={() => {
                  setFilter(id);
                  if (id === "highlights") setNotesView("feed");
                }}
              >
                {label}
              </button>
            ))}
          </>
        )}
        {tab === "cards" && (
          <>
            <button className={chip(deckFilter === "all")} onClick={() => setDeckFilter("all")}>
              All decks ({flashcards.length})
            </button>
            {FLASHCARD_DECKS.map((d) => (
              <button key={d.id} className={chip(deckFilter === d.id)} onClick={() => setDeckFilter(d.id)} title={d.hint}>
                {d.icon} {d.short} ({deckCounts[d.id]})
              </button>
            ))}
          </>
        )}
        <input className={`${inputBase} w-full max-w-xs sm:w-72`} placeholder="Search notes, concepts, chapters, #tags…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="flex-1" />
        {tab === "cards" && (
          <button className={btn.primary} onClick={() => setMaker({ open: true })}>
            + New flashcard
          </button>
        )}
      </div>

      {tab === "notes" ? (
        <>
          <div className={`${card} p-4`}>
            <textarea className={`${input} min-h-20`} placeholder="Write a free-standing note (markdown supported)…" value={newNote} onChange={(e) => setNewNote(e.target.value)} />
            <div className="mt-2 flex justify-end">
              <button
                className={btn.primary}
                disabled={!newNote.trim()}
                onClick={async () => {
                  await createNote({ text: newNote, source: "user" });
                  setNewNote("");
                }}
              >
                Save note
              </button>
            </div>
          </div>

          {filter === "highlights" ? (
            shownHighlights.length === 0 ? (
              <p className={`${card} px-5 py-8 text-center text-sm text-app-muted`}>
                No PDF highlights yet. Select text in <strong>PDF Library</strong> to highlight and annotate passages.
              </p>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {shownHighlights.map((hl) => {
                  const doc = pdfDocs.get(hl.docId);
                  const pLabel = hl.printedPage ?? hl.page;
                  const ref = { docId: hl.docId, docName: doc?.name ?? "PDF", pdfPage: hl.page, printedPage: hl.printedPage };
                  return (
                    <article key={hl.id} className={`${card} flex flex-col gap-2 p-4 text-sm`}>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-app-muted">
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold uppercase text-amber-700 dark:text-amber-300">
                          PDF Highlight
                        </span>
                        <SourceAnchorLink sourceRef={ref} titleHint={doc?.name} compact />
                        <span className="flex-1" />
                        <span>{new Date(hl.createdAt).toLocaleDateString()}</span>
                      </div>
                      <blockquote className="border-l-2 border-app-accent pl-3 text-sm text-app-text">{hl.text}</blockquote>
                      {hl.note && <p className="rounded bg-app-bg px-2.5 py-1.5 text-xs text-app-muted">Note: {hl.note}</p>}
                      <div className="mt-auto flex flex-wrap gap-2 pt-2 text-xs">
                        <button
                          type="button"
                          className={btn.ghost}
                          onClick={async () => {
                            await createNote({
                              title: titleFrom(hl.note || hl.text, `Highlight p.${pLabel}`),
                              text: hl.note ? `> ${hl.text}\n\n${hl.note}` : hl.text,
                              source: "pdf",
                              topic: doc?.name?.replace(/\.pdf$/i, ""),
                              sourceRef: ref,
                            });
                            setMsg(`Promoted highlight (p.${pLabel}) into Notes.`);
                            setTimeout(() => setMsg(null), 3000);
                          }}
                        >
                          Promote to Note
                        </button>
                        <button
                          type="button"
                          className={btn.ghost}
                          onClick={() =>
                            setMaker({
                              open: true,
                              sourceMeta: {
                                title: `Highlight · p.${pLabel}`,
                                topic: doc?.name?.replace(/\.pdf$/i, ""),
                                sourceRef: ref,
                                sourceType: "pdf",
                                parentSourceId: `${hl.docId}:hl:${hl.id}`,
                              },
                            })
                          }
                        >
                          Make flashcard
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : notesView === "concepts" ? (
            conceptSheets.length === 0 ? (
              <p className={`${card} px-5 py-8 text-center text-sm text-app-muted`}>No matching notes to group into Concept Sheets.</p>
            ) : (
              <div className="space-y-6">
                {conceptSheets.map((group) => (
                  <section key={group.system} className="space-y-3">
                    <h2 className="text-sm font-semibold uppercase tracking-wide text-app-muted">
                      {group.system} ({group.concepts.length} {group.concepts.length === 1 ? "concept" : "concepts"})
                    </h2>
                    <div className="grid gap-4 lg:grid-cols-2">
                      {group.concepts.map((sheet) => {
                        const firstRef = sheet.items.find((n) => n.sourceRef)?.sourceRef;
                        const totalCards = sheet.items.reduce((sum, n) => sum + (n.flashcardIds?.length ?? 0), 0);
                        return (
                          <article key={sheet.cid} className={`${card} flex flex-col gap-3 p-4`}>
                            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-app-border pb-2.5">
                              <div>
                                <h3 className="font-semibold text-app-text">{sheet.label}</h3>
                                <p className="text-xs text-app-muted">
                                  {sheet.items.length} note{sheet.items.length === 1 ? "" : "s"} · {totalCards} flashcard{totalCards === 1 ? "" : "s"}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {firstRef && <SourceAnchorLink sourceRef={firstRef} titleHint={sheet.label} compact />}
                                <Link
                                  href={`/ward/?topic=${encodeURIComponent(sheet.label)}&mode=speed_hx`}
                                  className={`${btn.ghost} px-2 py-1 text-xs`}
                                >
                                  3-min Ward
                                </Link>
                                <button
                                  type="button"
                                  disabled={condensingCid === sheet.cid}
                                  onClick={() => void condenseConcept(sheet)}
                                  className={`${btn.secondary} px-2.5 py-1 text-xs`}
                                >
                                  {condensingCid === sheet.cid ? "Distilling…" : "Condense into 1 pearl (AI)"}
                                </button>
                              </div>
                            </div>
                            <div className="space-y-2.5">
                              {sheet.items.map((n) => (
                                <div key={n.id} className="rounded-lg bg-app-bg/70 p-2.5 text-xs">
                                  <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-app-muted">
                                    <span className="rounded bg-app-surface px-1.5 py-0.5 font-semibold uppercase">{SOURCE_LABEL[n.source]}</span>
                                    {n.starred && <span className="text-amber-500">★</span>}
                                    <span className="font-medium text-app-text">{n.title}</span>
                                    <span className="flex-1" />
                                    <button type="button" className="text-app-accent hover:underline" onClick={() => setMaker({ open: true, note: n })}>
                                      {n.flashcardIds.length ? `${n.flashcardIds.length} card(s) +` : "Make card"}
                                    </button>
                                  </div>
                                  <Markdown text={n.text} className="text-xs [&_p:last-child]:mb-0" />
                                </div>
                              ))}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )
          ) : shown.length === 0 ? (
            <p className={`${card} px-5 py-8 text-center text-sm text-app-muted`}>
              {filter === "inbox"
                ? "Inbox zero — every note has at least one flashcard linked."
                : "No notes yet. Take page-linked notes while reading in PDF Library, save replies from the Socratic Tutor, or use ☆ Save debrief in the Ward."}
            </p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {shown.map((n) => {
                const q = n.questionId ? questions.get(n.questionId) : undefined;
                return (
                  <article key={n.id} className={`${card} flex min-w-0 flex-col overflow-hidden p-4`}>
                    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-app-muted">
                      <button onClick={() => void updateNote(n, { starred: !n.starred })} className={`text-base ${n.starred ? "text-amber-500" : "hover:text-app-text"}`} aria-label={n.starred ? "Unstar" : "Star"}>
                        {n.starred ? "★" : "☆"}
                      </button>
                      <span className={`rounded px-1.5 py-0.5 font-semibold uppercase tracking-wide ${n.source === "pdf" ? "bg-app-accent-soft text-app-accent" : "bg-app-bg"}`}>
                        {SOURCE_LABEL[n.source]}
                      </span>
                      {n.system && <span>{n.system}</span>}
                      {n.chapterTitle && <span className="max-w-[200px] truncate rounded bg-app-bg px-1.5 py-0.5 text-[11px] font-medium text-app-text" title={n.chapterTitle}>{n.chapterTitle}</span>}
                      <span className="flex-1" />
                      <span>{new Date(n.updatedAt).toLocaleDateString()}</span>
                    </div>
                    {editing === n.id ? (
                      <div className="space-y-2">
                        <input className={input} value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                        <textarea className={`${input} min-h-32`} value={editText} onChange={(e) => setEditText(e.target.value)} />
                        <div className="flex gap-2">
                          <button
                            className={btn.primary}
                            onClick={async () => {
                              await updateNote(n, { text: editText, title: editTitle || n.title });
                              setEditing(null);
                            }}
                          >
                            Save
                          </button>
                          <button className={btn.secondary} onClick={() => setEditing(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {!(n.source === "user" && n.text.replace(/^[\s#*_>-]+/, "").replace(/\s+/g, " ").startsWith(n.title.replace(/…$/, ""))) && <h3 className="mb-1.5 font-semibold">{n.title}</h3>}
                        <Markdown text={n.text} className="min-w-0 max-w-full text-sm [&_p:last-child]:mb-0" />
                        {n.tags && n.tags.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {n.tags.map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => setQuery(tag)}
                                className="rounded-full bg-app-bg px-2 py-0.5 text-[11px] font-medium text-app-muted hover:text-app-text"
                              >
                                #{tag}
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {editing !== n.id && (
                      <div className="mt-2">
                        <GuidelineCheckBadge
                          text={n.text}
                          title={n.title}
                          topic={n.topic}
                          compact
                          onApplyCorrection={async (corrected) => {
                            await updateNote(n, { text: corrected });
                            setMsg("Note updated with the AI rewrite. Check it against the guideline.");
                            setTimeout(() => setMsg(null), 3000);
                          }}
                        />
                      </div>
                    )}
                    <div className="mt-auto flex flex-wrap items-center gap-1 pt-3 text-sm">
                      {n.sourceRef && (
                        <SourceAnchorLink sourceRef={n.sourceRef} titleHint={n.chapterTitle || n.topic || n.title} compact />
                      )}
                      {n.topic && !n.chapterTitle && <span className="mr-2 truncate text-xs text-app-muted">Topic: {n.topic}</span>}
                      <span className="flex-1" />
                      {(n.topic || n.title) && <ClinicalLinksButton topic={n.topic || n.title} context={n.text.slice(0, 800)} system={n.system} questionId={n.questionId} />}
                      {q && (
                        <Link className={btn.ghost} href={`/exam/?id=${q.blockId}&q=${q.id}`} prefetch={false}>
                          Open question
                        </Link>
                      )}
                      <button className={btn.ghost} onClick={() => startEdit(n)}>
                        Edit
                      </button>
                      <button className={btn.ghost} onClick={() => setMaker({ open: true, note: n })}>
                        {n.flashcardIds.length ? `Flashcards (${n.flashcardIds.length}) +` : "Make flashcards"}
                      </button>
                      <button className={btn.ghost} onClick={() => void deleteNote(n.id)}>
                        Delete
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : shownCards.length === 0 ? (
        <p className={`${card} px-5 py-8 text-center text-sm text-app-muted`}>No flashcards in this deck yet. Make them from a note, Ward debrief, or write one with “+ New flashcard”.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {shownCards.map((f) => (
            <FlashcardRow key={f.id} f={f} card={cards.get(f.id)} />
          ))}
        </div>
      )}

      <FlashcardMaker
        open={maker.open}
        note={maker.note}
        sourceMeta={maker.sourceMeta}
        q={maker.note?.questionId ? questions.get(maker.note.questionId) : undefined}
        initialDeck={deckFilter !== "all" ? deckFilter : undefined}
        onClose={() => setMaker({ open: false })}
        onDone={(n) => {
          setMsg(`Added ${n} flashcard${n === 1 ? "" : "s"} to your review deck.`);
          setTimeout(() => setMsg(null), 3000);
        }}
      />
    </div>
  );
}

function FlashcardRow({ f, card: c }: { f: Flashcard; card?: SrsCard }) {
  const [edit, setEdit] = useState(false);
  const [front, setFront] = useState(f.front);
  const [back, setBack] = useState(f.back);
  const [pearl, setPearl] = useState(f.mechanismPearl ?? f.context ?? "");
  const [contrast, setContrast] = useState(f.distractorContrast ?? "");
  const [tier, setTier] = useState<FlashcardTier>(f.tier ?? "key_fact");
  const [deck, setDeck] = useState<FlashcardDeck>(deckOfFlashcard(f));
  const dueIn = c ? c.due - Date.now() : 0;
  const tierMeta = FLASHCARD_TIERS.find((t) => t.id === (f.tier ?? "key_fact"));
  const deckMeta = FLASHCARD_DECKS.find((d) => d.id === deckOfFlashcard(f));
  const isCloze = f.cardType === "cloze" || hasClozeSyntax(f.front);
  const clozeRevealed = isCloze ? revealClozeAnswer(f.front) : null;
  const cogMeta = f.cognitiveLevel ? COGNITIVE_LEVEL_META[f.cognitiveLevel] : undefined;
  const shownPearl = f.mechanismPearl || f.context;

  return (
    <div className={`${card} overflow-hidden p-4 text-sm`}>
      {edit ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <select
              className={`${inputBase} w-auto py-1 text-xs font-medium`}
              value={deck}
              aria-label="Flashcard deck"
              onChange={(e) => setDeck(e.target.value as FlashcardDeck)}
            >
              {FLASHCARD_DECKS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
            <select
              className={`${inputBase} w-auto py-1 text-xs font-medium`}
              value={tier}
              aria-label="Flashcard tier"
              onChange={(e) => setTier(e.target.value as FlashcardTier)}
            >
              {FLASHCARD_TIERS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <textarea className={`${input} min-h-16 text-xs`} value={front} onChange={(e) => setFront(e.target.value)} placeholder="Front or Cloze sentence…" />
          <textarea className={`${input} min-h-14 text-xs`} value={back} onChange={(e) => setBack(e.target.value)} placeholder="Short answer (1–8 words; blank for Cloze)" />
          <textarea className={`${input} min-h-14 text-xs`} value={pearl} onChange={(e) => setPearl(e.target.value)} placeholder="Mechanism pearl (1–2 sentences)…" />
          <textarea className={`${input} min-h-14 text-xs`} value={contrast} onChange={(e) => setContrast(e.target.value)} placeholder="Look-alike contrast sentence…" />
          <div className="flex gap-2">
            <button
              className={btn.primary}
              onClick={async () => {
                await updateFlashcard(f, {
                  front,
                  back,
                  cardType: hasClozeSyntax(front) ? "cloze" : "qa",
                  mechanismPearl: pearl.trim() || undefined,
                  context: pearl.trim() || undefined,
                  distractorContrast: contrast.trim() || undefined,
                  tier,
                  deck,
                });
                setEdit(false);
              }}
            >
              Save
            </button>
            <button className={btn.secondary} onClick={() => setEdit(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded bg-app-bg px-1.5 py-0.5 font-semibold text-app-text">
              {isCloze ? "Cloze" : "Q&A"}
            </span>
            {deckMeta && (
              <span className="rounded bg-app-bg px-1.5 py-0.5 font-semibold text-app-text">
                {deckMeta.short}
              </span>
            )}
            <span className="rounded bg-app-accent-soft px-1.5 py-0.5 font-semibold text-app-accent">
              {cogMeta?.label ?? tierMeta?.short ?? "Key Fact"}
            </span>
            {f.system && <span className="text-app-muted">{f.system}</span>}
          </div>
          {isCloze ? (
            <Markdown text={clozeRevealed!.revealedMarkdown} className="font-medium [&_p:last-child]:mb-0" />
          ) : (
            <>
              <div className="font-medium">{f.front}</div>
              <div className="mt-1 border-t border-app-border pt-1 font-semibold text-app-accent">{f.back}</div>
            </>
          )}
          {shownPearl && (
            <div className="mt-1.5 rounded-md bg-app-bg px-2.5 py-1.5 text-xs text-app-muted">
              <strong className="text-app-text">Pearl:</strong> {shownPearl}
            </div>
          )}
          {f.distractorContrast && (
            <div className="mt-1 rounded-md bg-app-amber-soft/50 px-2.5 py-1.5 text-xs text-app-text">
              <strong className="text-app-amber">Contrast:</strong> {f.distractorContrast}
            </div>
          )}
          {f.tags && f.tags.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {f.tags.map((t) => (
                <span key={t} className="rounded-full border border-app-border bg-app-bg px-2 py-0.5 text-[10px] text-app-muted">
                  {t}
                </span>
              ))}
            </div>
          )}
          <div className="mt-2">
            <GuidelineCheckBadge
              text={`Q: ${f.front}\nA: ${f.back || clozeRevealed?.answers.join(", ") || ""}`}
              topic={f.topic}
              context={shownPearl}
              compact
              onApplyCorrection={async (corrected) => {
                await updateFlashcard(f, { back: corrected });
                setBack(corrected);
              }}
            />
          </div>
        </>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-app-muted">
        {c && <span>{c.state} · {dueIn <= 0 ? "due now" : `due in ${formatInterval(dueIn)}`}</span>}
        {f.sourceType && <span className="uppercase opacity-80">· {f.sourceType}</span>}
        {f.topic && <span className="truncate">· {f.topic}</span>}
        <SourceAnchorLink sourceRef={f.sourceRef} titleHint={f.topic} compact />
        <span className="flex-1" />
        <button className="hover:text-app-text" onClick={() => setEdit(true)}>
          Edit
        </button>
        <button className="hover:text-app-bad" onClick={() => void deleteFlashcard(f)}>
          Delete
        </button>
      </div>
    </div>
  );
}
