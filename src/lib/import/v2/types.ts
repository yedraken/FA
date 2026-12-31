// Import Bank V2 core types: source regions, evidence provenance, open multi-page question records,
// unassigned media tray items, and exportable baseline/comparison manifests.

import type { BBox } from "../figures";
import type { ParsedFigure, ParsedQuestion } from "../parseText";

export type RegionRole =
  | "header"
  | "stem"
  | "lead_in"
  | "option_row"
  | "mark_gutter"
  | "table"
  | "explanation"
  | "choice_explanation"
  | "tip"
  | "objective"
  | "figure"
  | "exhibit_modal"
  | "overlay"
  | "key_cue"
  | "key_section"
  | "continuation_banner"
  | "chrome"
  | "unknown";

export type RegionDisposition = "assigned" | "repeated" | "ignored_chrome" | "pending_review";

export interface SourceRegion {
  regionId: string;
  sourceId: string;
  sourceKind: "pdf" | "screenshot" | "text";
  page: number;
  imageIndex?: number;
  bbox?: BBox;
  readingOrder: number;
  role: RegionRole;
  rawText: string;
  normalizedText?: string;
  confidence?: number;
  cropRef?: { imageIndex?: number; page?: number; bbox?: BBox };
  externalId?: string;
  itemNumber?: number;
  blockScope?: number;
  disposition: RegionDisposition;
  ownerRecordId?: string;
  duplicateOfRegionId?: string;
  reason?: string;
}

export type KeyEvidenceSource =
  | "visual-check"
  | "printed-mark"
  | "explicit-key"
  | "answer-key-section"
  | "inferred-from-explanation"
  | "user-confirmed";

export interface KeyEvidence {
  letter: string;
  source: KeyEvidenceSource;
  /** True only for verified source marks/keys or explicit user confirmation; never true for inference alone. */
  verified: boolean;
  page?: number;
  imageIndex?: number;
  regionId?: string;
  cropBbox?: BBox;
  optionText?: string;
  confidence?: number;
  reason?: string;
}

export interface OptionEvidence {
  id: string;
  text: string;
  rawText?: string;
  sourcePages: number[];
  regionIds: string[];
  obscured?: boolean;
  clipped?: boolean;
  explanation?: string;
  peerPercent?: number;
  isSelectedRadio?: boolean;
  hasRedX?: boolean;
  isStruckThrough?: boolean;
  textConflicts?: string[];
}

export interface OptionRunSnapshot {
  page?: number;
  imageIndex?: number;
  startLine?: number;
  endLine?: number;
  choices: { id: string; text: string; obscured?: boolean; peerPercent?: number }[];
  markedCorrect?: string;
  markSource?: KeyEvidenceSource;
  clippedBottom?: boolean;
  endOfListSeen?: boolean;
}

export interface CandidateOwner {
  recordId: string;
  externalId?: string;
  number?: number;
  score: number;
  reason: string;
}

export interface UnassignedMediaItem {
  id: string;
  imageIndex?: number;
  page?: number;
  bbox?: BBox;
  dataUrl?: string;
  width?: number;
  height?: number;
  caption?: string;
  placement: "explanation" | "stem";
  reason: string;
  candidateOwners: CandidateOwner[];
}

export interface TrackedFigure extends ParsedFigure {
  page?: number;
  sourcePages?: number[];
  ownerReason?: string;
  placementSure?: boolean;
  thumbnailHash?: string;
}

export interface QuestionRecord {
  recordId: string;
  blockScope: number;
  captureOrder: number;
  externalId?: string;
  verifiedExternalIds: string[];
  itemNumber?: number;
  sourcePages: number[];
  exhibitPages: number[];
  sourceImages: number[];
  regionIds: string[];
  stem: string;
  leadIn: string;
  tables: string[];
  optionRuns: OptionRunSnapshot[];
  options: Map<string, OptionEvidence>;
  keyEvidence: KeyEvidence[];
  keyConflicts: string[];
  explanationParts: { page?: number; text: string; regionId?: string }[];
  choiceExplanations: Map<string, string>;
  attendingTip?: string;
  additionalInfo?: string;
  educationalObjective?: string;
  systemHint?: string;
  topicHint?: string;
  figures: TrackedFigure[];
  optionsComplete?: boolean;
  clippedEdges: ("top" | "bottom" | "left" | "right")[];
  missingOptionLabels: string[];
  warnings: string[];
  optionsPage?: number;
  explanationPage?: number;
  explanationEndPage?: number;
  pendingKeyCue?: { page: number; regionId: string };
}

export interface ManifestQuestionEntry {
  identity: string;
  externalId?: string;
  number?: number;
  captureOrder: number;
  sourcePages: number[];
  exhibitPages: number[];
  choiceLabels: string[];
  correct?: string;
  keySource?: KeyEvidenceSource;
  keyVerified: boolean;
  keyConflicts: string[];
  explanationChars: number;
  explanationPages: number[];
  stemFigureCount: number;
  explanationFigureCount: number;
  uncertainFigureCount: number;
  partial: boolean;
  eligibleForSave: boolean;
  issues: string[];
}

export interface ImportManifest {
  version: 2;
  engine: "legacy" | "v2";
  createdAt: number;
  totalPages: number;
  accountedPages: number[];
  regionSummary: Record<RegionDisposition, number>;
  questions: ManifestQuestionEntry[];
  unassignedMediaCount: number;
}

export interface QuestionManifestDiff {
  identity: string;
  externalId?: string;
  number?: number;
  status: "matched" | "only_in_legacy" | "only_in_v2" | "changed";
  changes: string[];
}

export interface ImportManifestDiff {
  legacyCount: number;
  v2Count: number;
  legacyChoiceCount: number;
  v2ChoiceCount: number;
  legacyVerifiedKeys: number;
  v2VerifiedKeys: number;
  unchanged: number;
  changed: number;
  onlyInLegacy: number;
  onlyInV2: number;
  items: QuestionManifestDiff[];
}

export interface ReconstructedQuestion extends ParsedQuestion {
  recordId?: string;
  sourcePages?: number[];
  exhibitPages?: number[];
  attendingTip?: string;
  keyEvidence?: KeyEvidence[];
  keyConflicts?: string[];
  optionsComplete?: boolean;
  missingOptionLabels?: string[];
  partial?: boolean;
  userLockedFields?: string[];
}
