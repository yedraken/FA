// Bedside visual exhibit builders for Ward orders (Feature 2):
// - Hospital-grade Cascade 3-D 12-lead ECGs & rhythm strips (including realistic benign normal variants
//   and technical traps on routine non-cardiac admissions) + Acid-Base plots ($0 cost, offline-ready)
// - Local Image Reservoir matching via reservoir.ts
// - Optional Wikimedia Commons / Open-i lookup via onlineSearch.ts for CXR / CT / POCUS / Smears

import { CASCADE_ECG_MAP, type CascadeEcgId } from "../media/cascadeEcg";
import type { AcidBaseSpec, EcgPresetId, EcgSpec, GraphSpec } from "../media/graphTypes";
import { fetchImageAsDataUrl } from "../ai/transport";
import { searchOnlineMedicalImages, type OnlineSearchCategory } from "../media/onlineSearch";
import {mediaCatalogue} from "../db/qbankDb"
import {allowed,preferred,sameStudy} from "../media/clinicalImages"
import { getMedia, rankReservoirMedia } from "../media/reservoir";
import type { BedsideExhibitKind, WardOrder, WardTruthSheet } from "./types";

export function detectBedsideExhibitKind(label: string): BedsideExhibitKind | null {
  const s = label.toLowerCase();
  if (/\becg\b|\bekg\b|electrocardiogram|rhythm strip|telemetry/.test(s)) return "ecg";
  if (/chest x-?ray|\bcxr\b|chest radiograph/.test(s)) return "cxr";
  if (/\bct\b|ctpa|computed tomography/.test(s)) return "ct";
  if (/pocus|ultrasound|echo|echocardiogram|doppler|fast scan/.test(s)) return "us";
  if (/\babg\b|\bvbg\b|blood gas/.test(s)) return "abg";
  if (/blood smear|peripheral smear|blood film|gram stain/.test(s)) return "smear";
  return null;
}

export function inferEcgPreset(resultText: string, diagnosis = ""): EcgPresetId {
  const s = `${resultText} ${diagnosis}`.toLowerCase();
  if (/torsades|polymorphic vt/.test(s)) return "torsades";
  if (/ventricular tachycardia|\bvtach\b|\bvt\b|wide[- ]complex tachycardia/.test(s)) return "vtach";
  if (/hyperkal|peaked t|tall t|tented t|sine[- ]wave/.test(s)) return "hyperkalemia";
  if (/st[- ]?elevation|stemi|tombston|convex st|inferior mi|anterior mi|lateral mi|posterior mi|wellens|de winter|pericarditis|brugada/.test(s)) return "stemi";
  if (/atrial flutter|sawtooth/.test(s)) return "aflutter";
  if (/atrial fibrillation|a-?fib|irregularly irregular|absent p/.test(s)) return "afib";
  if (/\bsvt\b|supraventricular tachycardia|avnrt|avrt|narrow[- ]complex tachycardia/.test(s)) return "svt";
  if (/complete heart block|third[- ]degree|3rd[- ]degree|av dissociation/.test(s)) return "av_block_3";
  if (/mobitz\s*(ii|2)|2:1 av block/.test(s)) return "av_block_2_mobitz2";
  if (/mobitz\s*(i|1)|wenckebach/.test(s)) return "av_block_2_mobitz1";
  if (/first[- ]degree|1st[- ]degree|prolonged pr/.test(s)) return "av_block_1";
  if (/wpw|wolff[- ]parkinson|delta wave|pre-?excit/.test(s)) return "wpw";
  if (/long qt|prolonged qtc|qtc\s*[>≥]?\s*(4[789]\d|5\d\d)/.test(s)) return "long_qt";
  return "normal_sinus";
}

function stableHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

/**
 * Picks a clinically realistic routine admission ECG variant when a non-cardiac patient's
 * ECG has no acute pathology ("within normal limits" / "normal sinus rhythm").
 * Teaches students to recognise benign variants & technical traps rather than calling cath lab
 * on every unfamiliar squiggle!
 */
