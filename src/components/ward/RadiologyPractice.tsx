"use client";

// Radiology practice: pick a topic, read a short story, look at the film, commit to an answer, then compare.
// The learner's own labelled Reservoir films come first. A few ready-made online cases sit below them.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { btn, input } from "@/components/ui/buttons";
import { fetchImageAsDataUrl } from "@/lib/ai/transport";
import { mediaCatalogue } from "@/lib/db/qbankDb";
import { sameStudy } from "@/lib/media/clinicalImages";
import { getMedia } from "@/lib/media/reservoir";
import type { MediaItem } from "@/lib/types";
import { casesFor, debriefText, filmCredit, filmPage, filmUrl, licenceUrl, RADIOLOGY_CASES, RADIOLOGY_TOPICS, type CaseText, type RadiologyCase, type RadiologyTopicId } from "@/lib/ward/radiologyCases";
import { canLookAtFilms, canSortFilms, FILM_TOPICS, FILMS_PER_CALL, filmsToSort, isPractisable, loadFilmCases, rewriteCase, saveFilmCase, sortFilms, type FilmCase, type FilmTopicId } from "@/lib/ward/reservoirCases";
import { StudyViewer } from "./StudyViewer";

type OwnKind = "cxr" | "ct" | "us" | "other";
type Deck = { kind: "online"; topic: RadiologyTopicId | "all" } | { kind: "mine"; topic: FilmTopicId | "all" } | { kind: "unsorted"; group: OwnKind };
const OWN_LABEL: Record<OwnKind, string> = { cxr: "Chest X-rays", ct: "CT scans", us: "Ultrasounds", other: "Other films" };
const STUDY: Record<OwnKind, string> = { cxr: "Chest X-ray", ct: "CT", us: "Ultrasound", other: "Imaging" };
const ownKind = (m: MediaItem): OwnKind => (["cxr", "ct", "us"] as const).find((k) => sameStudy(m, k)) ?? "other";

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Films already fetched in this visit, so going back to one costs nothing. */
const films = new Map<string, string>();
async function loadCaseFilm(file: string): Promise<string> {
  const known = films.get(file);
  if (known) return known;
  const url = await filmUrl(file);
  // A copy in memory works with the full-screen viewer offline. If the browser refuses to copy it, show it directly.
  const src = (await fetchImageAsDataUrl(url).catch(() => "")) || url;
  films.set(file, src);
  return src;
}

export interface PracticeResult {
  score: number;
  answer: string;
  reference: string;
  source: string;
}

/** One film to practise on, wherever it came from */
interface Card {
  key: string;
  study: string;
  text: CaseText | null;
  typical?: string[];
  load: () => Promise<string>;
  /** Tries again after a failed load, for films that come from the internet */
  retry?: () => void;
  source: string;
  /** Kept with the saved attempt */
  reference: string;
  credit: ReactNode;
  mine?: MediaItem;
}

function onlineCard(c: RadiologyCase): Card {
  const deed = licenceUrl(c.licence);
  const link = "text-app-accent underline";
  return {
    key: c.id,
    study: c.study,
    text: c,
    load: () => loadCaseFilm(c.file),
    retry: () => films.delete(c.file),
    source: "Wikimedia Commons",
    reference: debriefText(c, filmCredit(c)),
    credit: (
      <>
        Film:{" "}
        <a className={link} href={filmPage(c.file)} target="_blank" rel="noreferrer">
          {c.author}, Wikimedia Commons
        </a>
        ,{" "}
        {deed ? (
          <a className={link} href={deed} target="_blank" rel="license noreferrer">
            {c.licence}
          </a>
        ) : (
          c.licence
        )}
        .
      </>
    ),
  };
}

