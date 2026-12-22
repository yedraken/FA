// Anki export: tab-separated notes with Anki's file headers (File → Import picks up deck, note type and tags).
// Anki recomputes scheduling on import with its own FSRS settings; memory state cannot be imported via text.

import { runtimeName } from "../ai/transport";
import { hasClozeSyntax, maskClozeFront, revealClozeAnswer } from "../flashcards/medicalPipeline";
import { deckOfFlashcard, type Flashcard, type Question, type SrsCard } from "../types";
import { formatSourceRefLabel } from "../util/sourceRef";

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\t/g, " ")
    .replace(/\r?\n/g, "<br>");

/** Minimal markdown → HTML for Anki fields (bold, tables collapsed to lines). */
function mdLite(s: string): string {
  return esc(s.replace(/^\|?\s*-{3,}.*$/gm, "").replace(/\|/g, " │ ")).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
}

function stemHtml(q: Question): string {
  const parts: string[] = [];
  if (q.stem) parts.push(esc(q.stem));
  if (q.images?.length) parts.push(`<i>[${q.images.length} figure(s) — see the question in the app]</i>`);
  for (const t of q.ehrTabs ?? []) {
    parts.push(`<b>${esc(t.label)}</b>`);
    if (t.text) parts.push(esc(t.text));
    if (t.table) parts.push(t.table.map((r) => esc(r.join(" · "))).join("<br>"));
  }
  return parts.join("<br><br>");
}

function choicesHtml(q: Question): string {
  const head = q.arrowHeaders?.length ? `<i>${esc(q.arrowHeaders.join(" / "))}</i><br>` : "";
  return head + q.choices.map((c) => `${c.id}. ${esc(c.text)}`).join("<br>");
}

const tag = (s: string) => s.replace(/[^\w/-]+/g, "_");

export interface AnkiExportOptions {
  deck: string;
  includeDiscriminatorCards: boolean;
}

export function buildAnkiTsv(
  items: { card?: SrsCard; question: Question; missedWith?: string }[],
  opts: AnkiExportOptions,
  flashcards: Flashcard[] = [],
): string {
  const lines = [
    "#separator:tab",
    "#html:true",
    "#notetype:Basic",
    `#deck:${opts.deck}`,
    "#tags column:3",
  ];
  for (const { question: q, missedWith } of items) {
    const correct = q.choices.find((c) => c.id === q.correctChoiceId);
    const missed = missedWith && missedWith !== q.correctChoiceId ? q.choices.find((c) => c.id === missedWith) : undefined;
    const exam = q.exam === "step2ck" ? "step2ck" : "step1";
    const tags = [
      "usmle-qbank",
      exam,
      tag(q.system),
      ...(exam === "step2ck" ? [q.physicianTask ?? "", q.discipline ? tag(q.discipline) : ""] : [tag(q.yieldTag)]),
      q.granularity,
      ...(missed ? ["missed"] : []),
    ]
      .filter(Boolean)
      .join(" ");
    const why = missed ? q.explanation.choiceBreakdown.find((b) => b.choiceId === missed.id)?.text : undefined;
    const srcLabel = formatSourceRefLabel(q.sourceFact.ref);

    const stim = q.stimulus ? `<b>${esc(q.stimulus.title)}</b><br>${mdLite(q.stimulus.markdown)}<br><br>` : "";
    const front = `${stim}${stemHtml(q)}<br><br><b>${esc(q.leadIn)}</b><br><br>${choicesHtml(q)}`;
    const back = [
      `<b>Answer: ${esc(q.correctChoiceId)}. ${esc(correct?.text ?? "")}</b>`,
      missed ? `You chose ${esc(missed.id)}. ${esc(missed.text)}${why ? ` — ${mdLite(why)}` : ""}` : "",
      q.explanation.educationalObjective
        ? `<b>Educational objective:</b> ${mdLite(q.explanation.educationalObjective)}`
        : q.sourceExplanation
          ? mdLite(q.sourceExplanation.slice(0, 600))
          : "",
      `<i>${q.exam === "step2ck" ? "Rule" : "First Aid"}: ${esc(q.explanation.faFactTag || q.sourceFact.title)}${srcLabel ? ` (${esc(srcLabel)})` : ""}</i>`,
    ]
      .filter(Boolean)
      .join("<br><br>");
    lines.push([front, back, tags].join("\t"));

    if (opts.includeDiscriminatorCards && missed && correct) {
      const dFront = `${esc(q.leadIn)}<br><br>Discriminate: <b>${esc(correct.text)}</b> vs <b>${esc(missed.text)}</b>`;
      const dBack = [
        `<b>${esc(correct.text)}</b> is correct here.`,
        why ? mdLite(why) : "",
        mdLite(q.explanation.educationalObjective),
      ]
        .filter(Boolean)
        .join("<br><br>");
      lines.push([dFront, dBack, `${tags} discriminator`].join("\t"));
    }
  }
  for (const fc of flashcards) {
    const fcSrc = formatSourceRefLabel(fc.sourceRef);
    const isCloze = fc.cardType === "cloze" || hasClozeSyntax(fc.front);
    const clozeInfo = isCloze ? revealClozeAnswer(fc.front) : null;
    const frontHtml = isCloze ? mdLite(maskClozeFront(fc.front)) : mdLite(fc.front);
    const primaryBack = fc.back.trim()
      ? mdLite(fc.back)
      : clozeInfo?.revealedMarkdown
        ? mdLite(clozeInfo.revealedMarkdown)
        : "";
    const backParts = [
      primaryBack,
      fc.mechanismPearl
        ? `<b>Mechanism Pearl:</b> ${mdLite(fc.mechanismPearl)}`
        : fc.context
          ? `<i>Hook: ${mdLite(fc.context)}</i>`
          : "",
      fc.distractorContrast ? `<b>Look-Alike Contrast:</b> ${mdLite(fc.distractorContrast)}` : "",
      fcSrc ? `<i>Source: ${esc(fcSrc)}</i>` : "",
    ].filter(Boolean);
    const tags = Array.from(
      new Set([
        "usmle-qbank",
        "flashcard",
        `type::${isCloze ? "cloze" : "qa"}`,
        `deck::${deckOfFlashcard(fc)}`,
        ...(fc.cognitiveLevel ? [`level::${fc.cognitiveLevel}`] : []),
        ...(fc.sourceType ? [`source::${fc.sourceType}`] : []),
        ...(fc.tier ? [`tier::${fc.tier}`] : []),
        ...(fc.system ? [tag(fc.system)] : []),
        ...(fc.topic ? [tag(fc.topic).slice(0, 60)] : []),
        ...(fc.tags ?? []).map((t) => tag(t).slice(0, 40)),
      ].filter(Boolean)),
    ).join(" ");
    lines.push([frontHtml, backParts.join("<br><br>"), tags].join("\t"));
  }
  return lines.join("\n") + "\n";
}