export function pickRoutineBenignEcgVariant(opts: {
  diagnosis?: string;
  age?: number;
  sex?: "M" | "F";
  hr?: number;
}): { cascadeId: CascadeEcgId; formalReport: string } {
  const hr = Math.max(30, Math.min(220, Math.round(opts.hr ?? 74)));
  const age = opts.age ?? 45;
  const sex = opts.sex ?? "M";
  const seed = stableHash(`${(opts.diagnosis ?? "").toLowerCase()}|${age}|${sex}|${hr}`);

  // Fast sinus rates (sepsis, dehydration, DKA, pain, fever, anxiety):
  // ~35% show a classic benign Ta-wave pseudo-ST depression bowl; rest clean sinus tachycardia.
  if (hr >= 105) {
    if (age <= 50 && seed % 10 < 3) {
      return {
        cascadeId: "ta_wave_tachycardia",
        formalReport: `Sinus tachycardia at ~${hr}/min with downsloping PR segments flowing smoothly into upsloping J-points (benign atrial repolarisation Ta wave); no true ischaemic ST depression.`,
      };
    }
    return {
      cascadeId: "sinus_tachy",
      formalReport: `Sinus tachycardia at ~${hr}/min, normal axis, narrow QRS, no acute ischaemic ST–T changes.`,
    };
  }

  // Slow resting rates: young/fit -> athletic sinus bradycardia
  if (hr <= 54) {
    if (age <= 45) {
      return {
        cascadeId: "athlete_bradycardia",
        formalReport: `Sinus bradycardia at ~${hr}/min with 1:1 AV conduction, upper-normal PR, and prominent healthy voltages — benign athletic vagal tone; no acute pathology.`,
      };
    }
    return {
      cascadeId: "sinus_brady",
      formalReport: `Sinus bradycardia at ~${hr}/min, 1:1 AV conduction, normal axis, no acute ischaemia.`,
    };
  }

  // Normal resting rate (55–104/min) on a routine non-cardiac admission:
  // Realistic blend of clean NSR (~35%) and common "doesn't look normal, actually fine" variants (~65%)!
  const bucket = seed % 20;

  if (sex === "M" && age <= 42) {
    if (bucket < 5) {
      return {
        cascadeId: "male_ste",
        formalReport: `Normal sinus rhythm at ~${hr}/min with 1.5–2 mm concave ST elevation in V2–V3 and upright T waves, zero reciprocal depression — normal male-pattern ST elevation (benign variant).`,
      };
    }
    if (bucket < 9) {
      return {
        cascadeId: "early_repol",
        formalReport: `Sinus rhythm at ~${hr}/min with J-point 'fish-hook' notching, mild concave ST elevation in V3–V6, and tall asymmetrical T waves without PR depression or reciprocal changes — benign early repolarisation.`,
      };
    }
    if (bucket < 12) {
      return {
        cascadeId: "sinus_arrhythmia",
        formalReport: `Respiratory sinus arrhythmia (~${hr}/min average) with identical upright P waves and constant PR before every QRS — normal benign variant.`,
      };
    }
    if (bucket < 14) {
      return {
        cascadeId: "incomplete_rbbb",
        formalReport: `Sinus rhythm at ~${hr}/min with rSR' pattern in V1 (QRS 104 ms) and no ST elevation — benign incomplete RBBB.`,
      };
    }
    if (bucket === 14) {
      return {
        cascadeId: "lead_swap_la_ra",
        formalReport: `Technical artefact: LA/RA arm lead reversal (inverted P/QRS/T in Lead I and positive aVR, with normal precordial R-wave progression V1–V6). Repeat 12-lead with correct limb lead placement — otherwise normal sinus rhythm.`,
      };
    }
    return {
      cascadeId: "normal_sinus",
      formalReport: `Normal sinus rhythm at ~${hr}/min, normal axis, normal intervals, no acute ST–T abnormalities.`,
    };
  }

  if (sex === "F" && age <= 42) {
    if (bucket < 4) {
      return {
        cascadeId: "sinus_arrhythmia",
        formalReport: `Respiratory sinus arrhythmia (~${hr}/min average) with normal upright P waves and constant PR — normal benign variant.`,
      };
    }
    if (bucket < 7) {
      return {
        cascadeId: "early_repol",
        formalReport: `Sinus rhythm at ~${hr}/min with mild J-point notching and concave ST elevation in V3–V5 without reciprocal changes — benign early repolarisation.`,
      };
    }
    if (bucket < 10) {
      return {
        cascadeId: "septal_q",
        formalReport: `Normal sinus rhythm at ~${hr}/min with narrow (<30 ms) physiological septal q waves in III/aVL/V6 and normal T waves — normal variant (not prior MI).`,
      };
    }
    if (bucket < 12) {
      return {
        cascadeId: "incomplete_rbbb",
        formalReport: `Sinus rhythm at ~${hr}/min with rSR' in V1 (QRS 104 ms) — benign incomplete RBBB.`,
      };
    }
    if (bucket === 12) {
      return {
        cascadeId: "benign_pac",
        formalReport: `Sinus rhythm at ~${hr}/min with occasional isolated premature atrial contractions (PACs); normal intervals, no acute ischaemia.`,
      };
    }
    if (bucket === 13) {
      return {
        cascadeId: "lead_swap_la_ra",
        formalReport: `Technical artefact: LA/RA arm lead reversal (inverted Lead I, upright aVR, normal V1–V6 progression). Repeat ECG with limb leads corrected — otherwise normal.`,
      };
    }
    return {
      cascadeId: "normal_sinus",
      formalReport: `Normal sinus rhythm at ~${hr}/min, normal axis, normal intervals, no acute ST–T abnormalities.`,
    };
  }

  // Older adults (age > 42) on routine non-cardiac admission
  if (bucket < 3) {
    return {
      cascadeId: "benign_pvc",
      formalReport: `Sinus rhythm at ~${hr}/min with an isolated unifocal PVC and compensatory pause; normal underlying QRS/ST–T, no acute ischaemia.`,
    };
  }
  if (bucket < 6) {
    return {
      cascadeId: "benign_pac",
      formalReport: `Sinus rhythm at ~${hr}/min with occasional benign premature atrial contractions; no acute ischaemic changes.`,
    };
  }
  if (bucket < 8) {
    return {
      cascadeId: "incomplete_rbbb",
      formalReport: `Sinus rhythm at ~${hr}/min with incidental incomplete RBBB (QRS 104 ms); no acute ST–T changes.`,
    };
  }
  if (bucket < 10) {
    return {
      cascadeId: "av_block_1",
      formalReport: `Sinus rhythm at ~${hr}/min with asymptomatic mild first-degree AV delay (PR 240–280 ms), 1:1 conduction, no acute ischaemia.`,
    };
  }
  if (bucket < 12) {
    return {
      cascadeId: "septal_q",
      formalReport: `Sinus rhythm at ~${hr}/min with narrow (<30 ms) physiological septal q waves in Lead III and normal T waves — no acute or prior infarct.`,
    };
  }
  if (bucket === 12) {
    return {
      cascadeId: "lead_swap_la_ra",
      formalReport: `Technical artefact: LA/RA arm lead reversal (inverted Lead I, positive aVR, normal chest lead progression). Repeat with correct limb electrodes — no acute cardiac abnormality.`,
    };
  }
  return {
    cascadeId: "normal_sinus",
    formalReport: `Normal sinus rhythm at ~${hr}/min, normal axis, normal intervals, no acute ST–T abnormalities.`,
  };
}

