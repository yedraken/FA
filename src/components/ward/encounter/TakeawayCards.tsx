/** Feature #5: takeaway flashcards from the debrief (pick a deck, exclude, AI-draft) and your own insight cards. */
import { btn, input, inputBase } from "@/components/ui/buttons";
import { FLASHCARD_DECKS, type FlashcardDeck } from "@/lib/types";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function TakeawayCards({ w }: { w: EncounterWorkspaceState }) {
  const {
    deck,
    draftCards,
    drafting,
    exclude,
    excluded,
    gapCardsPreview,
    insightBack,
    insightDeck,
    insightFront,
    insightOpen,
    makeCards,
    saveCustomInsight,
    saveDebrief,
    selectedCards,
    setDeck,
    setInsightBack,
    setInsightDeck,
    setInsightFront,
    setInsightOpen,
    truth,
  } = w;
  return (
    <div className="space-y-2 rounded-lg border border-app-border bg-app-bg/40 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Gap-Targeted Flashcards ({gapCardsPreview.length} ready)</span>
      </div>
      <button type="button" className={btn.secondary} disabled={drafting} onClick={()=>void draftCards()}>
        {drafting?"Drafting…":"Draft fresh takeaways with AI"}
      </button>
      <p className="text-xs text-app-muted">Uses your configured AI provider and this case’s feedback. Check each draft against the case before saving.</p>
      {gapCardsPreview.map(card=><div key={card.front} className="rounded-lg border border-app-border p-3 text-sm">
        <label className="flex items-start gap-2 font-semibold"><input type="checkbox" checked={!excluded.includes(card.front)} onChange={ev=>exclude(ev.target.checked?excluded.filter(f=>f!==card.front):[...excluded,card.front])}/>{card.front}</label>
        <p className="my-1 font-bold text-app-accent">{card.back}</p>
        <p>{card.context}</p>
        {card.evidence&&<details className="mt-2 text-xs text-app-muted"><summary>Case evidence</summary>{card.evidence}</details>}
      </div>)}
      <div className="flex flex-wrap items-center gap-1.5">
        <select aria-label="Flashcard deck" value={deck} onChange={(e) => setDeck(e.target.value as FlashcardDeck)} className={`${inputBase} w-auto py-1 text-xs font-medium`}>
          {FLASHCARD_DECKS.map((d) => (
            <option key={d.id} value={d.id}>
              {d.icon} {d.label}
            </option>
          ))}
        </select>
        <button type="button" className={btn.primary} disabled={drafting||!selectedCards.length} onClick={() => void makeCards()}>
          Save {selectedCards.length} card{selectedCards.length === 1 ? "" : "s"}
        </button>
        <button type="button" className={btn.secondary} onClick={() => void saveDebrief()}>
          ☆ Save debrief
        </button>
      </div>
      <button
        type="button"
        className="text-xs font-semibold text-app-accent hover:underline"
        onClick={() => {
          setInsightOpen((v) => !v);
          if (!insightFront) setInsightFront(`Bedside takeaway (${truth.diagnosis}): `);
        }}
      >
        {insightOpen ? "Hide custom insight card" : "+ Add my own insight / clinical pearl"}
      </button>
      {insightOpen && (
        <div className="space-y-2 border-t border-app-border pt-2">
          <div className="flex items-center gap-2">
            <span className="text-xs text-app-muted">Deck:</span>
            <select aria-label="Custom insight deck" value={insightDeck} onChange={(e) => setInsightDeck(e.target.value as FlashcardDeck)} className={`${inputBase} w-auto py-1 text-xs font-medium`}>
              {FLASHCARD_DECKS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.icon} {d.label}
                </option>
              ))}
            </select>
          </div>
          <textarea className={`${input} min-h-14 text-xs`} placeholder="Front — question, red flag, or clinical cue…" value={insightFront} onChange={(e) => setInsightFront(e.target.value)} />
          <textarea className={`${input} min-h-16 text-xs`} placeholder="Back — your own insight, pearl, or next step…" value={insightBack} onChange={(e) => setInsightBack(e.target.value)} />
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={btn.primary} disabled={!insightFront.trim() || !insightBack.trim()} onClick={() => void saveCustomInsight(true)}>
              Save card + Note
            </button>
            <button type="button" className={btn.secondary} disabled={!insightFront.trim() || !insightBack.trim()} onClick={() => void saveCustomInsight(false)}>
              Card only
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
