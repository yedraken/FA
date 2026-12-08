// Client-side facade over the AI pipeline. Every call uses the provider/key from Settings.

import type { BlockSettings, Exam, ExtractedFact, FlashcardTier, MediaItem, Question } from "../types";
import { allocateSlots } from "./blueprint";
import { activeAiConfig, helperAiConfig, tutorAiConfig } from "./client";
import {
  buildDirectPlans,
  runBlueprint,
  runExtraction,
  runSimilar,
  runTopicPlan,
  writeItem,
  type BlueprintRunOptions,
  type WrittenItem,
} from "./pipeline";
import { callJson, callText, effectiveMaxOutput, PROVIDERS, type ChatMessage, type ImagePart } from "./providers";
import {
  FLASHCARD_SYSTEM,
  INSIGHT_SYSTEM,
  QUESTION_FLASHCARD_SYSTEM,
  flashcardPrompt,
  questionFlashcardPrompt,
  tutorSystem,
  type TutorStudentState,
} from "./prompts/tutor";
import type { BlueprintPlan, ExtractionResult } from "./schemas";
import type { AiConfig } from "../types";

export type { WrittenItem };

const VALID_TIERS: FlashcardTier[] = ["big_picture", "key_fact", "discriminator", "causal_chain", "detail"];
function coerceTier(raw: unknown): FlashcardTier {
  const s = String(raw ?? "").toLowerCase().trim();
  return VALID_TIERS.includes(s as FlashcardTier) ? (s as FlashcardTier) : "key_fact";
}

export interface DraftFlashcard {
  front: string;
  back: string;
  tier?: FlashcardTier;
  context?: string;
}

export async function testConnection(cfg: AiConfig): Promise<{ ok: boolean; ms: number }> {
  const t0 = Date.now();
  const out = await callJson<{ ok?: boolean }>(cfg, {
    system: "You are a connectivity check. Reply with JSON only.",
    prompt: 'Return the JSON object {"ok": true}.',
    maxTokens: 1024,
    thinkingBudget: 512,
    reasoningEffort: "low",
    timeoutMs: 30_000,
  });
  return { ok: out.ok === true, ms: Date.now() - t0 };
}

export function extractionChunkSize(): number {
  const cfg = helperAiConfig();
  return effectiveMaxOutput(PROVIDERS[cfg.provider], cfg.model) < 12000 ? 4000 : 6000;
}

export function extract(
  input: { text: string; images: ImagePart[]; chunkLabel?: string },
  exam: Exam = "step1",
  signal?: AbortSignal,
): Promise<ExtractionResult> {
  return runExtraction(helperAiConfig(), input, exam, signal);
}

export async function topicPlan(topic: string, exam: Exam, discipline?: string, signal?: AbortSignal): Promise<ExtractionResult> {
  const { loadAntiRepetitionBlock } = await import("./antiRepetition");
  const avoidBlock = await loadAntiRepetitionBlock({ exam, topicKeywords: [topic] });
  return runTopicPlan(activeAiConfig(), topic, exam, discipline, signal, avoidBlock);
}

export function directBlueprint(facts: ExtractedFact[], settings: BlockSettings): BlueprintPlan[] {
  const slots = allocateSlots(facts, settings);
  return buildDirectPlans(slots, facts);
}

export function blueprint(
  facts: ExtractedFact[],
  settings: BlockSettings,
  signal?: AbortSignal,
  opts?: BlueprintRunOptions,
): Promise<BlueprintPlan[]> {
  const cfg = activeAiConfig();
  const slots = allocateSlots(facts, settings);
  const batchSize = effectiveMaxOutput(PROVIDERS[cfg.provider], cfg.model) < 12000 ? 4 : 5;
  return runBlueprint(cfg, slots, facts, undefined, signal, { batchSize, ...opts });
}

export function write(
  plan: BlueprintPlan,
  fact: ExtractedFact,
  llmReview: boolean,
  opts?: { attachedMedia?: MediaItem; allowGraphs?: boolean; avoidBlock?: string; signal?: AbortSignal; onStatus?: (msg: string) => void },
): Promise<WrittenItem> {
  return writeItem(activeAiConfig(), plan, fact, { llmReview, ...opts });
}

export function similar(q: Question, opts: { missedChoiceId?: string; llmReview: boolean; count: number; pivot?: string; signal?: AbortSignal }) {
  return runSimilar(activeAiConfig(), q, opts);
}

export function tutorReply(q: Question, state: TutorStudentState, messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
  return callText(tutorAiConfig(), {
    system: tutorSystem(q, state),
    prompt: "",
    messages,
    maxTokens: 4096,
    thinkingBudget: 1024,
    reasoningEffort: "low",
    timeoutMs: 90_000,
    signal,
  });
}