/**
 * Maps Ward order resultText + truth sheet to the most accurate Cascade 12-lead / rhythm model.
 * Explicitly recognises benign normal variants, technical traps, acute OMI territories,
 * channelopathies, electrolytes/toxicology, conduction blocks, and arrhythmias.
 */
export function inferCascadeEcg(
  resultText: string,
  truth: Partial<Pick<WardTruthSheet, "vitals" | "diagnosis" | "age" | "sex">> = {},
): { cascadeId: CascadeEcgId; isRoutineBenignFallback: boolean; formalReportFallback?: string } {
  const r = resultText.toLowerCase();
  const s = `${resultText} ${truth.diagnosis ?? ""}`.toLowerCase();
  const hr = Math.round(truth.vitals?.hr ?? 75);

  // 1. Explicit benign variants & technical traps (check BEFORE generic STEMI/AF rules so "benign early repol ST elevation" doesn't trigger STEMI!)
  if (/la\/?ra|arm lead (swap|revers)|limb lead (swap|revers)|lead reversal/.test(s)) return { cascadeId: "lead_swap_la_ra", isRoutineBenignFallback: false };
  if (/v1\/?v3.*swap|chest lead swap|precordial.*swap/.test(s)) return { cascadeId: "lead_swap_v1_v3", isRoutineBenignFallback: false };
  if (/right[- ]sided chest lead|mirrored chest/.test(s)) return { cascadeId: "right_sided_chest", isRoutineBenignFallback: false };
  if (/tremor arte?fact|shivering arte?fact|parkinson.*arte?fact/.test(s)) return { cascadeId: "tremor_artefact", isRoutineBenignFallback: false };
  if (/movement arte?fact|pseudo[- ]?vt|tooth[- ]?brush/.test(s)) return { cascadeId: "movement_vt_artefact", isRoutineBenignFallback: false };
  if (/signal loss|lead disconnect|electrode off|flatline arte?fact/.test(s)) return { cascadeId: "signal_loss_pause", isRoutineBenignFallback: false };

  if (/early repolari[sz]ation|j[- ]?point notch|fish[- ]?hook/.test(s)) return { cascadeId: "early_repol", isRoutineBenignFallback: false };
  if (/normal male[- ]?pattern|male[- ]?pattern st/.test(s)) return { cascadeId: "male_ste", isRoutineBenignFallback: false };
  if (/sinus arrhythmia|respiratory sinus/.test(s)) return { cascadeId: "sinus_arrhythmia", isRoutineBenignFallback: false };
  if (/athlete|athletic brady|high vagal tone/.test(s)) return { cascadeId: "athlete_bradycardia", isRoutineBenignFallback: false };
  if (/incomplete rbbb|incomplete right bundle/.test(s)) return { cascadeId: "incomplete_rbbb", isRoutineBenignFallback: false };
  if (/septal q\b|physiological q wave/.test(s)) return { cascadeId: "septal_q", isRoutineBenignFallback: false };
  if (/ta wave|atrial repolari[sz]ation/.test(s)) return { cascadeId: "ta_wave_tachycardia", isRoutineBenignFallback: false };
  if (/vagal(?:ly)?.*(block|pause)/.test(s)) return { cascadeId: "vagal_av_block", isRoutineBenignFallback: false };
  if (/digoxin effect|scooped st|salvador dal/.test(s)) return { cascadeId: "digoxin_effect", isRoutineBenignFallback: false };
  if (/short pr.*(no delta|without delta|normal variant)/.test(s)) return { cascadeId: "short_pr_normal", isRoutineBenignFallback: false };
  if (/\baivr\b|accelerated idioventricular/.test(s)) return { cascadeId: "aivr", isRoutineBenignFallback: false };

  // 2. Life-threatening rhythms & arrests
  if (/ventricular fibrillation|\bvfib\b|\bvf arrest\b/.test(s)) return { cascadeId: "vfib", isRoutineBenignFallback: false };
  if (/asystole/.test(s)) return { cascadeId: "asystole", isRoutineBenignFallback: false };
  if (/torsades|polymorphic vt/.test(s)) return { cascadeId: "torsades", isRoutineBenignFallback: false };
  if (/pre[- ]?excited af|wpw.*(af|fibrillation)|af.*wpw/.test(s)) return { cascadeId: "preexcited_afib", isRoutineBenignFallback: false };
  if (/ventricular tachycardia|\bvtach\b|\bvt\b|wide[- ]complex tachycardia/.test(s)) return { cascadeId: "vtach", isRoutineBenignFallback: false };

  // 3. Emergency mimics, channelopathies, pericardial, PE & tox (check BEFORE generic ST-elevation catch-all so Brugada/Pericarditis don't map to anterior STEMI!)
  if (/brugada.*(type\s*2|saddleback)/.test(s)) return { cascadeId: "brugada_2", isRoutineBenignFallback: false };
  if (/brugada|coved st[- ]?elevation.*v1/.test(s)) return { cascadeId: "brugada_1", isRoutineBenignFallback: false };
  if (/pericarditis|pr depression|diffuse concave st/.test(s)) return { cascadeId: "pericarditis", isRoutineBenignFallback: false };
  if (/takotsubo|stress cardiomyopathy|apical balloon/.test(s)) return { cascadeId: "takotsubo", isRoutineBenignFallback: false };
  if (/osborn|hypothermia/.test(s)) return { cascadeId: "hypothermia_osborn", isRoutineBenignFallback: false };
  if (/tamponade|electrical alternans/.test(s)) return { cascadeId: "tamponade_alternans", isRoutineBenignFallback: false };
  if (/tricyclic|\btca\b|amitriptyline|nortriptyline|sodium[- ]channel.*block|terminal r.*avr/.test(s)) return { cascadeId: "tca_toxicity", isRoutineBenignFallback: false };
  if (/pulmonary embol|s1q3t3|\bpe\b.*(strain|tachy)|rv strain/.test(s)) return { cascadeId: "pe_rv_strain", isRoutineBenignFallback: false };

  // 4. Specific OMI / STEMI equivalents & territories
  if (/de winter/.test(s)) return { cascadeId: "de_winter", isRoutineBenignFallback: false };
  if (/wellens.*(type\s*a|biphasic)|biphasic t.*v2/.test(s)) return { cascadeId: "wellens_a", isRoutineBenignFallback: false };
  if (/wellens/.test(s)) return { cascadeId: "wellens_b", isRoutineBenignFallback: false };
  if (/sgarbossa|lbbb.*(mi|stemi|concordant)|(mi|stemi).*lbbb/.test(s)) return { cascadeId: "lbbb_sgarbossa", isRoutineBenignFallback: false };
  if (/hyperacute t/.test(s)) return { cascadeId: "hyperacute_t", isRoutineBenignFallback: false };
  if (/posterior\s*(mi|stemi|omi|infarct)|v7[-–]v9|horizontal st depression.*v1[-–]v3/.test(s)) return { cascadeId: "posterior_stemi", isRoutineBenignFallback: false };
  if (/left main|lmca|three[- ]vessel|multivessel.*avr|st[- ]?elevation.*avr|avr.*st[- ]?elevation/.test(s)) return { cascadeId: "left_main", isRoutineBenignFallback: false };
  if (/south african|high lateral|diagonal|d1 occlusion/.test(s)) return { cascadeId: "high_lateral_stemi", isRoutineBenignFallback: false };
  if (/wraparound lad|anteroinferior/.test(s)) return { cascadeId: "anterior_wrap", isRoutineBenignFallback: false };
  if (/inferior.*(lcx|circumflex)/.test(s)) return { cascadeId: "inferior_lcx", isRoutineBenignFallback: false };
  if (/old inferior|prior inferior|healed inferior/.test(s)) return { cascadeId: "old_inferior_mi", isRoutineBenignFallback: false };
  if (/inferior\s*(mi|stemi|omi|infarct)|st[- ]?elevation.*(ii,\s*iii|ii\/iii|inferior)|iii\s*>\s*ii|v4r/.test(s)) return { cascadeId: "inferior_rca", isRoutineBenignFallback: false };
  if (/(anterolateral|lateral)\s*(mi|stemi|omi|infarct)|st[- ]?elevation.*(i,\s*avl|v5|v6|lateral)/.test(s)) return { cascadeId: "lateral_stemi", isRoutineBenignFallback: false };
  if (/anterior\s*(mi|stemi|omi|infarct)|anteroseptal|proximal lad|st[- ]?elevation|stemi|tombston|convex st/.test(s)) return { cascadeId: "anterior_prox", isRoutineBenignFallback: false };

  // 5. Electrolytes
  if (/hyperkal.*(severe|wide|sine|brady|absent p|flat p)|widened qrs.*peaked t|peaked t.*widened qrs/.test(s)) {
    return { cascadeId: "hyperkalemia_severe", isRoutineBenignFallback: false };
  }
  if (/hyperkal|peaked t|tented t/.test(s)) return { cascadeId: "hyperkalemia", isRoutineBenignFallback: false };
  if (/hypokal|\bu wave|flattened t/.test(s)) return { cascadeId: "hypokalemia", isRoutineBenignFallback: false };
  if (/hypocalc/.test(s)) return { cascadeId: "hypocalcemia_long_qt", isRoutineBenignFallback: false };
  if (/hypercalc|short qt/.test(s)) return { cascadeId: "hypercalcemia_short_qt", isRoutineBenignFallback: false };
  if (/long qt|prolonged qtc|qtc\s*[>≥]?\s*(4[789]\d|5\d\d)/.test(s)) return { cascadeId: "drug_long_qt", isRoutineBenignFallback: false };

  // 6. NSTEMI / subendocardial ischaemia
  if (/nstemi|non-st|st[- ]?depression|subendocardial isch/.test(s)) return { cascadeId: "lateral_ischemia", isRoutineBenignFallback: false };

  // 7. Atrial arrhythmias, SVTs & AV blocks
  if (/atrial flutter.*4:1/.test(s)) return { cascadeId: "aflutter_4_1", isRoutineBenignFallback: false };
  if (/atrial flutter.*variable/.test(s)) return { cascadeId: "aflutter_var", isRoutineBenignFallback: false };
  if (/atrial flutter|sawtooth/.test(s)) return { cascadeId: "aflutter_2_1", isRoutineBenignFallback: false };
  if (/multifocal atrial|\bmat\b/.test(s)) return { cascadeId: "mat", isRoutineBenignFallback: false };
  if (/atrial tachycardia/.test(s)) return { cascadeId: "atach", isRoutineBenignFallback: false };
  if (/(slow af|af.*hyperk)/.test(s)) return { cascadeId: "afib_slow_hyperk", isRoutineBenignFallback: false };
  if (/atrial fibrillation|a-?fib|irregularly irregular|absent p/.test(s)) {
    return { cascadeId: hr >= 110 || /\brvr\b|rapid|fast/.test(s) ? "afib_rvr" : "afib", isRoutineBenignFallback: false };
  }
  if (/\bavrt\b|orthodromic/.test(s)) return { cascadeId: "svt_avrt", isRoutineBenignFallback: false };
  if (/\bsvt\b|supraventricular tachycardia|avnrt|narrow[- ]complex tachycardia/.test(s)) return { cascadeId: "svt_avnrt", isRoutineBenignFallback: false };
  if (/complete heart block|third[- ]degree|3rd[- ]degree|av dissociation/.test(s)) return { cascadeId: "complete_heart_block", isRoutineBenignFallback: false };
  if (/2:1 av block/.test(s)) return { cascadeId: "av_block_2_1", isRoutineBenignFallback: false };
  if (/mobitz\s*(ii|2)/.test(s)) return { cascadeId: "mobitz_2", isRoutineBenignFallback: false };
  if (/mobitz\s*(i|1)|wenckebach/.test(s)) return { cascadeId: "mobitz_1", isRoutineBenignFallback: false };
  if (/first[- ]degree|1st[- ]degree|prolonged pr/.test(s)) return { cascadeId: "av_block_1", isRoutineBenignFallback: false };
  if (/paced rhythm|pacemaker|vvi|ddd/.test(s)) return { cascadeId: "paced_vvi", isRoutineBenignFallback: false };
  if (/junctional/.test(s)) return { cascadeId: "junctional_escape", isRoutineBenignFallback: false };
  if (/bigeminy/.test(s)) return { cascadeId: "bigeminy", isRoutineBenignFallback: false };
  if (/\bpvc\b|premature ventricular/.test(s)) return { cascadeId: "benign_pvc", isRoutineBenignFallback: false };
  if (/\bpac\b|premature atrial/.test(s)) return { cascadeId: "benign_pac", isRoutineBenignFallback: false };

  // 8. Conduction & chamber enlargement
  if (/wpw|wolff[- ]parkinson|delta wave|pre-?excit/.test(s)) return { cascadeId: "wpw", isRoutineBenignFallback: false };
  if (/bifascicular/.test(s)) return { cascadeId: "bifascicular", isRoutineBenignFallback: false };
  if (/lbbb|left bundle branch/.test(s)) return { cascadeId: "lbbb", isRoutineBenignFallback: false };
  if (/rbbb|right bundle branch/.test(s)) return { cascadeId: "rbbb", isRoutineBenignFallback: false };
  if (/lafb|left anterior fascic/.test(s)) return { cascadeId: "lafb", isRoutineBenignFallback: false };
  if (/lpfb|left posterior fascic/.test(s)) return { cascadeId: "lpfb", isRoutineBenignFallback: false };
  if (/lvh|left ventricular hypertrophy|strain pattern/.test(s)) return { cascadeId: "lvh_strain", isRoutineBenignFallback: false };
  if (/copd|cor pulmonale|p pulmonale/.test(s)) return { cascadeId: "rvh_copd", isRoutineBenignFallback: false };
  if (/rvh|right ventricular hypertrophy/.test(s)) return { cascadeId: "rvh", isRoutineBenignFallback: false };
  if (/right atrial enlargement|\brae\b/.test(s)) return { cascadeId: "rae", isRoutineBenignFallback: false };
  if (/left atrial enlargement|\blae\b|p mitrale/.test(s)) return { cascadeId: "lae", isRoutineBenignFallback: false };

  // 9. Explicit sinus tachycardia / bradycardia in resultText
  if (/sinus tachycardia/.test(r)) return { cascadeId: "sinus_tachy", isRoutineBenignFallback: false };
  if (/sinus bradycardia/.test(r)) return { cascadeId: hr <= 54 && (truth.age ?? 50) <= 42 ? "athlete_bradycardia" : "sinus_brady", isRoutineBenignFallback: false };

  // 10. Routine / normal ECG (e.g. "Within normal limits." or "Normal sinus rhythm.") -> realistic benign variant mix!
  const routine = pickRoutineBenignEcgVariant({
    diagnosis: truth.diagnosis,
    age: truth.age,
    sex: truth.sex,
    hr,
  });
  return {
    cascadeId: routine.cascadeId,
    isRoutineBenignFallback: true,
    formalReportFallback: routine.formalReport,
  };
}

