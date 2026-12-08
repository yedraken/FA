"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { btn, input } from "@/components/ui/buttons";
import type { Choice, Question } from "@/lib/types";

/** Lightweight inline editor so students can fix typos, tweak distractors, or clean up objectives during review. */
export function QuickEditQuestionModal({
  q,
  open,
  onClose,
  onSave,
}: {
  q: Question;
  open: boolean;
  onClose: () => void;
  onSave: (updated: Question) => Promise<void>;
}) {
  const [stem, setStem] = useState(q.stem);
  const [leadIn, setLeadIn] = useState(q.leadIn);
  const [choices, setChoices] = useState<Choice[]>(() => q.choices.map((c) => ({ ...c })));
  const [correctChoiceId, setCorrectChoiceId] = useState(q.correctChoiceId);
  const [objective, setObjective] = useState(q.explanation.educationalObjective);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated: Question = {
        ...q,
        stem: stem.trim(),
        leadIn: leadIn.trim(),
        choices: choices.map((c) => ({ ...c, text: c.text.trim() })),
        correctChoiceId,
        explanation: {
          ...q.explanation,
          educationalObjective: objective.trim(),
        },
      };
      await onSave(updated);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Quick Edit Question" width="max-w-3xl">
      <div className="space-y-3 text-sm">
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-app-muted">Clinical Stem</span>
          <textarea
            className={`${input} min-h-28 text-sm`}
            value={stem}
            onChange={(e) => setStem(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-app-muted">Lead-in Question</span>
          <input
            className={input}
            value={leadIn}
            onChange={(e) => setLeadIn(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>

        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-app-muted">Answer Choices (select radio for correct key)</div>
          {choices.map((c, idx) => (
            <div key={c.id} className="flex items-center gap-2">
              <input
                type="radio"
                name="correct-choice"
                checked={correctChoiceId === c.id}
                onChange={() => setCorrectChoiceId(c.id)}
                aria-label={`Mark ${c.id} as correct`}
              />
              <span className="w-5 shrink-0 font-mono text-xs font-bold">{c.id}.</span>
              <input
                className={`${input} flex-1 text-sm`}
                value={c.text}
                onChange={(e) =>
                  setChoices((prev) => prev.map((x, i) => (i === idx ? { ...x, text: e.target.value } : x)))
                }
                onKeyDown={(e) => e.stopPropagation()}
              />
            </div>
          ))}
        </div>

        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-app-muted">Educational Objective</span>
          <textarea
            className={`${input} min-h-20 text-sm`}
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className={btn.ghost} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={btn.primary} disabled={saving || !leadIn.trim()} onClick={() => void handleSave()}>
            {saving ? "Saving…" : "Save Changes"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
