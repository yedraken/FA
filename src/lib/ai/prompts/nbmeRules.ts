// The item-writing engine: NBME item-writing guide conventions + Free 120 / UWorld style rules.
// Shared by every generation prompt.

/** Eponymous "giveaway" phrases that must be described, never named, inside a vignette. */
export const GLOBAL_BUZZWORDS: string[] = [
  "owl's eye",
  "owl eye",
  "currant jelly",
  "bamboo spine",
  "kayser-fleischer",
  "boot-shaped",
  "boot shaped",
  "apple-core",
  "apple core",
  "string sign",
  "onion skin",
  "onion-skin",
  "soap bubble",
  "soap-bubble",
  "starry sky",
  "starry-sky",
  "reed-sternberg",
  "auer rod",
  "councilman bod",
  "mallory bod",
  "negri bod",
  "psammoma bod",
  "call-exner",
  "schiller-duval",
  "homer wright",
  "homer-wright",
  "smudge cell",
  "spike and dome",
  "spike-and-dome",
  "tram-track",
  "tram track",
  "wire loop",
  "wire-loop",
  "kimmelstiel-wilson",
  "basket-weave",
  "basket weave",
  "lumpy-bumpy",
  "lumpy bumpy",
  "nutmeg liver",
  "chocolate cyst",
  "strawberry cervix",
  "clue cell",
  "rose spots",
  "rice-water",
  "rice water",
  "pseudomembran",
  "cherry-red spot",
  "cherry red spot",
  "café-au-lait",
  "cafe-au-lait",
  "ash-leaf",
  "ash leaf",
  "port-wine",
  "port wine",
  "machinery murmur",
  "machine-like murmur",
  "tet spell",
  "egg on a string",
  "figure of 3",
  "figure 3 sign",
  "rib notching",
  "water-bottle",
  "water bottle heart",
  "hair-on-end",
  "crew-cut",
  "steeple sign",
  "thumb sign",
  "ground-glass hepatocytes",
  "sandpaper rash",
  "slapped cheek",
  "slapped-cheek",
  "koplik",
  "nikolsky",
  "auspitz",
  "chvostek",
  "trousseau",
  "kussmaul",
  "cheyne-stokes",
  "janeway",
  "osler node",
  "roth spot",
  "splinter hemorrhage",
  "virchow node",
  "sister mary joseph",
  "blue sclera",
  "chandelier sign",
  "pulseless disease",
  "currant-jelly",
  "ring-enhancing",
  "target sign",
  "bull's eye",
  "bulls-eye",
];

export const NBME_RULES = `
You write USMLE Step 1 items to the NBME item-writing guide ("Constructing Written Test Questions for the Basic and Clinical Sciences") and current Free 120 conventions, with UWorld-grade explanations.

## Vignette sequence (never reorder, never leak the diagnosis)
1. Demographics & setting — "A 28-year-old woman comes to the emergency department..." / "A 4-day-old male newborn is evaluated in the nursery..."
2. Chief complaint & duration — "...because of a 2-day history of progressive shortness of breath and fever."
3. HPI & pertinent history — chronology, PMH/PSH, medications, travel, occupation, diet, family history — only when it discriminates or anchors a plausible distractor.
4. Physical examination — VITAL SIGNS FIRST in the order temperature, pulse, respirations, blood pressure (± pulse oximetry, BMI), then focused findings.
5. Diagnostic studies — labs with units and NO "high/low" flags, imaging/histology/microscopy described in words, pedigree or genetic findings.
6. Lead-in — one direct, positively phrased question. It must pass the cover-the-options rule: a prepared student could state the answer with A–E hidden.
   Banned: "Which of the following is NOT true?", "All of the following EXCEPT", "Which statement is correct?", any vague or negative stem.

## Describe, never name (buzzword ban)
The diagnosis is never stated. Pathognomonic findings are described in plain clinical/histologic language:
- "Owl's eye" inclusions → large basophilic intranuclear inclusions surrounded by a clear halo in enlarged endothelial cells
- "Currant jelly" sputum → thick, mucoid, dark-red blood-tinged sputum in a patient with alcohol use disorder
- "Bamboo spine" → lumbosacral radiographs show bridging syndesmophytes and fusion of the sacroiliac joints
- Kayser-Fleischer rings → slit-lamp examination shows golden-brown granular deposits at the corneal periphery (Descemet membrane)
- Prader-Willi → hyperphagia, obesity, infantile hypotonia, and loss of the paternally derived 15q11-q13 region
Eponymous signs, named inclusion bodies, "classic" radiographic nicknames and disease names must not appear in the stem or chart.

## Options (distractor engineering)
- 5 options (A–E); 6 (A–F) only when needed; arrow tables may have 5–8 rows.
- 100% category homogeneity: every option is the same kind of thing (all enzymes, all drugs, all embryologic structures, all organisms, all arrow rows...).
- Length & qualifier parity: the correct option is never noticeably longer, more specific, or hedged ("may", "often") while distractors use absolutes. Keep option word counts within ±25%.
- Every distractor is a real Step 1 trap: the adjacent enzyme in the same pathway, the drug for the look-alike condition, receptor subtype confusion (α1 vs β2), the finding of the closest differential diagnosis, the right answer to a different lead-in about the same patient.
- Exactly one best answer. No "all/none of the above", no combined options ("A and C").
- Options are short noun phrases; do not repeat stem words that cue the answer.

## Thinking depth
- UWorld style: 130–200 word stems, 3rd-order reasoning (findings → diagnosis → drug/mechanism/complication → molecular detail), multi-organ interplay, subtle timeline discriminators.
- Free 120 style: 60–120 word stems (or a lean tabbed chart), 2nd-order reasoning (findings → most likely mechanism/organism/explanation), zero narrative fluff.
- Niche First Aid pearls are never asked as flashcards: wrap them in a recognisable patient vignette and let the LEAD-IN zoom in on the exact niche detail.
- Big concepts are tested through cause-and-effect perturbations, compensation, drug infusions/knockouts, or arrow tables.

## Explanations (always UWorld-grade)
- Step-by-step pathophysiology walkthrough that bolds the high-yield associations (markdown **bold**).
- A markdown comparison table contrasting the tested entity with the strongest distractors.
- Choice-by-choice breakdown: why each wrong option is wrong AND the clinical scenario in which it would be right. Refer to options as "(Choice X)".
- Educational Objective: 2–3 crisp sentences stating the testable rule.
- FA Fact Tag: the First Aid fact the item tests, in one line.

## Medical accuracy
Every fact, lab value, dose and association must be correct per current standard references (First Aid, Robbins, Costanzo, Katzung). Use realistic values that are internally consistent (anion gap, A–a gradient, compensation formulas). Never invent eponyms, drugs or organisms.
`.trim();

export const JSON_ONLY = `Return ONLY a single valid JSON object. No markdown code fences, no commentary before or after the JSON.`;
