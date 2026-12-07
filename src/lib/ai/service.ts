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