export function pdfPageTutorReply(
  ctx: {
    docName: string;
    page: number;
    printedPage?: number;
    chapterTitle?: string;
    pageText: string;
    pageImage?: ImagePart;
  },
  messages: ChatMessage[],
  signal?: AbortSignal,
): Promise<string> {
  const system = [
    "You are an expert medical educator and Socratic tutor helping a medical student deeply understand a specific textbook/reference PDF page BEFORE they generate practice questions on it.",
    "STYLE: Clear, concise, high-yield Markdown. Explain underlying physiology/mechanisms first, connect to clinical presentations, highlight classic mimics & exam traps, and end with 1 quick active-recall check question when the student asks to be quizzed.",
    `SOURCE CONTEXT: "${ctx.docName}" · PDF p.${ctx.page}${ctx.printedPage && ctx.printedPage !== ctx.page ? ` (printed p.${ctx.printedPage})` : ""}${ctx.chapterTitle ? ` · Section: ${ctx.chapterTitle}` : ""}`,
    ctx.pageText.trim()
      ? `PAGE TEXT:\n${ctx.pageText.slice(0, 12000)}`
      : "PAGE TEXT: (Sparse or diagram-only page — rely on the attached page snapshot if provided, plus medical knowledge of the section topic.)",
  ].join("\n\n");

  return callText(tutorAiConfig(), {
    system,
    prompt: "",
    messages,
    images: ctx.pageImage ? [ctx.pageImage] : undefined,
    maxTokens: 3072,
    thinkingBudget: 512,
    reasoningEffort: "low",
    timeoutMs: 90_000,
    signal,
  });
}

export async function extractInsights(q: Question, messages: ChatMessage[]): Promise<{ title: string; text: string }[]> {
  const transcript = messages.map((m) => `${m.role === "user" ? "Student" : "Tutor"}: ${m.content}`).join("\n\n");
  const out = await callJson<{ insights?: { title?: string; text?: string }[] }>(tutorAiConfig(), {
    system: INSIGHT_SYSTEM,
    prompt: `Question topic: ${q.sourceFact.title}\nEducational objective: ${q.explanation.educationalObjective}\n\nConversation:\n${transcript}\n\nReturn the insights JSON.`,
    maxTokens: 4096,
    thinkingBudget: 512,
    reasoningEffort: "low",
  });
  return (out.insights ?? []).filter((i) => i.title && i.text).map((i) => ({ title: String(i.title), text: String(i.text) }));
}

export async function makeFlashcards(title: string, text: string, q?: Question): Promise<DraftFlashcard[]> {
  const out = await callJson<{ cards?: { front?: string; back?: string; tier?: string; context?: string }[] }>(tutorAiConfig(), {
    system: FLASHCARD_SYSTEM,
    prompt: flashcardPrompt(title, text, q),
    maxTokens: 4096,
    thinkingBudget: 512,
    reasoningEffort: "low",
  });
  return (out.cards ?? [])
    .filter((c) => c.front && c.back)
    .map((c) => ({
      front: String(c.front),
      back: String(c.back),
      tier: coerceTier(c.tier),
      ...(c.context ? { context: String(c.context).trim() } : {}),
    }));
}

export async function makeQuestionFlashcards(
  q: Question,
  opts?: { missedChoiceId?: string; tiers?: FlashcardTier[]; signal?: AbortSignal },
): Promise<DraftFlashcard[]> {
  const out = await callJson<{ cards?: { front?: string; back?: string; tier?: string; context?: string }[] }>(tutorAiConfig(), {
    system: QUESTION_FLASHCARD_SYSTEM,
    prompt: questionFlashcardPrompt(q, opts),
    maxTokens: 4096,
    thinkingBudget: 1024,
    reasoningEffort: "low",
    signal: opts?.signal,
  });
  return (out.cards ?? [])
    .filter((c) => c.front && c.back)
    .map((c) => ({
      front: String(c.front),
      back: String(c.back),
      tier: coerceTier(c.tier),
      ...(c.context ? { context: String(c.context).trim() } : {}),
    }));
}

export interface AiOutlineSuggestion {
  summary: string;
  nodes: import("../types").PdfOutlineNode[];
}

