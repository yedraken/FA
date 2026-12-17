export type PatientVoice = { id: string; label: string };
export function patientSpeech(text: string) {
  const nums = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  return text.replace(
    /(?<![\d/.])\b(10|[0-9])\s*\/\s*10\b(?!\s*\/\s*\d)/g,
    (_, n) => nums[Number(n)] + " out of ten",
  );
}
export function voiceFor(voices: PatientVoice[], preferred: string, encounter: string) {
  if (!voices.length) return "";
  if (preferred) return voices.find((v) => v.id === preferred)?.id || voices[0].id;
  let seed = 0;
  for (const c of encounter) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
  return voices[seed % voices.length].id;
}
