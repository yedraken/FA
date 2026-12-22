"use client";

// Radiology practice: pick a topic, read a short story, look at the film, commit to an answer, then compare.

import { useCallback, useEffect, useMemo, useState } from "react";
import { btn, input } from "@/components/ui/buttons";
import { fetchImageAsDataUrl } from "@/lib/ai/transport";
import { mediaCatalogue } from "@/lib/db/qbankDb";
import { sameStudy } from "@/lib/media/clinicalImages";
import { getMedia } from "@/lib/media/reservoir";
import type { MediaItem } from "@/lib/types";
import { casesFor, debriefText, filmPage, filmUrl, licenceUrl, RADIOLOGY_CASES, RADIOLOGY_TOPICS, type RadiologyCase, type RadiologyTopicId } from "@/lib/ward/radiologyCases";
import { StudyViewer } from "./StudyViewer";

type OwnKind = "cxr" | "ct" | "us" | "other";
type Deck = { kind: "cases"; topic: RadiologyTopicId | "all" } | { kind: "own"; group: OwnKind };
const OWN_LABEL: Record<OwnKind, string> = { cxr: "My chest X-rays", ct: "My CT scans", us: "My ultrasounds", other: "My other films" };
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

export function RadiologyPractice({ save, busy, close }: { save: (r: PracticeResult) => Promise<boolean>; busy: boolean; close: () => void }) {
  const [own, setOwn] = useState<MediaItem[]>([]);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [queue, setQueue] = useState<(RadiologyCase | MediaItem)[]>([]);
  const [at, setAt] = useState(0);

  useEffect(() => {
    let alive = true;
    void mediaCatalogue()
      .then((all) => alive && setOwn(all.filter((f) => f.kind === "radiology" && f.usage !== "teaching" && f.origin !== "generated_graph")))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const groups = useMemo(() => {
    const by = new Map<OwnKind, MediaItem[]>();
    for (const m of own) by.set(ownKind(m), [...(by.get(ownKind(m)) ?? []), m]);
    return by;
  }, [own]);

  const open = (d: Deck) => {
    setDeck(d);
    setQueue(shuffled<RadiologyCase | MediaItem>(d.kind === "cases" ? casesFor(d.topic) : (groups.get(d.group) ?? [])));
    setAt(0);
  };

  const topic = (label: string, about: string, count: number, d: Deck) => (
    <button key={label} type="button" className="rounded-xl border border-app-border bg-app-surface p-3 text-left hover:border-app-accent" onClick={() => open(d)}>
      <span className="flex items-baseline justify-between gap-2">
        <strong>{label}</strong>
        <span className="text-xs text-app-muted">{count}</span>
      </span>
      <span className="block text-xs text-app-muted">{about}</span>
    </button>
  );

  const item = queue[at];
  const label = !deck ? "" : deck.kind === "own" ? OWN_LABEL[deck.group] : deck.topic === "all" ? "Mixed cases" : RADIOLOGY_TOPICS.find((t) => t.id === deck.topic)!.label;

  return (
    <div className="min-w-0 space-y-3 rounded-xl bg-app-bg p-3" role="region" aria-label="Radiology practice">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="mr-auto">
          Radiology{label && ` · ${label}`}
          {deck && item && (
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

      {!deck && (
        <>
          <p>Pick a topic. Each case starts with the patient&apos;s story, so you know what you are looking for before you see the film.</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {RADIOLOGY_TOPICS.map((t) => topic(t.label, t.about, casesFor(t.id).length, { kind: "cases", topic: t.id }))}
            {topic("Mixed cases", "All topics in random order, as on a ward", RADIOLOGY_CASES.length, { kind: "cases", topic: "all" })}
            {(Object.keys(OWN_LABEL) as OwnKind[]).filter((k) => groups.has(k)).map((k) => topic(OWN_LABEL[k], "From your Reservoir, without a story", groups.get(k)!.length, { kind: "own", group: k }))}
          </div>
          <p className="text-xs text-app-muted">The films are real and come from Wikimedia Commons, so you need to be online. The stories are written for teaching.</p>
        </>
      )}

      {deck && !item && (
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

      {deck && item && <Film key={`${item.id}-${at}`} item={item} busy={busy} save={save} next={() => setAt((n) => n + 1)} />}
    </div>
  );
}

const isCase = (item: RadiologyCase | MediaItem): item is RadiologyCase => "story" in item;

function Film({ item, busy, save, next }: { item: RadiologyCase | MediaItem; busy: boolean; save: (r: PracticeResult) => Promise<boolean>; next: () => void }) {
  const c = isCase(item) ? item : null;
  const mine = isCase(item) ? null : item;
  const study = c ? c.study : STUDY[ownKind(mine!)];
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [answer, setAnswer] = useState("");
  const [shown, setShown] = useState(false);
  const [hint, setHint] = useState(false);

  const load = useCallback(async () => (c ? loadCaseFilm(c.file) : ((await getMedia(mine!.id))?.dataUrl ?? "")), [c, mine]);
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

  const source = c ? "Wikimedia Commons" : mine!.origin === "fa_pdf" ? "Textbook" : `Reservoir · ${mine!.origin} · authenticity unverified`;
  const reference = c ? debriefText(c) : [mine!.title, mine!.description, mine!.sourceRef, mine!.attribution].filter(Boolean).join("\n");
  const deed = c && licenceUrl(c.licence);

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
          <p>{c ? "This film couldn't be loaded. Check your connection, then try again." : "This film isn't stored on this device. Check your media sync."}</p>
          <div className="flex flex-wrap gap-2">
            {c && (
              <button
                type="button"
                className={btn.secondary}
                onClick={() => {
                  films.delete(c.file);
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
          <div>
            <strong>What the film shows</strong>
            <ul className="ml-5 list-disc space-y-1">
              {c.findings.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
          <p>
            <strong>How it fits.</strong> {c.fits}
          </p>
          <p>
            <strong>What next.</strong> {c.next}
          </p>
          <p>
            <strong>Watch out.</strong> {c.trap}
          </p>
          <p className="text-xs text-app-muted">
            Film:{" "}
            <a className="text-app-accent underline" href={filmPage(c.file)} target="_blank" rel="noreferrer">
              {c.author}, Wikimedia Commons
            </a>
            ,{" "}
            {deed ? (
              <a className="text-app-accent underline" href={deed} target="_blank" rel="license noreferrer">
                {c.licence}
              </a>
            ) : (
              c.licence
            )}
            . Teaching only: follow your local guidelines when treating patients.
          </p>
        </div>
      )}
      {shown && mine && <p className="whitespace-pre-wrap">{reference}</p>}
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
    </div>
  );
}
