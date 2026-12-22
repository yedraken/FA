// Gives every patient, relative and colleague their own voice: two of the model's ten built-in speakers of the right
// sex are blended, then nudged up or down for age. The same person always gets the same voice.

export interface Persona {
  sex: "M" | "F";
  age: number;
  /** main speaker, second speaker (0–4 women, 5–9 men) and how much of the main one to use */
  blend: [number, number, number];
  /** 1 = as recorded; children higher, older people a little lower */
  pitch: number;
  /** narrow the sound to a telephone line */
  phone?: boolean;
}

export const SPEAKERS = [
  { id: "ai:0", label: "Woman 1" },
  { id: "ai:1", label: "Woman 2 (brighter)" },
  { id: "ai:2", label: "Woman 3" },
  { id: "ai:3", label: "Woman 4" },
  { id: "ai:4", label: "Woman 5 (deeper)" },
  { id: "ai:5", label: "Man 1" },
  { id: "ai:6", label: "Man 2 (deeper)" },
  { id: "ai:7", label: "Man 3" },
  { id: "ai:8", label: "Man 4 (brighter)" },
  { id: "ai:9", label: "Man 5 (deeper)" },
];

// Speakers in rough order from oldest- to youngest-sounding
const BY_AGE = { F: [4, 2, 0, 3, 1], M: [6, 9, 7, 5, 8] };

/** Small seeded generator, so a replay sounds the same as the first time. */
export function seeded(key: string): () => number {
  let a = 2166136261;
  for (const c of key) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function castVoice(key: string, sex: "M" | "F", age: number, o: { phone?: boolean; speaker?: string; avoid?: Persona } = {}): Persona {
  const rnd = seeded(key);
  const extra = o.phone ? { phone: true } : {};
  const chosen = SPEAKERS.findIndex((s) => s.id === o.speaker);
  if (chosen >= 0) return { sex: chosen < 5 ? "F" : "M", age, blend: [chosen, chosen, 1], pitch: 1, ...extra };
  if (age < 14) {
    // Children: a bright woman's voice, raised. Boys and girls sound alike before the voice breaks.
    const [a, b] = rnd() < 0.5 ? [1, 3] : [3, 1];
    return { sex: "F", age, blend: [a, b, 0.7], pitch: 1.2 - Math.max(3, age) * 0.01, ...extra };
  }
  const order = BY_AGE[sex].filter((s) => s !== o.avoid?.blend[0]);
  const centre = age >= 72 ? 0.6 : age >= 50 ? 1.6 : age >= 30 ? 2.4 : 3.2;
  const at = Math.max(0, Math.min(order.length - 1, Math.round(centre + (rnd() - 0.5) * 2.4)));
  const rest = order.filter((_, i) => i !== at);
  const second = rest[Math.floor(rnd() * rest.length)];
  const aged = age >= 80 ? -0.035 : age >= 65 ? -0.02 : age < 20 ? 0.04 : 0;
  return { sex, age, blend: [order[at], second, 0.62 + rnd() * 0.3], pitch: 1 + aged + (rnd() - 0.5) * 0.05, ...extra };
}
