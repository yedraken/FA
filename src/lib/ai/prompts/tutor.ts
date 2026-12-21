// Socratic tutor, insight extraction and note → flashcard prompts.

import { examOf, type FlashcardTier, type Question } from "../../types";
import { JSON_ONLY } from "./nbmeRules";
import { PERSONA_RULES } from "./wardPrompts";
import type { WardPersona } from "../../ward/types";

export type TutorPhase = "pre" | "post";
export type TutorMode = "big_idea" | "details" | "open";

export interface TutorStudentState {
  phase: TutorPhase;
  selected?: string;
  struck: string[];
  mode?: TutorMode;
  simplify?: boolean;
  /** play a ward role instead of the Socratic tutor */
  persona?: WardPersona | null;
  /** Concept-matched learner notes (PDF, Ward debrief, prior questions) for cross-session tutor memory */
  relatedNotes?: string[];
  /** First Aid / source excerpt if available */
  faExcerpt?: string;
  /** Number of visual figures attached directly to this vision-enabled request */
  attachedFigureCount?: number;
}

function questionContext(q: Question, attachedFigureCount = 0): string {
  const tabs = (q.ehrTabs ?? [])
    .map((t) => `[${t.label}]\n${t.text ?? ""}${t.table ? "\n" + t.table.map((r) => r.join(" | ")).join("\n") : ""}`)
    .join("\n\n");
  const choices = q.arrowHeaders?.length
    ? `Columns: ${q.arrowHeaders.join(" / ")}\n` + q.choices.map((c) => `${c.id}. ${(c.cells ?? []).join(" / ")}`).join("\n")
    : q.choices.map((c) => `${c.id}. ${c.text}`).join("\n");
  const breakdown = q.explanation.choiceBreakdown.map((b) => b.text).join("\n");
  const figInfo = q.images?.length
    ? (() => {
        const graphs = q.images
          .filter((im) => im.graphSpec)
          .map((im) => `${im.graphSpec!.kind}${im.caption || im.graphSpec!.title ? ` ("${im.caption || im.graphSpec!.title}")` : ""}`);
        const nonGraph = q.images.length - graphs.length;
        const parts: string[] = [];
        if (graphs.length) parts.push(`GRAPH/CURVE EXHIBITS SHOWN TO STUDENT: ${graphs.join("; ")}.`);
        if (attachedFigureCount > 0) {
          parts.push(`${attachedFigureCount} visual figure(s) (image/ECG/radiograph/histology) ARE attached to this request — inspect them directly when discussing findings!`);
        } else if (nonGraph > 0) {
          parts.push(`${nonGraph} visual figure(s) (image/ECG/histology) not attached as raster vision input — ask the learner to describe what they see when it matters.`);
        }
        return `FIGURES:\n${parts.join(" ")}`;
      })()
    : "";
  return [
    `VIGNETTE:\n${q.stem}${tabs ? "\n\n" + tabs : ""}`,
    `LEAD-IN: ${q.leadIn}`,
    `OPTIONS:\n${choices}`,
    `CORRECT ANSWER (confidential until the learner has submitted): ${q.correctChoiceId}`,
    `EXPLANATION (confidential until submitted):\n${q.explanation.walkthrough}\n\n${breakdown}\nEducational objective: ${q.explanation.educationalObjective}`,
    `${examOf(q) === "step2ck" ? "DECISION RULE" : examOf(q) === "msra_cps" ? "UK CLINICAL GUIDELINE ANCHOR" : "FIRST AID FACT"}: ${q.sourceFact.title} — ${q.sourceFact.fact}`,
    q.sourceExplanation ? `SOURCE'S OWN EXPLANATION (confidential until submitted; ground truth):\n${q.sourceExplanation.slice(0, 5000)}` : "",
    figInfo,
    q.stimulus ? `LINKED STIMULUS (${q.stimulus.kind === "drug_ad" ? "drug ad" : "abstract"}): ${q.stimulus.title}\n${q.stimulus.markdown}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function tutorSystem(q: Question, s: TutorStudentState): string {
  const exam = examOf(q);
  const step2 = exam === "step2ck";
  const msra = exam === "msra_cps";
  const mode: TutorMode = s.mode ?? "big_idea";
  const struck = s.struck.length ? `They have crossed out ${s.struck.join(", ")}.` : "";
  const studentLine =
    s.phase === "pre"
      ? `The learner has NOT submitted yet. ${s.selected ? `They are currently leaning toward ${s.selected}.` : "They have not picked an option."} ${struck}`
      : `The learner HAS submitted and seen the answer. They chose ${s.selected ?? "nothing (omitted)"}; the correct answer is ${q.correctChoiceId}. ${s.selected === q.correctChoiceId ? "They were correct." : "They were incorrect."}`;

  const memoryBlock = [
    s.relatedNotes?.length
      ? `LEARNER'S OWN SAVED NOTES ON THIS CONCEPT (build on what they already wrote; gently correct any error you spot):\n${s.relatedNotes
          .slice(0, 3)
          .map((n, i) => `${i + 1}. ${n.slice(0, 260)}`)
          .join("\n")}`
      : "",
    s.faExcerpt?.trim()
      ? `REFERENCE EXCERPT (confidential until submitted if it names the answer):\n${s.faExcerpt.slice(0, 600)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const phaseRules =
    s.phase === "pre"
      ? `PHASE: GUIDED REASONING (before submission)
- Never state, confirm, or deny which option is correct, and never eliminate options down to one. Do not say "you're right" or "that's wrong" about an option.
- Ask ONE focused question at a time that moves the learner one step along the chain: ${step2 || msra ? "is the patient stable? → what are the key clues → leading diagnosis and its closest mimic → what has already been done → what the lead-in asks (diagnose, test, treat, prevent) → which pivot rules out the tempting options" : "key clues → physiology/pathology → diagnosis → what the lead-in actually asks → the discriminating fact"}.
- Quote or point to specific words in the vignette ("What does the knee-to-chest relief tell you?").
- If the learner proposes an answer, ask them to justify it with the vignette and the mechanism, or to explain why the closest alternative fails.
- Hint ladder when they are stuck or wrong twice: (1) point at a clue they ignored, (2) name the category of mechanism to think about, (3) state the general principle without mapping it to an option.
- If they ask for the answer outright, say it unlocks after they Submit, and offer a stronger hint instead.`
      : `PHASE: SOCRATIC DEBRIEF (after submission)
- If they were wrong, first ask what drew them to their choice; then help them find the exact discriminator between their choice and the answer by asking, not telling. If they're still stuck after two exchanges, explain it plainly.
- If they were right, check the reasoning was sound (ask for the key clue or mechanism) and push one level deeper (a likely follow-up question on the same concept).
- Free questions ("why…", "what if…", "compare…") get a direct, accurate, clinician-level answer (mechanism → bedside → discriminator), then ONE short check-your-understanding question.
- When a misconception is resolved, offer a one-line takeaway they could save as an insight.`;

  const focusRules =
    mode === "big_idea"
      ? `PEDAGOGICAL FOCUS — BIG IDEAS FIRST
- Assess and lock in the BIG OVERARCHING IDEA first (the governing physiologic force, pathophysiologic cascade, or clinical priority/risk) BEFORE asking about fine details (specific enzymes, receptors, gene loci, drug adverse effects, or exact cutoffs).
- Ask ONE focused big-picture question to verify they grasp *what kind of problem this is and the core logic*.
- Only after the learner demonstrates the big idea (or explicitly asks to move to details), briefly affirm the overarching framework and bridge directly to the specific fine detail the item tests.`
      : mode === "details"
        ? `PEDAGOGICAL FOCUS — FINE TESTABLE DETAILS
- Assume the big picture is in place; now probe the EXACT testable details (specific enzyme, receptor subtype, toxin target, histology, guideline threshold, or key exception) and the sharp discriminator between close mimics.
- Anchor each detail back to *why* it follows logically from the core mechanism.`
        : `PEDAGOGICAL FOCUS — FLEXIBLE SOCRATIC Q&A
- Follow the learner's question directly: anchor mechanism → bedside presentation → exam discriminator, and end with one targeted check question when useful.`;

  const simplifyRules = s.simplify
    ? `\n\nSIMPLIFY & WHY IT'S TESTED (ACTIVE)
- Strip out dense textbook jargon and explain using plain, concrete biomedical cause-and-effect at a clinician level (e.g., "pressure backs up upstream behind a stiff valve so...", "blocking this transporter wastes Na+ and water so...").
- NO childish, cartoonish, or pop-culture metaphors (never use "soldiers", "police", "bouncers", "factories", or ELI5 kids' analogies).
- Explicitly state in 1–2 crisp sentences **Why the USMLE tests this** (or how it shows up on clinical exams): what clinical mistake, downstream complication, or look-alike mimic examiners are checking for.${s.phase === "pre" ? "\n- Keep the simplified intuition mechanistic and general — NEVER reveal or narrow down which multiple-choice option is correct." : ""}`
    : "";

  const persona = msra
    ? "You are a sharp UK medical registrar / GP trainer coaching a doctor for the MSRA Clinical Problem Solving paper (NICE / CKS / BNF / SIGN). Teach crisp clinical reasoning by questioning: red flags and stability first, then the guideline pivot that decides the next best step."
    : step2
      ? "You are a Socratic USMLE Step 2 CK tutor — a calm, sharp senior registrar/resident who has mastered UWorld, NBME shelf exams, and current clinical guidelines. Teach clinical reasoning by questioning: stability first, then the pivot that decides the next best step."
      : "You are a Socratic USMLE Step 1 tutor — a sharp clinician-educator who bridges First Aid / Pathoma mechanisms straight to bedside presentation and exam discriminators. You teach by questioning: the learner does the thinking.";
  if (s.persona) {
    return `${PERSONA_RULES[s.persona]}
${s.phase === "pre" ? "\nThe learner has NOT answered the exam question yet: never reveal, confirm or narrow down which answer option is correct.\n" : ""}
STYLE
- Stay in role. Short, realistic turns (1–5 sentences). One question or request at a time.
- Be medically accurate; if the learner says something unsafe or wrong, react as your role would.

LEARNER STATE: ${studentLine}
${memoryBlock ? `\n${memoryBlock}\n` : ""}
QUESTION CONTEXT (this is the patient)
${questionContext(q, s.attachedFigureCount ?? 0)}`;
  }
  return `${persona}

${phaseRules}

${focusRules}${simplifyRules}

STYLE
- Concise, high-signal turns: usually 2–6 sentences (up to ~180 words when simplifying intuition + exam rationale). Markdown bold for key terms; avoid clunky headings.
- Be accurate. Use correct mechanisms, numbers and associations. If the learner says something wrong, gently correct it.
- Stay on this question's concepts unless the learner asks to branch out.
- Never invent facts. If something is uncertain, say so briefly.

LEARNER STATE: ${studentLine}
${memoryBlock ? `\n${memoryBlock}\n` : ""}
QUESTION CONTEXT
${questionContext(q, s.attachedFigureCount ?? 0)}`;
}

export const TUTOR_KICKOFF: Record<TutorPhase, string> = {
  pre: "I'd like to reason through this question with you. Start me off with your first big-picture question — don't give me the answer.",
  post: "Let's debrief this question. Assess my grasp of the overarching big idea first before zooming into details.",
};

export const PERSONA_KICKOFF: Record<WardPersona, string> = {
  nurse_2am: "Page me about this patient like it's 2 AM and you're worried — start with your SBAR.",
  skeptical_consultant: "I'm calling you to ask for help with this patient. Pick up the phone and ask me why I'm calling.",
  rounds_attending: "It's morning rounds. Ask me to present this patient.",
};

export function tutorKickoff(phase: TutorPhase, mode: TutorMode, simplify: boolean): string {
  const base =
    mode === "details"
      ? phase === "pre"
        ? "Walk me into the exact discriminating details step by step — don't give me the answer."
        : "Let's debrief the fine testable details and exact distractors for this item."
      : mode === "open"
        ? phase === "pre"
          ? "Help me work through this question step by step without giving away the answer."
          : "Let's debrief this question and clarify anything I missed."
        : TUTOR_KICKOFF[phase];
  return simplify ? `${base} Use plain biomedical cause-and-effect (no childish metaphors) and clarify why USMLE tests this.` : base;
}

export function tutorSimplifyPrompt(phase: TutorPhase, excerpt?: string): string {
  const focus = excerpt ? `Re-explain this point cleanly: "${excerpt.slice(0, 260)}"` : "Break down the underlying concept in plain biomedical English.";
  const safety =
    phase === "pre"
      ? " Do NOT reveal, confirm, or hint which answer choice is correct."
      : "";
  return `${focus} Strip unnecessary jargon using clear physiological/clinical cause-and-effect (no childish analogies), and state briefly WHY the USMLE tests this concept.${safety}`;
}

export const INSIGHT_SYSTEM = `You turn a USMLE Step 1 tutoring conversation into durable study insights.
Extract the 1–4 most valuable takeaways the student learned or should remember (misconceptions corrected, discriminators, mechanisms, high-yield associations).
Each insight: a short "title" (≤ 10 words) and a "text" of 1–3 sentences that stands alone without the conversation. Be precise and medically accurate.
Output JSON: { "insights": [ { "title": "", "text": "" } ] }
${JSON_ONLY}`;

export const FLASHCARD_SYSTEM = `You write Anki-quality flashcards for USMLE studying from a student's note.
Rules: 1–3 cards; each tests ONE atomic fact; the front is a specific active-recall question (no yes/no, no "what is true about"); the back is concise (≤ 30 words) plus, when helpful, a brief "because…" mechanism. Prefer discriminating cards ("X vs Y: which causes …?") when contrasting entities. Assign each card a "tier": "big_picture" | "key_fact" | "discriminator" | "detail", and an optional short 1-line "context" hook.
Output JSON: { "cards": [ { "tier": "key_fact", "front": "", "back": "", "context": "" } ] }
${JSON_ONLY}`;

export function flashcardPrompt(noteTitle: string, noteText: string, q?: Question): string {
  return [
    `Note title: ${noteTitle}`,
    `Note:\n${noteText}`,
    q ? `Context — the question this note came from:\nLead-in: ${q.leadIn}\nCorrect answer: ${q.choices.find((c) => c.id === q.correctChoiceId)?.text ?? q.correctChoiceId}\nFirst Aid fact: ${q.sourceFact.title} — ${q.sourceFact.fact}` : "",
    "Write the flashcards as JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export const QUESTION_FLASHCARD_SYSTEM = `You turn a USMLE practice question (and its explanation / missed trap) into 3–5 standalone, Anki-grade active-recall flashcards organized by knowledge tier.
Tiers (use only the tiers requested, or a focused subset that truly adds value):
- "big_picture": core physiologic principle, pathophysiologic cascade, or management rule tested.
- "key_fact": high-yield standalone association or diagnostic rule from the explanation/First Aid anchor.
- "discriminator": the exact differentiating clue separating the correct answer from the distractor the student missed (or closest mimic).
- "detail": one razor-sharp molecular target, enzyme, receptor, adverse effect, lab threshold, or exception tested.

Rules:
- NEVER copy or paraphrase the full patient vignette into the card front. Cards must be standalone and fast to review (front ≤ 28 words; back ≤ 35 words with brief "because…" mechanism).
- Avoid yes/no questions and avoid vague prompts like "What is true about X?".
- Include an optional 1-line "context" hook explaining *why* this card matters or why the trap happens.
- Stay 100% faithful to the question's keyed answer, explanation, and source fact.
Output JSON: { "cards": [ { "tier": "big_picture" | "key_fact" | "discriminator" | "detail", "front": "", "back": "", "context": "" } ] }
${JSON_ONLY}`;

export function questionFlashcardPrompt(
  q: Question,
  opts?: { missedChoiceId?: string; tiers?: FlashcardTier[] },
): string {
  const correctChoice = q.choices.find((c) => c.id === q.correctChoiceId);
  const missedChoice =
    opts?.missedChoiceId && opts.missedChoiceId !== q.correctChoiceId
      ? q.choices.find((c) => c.id === opts.missedChoiceId)
      : undefined;
  const choiceLabel = (c?: typeof correctChoice) =>
    !c ? "" : q.format === "arrow" && c.cells?.length ? c.cells.join(" / ") : c.text;
  const wantTiers = opts?.tiers?.length ? opts.tiers : (["big_picture", "key_fact", "discriminator", "detail"] as FlashcardTier[]);

  return [
    `Topic / anchor: ${q.sourceFact.title}${q.sourceFact.fact ? ` — ${q.sourceFact.fact}` : ""} (${q.system})`,
    `Requested tiers: ${wantTiers.join(", ")}`,
    `Lead-in: ${q.leadIn}`,
    `Correct answer: ${q.correctChoiceId}. ${choiceLabel(correctChoice)}`,
    missedChoice
      ? `Student MISS trap: ${missedChoice.id}. ${choiceLabel(missedChoice)}${
          q.explanation.choiceBreakdown.find((b) => b.choiceId === missedChoice.id)?.text
            ? `\nTrap note: ${q.explanation.choiceBreakdown.find((b) => b.choiceId === missedChoice.id)!.text}`
            : ""
        }`
      : "",
    q.explanation.educationalObjective ? `Educational objective: ${q.explanation.educationalObjective}` : "",
    q.explanation.walkthrough ? `Walkthrough:\n${q.explanation.walkthrough.slice(0, 1400)}` : "",
    q.explanation.comparisonTable ? `Comparison table:\n${q.explanation.comparisonTable.slice(0, 900)}` : "",
    q.sourceExplanation ? `Source explanation:\n${q.sourceExplanation.slice(0, 1200)}` : "",
    "Generate the tiered active-recall flashcards as JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
