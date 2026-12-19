import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { gradeImage, imagePlacement } from "../src/lib/media/relevance";
import {
  acceptanceRate,
  getImageStrictness,
  imageVerdictStats,
  recordImageVerdict,
  resetImageVerdictStats,
  setImageStrictness,
} from "../src/lib/media/imageStats";
import {
  bumpFigureProgress,
  explanationFigure,
  figureProgressText,
  pickVerifiedFigure,
  withFigure,
  type FigurePickerDeps,
} from "../src/lib/media/figurePicker";
import type { ImageTriageResult } from "../src/lib/media/reservoir";
import type { MediaItem, Question } from "../src/lib/types";

const reply = (over: Record<string, unknown>) => ({
  scores: [35, 25, 15, 10, 10, 5],
  exactMatch: true,
  misleading: false,
  placement: "explanation",
  clinicalFinding: false,
  answerLabels: false,
  ...over,
});

test("strict grading is unchanged: exact explanation accepted, near-miss rejected", () => {
  assert.deepEqual(gradeImage(reply({})).placement, "explanation");
  const near = reply({ scores: [31, 25, 15, 10, 10, 5], exactMatch: false });
  assert.equal(gradeImage(near).code, "not_exact");
  assert.equal(gradeImage(near, { strictness: "strict", sharedConcept: true }).placement, "reject");
  assert.equal(imagePlacement(reply({ placement: "stem", clinicalFinding: true })), "stem");
  // A stem candidate with answer labels is rejected under strict rules.
  assert.equal(gradeImage(reply({ placement: "stem", clinicalFinding: true, answerLabels: true })).code, "stem_criteria");
});

test("calibrated grading relaxes explanation figures only", () => {
  const near = reply({ scores: [31, 25, 15, 10, 10, 5], exactMatch: false, placement: "stem", clinicalFinding: true });
  assert.equal(gradeImage(near, { strictness: "calibrated", sharedConcept: true }).placement, "explanation");
  assert.equal(gradeImage(near, { strictness: "calibrated", sharedConcept: false }).placement, "reject", "needs a shared concept");
  assert.equal(gradeImage(reply({ scores: [29, 25, 15, 10, 10, 5], exactMatch: false }), { strictness: "calibrated", sharedConcept: true }).placement, "reject");
  const labelled = reply({ placement: "stem", clinicalFinding: true, answerLabels: true });
  assert.equal(gradeImage(labelled, { strictness: "calibrated" }).placement, "explanation", "labelled exact figure moves to the explanation");
  // Never a stem, and misleading or malformed replies are always rejected.
  for (const r of [near, labelled]) assert.notEqual(gradeImage(r, { strictness: "calibrated", sharedConcept: true }).placement, "stem");
  assert.equal(gradeImage(reply({ misleading: true }), { strictness: "calibrated", sharedConcept: true }).code, "misleading");
  assert.equal(gradeImage({ scores: [40, 0, 0, 0, 0, 0] }, { strictness: "calibrated", sharedConcept: true }).code, "malformed");
});

beforeEach(() => {
  resetImageVerdictStats();
  setImageStrictness("strict");
});

test("image verdict statistics count placements, codes and keep the newest samples", () => {
  assert.equal(getImageStrictness(), "strict");
  setImageStrictness("calibrated");
  assert.equal(getImageStrictness(), "calibrated");
  recordImageVerdict({ title: "Dilated cardiomyopathy CXR", placement: "stem", code: "accepted", reason: "exact", total: 95, source: "create" });
  recordImageVerdict({ title: "PV loop", placement: "explanation", code: "accepted", reason: "teaches", total: 80, source: "replace" });
  recordImageVerdict({ title: "Fructose pathway", placement: "reject", code: "not_exact", reason: "different disease", source: "online" });
  let s = imageVerdictStats();
  assert.deepEqual([s.checked, s.stem, s.explanation, s.rejected], [3, 1, 1, 1]);
  assert.equal(s.byCode.accepted, 2);
  assert.equal(s.byCode.not_exact, 1);
  assert.equal(acceptanceRate(s), 67);
  assert.equal(s.recent[0].title, "Fructose pathway");
  for (let i = 0; i < 70; i++) recordImageVerdict({ title: `x${i}`, placement: "reject", code: "unclear", reason: "", source: "create" });
  s = imageVerdictStats();
  assert.equal(s.recent.length, 60);
  assert.equal(s.checked, 73);
  resetImageVerdictStats();
  assert.equal(imageVerdictStats().checked, 0);
  assert.equal(acceptanceRate(imageVerdictStats()), 0);
});

