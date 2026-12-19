/**
 * After the case: gap-targeted flashcards from the debrief (optionally AI-drafted takeaways you can exclude),
 * your own insight cards, and saving turns or the debrief to Notes.
 */
import { useCallback, useMemo, useState } from "react";
import { addFlashcards, createNote } from "@/lib/notes";
import { FLASHCARD_DECKS, type FlashcardDeck } from "@/lib/types";
import { withoutKey } from "@/lib/util/withoutKey";
import { buildGapFlashcards, fmtClock } from "@/lib/ward/engine";
import type { Takeaway } from "@/lib/ward/takeaways";
import type { WardEncounter, WardTurn } from "@/lib/ward/types";

export function useDebriefCards({
  enc,
  done,
  safeCaseLabel,
  flashToast,
}: {
  enc: WardEncounter;
  done: boolean;
  /** The case title, or just the complaint while a blinded case is running. */
  safeCaseLabel: string;
  flashToast: (msg: string) => void;
}) {
  const truth = enc.truth!;
  const [deck, setDeck] = useState<FlashcardDeck>("clinical_pearls");
  const [insightOpen, setInsightOpen] = useState(false);
  const [insightFront, setInsightFront] = useState("");
  const [insightBack, setInsightBack] = useState("");
  const [insightDeck, setInsightDeck] = useState<FlashcardDeck>("my_insights");
  const [savedTurns, setSavedTurns] = useState<Record<string, boolean>>({});
  const [drafts,setDrafts]=useState<{id:string;cards:Takeaway[]}|null>(null);
  const [drafting,setDrafting]=useState(false);
  const [excluded,exclude]=useState<string[]>([]);
  const gapCardsPreview = useMemo(() => done ? buildGapFlashcards(
    drafts?.id===enc.id && enc.evaluation ? {...enc,evaluation:{...enc.evaluation,takeaways:drafts.cards}} : enc,deck
  ) : [],[done,enc,deck,drafts]);
  const selectedCards=gapCardsPreview.filter(c=>!excluded.includes(c.front));
  const draftCards=async()=>{
    setDrafting(true);
    try {
      const cards=await (await import("@/lib/ward/service")).draftWardTakeaways(enc);
      if(!cards.length) return flashToast("No supported cards passed review. Existing drafts kept.");
      setDrafts({id:enc.id,cards});exclude([]);
    }catch{flashToast("Could not draft cards. Check your AI settings and try again.")}
    finally{setDrafting(false)}
  };

  const saveTurnAsNote = async (t: WardTurn) => {
    await createNote({
      title: `Ward (${safeCaseLabel}): ${t.input.slice(0, 60)}`,
      text: `**${t.kind.toUpperCase()} (${fmtClock(t.atMin, enc.mode)}):** ${t.input}\n\n${t.reply}${t.safety ? `\n\n> ⚠ Safety note: ${t.safety}` : ""}`,
      source: "ward",
      system: enc.system,
      topic: enc.blindedTopic && !done ? truth.chiefComplaint : enc.topic,
      questionId: enc.questionId,
    });
    setSavedTurns((m) => ({ ...m, [t.id]: true }));
    flashToast("Saved turn to Notes");
  };

  const saveDebrief = async () => {
    if (!enc.evaluation) return;
    await createNote({
      title: `Ward: ${truth.title}`,
      text: `**Diagnosis:** ${truth.diagnosis}${truth.secondaryDiagnosis ? ` → **${truth.secondaryDiagnosis}**` : ""}\n\n${enc.evaluation.debrief}\n\n${(truth.teachingPoints ?? []).map((t) => `- ${t}`).join("\n")}`,
      source: "ward",
      system: enc.system,
      topic: enc.topic,
      questionId: enc.questionId,
      starred: true,
    });
    flashToast("Debrief saved to Notes (Ward)");
  };

  const makeCards = async () => {
    const cards = selectedCards;
    if (!cards.length) {
      flashToast("No teaching pearls to extract — use “+ Add my insight / pearl” below");
      return;
    }
    const made = await addFlashcards(
      cards.map((c) => withoutKey(c, "gapKind")),
      { topic: truth.diagnosis || enc.topic, system: enc.system, questionId: enc.questionId, deck, sourceType:"ward",parentSourceId:enc.id },
    );
    const deckMeta = FLASHCARD_DECKS.find((d) => d.id === deck);
    flashToast(`Added ${made.length} gap-targeted card(s) to ${deckMeta?.label ?? "Review"}`);
  };

  const saveCustomInsight = async (alsoNote: boolean) => {
    const front = insightFront.trim();
    const back = insightBack.trim();
    if (!front || !back) return;
    const deckMeta = FLASHCARD_DECKS.find((d) => d.id === insightDeck);
    if (alsoNote) {
      await createNote({
        title: front.slice(0, 75),
        text: `**${front}**\n\n${back}`,
        source: insightDeck === "my_insights" ? "insight" : "ward",
        system: enc.system,
        topic: enc.topic,
        questionId: enc.questionId,
        starred: true,
      });
    }
    await addFlashcards(
      [{ front, back, tier: "key_fact", deck: insightDeck, context: `Ward insight · ${truth.title}` }],
      { topic: enc.topic, system: enc.system, questionId: enc.questionId, deck: insightDeck },
    );
    setInsightFront("");
    setInsightBack("");
    setInsightOpen(false);
    flashToast(`Saved to ${deckMeta?.label ?? "Review"}${alsoNote ? " & Notes" : ""}`);
  };

  const resetDebriefCards = useCallback(() => {
    setInsightOpen(false);
    setInsightFront("");
    setInsightBack("");
    setSavedTurns({});
  }, []);

  return {
    deck, setDeck, drafts, drafting, excluded, exclude, gapCardsPreview, selectedCards, draftCards,
    insightOpen, setInsightOpen, insightFront, setInsightFront, insightBack, setInsightBack, insightDeck, setInsightDeck,
    savedTurns, saveTurnAsNote, saveDebrief, makeCards, saveCustomInsight, resetDebriefCards,
  };
}