const OUTLINE_FIX_SYSTEM = `You are a medical textbook Table-of-Contents architect.
Given a raw PDF outline and compact page-header excerpts from a medical textbook (e.g. First Aid, White Coat Companion, Mehlman, Oxford Handbook), return a clean, accurate, properly nested outline as JSON ONLY.

STRICT RULES:
1. Return JSON matching: {"summary": "1-sentence description of what you fixed", "sections": [{"title": "...", "level": 1, "startPage": 53, "endPage": 114}]}
2. Use 1-based PDF page numbers ONLY (from the "p.N" labels in the input — never printed book page numbers unless already converted to the PDF page range).
3. Hierarchy:
   - level 1 = Major Chapter / Organ System / Section (e.g. "Biochemistry", "Cardiovascular", "Renal") spanning its ENTIRE chapter range.
   - level 2 = Subchapter / Discipline divider inside a chapter (e.g. "Molecular", "Cellular", "Genetics", "Nutrition", "Metabolism", "Embryology", "Anatomy", "Physiology", "Pathology", "Pharmacology").
   - level 3 = Specific high-yield disease, syndrome, pathway, or drug topic (e.g. "Glycolysis", "Wolff-Parkinson-White Syndrome", "Nephrotic Syndrome").
4. NEVER over-index a level 3 topic across unrelated pages: level 3 topics must span ONLY the 1–2 pages where that topic actually appears (startPage == endPage or startPage + 1).
5. Fix OCR typos, missing spaces, and messy casing (e.g. "CARdIOvASCUlAR—PHARMACOIOGY" -> "Cardiovascular — Pharmacology", "INPublic Health" -> "Public Health Sciences").
6. Drop front-matter junk, quotes, table headers, and duplicate entries. Keep every section sorted by startPage ascending, then level ascending.`;

export async function suggestPdfOutlineFix(
  docName: string,
  pageCount: number,
  currentOutline: readonly import("../types").PdfOutlineNode[],
  pages: readonly import("../types").PdfPageText[],
  signal?: AbortSignal,
): Promise<AiOutlineSuggestion> {
  const { buildBookOutlineDigestForAi, normalizeAiOutlineSections } = await import("../pdf/pdfOutline");
  const digest = buildBookOutlineDigestForAi(docName, pageCount, currentOutline, pages);
  const out = await callJson<{
    summary?: string;
    sections?: { title?: string; level?: number; startPage?: number; endPage?: number }[];
  }>(helperAiConfig(), {
    system: OUTLINE_FIX_SYSTEM,
    prompt: `Clean up, properly nest, fix typos, remove over-indexed entries, and add any missing subchapters visible in the chapter opener excerpts below.\n\n${digest}\n\nReturn JSON only.`,
    maxTokens: 8192,
    thinkingBudget: 1024,
    reasoningEffort: "low",
    timeoutMs: 120_000,
    signal,
  });
  const nodes = normalizeAiOutlineSections(out.sections ?? [], 1, pageCount);
  if (!nodes.length) {
    throw new Error("AI did not return any valid sections. Try enriching an individual chapter instead.");
  }
  return {
    summary: String(out.summary ?? `Organized ${nodes.length} sections cleanly.`),
    nodes,
  };
}

export async function suggestChapterOutlineEnrich(
  docName: string,
  pageCount: number,
  chapter: import("../types").PdfOutlineNode,
  currentOutline: readonly import("../types").PdfOutlineNode[],
  pages: readonly import("../types").PdfPageText[],
  signal?: AbortSignal,
): Promise<AiOutlineSuggestion> {
  const { buildChapterDigestForAi, mergeAiChapterOutline, normalizeAiOutlineSections } = await import("../pdf/pdfOutline");
  const digest = buildChapterDigestForAi(docName, chapter, currentOutline, pages);
  const out = await callJson<{
    summary?: string;
    sections?: { title?: string; level?: number; startPage?: number; endPage?: number }[];
  }>(helperAiConfig(), {
    system: OUTLINE_FIX_SYSTEM,
    prompt: `Build a complete, accurate index for THIS SINGLE CHAPTER ONLY (PDF pp. ${chapter.startPage}–${chapter.endPage}).
Include:
- 1 level-1 entry for the chapter itself (pp. ${chapter.startPage}–${chapter.endPage})
- All level-2 subchapters with exact startPage..endPage spans
- High-yield level-3 subtopics/diseases/pathways anchored to their exact PDF page (startPage == endPage or startPage + 1, NEVER stretching across unrelated pages).

${digest}

Return JSON only.`,
    maxTokens: 8192,
    thinkingBudget: 1024,
    reasoningEffort: "low",
    timeoutMs: 120_000,
    signal,
  });
  const aiChapterNodes = normalizeAiOutlineSections(out.sections ?? [], chapter.startPage, chapter.endPage);
  if (!aiChapterNodes.length) {
    throw new Error(`AI could not extract subtopics for "${chapter.title}". Make sure the chapter pages are indexed first.`);
  }
  const merged = mergeAiChapterOutline(currentOutline, chapter, aiChapterNodes, pageCount);
  return {
    summary: String(out.summary ?? `Enriched "${chapter.title}" with ${aiChapterNodes.length} structured sections & subtopics.`),
    nodes: merged,
  };
}