const media = (over: Partial<MediaItem>): MediaItem => ({
  id: Math.random().toString(36).slice(2),
  title: "",
  caption: "Clinical exhibit",
  description: "",
  kind: "radiology",
  system: "Cardiovascular",
  tags: [],
  origin: "fa_pdf",
  dataUrl: "data:image/png;base64,AAAA",
  width: 10,
  height: 10,
  createdAt: 0,
  ...over,
});

const target = {
  title: "Dilated cardiomyopathy",
  fact: "Systolic dysfunction with eccentric hypertrophy; enlarged cardiac silhouette on chest radiograph",
  system: "Cardiovascular" as const,
  hiddenDiagnosis: "Dilated cardiomyopathy",
  testedConcept: "dilated cardiomyopathy cardiomegaly",
};

const verdict = (placement: ImageTriageResult["placement"], over: Partial<ImageTriageResult> = {}): ImageTriageResult =>
  ({ placement, reason: placement === "reject" ? "different finding" : "match", blindedCaption: "Chest radiograph", code: placement === "reject" ? "not_exact" : "accepted", total: 90, ...over }) as ImageTriageResult;

test("figure picker takes the first verified Reservoir figure and records each check", async () => {
  const a = media({ title: "Dilated cardiomyopathy chest radiograph cardiomegaly", tags: ["dilated cardiomyopathy"], sourceRef: "fa:301" });
  const b = media({ title: "Dilated cardiomyopathy gross heart specimen", tags: ["dilated cardiomyopathy"], kind: "pathology" });
  const seen: string[] = [];
  const logs: string[] = [];
  const deps: FigurePickerDeps = {
    loadMedia: async () => undefined,
    triage: async (_d, title) => (title === a.title ? verdict("reject") : verdict("explanation", { blindedCaption: "Gross specimen" })),
    log: (m) => logs.push(m),
    onVerdict: (m, _v, ok) => seen.push(`${m.title}:${ok}`),
  };
  const ctx = { pool: [a, b], usedIds: new Set<string>(), usedRefs: new Set<string>() };
  const picked = await pickVerifiedFigure(target, ctx, { placement: "explanation", useReservoir: true, searchOnline: false }, deps, new AbortController().signal);
  assert.equal(picked?.media.id, b.id);
  assert.equal(picked?.caption, "Gross specimen");
  assert.equal(picked?.via, "reservoir");
  assert.ok(ctx.usedIds.has(b.id));
  assert.equal(seen.length, 2);
  assert.match(logs[0], /skipped .*Not an exact match/);
});

test("stem exhibits need a stem verdict, a clinical kind and get a blinded caption", async () => {
  const diagram = media({ title: "Dilated cardiomyopathy diagram", tags: ["dilated cardiomyopathy"], kind: "diagram", usage: "teaching" });
  const cxr = media({ title: "Dilated cardiomyopathy chest radiograph cardiomegaly", tags: ["dilated cardiomyopathy"], kind: "radiology" });
  const calls: string[] = [];
  const deps: FigurePickerDeps = {
    loadMedia: async () => undefined,
    triage: async (_d, title) => {
      calls.push(title);
      return verdict("explanation");
    },
  };
  const ctx = { pool: [diagram, cxr], usedIds: new Set<string>(), usedRefs: new Set<string>() };
  const none = await pickVerifiedFigure(target, ctx, { placement: "stem", useReservoir: true, searchOnline: true }, deps, new AbortController().signal);
  assert.equal(none, undefined, "an explanation-only verdict never becomes a stem exhibit");
  assert.deepEqual(calls, [cxr.title], "teaching diagrams are not even checked for stems");
  deps.triage = async () => verdict("stem", { blindedCaption: "Dilated cardiomyopathy on chest radiograph" });
  const picked = await pickVerifiedFigure(target, ctx, { placement: "stem", useReservoir: true, searchOnline: false }, deps, new AbortController().signal);
  assert.equal(picked?.media.id, cxr.id);
  assert.doesNotMatch(picked!.caption, /cardiomyopathy/i, "stem captions never name the diagnosis");
});

