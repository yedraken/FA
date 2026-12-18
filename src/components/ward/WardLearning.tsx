"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { btn, card, input } from "@/components/ui/buttons";
import { levels, profile, replay, teaching } from "@/lib/ward/continuity";
import { allEncounters, putEncounter } from "@/lib/ward/store";
import { startEncounterInBackground } from "@/lib/ward/backgroundRunner";
import type { WardEncounter as Case } from "@/lib/ward/types";
import { Team } from "./Team";
import { uid } from "@/lib/util/id";
import { mediaCatalogue } from "@/lib/db/qbankDb";
import { getMedia } from "@/lib/media/reservoir";
import { CASCADE_ECG_MAP } from "@/lib/media/cascadeEcg";
import { InteractiveCascadeEcg } from "./EcgViewerModal";
import { StudyViewer } from "./StudyViewer";
import type { MediaItem } from "@/lib/types";
import { sameStudy } from "@/lib/media/clinicalImages";
const catalogue = Object.values(CASCADE_ECG_MAP);
const pick = (n: number, old = -1) =>
  n <= 1
    ? 0
    : old < 0
      ? Math.floor(Math.random() * n)
      : (old + 1 + Math.floor(Math.random() * (n - 1))) % n;
const exercises = [
  "ECG",
  "Radiology",
  "Deterioration",
  "Investigations",
  "Medication reconciliation",
  "SBAR",
  "Management",
  "History",
];
export function Practice({
  all,
  reload,
}: {
  all: Case[];
  reload: () => Promise<void>;
}) {
  const [skill, K] = useState(""),
    [idx, J] = useState(0),
    [pool, F] = useState<MediaItem[]>([]),
    [film, H] = useState<MediaItem>(),
    [answer, A] = useState(""),
    [shown, V] = useState(false),
    [notice, N] = useState(""),
    [busy, B] = useState(false);
  const [attempt, restart] = useState(0);
  async function online() {
    B(true);
    N("Finding an online teaching example…");
    try {
      const { searchWikimediaImages } =
        await import("@/lib/media/onlineSearch");
      const { fetchImageAsDataUrl } = await import("@/lib/ai/transport");
      const hits = (
        await searchWikimediaImages(
          [
            "chest radiograph",
            "chest x-ray",
            "abdominal CT scan",
            "head CT scan",
          ][pick(4)],
          "radiology",
        )
      ).filter(
        (x) =>
          x.thumbUrl &&
          x.description &&
          !/annotated|labelled|diagram|illustration|schematic/i.test(x.title),
      );
      const hit = hits[pick(hits.length)];
      if (!hit) throw Error();
      const dataUrl = await fetchImageAsDataUrl(hit.thumbUrl);
      if (!dataUrl) throw Error();
      H({
        id: hit.id,
        title: hit.title,
        origin: "wikimedia",
        description: hit.description,
        sourceRef: hit.pageUrl,
        attribution: hit.attribution + " " + hit.license,
        kind: "radiology",
        tags: [],
        system: "Multisystem",
        width: hit.width || 0,
        height: hit.height || 0,
        dataUrl,
        createdAt: Date.now(),
      });
      N(
        "Online example · check the source after revealing. Labels may be visible.",
      );
    } catch {
      N("Online image unavailable. Use an image from Reservoir or retry.");
    } finally {
      B(false);
    }
  }
  const rows = profile(all),
    weak = rows[0]?.skill;
  const cases = all
    .filter((e) => e.truth && e.evaluation)
    .sort(
      (a, b) =>
        (a.evaluation?.skills?.[skill] ?? 101) -
        (b.evaluation?.skills?.[skill] ?? 101),
    );
  const e = cases[idx % cases.length],
    t = e?.truth;
  const entry = catalogue[idx % catalogue.length];
  const ecg = skill === "ECG",
    radio = skill === "Radiology";
  function start(s: string) {
    restart((x) => x + 1);
    K(s);
    V(false);
    A("");
    N("");
    H(undefined);
    J(
      pick(
        s === "ECG"
          ? catalogue.length
          : s === "Radiology"
            ? pool.length
            : Math.min(5, cases.length),
        skill === s ? idx : -1,
      ),
    );
  }
  useEffect(() => {
    let alive = true;
    if (radio)
      void mediaCatalogue()
        .then(async (a) => {
          const films = a.filter(
            (f) =>
              f.kind === "radiology" &&
              f.usage !== "teaching" &&
              f.origin !== "generated_graph",
          );
          if (!alive) return;
          F(films);
          if (!films.length) {
            N(
              "Add an unlabelled radiology image with a description in Reservoir to begin.",
            );
            return;
          }
          const full = await getMedia(films[idx % films.length].id);
          if (alive) {
            H(full);
            if (!full?.dataUrl)
              N("Image unavailable on this device. Check your media sync.");
          }
        })
        .catch(() => {
          if (alive) N("Unable to load Reservoir.");
        });
    return () => {
      alive = false;
    };
  }, [radio, idx, attempt]);
  const study =
    film && (["cxr", "ct", "us"].find((k) => sameStudy(film, k)) ?? "imaging");
  const source = ecg
    ? "Simulated ECG"
    : film
      ? film.origin === "fa_pdf"
        ? "Textbook"
        : "Reservoir · " + film.origin + " · authenticity unverified"
      : "Past encounter";
  const prompt: Record<string, string> = {
    Deterioration: "20 s · Identify the most concerning trend",
    Investigations: "60 s · Select the next investigation",
    "Medication reconciliation": "60 s · Review the medication list for risk",
    SBAR: "90 s · Present an SBAR",
    Management: "2 min · Prioritise immediate actions",
    History: "3 min · Write a focused history plan",
  };
  const reference = ecg
    ? [entry.label, ...entry.keyClues, entry.teachingSummary].join("\n")
    : radio
      ? [film?.title, film?.description, film?.sourceRef, film?.attribution]
          .filter(Boolean)
          .join("\n")
      : t
        ? [
            skill === "Investigations"
              ? t.results.map((r) => r.order).join(", ")
              : skill === "History"
                ? t.history
                    .filter((h) => h.highYield)
                    .map((h) => h.topic)
                    .join(", ")
                : skill === "Medication reconciliation"
                  ? t.dangerousActions.join(", ")
                  : t.keyActions.join(", "),
            e.evaluation?.improvements[0],
            e.evaluation?.debrief,
          ].join("\n")
        : "";
  async function rate(score: number) {
    B(true);
    try {
      const now = Date.now();
      await putEncounter({
        id: uid("practice"),
        status: "done",
        topic: skill,
        system: "Multisystem",
        exam: "step2ck",
        mode: "synthesis",
        modifier: "clean",
        turns: [],
        orders: [],
        clockMin: 0,
        createdAt: now,
        updatedAt: now,
        practice: { skill, answer, reference, source },
        evaluation: {
          score,
          skills: { [skill]: score },
          diagnosisCorrect: false,
          missedMustNotMiss: [],
          efficiency: 0,
          safetyIssues: [],
          strengths: [],
          improvements: [],
          debrief: reference,
        },
      });
      await reload();
      start(skill);
      N("Self-assessment saved");
    } catch {
      N("Could not save. Please retry.");
    } finally {
      B(false);
    }
  }
  return (
    <section
      className={card + " min-w-0 space-y-3 p-4 text-sm [&_button]:min-h-11"}
    >
      <div className="grid grid-cols-2 items-center gap-2 sm:flex">
        <strong className="col-span-2 mr-auto text-base">
          Skills practice
        </strong>
        {exercises.slice(0, 2).map((s) => (
          <button
            type="button"
            className={btn.primary}
            disabled={busy}
            key={s}
            onClick={() => start(s)}
          >
            Practice {s}
          </button>
        ))}
      </div>
      <details>
        <summary className="cursor-pointer py-2">
          Quick drills from previous cases
        </summary>
        <div className="flex flex-wrap gap-2">
          {exercises.slice(2).map((s) => (
            <button
              className={btn.ghost}
              key={s}
              disabled={busy}
              onClick={() => start(s)}
            >
              {s}
            </button>
          ))}
        </div>
      </details>
      {radio && !film && (
        <button
          className={btn.ghost}
          disabled={busy}
          onClick={() => void online()}
        >
          Try a Wikimedia example
        </button>
      )}
      {skill && (
        <div className="min-w-0 space-y-3 rounded-xl bg-app-bg p-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="mr-auto">
              {skill} · {source}
            </strong>
            <button
              className={btn.ghost}
              disabled={busy}
              onClick={() => start(skill)}
            >
              Skip
            </button>
            <button className={btn.ghost} disabled={busy} onClick={() => K("")}>
              Close
            </button>
          </div>
          {notice && <p role="status">{notice}</p>}
          {ecg ? (
            <InteractiveCascadeEcg
              key={entry.id}
              spec={{
                kind: "ecg",
                preset: "normal_sinus",
                cascadeId: entry.id,
              }}
              allowTeachingOverlays={shown}
            />
          ) : radio ? (
            film?.dataUrl ? (
              <>
                <img
                  src={film.dataUrl}
                  className="max-h-[50dvh] w-full bg-black object-contain"
                  alt="Practice study"
                />
                <StudyViewer
                  key={film.id + attempt}
                  src={film.dataUrl}
                  label={
                    (
                      {
                        cxr: "Chest X-ray",
                        ct: "CT",
                        us: "Ultrasound",
                      } as Record<string, string>
                    )[study!] || "Imaging"
                  }
                  source={source}
                  read={shown ? answer : undefined}
                  submit={(s) => {
                    A(s);
                    V(true);
                  }}
                />
              </>
            ) : (
              <a className="text-app-accent" href="/media/">
                Open Reservoir
              </a>
            )
          ) : t ? (
            <>
              <p>{prompt[skill]}</p>
              <p>{t.handoff}</p>
              {skill === "Medication reconciliation" && (
                <p>{t.meds.join(", ")}</p>
              )}
              {["SBAR", "Management", "Deterioration"].includes(skill) &&
                e.vitalsLog?.map((v, i) => (
                  <p key={i}>
                    +{v.atMin} min · HR {v.hr} · BP {v.bp} · RR {v.rr} · SpO₂{" "}
                    {v.spo2}%
                  </p>
                ))}
            </>
          ) : (
            <p>Finish a Ward case to unlock this drill.</p>
          )}
          {(ecg || (radio ? film?.dataUrl : t)) && (
            <>
              <textarea
                className={input}
                value={answer}
                readOnly={shown}
                onChange={(e) => A(e.target.value)}
                placeholder="Record your independent interpretation"
              />
              {shown ? (
                <>
                  <p className="whitespace-pre-wrap">{reference}</p>
                  <p>Self-assessment · compare with the teaching reference</p>
                  {["Missed", "Partial", "Matched"].map((l, i) => (
                    <button
                      className={btn.ghost}
                      key={l}
                      disabled={busy}
                      onClick={() => void rate(i * 50)}
                    >
                      {l}
                    </button>
                  ))}
                </>
              ) : (
                <button
                  className={btn.primary}
                  disabled={!answer.trim()}
                  onClick={() => V(true)}
                >
                  Reveal reference
                </button>
              )}
            </>
          )}
        </div>
      )}
      {weak && (
        <details>
          <summary className="cursor-pointer">
            Recommended focus · {weak}
          </summary>
          <p>
            Recent graded cases and self-assessments · weighted by recency,
            difficulty and hints
          </p>
          {rows.map((r) => (
            <div
              key={r.skill}
              className="flex flex-wrap items-center gap-2 border-b border-app-border py-2"
            >
              <strong className="mr-auto">{r.skill}</strong>
              <meter min="0" max="100" value={r.score} />
              {r.score}% {r.trend > 0 ? "↑" : r.trend < 0 ? "↓" : "–"} · {r.n}{" "}
              attempts · {r.contexts} contexts · {r.misses} below 60%
            </div>
          ))}
          <button
            className={btn.ghost}
            onClick={() =>
              start(exercises.includes(weak) ? weak : "Management")
            }
          >
            Targeted drill
          </button>
        </details>
      )}
    </section>
  );
}

