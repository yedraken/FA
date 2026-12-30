// Fills in missing or wrong-typed required fields when a record is read or saved, so one incomplete record (an old
// backup, a half-finished sync, a hand-edited file) can't take down a whole page. Healthy records are returned as is.

type Rec = Record<string, unknown>;

const isObject = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const sameKind = (a: unknown, b: unknown) =>
  Array.isArray(b) ? Array.isArray(a) : isObject(b) ? isObject(a) : typeof a === typeof b && !(typeof a === "number" && !Number.isFinite(a));

function fill(rec: Rec, defaults: Rec): Rec {
  let out = rec;
  for (const key of Object.keys(defaults)) {
    const want = defaults[key];
    let value = rec[key];
    if (!sameKind(value, want)) value = Array.isArray(want) ? [] : isObject(want) ? { ...want } : want;
    else if (isObject(want)) value = fill(value as Rec, want);
    if (value !== rec[key]) {
      if (out === rec) out = { ...rec };
      out[key] = value;
    }
  }
  return out;
}

/** Keeps only the entries that are objects. Returns the same array when nothing had to go. */
function objectsOnly(rec: Rec, key: string): Rec {
  const list = rec[key] as unknown[];
  return list.every(isObject) ? rec : { ...rec, [key]: list.filter(isObject) };
}

const DEFAULTS: Record<string, Rec> = {
  notes: { title: "Untitled note", text: "", source: "user", starred: false, createdAt: 0, updatedAt: 0, flashcardIds: [] },
  flashcards: { front: "", back: "", createdAt: 0 },
  questions: {
    blockId: "",
    createdAt: 0,
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    system: "Multisystem",
    yieldTag: "Pathophys",
    stem: "",
    leadIn: "",
    choices: [],
    correctChoiceId: "",
    explanation: { walkthrough: "", comparisonTable: "", choiceBreakdown: [], educationalObjective: "", faFactTag: "" },
    sourceFact: { title: "Untitled topic", fact: "" },
    qualityFlags: [],
  },
  blocks: { title: "Untitled block", createdAt: 0, questionIds: [], settings: {}, kind: "generated" },
  sessions: { mode: "tutor", status: "in_progress", currentIndex: 0, startedAt: 0, items: {} },
  cards: { questionId: "", createdAt: 0, due: 0, stability: 0, difficulty: 0, state: "new", step: 0, reps: 0, lapses: 0, origin: "manual", suspended: false },
  reviewLogs: { cardId: "", questionId: "", rating: 3, reviewedAt: 0, elapsedDays: 0, scheduledDays: 0, stateBefore: "review" },
  pdfHighlights: { docId: "", page: 1, color: "yellow", text: "", rects: [], createdAt: 0, updatedAt: 0 },
  tutorThreads: { messages: [], updatedAt: 0 },
};
const SESSION_ITEM: Rec = { struck: [], flagged: false, highlights: {}, submitted: false, timeSpentMs: 0 };

export function repairRecord<T>(store: string, value: T): T {
  const defaults = DEFAULTS[store];
  if (!defaults || !isObject(value)) return value;
  let rec = fill(value, defaults);
  if (store === "questions") {
    rec = objectsOnly(rec, "choices");
    const explanation = objectsOnly(rec.explanation as Rec, "choiceBreakdown");
    if (explanation !== rec.explanation) rec = { ...rec, explanation };
  }
  if (store === "notes" && rec.tags !== undefined && !Array.isArray(rec.tags)) rec = { ...rec, tags: undefined };
  if (store === "sessions") {
    const repairItems = (items: Rec): Rec => {
      let next = items;
      for (const id of Object.keys(items)) {
        const item = fill(isObject(items[id]) ? (items[id] as Rec) : {}, SESSION_ITEM);
        if (item !== items[id]) {
          if (next === items) next = { ...items };
          next[id] = item;
        }
      }
      return next;
    };
    const items = rec.items as Rec;
    const next = repairItems(items);
    if (next !== items) rec = { ...rec, items: next };
    if (Array.isArray(rec.attemptHistory)) {
      const cleaned = (rec.attemptHistory as unknown[])
        .filter(isObject)
        .map((a) => {
          const rawItems = isObject(a.items) ? (a.items as Rec) : {};
          const rep = repairItems(rawItems);
          return rep === a.items ? a : { ...a, items: rep };
        });
      if (cleaned.length !== rec.attemptHistory.length || cleaned.some((a, i) => a !== (rec.attemptHistory as unknown[])[i])) {
        rec = { ...rec, attemptHistory: cleaned };
      }
    }
  }
  // Cards saved from the guideline check used to claim more than an AI opinion can support.
  if (store === "flashcards" && (rec.front as string).startsWith("Guideline-verified pearl"))
    rec = { ...rec, front: (rec.front as string).replace("Guideline-verified pearl", "AI-checked pearl") };
  return rec as T;
}

export function repairAll<T>(store: string, values: T[]): T[] {
  return DEFAULTS[store] ? values.filter(isObject).map((v) => repairRecord(store, v as T)) : values;
}
