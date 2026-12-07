// MSRA CPS Item Generator: Writer → Deterministic Code-Enforced Alphabetiser → 3-Rule Critic Guard.

import { activeAiConfig } from "./client";
import { callJson, type ImagePart } from "./providers";
import { MSRA_CPS_CRITIC_SYSTEM, MSRA_CPS_WRITER_SYSTEM, msraWriterUserPrompt, type MsraGenerateRequest } from "./prompts/msraCps";
import { MSRA_EMQ_INSTRUCTION, msraTopicToSystem } from "../data/msraBlueprint";
import {
  MSRA_DOMAINS,
  MSRA_TOPIC_AREAS,
  type Choice,
  type ChoiceExplanation,
  type MsraDomain,
  type MsraTopicArea,
  type Question,
  type SourceRef,
} from "../types";
import { uid } from "../util/id";

const LETTERS = "ABCDEFGHIJ";

export interface RawMsraOption {
  id?: string;
  text?: string;
}

export interface RawMsraSba {
  format?: string;
  topicArea?: string;
  domain?: string;
  header?: string;
  stem?: string;
  labTable?: { test?: string; value?: string; normalRange?: string }[];
  leadIn?: string;
  options?: RawMsraOption[];
  correctOptionId?: string;
  correctText?: string;
  ukGuidelineRef?: string;
  rationale?: {
    keyPivot?: string;
    whyCorrect?: string;
    distractorBreakdown?: { id?: string; text?: string; whyWrong?: string }[];
    clinicalTakeaway?: string;
  };
}

export interface RawMsraEmqCase {
  caseNumber?: string;
  stem?: string;
  labTable?: { test?: string; value?: string; normalRange?: string }[];
  correctOptionId?: string;
  correctText?: string;
  keyPivot?: string;
  explanation?: string;
}

export interface RawMsraEmq {
  format?: string;
  topicArea?: string;
  domain?: string;
  themeTitle?: string;
  header?: string;
  leadIn?: string;
  instruction?: string;
  options?: RawMsraOption[];
  cases?: RawMsraEmqCase[];
  ukGuidelineRef?: string;
  unusedOptionPearls?: string;
}

type RawMsraItem = RawMsraSba | RawMsraEmq;

function coerceMsraTopic(raw: unknown): MsraTopicArea {
  const s = String(raw ?? "").trim().toLowerCase();
  const exact = MSRA_TOPIC_AREAS.find((t) => t.toLowerCase() === s);
  if (exact) return exact;
  if (/cardio|heart|hypertens|arrhythm/.test(s)) return "Cardiovascular";
  if (/derm|skin|ent|ear|nose|throat|eye|ophthalm/.test(s)) return "Dermatology / ENT / Eyes";
  if (/endocrin|diabet|thyroid|metabol/.test(s)) return "Endocrinology / Metabolic";
  if (/gastro|gi\b|liver|hepat|nutrit|abdom/.test(s)) return "Gastroenterology / Nutrition";
  if (/infect|haem|hem|immun|allerg|genet|micro/.test(s)) return "Infectious disease / Haematology / Immunology / Allergies / Genetics";
  if (/musculo|msk|ortho|rheum|joint|bone/.test(s)) return "Musculoskeletal";
  if (/paed|pediat|child|neonat/.test(s)) return "Paediatrics";
  if (/pharm|drug|prescrib|therap|toxic/.test(s)) return "Pharmacology and therapeutics";
  if (/psych|neuro|mental|headache|stroke|seiz/.test(s)) return "Psychiatry / Neurology";
  if (/renal|urol|kidney|urinar|bladder|prostat/.test(s)) return "Renal / Urology";
  if (/reprod|gynae|gyne|obstet|contracep|pregnan|sexual/.test(s)) return "Reproductive";
  if (/resp|lung|pulm|asthma|copd|pneum/.test(s)) return "Respiratory";
  return "Cardiovascular";
}

function coerceMsraDomain(raw: unknown): MsraDomain {
  const s = String(raw ?? "").trim().toLowerCase();
  const exact = MSRA_DOMAINS.find((d) => d.toLowerCase() === s);
  if (exact) return exact;
  if (/emerg|acute|resus|immediat/.test(s)) return "Emergency";
  if (/invest|test|imag|diagnos.*test/.test(s)) return "Investigation";
  if (/prescrib|drug|treat|medicat|therap/.test(s)) return "Prescribing";
  if (/manag|refer|advice|counsel|conserv|dvla|non-prescrib/.test(s)) return "Management (non-prescribing)";
  return "Diagnosis";
}