function ownCard(m: MediaItem, c?: FilmCase): Card {
  const label = [m.title, m.description, m.sourceRef, m.attribution].filter(Boolean).join("\n");
  return {
    key: `${m.id}:${c?.story ?? ""}`,
    study: c?.study ?? STUDY[ownKind(m)],
    text: c ?? null,
    typical: c?.typical,
    load: async () => (await getMedia(m.id))?.dataUrl ?? "",
    source: m.origin === "fa_pdf" ? "Textbook" : `Reservoir · ${m.origin} · authenticity unverified`,
    reference: c ? debriefText(c, `Film: ${m.title}`) : label,
    credit: (
      <>
        <strong>Your label:</strong> {[m.title, m.description].filter(Boolean).join(". ")}
        {m.sourceRef && ` · ${m.sourceRef}`}
        {m.attribution && ` · ${m.attribution}`}
        {c && ". AI wrote the story and answer from this label."}
      </>
    ),
    mine: m,
  };
}

function Topic({ label, about, count, open }: { label: string; about: string; count: number; open: () => void }) {
  return (
    <button type="button" className="rounded-xl border border-app-border bg-app-surface p-3 text-left hover:border-app-accent" onClick={open}>
      <span className="flex items-baseline justify-between gap-2">
        <strong>{label}</strong>
        <span className="text-xs text-app-muted">{count}</span>
      </span>
      <span className="block text-xs text-app-muted">{about}</span>
    </button>
  );
}

