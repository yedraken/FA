// Sounds written into a reply in square brackets, e.g. "It's my [gasp] chest". Only the listed ones count; any other
// bracketed stage direction is shown in the transcript and never read aloud.

export type Cue = "breath" | "gasp" | "sigh" | "groan" | "cough" | "sob" | "pause";

const WORDS: [RegExp, Cue][] = [
  [/gasp/, "gasp"],
  [/sigh/, "sigh"],
  [/groan|moan|winc|grimac|grunt|cries out/, "groan"],
  [/cough|clears? (?:his|her|their)? ?throat/, "cough"],
  [/sob|cry|crying|tear|sniff|weep|whimper/, "sob"],
  [/breath|pant|inhale|exhale|wheez/, "breath"],
  [/pause|silence|trails? off|beat/, "pause"],
];

const SHOWN: Record<Cue, string> = { breath: "takes a breath", gasp: "gasps", sigh: "sighs", groan: "groans", cough: "coughs", sob: "sobs", pause: "pauses" };

export type Part = { text: string } | { cue: Cue } | { note: string };

/** Splits a reply into spoken text, sounds, and observations ("The eyes stay shut") that aren't spoken. */
export function splitReply(reply: string): Part[] {
  const out: Part[] = [];
  for (const piece of reply.split(/(\[[^\]]{1,160}\]|\*[a-z][a-z ,']{2,60}\*)/i)) {
    if (!piece) continue;
    const inner = /^(?:\[(.*)\]|\*(.*)\*)$/.exec(piece);
    if (!inner) {
      if (piece.trim()) out.push({ text: piece });
      continue;
    }
    const s = (inner[1] ?? inner[2] ?? "").trim();
    const low = s.toLowerCase();
    // One or two words are a sound; a longer phrase is an observation for the reader.
    const cue = low.split(/\s+/).length <= 3 ? WORDS.find(([rx]) => rx.test(low))?.[1] : undefined;
    out.push(cue ? { cue } : { note: s });
  }
  return out;
}

export const cueLabel = (c: Cue): string => SHOWN[c];

/** The words alone, for the device's own voices and for counting. */
export function spokenText(reply: string): string {
  return splitReply(reply)
    .map((p) => ("text" in p ? p.text : " … "))
    .join("")
    .replace(/(?:\s*…\s*)+/g, "… ")
    .replace(/\s+/g, " ")
    .replace(/^…\s*|(?<=[.!?])\s*…\s*$/g, "")
    .trim();
}