function normOpt(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Deterministically alphabetises MSRA options (A..J) and resolves the winning letter from `correctText`
 * (never trusting pre-sort LLM letter IDs after alphabetisation). Returns an oldId -> newId map so
 * distractor explanations stay 100% synced.
 */
export function alphabetizeMsraOptions(
  rawOptions: RawMsraOption[],
  correctText?: string,
  fallbackId?: string,
): { choices: Choice[]; correctChoiceId: string; oldToNew: Map<string, string>; textToNew: Map<string, string> } {
  const cleaned: { oldId: string; text: string }[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawOptions.length && cleaned.length < 10; i++) {
    const text = String(rawOptions[i]?.text ?? "").trim();
    if (!text) continue;
    const key = normOpt(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const oldId = String(rawOptions[i]?.id ?? LETTERS[i] ?? "").trim().toUpperCase();
    cleaned.push({ oldId, text });
  }

  // Resolve target winning text BEFORE sorting
  let targetNorm = correctText ? normOpt(correctText) : "";
  if (!targetNorm && fallbackId) {
    const preMatch = cleaned.find((c) => c.oldId === fallbackId.trim().toUpperCase());
    if (preMatch) targetNorm = normOpt(preMatch.text);
  }

  // Strict UK English alphabetical order
  const sorted = [...cleaned].sort((a, b) => a.text.localeCompare(b.text, "en-GB", { sensitivity: "base" }));
  const oldToNew = new Map<string, string>();
  const textToNew = new Map<string, string>();
  const choices: Choice[] = sorted.map((item, idx) => {
    const id = LETTERS[idx] ?? String(idx + 1);
    if (item.oldId) oldToNew.set(item.oldId, id);
    textToNew.set(normOpt(item.text), id);
    return { id, text: item.text };
  });

  // Match winning choice post-sort: exact norm match -> partial match -> fallback oldId -> A
  let correctChoiceId =
    (targetNorm && choices.find((c) => normOpt(c.text) === targetNorm)?.id) ||
    (targetNorm && choices.find((c) => normOpt(c.text).includes(targetNorm) || targetNorm.includes(normOpt(c.text)))?.id) ||
    (fallbackId && oldToNew.get(fallbackId.trim().toUpperCase())) ||
    choices[0]?.id ||
    "A";

  if (!choices.some((c) => c.id === correctChoiceId)) {
    correctChoiceId = choices[0]?.id || "A";
  }

  return { choices, correctChoiceId, oldToNew, textToNew };
}

function formatLabTableMd(rows?: { test?: string; value?: string; normalRange?: string }[]): string {
  if (!Array.isArray(rows) || !rows.length) return "";
  const valid = rows.filter((r) => r && String(r.test ?? "").trim() && String(r.value ?? "").trim());
  if (!valid.length) return "";
  const lines = [
    "| Investigation | Result | Reference range |",
    "| --- | --- | --- |",
    ...valid.map((r) => `| ${String(r.test).trim()} | ${String(r.value).trim()} | ${String(r.normalRange ?? "—").trim()} |`),
  ];
  return lines.join("\n");
}

function stemProseWordCount(stem: string): number {
  // Exclude Markdown lab tables from prose word count (matching Critic specification)
  const prose = stem
    .split("\n")
    .filter((l) => !/^\s*\|/.test(l))
    .join(" ")
    .trim();
  return prose ? prose.split(/\s+/).length : 0;
}

const US_ISM_RE = /\b(acetaminophen|albuterol|epinephrine|norepinephrine|meperidine|furosemide\s+\(lasix\)|CBC|BMP|CMP|BUN|mg\/dL|emergency room)\b/i;

/**
 * Deterministic Critic Audit checking the 3 silent LLM failure modes + UK purity:
 * 1. Strict alphabetisation & valid correctChoiceId
 * 2. US-ism leaks (drug names / US labs / mg/dL)
 * 3. USMLE stem bloat (SBA > 85 words or EMQ > 55 words excluding lab table)
 * 4. Simultaneously valid baseline tests (ECG + Troponin + CXR listed separately without clear discriminator)
 * 5. Option pool bounds (SBA 5–8, EMQ 7–10)
 */
export function auditMsraQuestion(q: Question): string[] {
  const flags: string[] = [];
  const fmt = q.msra?.format ?? (q.format === "msra_emq" ? "EMQ" : "SBA");
  const maxWords = fmt === "EMQ" ? 55 : 85;
  const words = stemProseWordCount(q.stem);
  if (words > maxWords) {
    flags.push(`Stem bloat: ${words} words (MSRA ${fmt} target ≤ ${maxWords} words for 52s pacing).`);
  }

  const hay = `${q.stem} ${q.leadIn} ${q.choices.map((c) => c.text).join(" ")}`;
  const usMatch = hay.match(US_ISM_RE);
  if (usMatch) {
    flags.push(`US-ism detected ("${usMatch[0]}") — replace with UK NHS/BNF terminology & SI units.`);
  }

  // Verify strict alphabetical order
  for (let i = 1; i < q.choices.length; i++) {
    if (q.choices[i - 1].text.localeCompare(q.choices[i].text, "en-GB", { sensitivity: "base" }) > 0) {
      flags.push("Options are not strictly alphabetised.");
      break;
    }
  }
  if (!q.choices.some((c) => c.id === q.correctChoiceId)) {
    flags.push("correctChoiceId does not match any option.");
  }

  // Option count check
  if (fmt === "SBA" && (q.choices.length < 5 || q.choices.length > 8)) {
    flags.push(`SBA has ${q.choices.length} options (MSRA SBA target is 5–8).`);
  }
  if (fmt === "EMQ" && (q.choices.length < 7 || q.choices.length > 10)) {
    flags.push(`EMQ has ${q.choices.length} options (MSRA EMQ target is 7–10).`);
  }

  // Simultaneously valid baseline tests check
  if (q.msra?.domain === "Investigation" || /investigation/i.test(q.leadIn)) {
    const baselineHits = q.choices.filter((c) =>
      /^(?:12-?lead\s+)?ecg$|^electrocardiogram$|^troponin$|^serum troponin$|^chest x-?ray$|^cxr$|^fbc$|^full blood count$|^u&es$|^urea and electrolytes$/i.test(c.text.trim()),
    );
    const hasQualifier = /\b(confirm|diagnostic|definitive|immediate|first|initial|most likely to confirm|gold standard)\b/i.test(q.leadIn);
    if (baselineHits.length >= 2 && !hasQualifier) {
      flags.push("Multiple routine baseline tests listed separately without specifying 'confirm the diagnosis' or 'immediate first investigation'.");
    }
  }

  return flags;
}

/** Converts a raw LLM response `{ items: [...] }` into validated, strictly alphabetised `Question[]`. */
export function convertRawMsraItems(
  rawItems: RawMsraItem[],
  blockId: string,
  difficulty: "band3" | "band4",
  sourceRef?: SourceRef,
): Question[] {
  const out: Question[] = [];
  const now = Date.now();

  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const isEmq = String(raw.format ?? "").toUpperCase() === "EMQ" || Array.isArray((raw as RawMsraEmq).cases);
    const topicArea = coerceMsraTopic(raw.topicArea);
    const domain = coerceMsraDomain(raw.domain);
    const system = msraTopicToSystem(topicArea);
    const granularity = domain === "Prescribing" ? "contraindication" : domain === "Diagnosis" ? "mimic" : "management";

    if (isEmq) {
      const emq = raw as RawMsraEmq;
      const rawOpts = Array.isArray(emq.options) ? emq.options : [];
      const rawCases = Array.isArray(emq.cases) ? emq.cases.filter((c) => c && String(c.stem ?? "").trim()) : [];
      if (rawOpts.length < 4 || !rawCases.length) continue;

      const setId = uid("emq");
      const themeTitle = String(emq.themeTitle ?? emq.header ?? topicArea).trim();
      const sharedLeadIn = String(emq.leadIn ?? "For each patient, what is the single most likely diagnosis?").trim();
      const instruction = String(emq.instruction ?? MSRA_EMQ_INSTRUCTION).trim();
      const ukRef = emq.ukGuidelineRef ? String(emq.ukGuidelineRef).trim() : undefined;
      const unusedPearls = emq.unusedOptionPearls ? String(emq.unusedOptionPearls).trim() : undefined;

      // Sort shared option pool once so every case in the EMQ set shares identical A–J letters
      const baseSorted = alphabetizeMsraOptions(rawOpts);

      rawCases.slice(0, 4).forEach((c, idx) => {
        const res = alphabetizeMsraOptions(rawOpts, c.correctText, c.correctOptionId);
        const labMd = formatLabTableMd(c.labTable);
        const stem = [String(c.stem ?? "").trim(), labMd].filter(Boolean).join("\n\n");
        const keyPivot = String(c.keyPivot ?? "").trim();
        const expl = String(c.explanation ?? "").trim();
        const correctChoice = baseSorted.choices.find((ch) => ch.id === res.correctChoiceId);

        const q: Question = {
          id: uid("q"),
          blockId,
          createdAt: now + out.length,
          exam: "msra_cps",
          style: "free120",
          format: "msra_emq",
          granularity,
          system,
          yieldTag: domain === "Prescribing" ? "Pharm" : "Pathophys",
          stem,
          leadIn: sharedLeadIn,
          choices: baseSorted.choices,
          correctChoiceId: res.correctChoiceId,
          setId,
          setIndex: idx,
          setSize: Math.min(4, rawCases.length),
          msra: {
            format: "EMQ",
            topicArea,
            domain,
            header: themeTitle,
            instruction,
            ukGuidelineRef: ukRef,
            keyPivot: keyPivot || undefined,
            unusedOptionPearls: unusedPearls,
            difficulty,
          },
          explanation: {
            walkthrough: [
              keyPivot ? `**Key Pivot:** ${keyPivot}` : "",
              expl,
              unusedPearls ? `**Key Unused Options:** ${unusedPearls}` : "",
            ]
              .filter(Boolean)
              .join("\n\n"),
            comparisonTable: "",
            choiceBreakdown: [
              {
                choiceId: res.correctChoiceId,
                text: `(Choice ${res.correctChoiceId}) **Correct — ${correctChoice?.text ?? ""}**: ${expl || keyPivot}`,
              },
            ],
            educationalObjective: keyPivot || `${themeTitle}: ${correctChoice?.text ?? ""}`,
            faFactTag: ukRef || `MSRA CPS · ${topicArea} (${domain})`,
          },
          sourceFact: {
            title: `${themeTitle} (${idx + 1}/${Math.min(4, rawCases.length)})`,
            fact: keyPivot || expl.slice(0, 220),
            ...(sourceRef ? { ref: sourceRef } : {}),
          },
          qualityFlags: [],
          tags: ["MSRA CPS", "EMQ", topicArea, domain],
        };
        q.qualityFlags = auditMsraQuestion(q);
        out.push(q);
      });
    } else {
      const sba = raw as RawMsraSba;
      const rawOpts = Array.isArray(sba.options) ? sba.options : [];
      if (rawOpts.length < 4 || !String(sba.stem ?? "").trim()) continue;

      const { choices, correctChoiceId, oldToNew, textToNew } = alphabetizeMsraOptions(
        rawOpts,
        sba.correctText,
        sba.correctOptionId,
      );
      const header = String(sba.header ?? topicArea).trim();
      const labMd = formatLabTableMd(sba.labTable);
      const stem = [String(sba.stem ?? "").trim(), labMd].filter(Boolean).join("\n\n");
      const leadIn = String(sba.leadIn ?? "Select the single most appropriate option from the list below. Select one option only.").trim();
      const ukRef = sba.ukGuidelineRef ? String(sba.ukGuidelineRef).trim() : undefined;
      const keyPivot = String(sba.rationale?.keyPivot ?? "").trim();
      const whyCorrect = String(sba.rationale?.whyCorrect ?? "").trim();
      const takeaway = String(sba.rationale?.clinicalTakeaway ?? "").trim();

      // Remap distractor breakdown cleanly onto the post-alphabetisation letters
      const rawBd = Array.isArray(sba.rationale?.distractorBreakdown) ? sba.rationale!.distractorBreakdown! : [];
      const bdMap = new Map<string, string>();
      for (const b of rawBd) {
        const why = String(b?.whyWrong ?? "").trim();
        if (!why) continue;
        const mappedId =
          (b.text && textToNew.get(normOpt(b.text))) ||
          (b.id && oldToNew.get(String(b.id).trim().toUpperCase()));
        if (mappedId) bdMap.set(mappedId, why);
      }

      const choiceBreakdown: ChoiceExplanation[] = choices.map((ch) => {
        if (ch.id === correctChoiceId) {
          return {
            choiceId: ch.id,
            text: `(Choice ${ch.id}) **Correct — ${ch.text}:** ${whyCorrect || keyPivot}`,
          };
        }
        const why = bdMap.get(ch.id);
        return {
          choiceId: ch.id,
          text: `(Choice ${ch.id}) ${ch.text}${why ? ` — ${why}` : " — less appropriate given the clinical pivot and UK guidance."}`,
        };
      });

      const q: Question = {
        id: uid("q"),
        blockId,
        createdAt: now + out.length,
        exam: "msra_cps",
        style: "free120",
        format: "msra_sba",
        granularity,
        system,
        yieldTag: domain === "Prescribing" ? "Pharm" : "Pathophys",
        stem,
        leadIn,
        choices,
        correctChoiceId,
        msra: {
          format: "SBA",
          topicArea,
          domain,
          header,
          ukGuidelineRef: ukRef,
          keyPivot: keyPivot || undefined,
          difficulty,
        },
        explanation: {
          walkthrough: [
            keyPivot ? `**Key Pivot:** ${keyPivot}` : "",
            whyCorrect,
          ]
            .filter(Boolean)
            .join("\n\n"),
          comparisonTable: "",
          choiceBreakdown,
          educationalObjective: takeaway || keyPivot || whyCorrect.slice(0, 180),
          faFactTag: ukRef || `MSRA CPS · ${topicArea} (${domain})`,
        },
        sourceFact: {
          title: header,
          fact: takeaway || keyPivot || whyCorrect.slice(0, 220),
          ...(sourceRef ? { ref: sourceRef } : {}),
        },
        qualityFlags: [],
        tags: ["MSRA CPS", "SBA", topicArea, domain],
      };
      q.qualityFlags = auditMsraQuestion(q);
      out.push(q);
    }
  }

  return out;
}

/** Runs the MSRA Critic repair pass on a flagged question to fix US-isms, stem bloat, or ambiguous baseline tests. */
async function repairMsraWithCritic(q: Question, signal?: AbortSignal): Promise<Question> {
  const flags = auditMsraQuestion(q);
  if (!flags.length) return q;
  try {
    const cfg = activeAiConfig();
    const correctText = q.choices.find((c) => c.id === q.correctChoiceId)?.text ?? "";
    const repaired = await callJson<{
      stem?: string;
      leadIn?: string;
      options?: RawMsraOption[];
      correctText?: string;
      ukGuidelineRef?: string;
      whyCorrect?: string;
      keyPivot?: string;
    }>(cfg, {
      system: MSRA_CPS_CRITIC_SYSTEM,
      prompt: [
        `Format: ${q.msra?.format ?? "SBA"} | Topic: ${q.msra?.topicArea ?? q.system} | Domain: ${q.msra?.domain ?? "Diagnosis"}`,
        `Defects to fix:\n${flags.map((f) => `- ${f}`).join("\n")}`,
        `Current item:\n${JSON.stringify({ stem: q.stem, leadIn: q.leadIn, options: q.choices, correctText, ukGuidelineRef: q.msra?.ukGuidelineRef }, null, 1)}`,
      ].join("\n\n"),
      maxTokens: 2500,
      thinkingBudget: 0,
      signal,
      label: "msra:critic",
    });

    const isEmq = q.format === "msra_emq";
    // Keep shared EMQ option pool untouched so linked EMQ cases stay consistent; only tighten stem/leadIn on EMQs
    const nextChoices = !isEmq && Array.isArray(repaired.options) && repaired.options.length >= 5
      ? alphabetizeMsraOptions(repaired.options, repaired.correctText || correctText, q.correctChoiceId)
      : { choices: q.choices, correctChoiceId: q.correctChoiceId };

    const updated: Question = {
      ...q,
      stem: repaired.stem?.trim() || q.stem,
      leadIn: repaired.leadIn?.trim() || q.leadIn,
      choices: nextChoices.choices,
      correctChoiceId: nextChoices.correctChoiceId,
      msra: q.msra
        ? {
            ...q.msra,
            ukGuidelineRef: repaired.ukGuidelineRef?.trim() || q.msra.ukGuidelineRef,
            keyPivot: repaired.keyPivot?.trim() || q.msra.keyPivot,
          }
        : undefined,
      explanation: {
        ...q.explanation,
        walkthrough: repaired.whyCorrect?.trim()
          ? [repaired.keyPivot ? `**Key Pivot:** ${repaired.keyPivot}` : "", repaired.whyCorrect.trim()].filter(Boolean).join("\n\n")
          : q.explanation.walkthrough,
      },
    };
    updated.qualityFlags = auditMsraQuestion(updated);
    return updated;
  } catch {
    return q;
  }
}

/**
 * Generates an MSRA CPS question set (SBAs + linked 2–3 case EMQ sets) in safe, fast batches,
 * deterministically alphabetises every option list, and optionally runs the Critic Guard pass.
 */
export async function generateMsraCpsSet(
  req: MsraGenerateRequest,
  opts: {
    blockId: string;
    criticPass?: boolean;
    images?: ImagePart[];
    sourceRef?: SourceRef;
    signal?: AbortSignal;
    onProgress?: (msg: string, itemsSoFar: Question[]) => void;
  },
): Promise<Question[]> {
  const cfg = activeAiConfig();
  const collected: Question[] = [];
  const { loadAntiRepetitionBlock } = await import("./antiRepetition");
  const avoidBlock = await loadAntiRepetitionBlock({
    exam: "msra_cps",
    topicKeywords: req.topicAreas,
    maxItems: 22,
  });

  // Split into compact batches (max 3 SBAs or 1 EMQ set + 2 SBAs per call) to guarantee fast, never-truncated JSON
  const batches: { sba: number; emq: number }[] = [];
  let remSba = Math.max(0, req.sbaCount);
  let remEmq = Math.max(0, req.emqSetCount);
  while (remSba > 0 || remEmq > 0) {
    const emq = Math.min(1, remEmq);
    const sba = Math.min(emq > 0 ? 2 : 3, remSba);
    batches.push({ sba, emq });
    remSba -= sba;
    remEmq -= emq;
  }

  for (let i = 0; i < batches.length; i++) {
    if (opts.signal?.aborted) break;
    const b = batches[i];
    opts.onProgress?.(
      `Writing batch ${i + 1}/${batches.length} (${[b.sba ? `${b.sba} SBA` : "", b.emq ? `${b.emq} EMQ set` : ""].filter(Boolean).join(" + ")})…`,
      collected,
    );
    const baseUserPrompt = msraWriterUserPrompt({
      ...req,
      sbaCount: b.sba,
      emqSetCount: b.emq,
    });
    const res = await callJson<{ items?: RawMsraItem[] }>(cfg, {
      system: MSRA_CPS_WRITER_SYSTEM,
      prompt: avoidBlock ? `${baseUserPrompt}\n\n${avoidBlock}` : baseUserPrompt,
      images: i === 0 ? opts.images : undefined,
      maxTokens: 6500,
      thinkingBudget: 0,
      signal: opts.signal,
      label: `msra:writer:${i + 1}/${batches.length}`,
    });
    const batchItems = convertRawMsraItems(res.items ?? [], opts.blockId, req.difficulty, opts.sourceRef);
    collected.push(...batchItems);
    opts.onProgress?.(`Generated ${collected.length} MSRA CPS item(s) so far…`, collected);
  }

  if (opts.criticPass !== false && collected.length) {
    const flaggedIdx = collected.map((q, idx) => (q.qualityFlags.length > 0 ? idx : -1)).filter((idx) => idx >= 0);
    if (flaggedIdx.length) {
      opts.onProgress?.(`Critic pass reviewing ${flaggedIdx.length} flagged item(s) (US-isms, 52s pacing, distractors)…`, collected);
      for (const idx of flaggedIdx) {
        if (opts.signal?.aborted) break;
        collected[idx] = await repairMsraWithCritic(collected[idx], opts.signal);
      }
    }
  }

  return collected;
}