const GRID = "grid gap-2 sm:grid-cols-2 lg:grid-cols-3";
const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).replace(/[.\s]*$/, ".");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function RadiologyPractice({ save, busy, close }: { save: (r: PracticeResult) => Promise<boolean>; busy: boolean; close: () => void }) {
  const [own, setOwn] = useState<MediaItem[]>([]);
  const [cases, setCases] = useState<Map<string, FilmCase>>(new Map());
  const [ready, setReady] = useState(false);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [queue, setQueue] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  const [job, setJob] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState("");
  const running = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    void Promise.all([mediaCatalogue(), loadFilmCases()])
      .then(([all, saved]) => {
        if (!alive) return;
        setOwn(all.filter(isPractisable));
        setCases(saved);
      })
      .catch(() => {})
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
      running.current?.abort();
    };
  }, []);

  const todo = useMemo(() => filmsToSort(own, cases), [own, cases]);
  const sorted = useMemo(() => own.filter((m) => cases.has(m.id) && !cases.get(m.id)!.leftOut), [own, cases]);
  const leftOut = own.filter((m) => cases.get(m.id)?.leftOut);
  const unsorted = own.filter((m) => !cases.has(m.id));
  const unlabelled = own.filter((m) => m.needsLabel && !cases.has(m.id)).length;
  const keep = (c: FilmCase) => setCases((all) => new Map(all).set(c.mediaId, c));

  const sort = async () => {
    const stop = new AbortController();
    running.current = stop;
    setNote("");
    setJob({ done: 0, total: todo.length });
    try {
      const r = await sortFilms(todo, { signal: stop.signal, onCase: keep, onProgress: (done) => setJob({ done, total: todo.length }) });
      if (r.missed) setNote(stop.signal.aborted ? `Stopped. ${plural(r.sorted, "film")} sorted so far.` : `${plural(r.missed, "film")} couldn't be sorted. ${r.error ?? "The AI skipped them."} Try again to finish.`);
    } catch (e) {
      if (!stop.signal.aborted) setNote(`Sorting stopped. ${(e as Error).message}`);
    } finally {
      running.current = null;
      setJob(null);
    }
  };

  const open = (d: Deck) => {
    const ids =
      d.kind === "online" ? casesFor(d.topic).map((c) => c.id) : d.kind === "mine" ? sorted.filter((m) => d.topic === "all" || cases.get(m.id)!.topic === d.topic).map((m) => m.id) : unsorted.filter((m) => ownKind(m) === d.group).map((m) => m.id);
    setDeck(d);
    setQueue(shuffled(ids));
    setAt(0);
  };

  const id = queue[at];
  const card = useMemo(() => {
    if (!deck || !id) return null;
    if (deck.kind === "online") return onlineCard(RADIOLOGY_CASES.find((c) => c.id === id)!);
    const m = own.find((x) => x.id === id);
    return m ? ownCard(m, deck.kind === "mine" ? cases.get(id) : undefined) : null;
  }, [deck, id, own, cases]);
  const topics = deck?.kind === "mine" ? FILM_TOPICS : RADIOLOGY_TOPICS;
  const title = !deck ? "" : deck.kind === "unsorted" ? OWN_LABEL[deck.group] : deck.topic === "all" ? "Mixed cases" : topics.find((t) => t.id === deck.topic)!.label;
  const calls = Math.ceil(todo.length / FILMS_PER_CALL);

  const leave = async (m: MediaItem, reason: string | undefined) => {
    const c = { ...cases.get(m.id)!, leftOut: reason };
    await saveFilmCase(c, m);
    keep(c);
  };
  const rewrite = async (m: MediaItem) => {
    const full = await getMedia(m.id);
    if (!full) throw new Error("This film isn't stored on this device.");
    const c = await rewriteCase(full, cases.get(m.id)!);
    await saveFilmCase(c, m);
    keep(c);
    if (c.leftOut) setAt((n) => n + 1);
  };

  return (
    <div className="min-w-0 space-y-3 rounded-xl bg-app-bg p-3" role="region" aria-label="Radiology practice">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="mr-auto">
          Radiology{title && ` · ${title}`}
          {deck && card && (
            <span className="ml-2 text-xs font-normal text-app-muted">
              {at + 1} of {queue.length}
            </span>
          )}
        </strong>
        {deck && (
          <button type="button" className={btn.ghost} onClick={() => setDeck(null)}>
            Change topic
          </button>
        )}
        <button type="button" className={btn.ghost} onClick={close}>
          Close
        </button>
      </div>

      {job && (
        <div className="space-y-1.5" role="status">
          <div className="flex items-center gap-2">
            <span className="mr-auto">
              Sorting your films: {job.done} of {job.total}
            </span>
            <button type="button" className={btn.ghost} onClick={() => running.current?.abort()}>
              Stop
            </button>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-app-border" role="progressbar" aria-label="Films sorted" aria-valuenow={job.done} aria-valuemax={job.total}>
            <div className="h-full bg-app-accent transition-[width]" style={{ width: `${(100 * job.done) / job.total}%` }} />
          </div>
        </div>
      )}

      {!deck && ready && (
        <>
          <section className="space-y-2" aria-label="Your films">
            <h3 className="font-semibold">Your films</h3>
            {!own.length && (
              <p>
                No radiology images in your Reservoir yet. Add some in the{" "}
                <Link className="text-app-accent underline" href="/media/">
                  Media library
                </Link>{" "}
                and they will show up here.
              </p>
            )}
            {todo.length > 0 && !job && (
              <div className="space-y-2 rounded-xl border border-app-border bg-app-surface p-3">
                <p>
                  <strong>{plural(todo.length, sorted.length ? "new film" : "film")} to sort.</strong> AI reads the labels you already have, puts each film under a topic and writes a short patient story to go with it. It doesn&apos;t send the pictures. This takes about {plural(calls, "AI call")}, once.
                </p>
                {canSortFilms() ? (
                  <button type="button" className={btn.primary} onClick={sort}>
                    Sort my films
                  </button>
                ) : (
                  <p>
                    Add an AI key in{" "}
                    <Link className="text-app-accent underline" href="/settings/">
                      Settings
                    </Link>{" "}
                    first.
                  </p>
                )}
              </div>
            )}
            {note && <p role="status">{note}</p>}
            {sorted.length > 0 && (
              <div className={GRID}>
                {FILM_TOPICS.map((t) => {
                  const n = sorted.filter((m) => cases.get(m.id)!.topic === t.id).length;
                  return n ? <Topic key={t.id} label={t.label} about={t.about} count={n} open={() => open({ kind: "mine", topic: t.id })} /> : null;
                })}
                <Topic label="Mixed cases" about="All your films in random order" count={sorted.length} open={() => open({ kind: "mine", topic: "all" })} />
              </div>
            )}
            {unsorted.length > 0 && !job && (
              <details>
                <summary className="cursor-pointer text-app-muted">Practise {plural(unsorted.length, "film")} without a story</summary>
                <div className={`mt-2 ${GRID}`}>
                  {(Object.keys(OWN_LABEL) as OwnKind[]).map((k) => {
                    const n = unsorted.filter((m) => ownKind(m) === k).length;
                    return n ? <Topic key={k} label={OWN_LABEL[k]} about="Not sorted yet" count={n} open={() => open({ kind: "unsorted", group: k })} /> : null;
                  })}
                </div>
              </details>
            )}
            {unlabelled > 0 && (
              <p className="text-xs text-app-muted">
                {plural(unlabelled, "film")} still {unlabelled === 1 ? "needs" : "need"} a label before sorting. You can do that in the{" "}
                <Link className="text-app-accent underline" href="/media/">
                  Media library
                </Link>
                .
              </p>
            )}
            {leftOut.length > 0 && (
              <details>
                <summary className="cursor-pointer text-app-muted">{plural(leftOut.length, "image")} left out</summary>
                <ul className="mt-2 space-y-1">
                  {leftOut.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center gap-2">
                      <span className="mr-auto">
                        {m.title} <span className="text-app-muted">· {cases.get(m.id)!.leftOut}</span>
                      </span>
                      {cases.get(m.id)!.diagnosis && cases.get(m.id)!.story && (
                        <button type="button" className={btn.ghost} onClick={() => void leave(m, undefined)}>
                          Put back
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
          <section className="space-y-2" aria-label="Ready-made cases">
            <h3 className="font-semibold">Ready-made cases</h3>
            <div className={GRID}>
              {RADIOLOGY_TOPICS.map((t) => (
                <Topic key={t.id} label={t.label} about={t.about} count={casesFor(t.id).length} open={() => open({ kind: "online", topic: t.id })} />
              ))}
              <Topic label="Mixed cases" about="All topics in random order, as on a ward" count={RADIOLOGY_CASES.length} open={() => open({ kind: "online", topic: "all" })} />
            </div>
            <p className="text-xs text-app-muted">These films come from Wikimedia Commons, so you need to be online. The stories are written for teaching.</p>
          </section>
        </>
      )}

      {deck && !card && (
        <div className="space-y-2">
          <p>You have been through every film in this topic.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} onClick={() => open(deck)}>
              Go again
            </button>
            <button type="button" className={btn.secondary} onClick={() => setDeck(null)}>
              Pick another topic
            </button>
          </div>
        </div>
      )}

      {deck && card && (
        <Film
          key={`${card.key}-${at}`}
          card={card}
          busy={busy}
          save={save}
          next={() => setAt((n) => n + 1)}
          fix={
            deck.kind === "mine" && card.mine
              ? {
                  leaveOut: async () => {
                    await leave(card.mine!, "You left it out");
                    setAt((n) => n + 1);
                  },
                  rewrite: () => rewrite(card.mine!),
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

/** For a story that doesn't suit its film */
function FixStory({ leaveOut, rewrite }: { leaveOut: () => Promise<void>; rewrite: () => Promise<void> }) {
  const [state, setState] = useState<"closed" | "open" | "working">("closed");
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<void>) => {
    setState("working");
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
      setState("open");
    }
  };
  if (state === "closed")
    return (
      <button type="button" className={btn.ghost} onClick={() => setState("open")}>
        Story doesn&apos;t match?
      </button>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={btn.secondary} disabled={state === "working"} onClick={() => run(rewrite)}>
        {state === "working" ? "Working…" : canLookAtFilms() ? "Send the picture to AI and rewrite" : "Write a new story"}
      </button>
      <button type="button" className={btn.ghost} disabled={state === "working"} onClick={() => run(leaveOut)}>
        Leave this film out
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function Film({ card, busy, save, next, fix }: { card: Card; busy: boolean; save: (r: PracticeResult) => Promise<boolean>; next: () => void; fix?: { leaveOut: () => Promise<void>; rewrite: () => Promise<void> } }) {
  const { study, text: c, source, reference } = card;
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [answer, setAnswer] = useState("");
  const [shown, setShown] = useState(false);
  const [hint, setHint] = useState(false);

  const load = useCallback(() => card.load(), [card]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    load()
      .then((s) => alive && (s ? setSrc(s) : setFailed(true)))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [load, attempt]);

  const reveal = (text: string) => {
    setAnswer(text);
    setShown(true);
  };

  return (
    <div className="space-y-3">
      {c ? (
        <div className="space-y-2 rounded-xl border border-app-border bg-app-surface p-3">
          <p>{c.story}</p>
          {c.obs && <p className="text-xs text-app-muted">{c.obs}</p>}
          <p>
            <strong>{c.study}.</strong> {c.question}
          </p>
        </div>
      ) : (
        <p>No story came with this film. Describe it as if you were phoning a radiologist.</p>
      )}

      {src ? (
        <>
          <img src={src} className="max-h-[60dvh] w-full rounded-lg bg-black object-contain" alt={`${study} to interpret`} onError={() => (setSrc(""), setFailed(true))} />
          <div className="flex flex-wrap items-center gap-2">
            <StudyViewer src={src} label={study} source={source} read={shown ? answer : undefined} submit={reveal} />
            {c && !hint && !shown && (
              <button type="button" className={btn.ghost} onClick={() => setHint(true)}>
                Where should I look?
              </button>
            )}
          </div>
        </>
      ) : failed ? (
        <div className="space-y-2" role="status">
          <p>{card.retry ? "This film couldn't be loaded. Check your connection, then try again." : "This film isn't stored on this device. Check your media sync."}</p>
          <div className="flex flex-wrap gap-2">
            {card.retry && (
              <button
                type="button"
                className={btn.secondary}
                onClick={() => {
                  card.retry?.();
                  setFailed(false);
                  setAttempt((n) => n + 1);
                }}
              >
                Try again
              </button>
            )}
            <button type="button" className={btn.ghost} onClick={next}>
              Skip this film
            </button>
          </div>
        </div>
      ) : (
        <p role="status" className="grid h-40 place-items-center rounded-lg bg-black text-sm text-white">
          Loading the film…
        </p>
      )}

      {hint && c && !shown && (
        <p className="rounded-lg border border-app-border bg-app-surface p-3">
          <strong>Where to look.</strong> {c.hint}
        </p>
      )}

      {src && (
        <>
          <textarea
            className={input}
            rows={3}
            value={answer}
            readOnly={shown}
            aria-label="Your interpretation"
            onChange={(e) => setAnswer(e.target.value)}
            placeholder={c ? "What do you see, what is the diagnosis, and what would you do next?" : "Record your interpretation"}
          />
          {!shown && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn.primary} disabled={!answer.trim()} onClick={() => setShown(true)}>
                Show the answer
              </button>
              <button type="button" className={btn.ghost} onClick={next}>
                Skip
              </button>
            </div>
          )}
        </>
      )}

      {shown && c && (
        <div className="space-y-3 rounded-xl border border-app-border bg-app-surface p-3" role="region" aria-label="Answer">
          <h3 className="text-base font-semibold">{c.diagnosis}</h3>
          <div hidden={!c.findings.length}>
            <strong>What the film shows</strong>
            <ul className="ml-5 list-disc space-y-1">
              {c.findings.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
          {!!card.typical?.length && (
            <p>
              <strong>Often seen too.</strong> {sentence(card.typical.join("; "))} These may not be on this film.
            </p>
          )}
          {[
            ["How it fits.", c.fits],
            ["What next.", c.next],
            ["Watch out.", c.trap],
          ].map(([label, words]) =>
            words ? (
              <p key={label}>
                <strong>{label}</strong> {words}
              </p>
            ) : null,
          )}
          <p className="text-xs text-app-muted">{card.credit} Teaching only: follow your local guidelines when treating patients.</p>
        </div>
      )}
      {shown && !c && <p className="whitespace-pre-wrap">{reference}</p>}
      {shown && (
        <div className="flex flex-wrap items-center gap-2">
          <span>How close were you?</span>
          {["Missed", "Partial", "Matched"].map((l, i) => (
            <button
              type="button"
              className={btn.secondary}
              key={l}
              disabled={busy}
              onClick={async () => {
                if (await save({ score: i * 50, answer, reference, source })) next();
              }}
            >
              {l}
            </button>
          ))}
        </div>
      )}
      {shown && fix && <FixStory {...fix} />}
    </div>
  );
}