export function buildMarkdown(questions: Question[]): string {
  return questions
    .map((q, i) => {
      const tabs = (q.ehrTabs ?? [])
        .map((t) => `**${t.label}**\n\n${t.text ?? ""}${t.table ? "\n\n" + t.table.map((r, ri) => `| ${r.join(" | ")} |${ri === 0 ? "\n|" + r.map(() => "---").join("|") + "|" : ""}`).join("\n") : ""}`)
        .join("\n\n");
      const opts = q.arrowHeaders?.length
        ? `| | ${q.arrowHeaders.join(" | ")} |\n|---|${q.arrowHeaders.map(() => "---").join("|")}|\n` + q.choices.map((c) => `| ${c.id} | ${(c.cells ?? []).join(" | ")} |`).join("\n")
        : q.choices.map((c) => `- **${c.id}.** ${c.text}`).join("\n");
      return [
        `## ${i + 1}. ${q.sourceFact.title}`,
        `*${q.system} · ${q.yieldTag} · ${q.style === "uworld" ? "UWorld 3rd-order" : "Free 120"} · ${q.granularity === "niche_pearl" ? "Niche FA pearl" : "Core mechanism"}*`,
        q.stem,
        tabs,
        `**${q.leadIn}**`,
        opts,
        `**Answer: ${q.correctChoiceId}**`,
        q.explanation.walkthrough,
        q.explanation.comparisonTable,
        q.explanation.choiceBreakdown.map((b) => `- ${b.text}`).join("\n"),
        `> **Educational objective:** ${q.explanation.educationalObjective}`,
        `> *First Aid:* ${q.explanation.faFactTag}`,
      ]
        .filter((s) => s && s.trim())
        .join("\n\n");
    })
    .join("\n\n---\n\n");
}

/** Resolves to false when the file was not saved, or when this device can't confirm that it was. */
export async function downloadBlob(filename: string, blob: Blob): Promise<boolean> {
  const mime = blob.type || "application/octet-stream";
  // Android WebView often ignores <a download> on blob: URLs — prefer the native Share sheet when supported.
  if (runtimeName() === "android-app" && typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const file = new File([blob], filename, { type: mime });
      if (typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] })) {
        return await navigator.share({ files: [file], title: filename }).then(
          () => true,
          () => false, // cancelled or refused
        );
      }
    } catch {
      /* fall through to anchor download */
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return runtimeName() !== "android-app";
}

export function downloadText(filename: string, text: string, mime = "text/plain"): Promise<boolean> {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  return downloadBlob(filename, blob);
}