const BIG_IDEAS_BRIEF_SYSTEM = `You are a master USMLE / clinical medical educator helping a student build a rock-solid conceptual framework BEFORE they start answering questions.
Return ONLY valid JSON with this exact shape:
{
  "summary": "1-2 sentence big-picture synthesis of what ties this material together.",
  "bigIdeas": [
    {
      "id": "bi_1",
      "title": "Short concept title (<= 8 words)",
      "corePrinciple": "1-2 sentences explaining the unifying mechanism or clinical rule clearly.",
      "linksTo": ["Explicit causal or cross-system link, e.g. 'Drop in effective arterial volume -> activates RAAS -> hypokalemic metabolic alkalosis'"],
      "highYieldTrap": "1 short sentence naming the classic exam mimic or twist.",
      "relatedFactIds": ["exact fact IDs from the provided list that belong to this Big Idea"]
    }
  ],
  "readinessChecks": [
    {
      "id": "rc_1",
      "conceptTitle": "Concept name",
      "question": "One sharp 1-sentence self-check question to verify foundational understanding before doing vignettes.",
      "quickRefresher": "Crisp 2-sentence answer/explanation the student can reveal if they're fuzzy."
    }
  ]
}
Rules:
- Produce 3 to 6 bigIdeas (fewer if the input is short; never pad with fluff).
- Produce 2 to 4 readinessChecks targeting the highest-yield prerequisites or mechanism bottlenecks.
- Map EVERY provided fact ID to at least one bigIdea when relevant (only use exact fact IDs given in the prompt).
- Keep language crisp, clinical, and direct. No emojis.`;

export async function generateBigIdeasBrief(
  sourceText: string,
  facts: readonly import("../types").ExtractedFact[],
  exam: Exam,
  signal?: AbortSignal,
): Promise<import("../types").BigIdeasBriefData> {
  const factLines = facts
    .slice(0, 45)
    .map((f) => `- [${f.id}] (${f.kind} | ${f.system} | ${f.yieldTag}) ${f.title}: ${f.fact.slice(0, 220)}`)
    .join("\n");
  const excerpt = sourceText.trim().slice(0, 5500);
  const examLabel = exam === "step2ck" ? "USMLE Step 2 CK" : exam === "msra_cps" ? "UK MSRA CPS" : "USMLE Step 1";

  const out = await callJson<{
    summary?: string;
    bigIdeas?: {
      id?: string;
      title?: string;
      corePrinciple?: string;
      linksTo?: string[];
      highYieldTrap?: string;
      relatedFactIds?: string[];
    }[];
    readinessChecks?: {
      id?: string;
      conceptTitle?: string;
      question?: string;
      quickRefresher?: string;
    }[];
  }>(helperAiConfig(), {
    system: BIG_IDEAS_BRIEF_SYSTEM,
    prompt: `Target exam: ${examLabel}\n\nExtracted concepts/facts:\n${factLines || "(none yet — infer from excerpt)"}\n\nSource material excerpt:\n${excerpt || "(none)"}\n\nBuild the pre-block Big Ideas concept map, cross-links, and Readiness Checks. Return JSON only.`,
    maxTokens: 4096,
    thinkingBudget: 512,
    reasoningEffort: "low",
    timeoutMs: 90_000,
    signal,
  });

  const validFactIds = new Set(facts.map((f) => f.id));
  const bigIdeas = (out.bigIdeas ?? [])
    .filter((b) => b && (b.title || b.corePrinciple))
    .slice(0, 6)
    .map((b, i) => ({
      id: String(b.id || `bi_${i + 1}`),
      title: String(b.title || `Big Idea ${i + 1}`).trim(),
      corePrinciple: String(b.corePrinciple || "").trim(),
      linksTo: Array.isArray(b.linksTo) ? b.linksTo.map((x) => String(x).trim()).filter(Boolean).slice(0, 4) : [],
      ...(b.highYieldTrap ? { highYieldTrap: String(b.highYieldTrap).trim() } : {}),
      relatedFactIds: Array.isArray(b.relatedFactIds)
        ? b.relatedFactIds.map(String).filter((id) => validFactIds.has(id))
        : [],
    }));

  const readinessChecks = (out.readinessChecks ?? [])
    .filter((r) => r && r.question)
    .slice(0, 5)
    .map((r, i) => ({
      id: String(r.id || `rc_${i + 1}`),
      conceptTitle: String(r.conceptTitle || `Check ${i + 1}`).trim(),
      question: String(r.question || "").trim(),
      quickRefresher: String(r.quickRefresher || "").trim(),
    }));

  if (!bigIdeas.length) {
    throw new Error("Could not build a Big Ideas map from this selection. Try selecting more notes or pages.");
  }

  return {
    summary: String(out.summary || "Core mental models and causal links across your selected study material.").trim(),
    bigIdeas,
    readinessChecks,
    generatedAt: Date.now(),
  };
}


