// Client-side facade over the AI pipeline. Every call uses the provider/key from Settings.

import type { BlockSettings, Exam, ExtractedFact, MediaItem, Question } from "../types";
import { allocateSlots } from "./blueprint";
import { activeAiConfig, tutorAiConfig } from "./client";
import { runBlueprint, runExtraction, runSimilar, runTopicPlan, writeItem, type WrittenItem } from "./pipeline";
import { callJson, callText, PROVIDERS, type ChatMessage, type ImagePart } from "./providers";
import { FLASHCARD_SYSTEM, INSIGHT_SYSTEM, flashcardPrompt, tutorSystem, type TutorStudentState } from "./prompts/tutor";
import type { BlueprintPlan, ExtractionResult } from "./schemas";
import type { AiConfig } from "../types";

export type { WrittenItem };

export async function testConnection(cfg: AiConfig): Promise<{ ok: boolean; ms: number }> {
  const t0 = Date.now();
  const out = await callJson<{ ok?: boolean }>(cfg, {
    system: "You are a connectivity check. Reply with JSON only.",
    prompt: 'Return the JSON object {"ok": true}.',
    maxTokens: 300,
  });
  return { ok: out.ok === true, ms: Date.now() - t0 };
}

export function extractionChunkSize(): number {
  return PROVIDERS[activeAiConfig().provider].maxOutput < 12000 ? 7000 : 14000;
}

export function extract(input: { text: string; images: ImagePart[]; chunkLabel?: string }, exam: Exam = "step1"): Promise<ExtractionResult> {
  return runExtraction(activeAiConfig(), input, exam);
}

export function topicPlan(topic: string, exam: Exam, discipline?: string): Promise<ExtractionResult> {
  return runTopicPlan(activeAiConfig(), topic, exam, discipline);
}

export function blueprint(facts: ExtractedFact[], settings: BlockSettings): Promise<BlueprintPlan[]> {
  const slots = allocateSlots(facts, settings);
  return runBlueprint(activeAiConfig(), slots, facts);
}

export function write(
  plan: BlueprintPlan,
  fact: ExtractedFact,
  llmReview: boolean,
  opts?: { attachedMedia?: MediaItem; allowGraphs?: boolean },
): Promise<WrittenItem> {
  return writeItem(activeAiConfig(), plan, fact, { llmReview, ...opts });
}

export function similar(q: Question, opts: { missedChoiceId?: string; llmReview: boolean; count: number; pivot?: string }) {
  return runSimilar(activeAiConfig(), q, opts);
}

export function tutorReply(q: Question, state: TutorStudentState, messages: ChatMessage[]): Promise<string> {
  return callText(tutorAiConfig(), { system: tutorSystem(q, state), prompt: "", messages, maxTokens: 1200 });
}

export async function extractInsights(q: Question, messages: ChatMessage[]): Promise<{ title: string; text: string }[]> {
  const transcript = messages.map((m) => `${m.role === "user" ? "Student" : "Tutor"}: ${m.content}`).join("\n\n");
  const out = await callJson<{ insights?: { title?: string; text?: string }[] }>(tutorAiConfig(), {
    system: INSIGHT_SYSTEM,
    prompt: `Question topic: ${q.sourceFact.title}\nEducational objective: ${q.explanation.educationalObjective}\n\nConversation:\n${transcript}\n\nReturn the insights JSON.`,
    maxTokens: 1500,
  });
  return (out.insights ?? []).filter((i) => i.title && i.text).map((i) => ({ title: String(i.title), text: String(i.text) }));
}

export async function makeFlashcards(title: string, text: string, q?: Question): Promise<{ front: string; back: string }[]> {
  const out = await callJson<{ cards?: { front?: string; back?: string }[] }>(tutorAiConfig(), {
    system: FLASHCARD_SYSTEM,
    prompt: flashcardPrompt(title, text, q),
    maxTokens: 1500,
  });
  return (out.cards ?? []).filter((c) => c.front && c.back).map((c) => ({ front: String(c.front), back: String(c.back) }));
}