test("online search runs only for explanation figures, after the Reservoir, and skips used items", async () => {
  const online = media({ id: "wm_1", title: "Cardiomegaly radiograph (Wikimedia)", sourceRef: "wikimedia:1" });
  let searched = 0;
  const deps: FigurePickerDeps = {
    loadMedia: async () => undefined,
    triage: async () => verdict("reject"),
    searchOnline: async () => {
      searched++;
      return { media: online, visionChecked: true };
    },
  };
  const ctx = { pool: [] as MediaItem[], usedIds: new Set<string>(), usedRefs: new Set<string>() };
  const signal = new AbortController().signal;
  assert.equal(await pickVerifiedFigure(target, ctx, { placement: "stem", useReservoir: true, searchOnline: true }, deps, signal), undefined);
  assert.equal(searched, 0);
  const picked = await pickVerifiedFigure(target, ctx, { placement: "explanation", useReservoir: true, searchOnline: true }, deps, signal);
  assert.equal(picked?.via, "online");
  assert.equal(ctx.pool[0].id, "wm_1", "online finds join the run's pool");
  assert.ok(ctx.usedRefs.has("wikimedia:1"));
  assert.equal(await pickVerifiedFigure(target, ctx, { placement: "explanation", useReservoir: true, searchOnline: true }, deps, signal), undefined, "the same figure is not attached twice");
  deps.searchOnline = async () => ({ media: media({ id: "wm_2" }), visionChecked: false });
  assert.equal(await pickVerifiedFigure(target, ctx, { placement: "explanation", useReservoir: false, searchOnline: true }, deps, signal), undefined, "unverified finds are ignored");
});

test("an aborted run stops before checking more figures", async () => {
  const a = media({ title: "Dilated cardiomyopathy chest radiograph", tags: ["dilated cardiomyopathy"] });
  const ctrl = new AbortController();
  let checks = 0;
  const deps: FigurePickerDeps = {
    loadMedia: async () => undefined,
    triage: async () => {
      checks++;
      ctrl.abort();
      return verdict("explanation");
    },
  };
  const ctx = { pool: [a], usedIds: new Set<string>(), usedRefs: new Set<string>() };
  assert.equal(await pickVerifiedFigure(target, ctx, { placement: "explanation", useReservoir: true, searchOnline: true }, deps, ctrl.signal), undefined);
  assert.equal(checks, 1);
  assert.equal(ctx.usedIds.size, 0);
});

test("background attach helpers merge once and describe progress", () => {
  const m = media({ id: "m1", title: "PV loop", caption: "", attribution: "CC BY", sourceRef: "atlas:pv" });
  const fig = explanationFigure(m, "fig1");
  assert.deepEqual(fig, { id: "fig1", mediaId: "m1", caption: "PV loop", attribution: "CC BY", sourceRef: "atlas:pv", placement: "explanation" });
  const q = { id: "q1", images: [] } as unknown as Question;
  const next = withFigure(q, fig);
  assert.equal(next?.images?.length, 1);
  assert.equal(withFigure(next, fig), undefined, "already attached");
  assert.equal(withFigure(undefined, fig), undefined, "question deleted meanwhile");
  let fp = bumpFigureProgress(null, { total: 2 });
  fp = bumpFigureProgress(fp, { checked: 3 });
  fp = bumpFigureProgress(fp, { done: 1, attached: 1 });
  assert.deepEqual(fp, { total: 2, done: 1, attached: 1, checked: 3 });
  assert.match(figureProgressText(fp), /1\/2 questions · 3 images checked · 1 attached/);
  assert.match(figureProgressText(bumpFigureProgress(fp, { done: 1 })), /^1 of 2 questions got a verified figure · 3 images checked$/);
});
