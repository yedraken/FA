/** Text normalisation shared by page search, search-hit boxes on the page, and match marking. */

/**
 * Lowercases and simplifies text for matching: rejoins words split by a hyphen at a line break ("hypo-\nkalemia"),
 * removes accents, treats punctuation as spaces and collapses whitespace. Keeps "-" and "/" inside words (B-cell, IL-2).
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/([a-z])[-\u00ad\u2010\u2011]\s*\n\s*([a-z])/g, "$1$2")
    .replace(/[^a-z0-9\-/+%α-ω]+/g, " ")
    .replace(/(^|\s)[-/]+|[-/]+(?=\s|$)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Spellings that count as the same word: singular/plural forms (cells/cell, arteries/artery, nuclei/nucleus, ...). */
export function termVariants(term: string): string[] {
  const words = term.split(" ");
  const last = words.pop()!;
  const forms = new Set([last]);
  if (last.length >= 4) {
    if (/ies$/.test(last)) forms.add(last.slice(0, -3) + "y");
    else if (/(ses|xes|zes|ches|shes)$/.test(last)) forms.add(last.slice(0, -2));
    else if (/i$/.test(last) && last.length >= 5) forms.add(last.slice(0, -1) + "us");
    else if (/s$/.test(last) && !/(ss|us|is)$/.test(last)) forms.add(last.slice(0, -1));
    if (forms.size === 1) {
      // Looks singular: add the plural
      if (/[^aeiou]y$/.test(last)) forms.add(last.slice(0, -1) + "ies");
      else if (/us$/.test(last)) forms.add(last.slice(0, -2) + "i");
      else if (/(s|x|z|ch|sh)$/.test(last)) forms.add(last + "es");
      else forms.add(last + "s");
    }
  }
  const prefix = words.length ? words.join(" ") + " " : "";
  return [...forms].map((f) => prefix + f);
}