export function DecisionReview({
  e,
  save,
}: {
  e: Case;
  save: (e: Case) => Promise<void>;
}) {
  const router = useRouter(),
    v = e.evaluation;
  const [error, E] = useState(""),
    [busy, B] = useState(false);
  async function open(run: () => Promise<Case | null>) {
    B(true);
    try {
      const next = await run();
      if (next) router.replace("/ward/?id=" + next.id);
      else E("Case unavailable. Check AI settings or try again.");
    } catch {
      E("Could not start. Please retry.");
    } finally {
      B(false);
    }
  }
  if (!v || !e.truth) return null;
  const weak = profile([e])[0]?.skill || "clinical judgement";
  const dx = e.truth.diagnosis;
  const options = [
    [
      "Similar case",
      dx,
      "Same diagnosis, different history, setting and decisive tests.",
    ],
    [
      "Different system",
      "Undifferentiated acute admission",
      "Use a different organ system from " + dx,
    ],
    [
      "Mimic",
      e.truth.ddx.mimics[0] || e.truth.chiefComplaint,
      "Resemble " + dx + " but require a different diagnosis.",
    ],
    ["Increase difficulty", dx, "Add competing pathology and time pressure."],
    [
      "Returning patient",
      dx,
      "Related follow-up admission for the same patient (" +
        e.truth.age +
        " " +
        e.truth.sex +
        ").",
    ],
  ];
  return (
    <fieldset
      disabled={busy}
      className={card + " min-w-0 space-y-2 p-4 text-sm [&_button]:min-h-11"}
    >
      <strong className="text-lg">Decision review · {v.score}/100</strong>
      <p>
        Missed · {v.safetyIssues[0] || v.improvements[0] || "No gap flagged"}
      </p>
      <p>Understood · {v.strengths[0] || "See full debrief"}</p>
      <p>
        Recognise sooner · {v.faster || v.improvements[1] || v.improvements[0]}
      </p>
      {Object.entries(v.skills || {}).map(([s, n]) => (
        <div key={s}>
          {s} <meter min={0} max={100} value={n} /> {n}%
        </div>
      ))}
      <details>
        <summary className="cursor-pointer py-2">
          Timeline · {e.turns.length} entries
        </summary>
        {e.turns.map((t, i) => {
          const d = v.decisions?.find((x) => x.index === i),
            cp = e.checkpoints?.[i];
          return (
            <details
              key={t.id}
              className="break-words border-t border-app-border py-2"
            >
              <summary className="cursor-pointer">
                +{t.atMin} · {t.input}{" "}
                {t.coach?.help ? " · assisted" : t.signal || ""}
              </summary>
              {cp && (
                <p>
                  Before · HR {cp.revealedVitals?.hr} · BP{" "}
                  {cp.revealedVitals?.bp} · {cp.preTestDdx?.leading} ·{" "}
                  {cp.orders
                    .map((o) => e.orders.find((a) => a.id === o.id)?.label)
                    .join(", ")}
                </p>
              )}
              <p>{t.reply}</p>
              <p>
                {t.safety ||
                  v.turnSignals?.find((s) => s.turnIndex === i)?.reason}
              </p>
              {d && (
                <>
                  <p>{d.why}</p>
                  <p>Alternative · {d.alternative}</p>
                  <p>Impact · {d.impact}</p>
                </>
              )}
              {cp && (
                <button
                  className={btn.ghost}
                  onClick={() => void open(() => putEncounter(replay(e, i)))}
                >
                  Retry from here
                </button>
              )}
            </details>
          );
        })}
      </details>
      <details>
        <summary className="cursor-pointer py-2">
          Discuss with registrar
        </summary>
        <Team e={e} save={save} busy={busy} />
      </details>
      <div className="flex flex-wrap gap-2">
        <button
          className={btn.primary}
          onClick={() => void open(() => putEncounter(replay(e)))}
        >
          Exact retry
        </button>
        {options.map(([label, topic, challenge], i) => (
          <button
            key={label}
            className={btn.ghost}
            onClick={() =>
              void open(() =>
                startEncounterInBackground({
                  topic,
                  challenge,
                  exam: e.exam,
                  mode: "disclosure",
                  modifier: "realistic",
                  blindedTopic: true,
                  blindSpotFocus: weak,
                  previousId: i === 4 ? e.id : undefined,
                  level:
                    i === 3
                      ? levels[
                          Math.min(3, levels.indexOf(e.level || "FY1") + 1)
                        ]
                      : e.level,
                  style: e.style,
                }),
              )
            }
          >
            {label}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
