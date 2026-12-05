// Decides whether a figure extracted from a PDF belongs with the question stem or with the explanation,
// so explanation tables/diagrams are only shown after the question is answered.

export type FigurePlacement = "stem" | "explanation";

export interface PlacementContext {
  sourcePage?: number;
  endPage?: number;
  /** Page holding the last answer option */
  optionsPage?: number;
  /** Fraction from the top of optionsPage where the last option line sits */
  optionsBottomY?: number | null;
  /** Explanation pages (in-item or a later Answers & Explanations section) */
  explanationPage?: number;
  explanationEndPage?: number;
}

export interface PlacedFigure {
  placement: FigurePlacement;
  /** false when the rule had to guess — shown in review so the user can check */
  sure: boolean;
}

/** page: the figure's PDF page; yTop: its top edge as a fraction from the page top, if known. */
export function placeFigure(page: number | undefined, yTop: number | undefined, q: PlacementContext): PlacedFigure {
  if (page == null) return { placement: "stem", sure: false };
  const inExp = q.explanationPage != null && page >= q.explanationPage && page <= (q.explanationEndPage ?? q.explanationPage);
  const op = q.optionsPage;
  if (op != null) {
    if (page < op) return { placement: "stem", sure: true };
    if (page > op) return { placement: inExp || page <= (q.endPage ?? page) ? "explanation" : "stem", sure: inExp || page <= (q.endPage ?? page) };
    // Same page as the options: above them = stem (ECG, CT before the lead-in), below = explanation.
    if (yTop != null && q.optionsBottomY != null) return { placement: yTop >= q.optionsBottomY - 0.005 ? "explanation" : "stem", sure: true };
    // No position: if the explanation only starts on a later page, everything here is question material.
    if (q.explanationPage == null || q.explanationPage > op) return { placement: "stem", sure: true };
    return { placement: "stem", sure: false };
  }
  if (inExp && !(q.sourcePage != null && page >= q.sourcePage && page <= (q.endPage ?? q.sourcePage))) return { placement: "explanation", sure: true };
  return { placement: "stem", sure: !inExp };
}