function parseAcidBaseFromText(text: string): { ph: number; hco3: number } | null {
  const phMatch = text.match(/\bph\s*[:=]?\s*(6\.\d+|7\.\d+)/i);
  const hco3Match = text.match(/(?:hco[3₃][-⁻]?|bicarb(?:onate)?)\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  if (!phMatch || !hco3Match) return null;
  const ph=Number(phMatch[1]), hco3=Number(hco3Match[1])
  return { ph, hco3 };
}

/**
 * Deterministically generates an unlabelled pure-SVG GraphSpec for ECG or Blood Gas bedside exhibits.
 * Never reveals the diagnosis in title/caption so the student must interpret the raw trace first.
 */
export function buildBedsideGraphSpec(
  kind: BedsideExhibitKind,
  truth: Pick<WardTruthSheet, "vitals" | "diagnosis"> & Partial<Pick<WardTruthSheet, "age" | "sex">>,
  resultText: string,
  orderLabel = "12-lead ECG",
): { spec: GraphSpec; caption: string; formalReportFallback?: string } | null {
  if (kind === "ecg") {
    const preset = inferEcgPreset(resultText, truth.diagnosis);
    const inferred = inferCascadeEcg(resultText, truth);
    const entry = CASCADE_ECG_MAP[inferred.cascadeId];
    const wantsStripOnly = /rhythm strip|telemetry/i.test(orderLabel);
    const layout: "12_lead" | "rhythm_strip" = wantsStripOnly ? "rhythm_strip" : "12_lead";

    // Use patient's actual HR unless the ECG pathology inherently dictates a specific arrest/tachy/brady rate
    const patientHr = Math.max(30, Math.min(220, Math.round(truth.vitals?.hr || entry.defaultHr || 75)));
    const lockRateIds = new Set<CascadeEcgId>([
      "vfib",
      "asystole",
      "torsades",
      "vtach",
      "svt_avnrt",
      "svt_avrt",
      "aflutter_2_1",
      "aflutter_4_1",
      "complete_heart_block",
      "av_block_2_1",
      "preexcited_afib",
      "hypothermia_osborn",
    ]);
    const hr = lockRateIds.has(inferred.cascadeId) ? entry.defaultHr : patientHr;

    const spec: EcgSpec = {
      kind: "ecg",
      preset,
      cascadeId: inferred.cascadeId,
      layout,
      ...(layout === "rhythm_strip" ? { leads: ["II", "V1"], seconds: 6 } : {}),
      heartRate: hr || undefined,
      showPaperGrid: true,
      speedMmPerSec: 25,
      gainMmPerMv: 10,
      title: layout === "12_lead" ? "Bedside 12-Lead ECG (Unlabelled)" : "Bedside Rhythm Strip (Unlabelled)",
    };

    return {
      spec,
      caption:
        layout === "12_lead"
          ? "Raw 12-lead ECG (click to inspect full screen, check calipers/leads & V4R/V8) — record your 1-line read before the formal report arrives."
          : "Raw 2-lead telemetry strip (II + V1) — record your 1-line read before the formal report arrives.",
      ...(inferred.isRoutineBenignFallback && inferred.formalReportFallback
        ? { formalReportFallback: inferred.formalReportFallback }
        : {}),
    };
  }
  if (kind === "abg") {
    const ab = parseAcidBaseFromText(resultText);
    if (!ab) return null;
    const spec: AcidBaseSpec = {
      kind: "acid_base",
      title: "Bedside Blood Gas — Acid-Base Plot (Unlabelled)",
      points: [{ label: "Pt", ph: ab.ph, hco3: ab.hco3 }],
    };
    return {
      spec,
      caption: `Plotted pH ${ab.ph.toFixed(2)}, HCO₃⁻ ${ab.hco3.toFixed(0)} mEq/L — interpret the primary disorder & compensation.`,
    };
  }
  return null;
}

export function defaultBedsideExhibitCaption(kind: BedsideExhibitKind, label: string): string {
  switch (kind) {
    case "ecg":
      return "Raw 12-lead ECG — click to inspect full screen and record your 1-line read before the formal cardiology report arrives.";
    case "cxr":
      return "Portable bedside chest radiograph — record your 1-line read before the formal radiology report arrives.";
    case "ct":
      return `${label} raw slices — record your bedside impression before the formal radiology report arrives.`;
    case "us":
      return `Bedside ${label} clip — record your 1-line read before the formal report arrives.`;
    case "smear":
      return "Unlabelled peripheral blood film / smear — record your bedside read before formal haematology sign-off.";
    case "abg":
      return "Point-of-care blood gas curve — record your acid-base read.";
  }
}

/**
 * Looks up an unlabelled clinical image exhibit for imaging/smear orders:
 * 1. Local Image Reservoir (zero network, instant)
 * 2. Online medical search (Wikimedia Commons / Open-i) when online
 */
export async function resolveBedsideImageExhibit(
  order: Pick<WardOrder, "label" | "exhibitKind" | "result">,
  truth: Pick<WardTruthSheet, "diagnosis" | "chiefComplaint" | "title">,
): Promise<{ dataUrl: string; attribution?: string } | null> {
  const kind = order.exhibitKind;
  if (!kind || kind === "ecg" || kind === "abg") return null;

  // 1. Check user's local Image Reservoir first
  try {
    const ids=preferred();const pool=(await mediaCatalogue()).filter(m=>allowed(m,ids)&&sameStudy(m,kind));
    const targetKind = kind === "smear" ? "microbiology" : "radiology";
    const filteredPool = pool.filter((m) => m.kind === targetKind || (kind === "smear" && m.kind === "histology"));
    const ranked = rankReservoirMedia(
      {
        title: `${order.label} ${truth.diagnosis}`,
        fact: order.result || truth.chiefComplaint,
        hiddenDiagnosis: truth.diagnosis,
        testedConcept: truth.diagnosis,
      },
      filteredPool,
      new Set(),
      1,
    );
    const full=ranked[0]&&await getMedia(ranked[0].id)
    if (full?.dataUrl) {
      return { dataUrl: full.dataUrl, attribution: "From your local Image Reservoir" };
    }
  } catch {
    /* ignore IndexedDB errors in non-browser contexts */
  }

  // 2. Fallback to free online medical image search (Wikimedia / Open-i)
  try {
    const cat: OnlineSearchCategory = kind === "smear" ? "microbiology" : "radiology";
    const modality = kind === "cxr" ? "chest X-ray" : kind === "ct" ? "CT scan" : kind === "us" ? "ultrasound" : "blood smear";
    const study = kind === "cxr" ? /x-?ray|radiograph|cxr/i : kind === "ct" ? /\bct\b|tomogra/i : kind === "us" ? /ultraso|sonogra|echocardio/i : /smear|film|stain|microscop/i;
    const { hits } = await searchOnlineMedicalImages(`${truth.diagnosis} ${modality}`.trim(), cat);
    // The right study, and never a labelled drawing: a CT can't stand in for a chest film.
    const pick = hits.find((h) => h.suggestedKind !== "diagram" && study.test(`${h.title} ${h.description} ${h.topics ?? ""}`) && !/diagram|schematic|illustration/i.test(h.title));
    if (!pick) return null;
    const dataUrl = await fetchImageAsDataUrl(pick.thumbUrl || pick.fullUrl);
    if (!dataUrl) return null;
    return { dataUrl, attribution: pick.attribution };
  } catch {
    return null;
  }
}
