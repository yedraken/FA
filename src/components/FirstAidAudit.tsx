"use client";
import { useState } from "react";
import { getOne, putOne } from "@/lib/db/qbankDb";
import type { Question, Session } from "@/lib/types";
import { btn } from "./ui/buttons";
const criteria = [
  "Accuracy",
  "One best answer",
  "Reasoning",
  "Distractors",
  "Teaching value",
  "Wording",
];
// Freeze the first 50 completed section items. Hide tier, provider and model
// while rating, so changes in the generation mix don't cue the reviewer.
export function FirstAidAudit({
  items,
}: {
  items: { q: Question; s: Session }[];
}) {
  const [index, select] = useState(0),
    [saved, message] = useState("");
  const sample = items.slice(0, 50);
  const row = sample[index];
  if (!row) return null;
  const { q, s } = row;
  const rating = s.items[q.id]?.rubric;
  async function save(data: FormData) {
    const latest = await getOne("sessions", s.blockId);
    if (!latest?.items[q.id]) return;
    const rubric = criteria.map((k) => Number(data.get(k)));
    const issue = String(data.get("issue") ?? "");
    const item = {
      ...latest.items[q.id],
      rubric,
      issue,
      feedbackAt: Date.now(),
    };
    await putOne("sessions", {
      ...latest,
      items: { ...latest.items, [q.id]: item },
    });
    message(
      "Saved · " +
        rubric.reduce((a, b) => a + b, 0) +
        "/30" +
        (rubric[0] < 3 || rubric[1] < 3 ? " · flagged for review" : ""),
    );
    window.dispatchEvent(new Event("fa:refresh"));
  }
  return (
    <details className="mt-2">
      <summary>
        Question quality review ·{" "}
        {sample.filter((r) => r.s.items[r.q.id]?.rubric).length}/{sample.length}{" "}
        of 50 rated
      </summary>
      <p>
        First 50 completed items · rate from 1 (poor) to 5 (excellent). Compare
        against the source.
      </p>
      <select
        aria-label="Review question"
        value={index}
        onChange={(e) => {
          select(+e.target.value);
          message("");
        }}
      >
        {sample.map((r, i) => (
          <option key={r.q.id} value={i}>
            Item {i + 1} {r.s.items[r.q.id]?.rubric ? "✓" : ""}
          </option>
        ))}
      </select>
      <p>
        {q.stem} {q.leadIn}
      </p>
      {q.choices.map((c) => (
        <p key={c.id}>
          {c.id}. {c.text}
        </p>
      ))}
      <p>
        Key {q.correctChoiceId} · {q.explanation.educationalObjective}
      </p>
      <blockquote>{q.sourceFact.ref?.excerpt || q.sourceFact.fact}</blockquote>
      <form
        key={q.id}
        className="flex flex-wrap gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save(new FormData(e.currentTarget)).catch((e) =>
            message(String(e)),
          );
        }}
      >
        {criteria.map((k, i) => (
          <label key={k}>
            {k}{" "}
            <select required name={k} defaultValue={rating?.[i] ?? ""}>
              <option value="">–</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        ))}
        <input
          className="w-full rounded border p-2"
          name="issue"
          placeholder="Closest alternative, decisive clue or issue"
          defaultValue={s.items[q.id]?.issue}
        />
        <button className={btn.secondary}>Save rating</button>
        <span role="status">{saved}</span>
      </form>
    </details>
  );
}
