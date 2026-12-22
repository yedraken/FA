// Where everything sits on the hand-laid biochemistry plates. A plan is a grid: metabolites and reactions get
// [column, row] cells, and the renderer works out sizes, spacing and arrows. Arrows run up and down a column and turn
// into the side of a metabolite in another column.

import type { BiochemPathwaySpec } from "./biochemPathway";

export type Cell = [col: number, row: number];

export interface LanePlan {
  cells: Record<string, Cell>;
  /** Side of the arrow for the enzyme name and its cards; right unless listed. */
  left?: string[];
  /** Compartment → first column, first row, last column, last row. One may sit inside another. */
  areas?: Record<string, [number, number, number, number]>;
  /** Regulator cards beside the enzyme (single-column plates) instead of under it */
  beside?: boolean;
  /** Widest enzyme name or card, for plates with many columns */
  maxW?: number;
  /** A dashed return trip drawn around the right-hand side, such as glucose going back through the blood */
  returns?: { from: string; to: string; label: string }[];
}

const spine = (...ids: string[]): Record<string, Cell> => Object.fromEntries(ids.map((id, row) => [id, [0, row] as Cell]));

export const LANE_PLANS: Record<string, LanePlan> = {
  glycolysis_gluconeogenesis: {
    cells: {
      ...Object.fromEntries(["glc", "r1", "g6p", "r2", "f6p", "r3", "f16bp", "r4", "dhap", "r5", "bpg13", "r6", "pep"].map((id, row) => [id, [1, row] as Cell])),
      r11: [0, 1],
      r10: [0, 5],
      r9: [0, 13],
      oaa: [0, 14],
      r7: [1, 14],
      r8: [0, 15],
      pyr: [1, 16],
    },
    left: ["r8", "r9", "r10", "r11"],
    areas: { cyto: [0, 0, 1, 16], mito: [0, 14, 0, 15] },
  },
  urea_cycle: {
    cells: {
      nh4: [0, 0],
      u0: [2, 1],
      cp: [2, 2],
      orn: [0, 3],
      u1: [2, 3],
      cit: [2, 4],
      asp: [1, 5],
      u2: [2, 5],
      u4: [0, 6],
      urea: [1, 6],
      ags: [2, 6],
      fum: [1, 7],
      u3: [2, 7],
      arg: [0, 8],
    },
    left: ["u4"],
    areas: { mito: [0, 0, 2, 3], cyto: [0, 4, 2, 8] },
  },
  heme_synthesis: {
    cells: spine("gly", "h1", "ala", "h2", "pbg", "h3", "hmb", "h4", "uro", "h5", "copro", "h6", "proto", "h7", "heme"),
    beside: true,
    areas: { mito1: [0, 0, 0, 2], cyto: [0, 3, 0, 10], mito2: [0, 11, 0, 14] },
  },
  hmp_shunt: {
    cells: { g6p: [0, 0], hm1: [0, 1], nadph: [1, 1], pgl: [0, 2], hm2: [0, 3], hm5: [1, 3], rib5: [0, 4], gsh: [1, 4], hm3: [0, 5], r5p: [0, 6], hm4: [0, 7], glyc: [0, 8] },
    left: ["hm1", "hm2", "hm3", "hm4"],
    areas: { ox: [0, 0, 0, 4], nonox: [0, 5, 0, 8], rbc: [1, 1, 1, 4] },
  },
  glycogen_metabolism: {
    cells: {
      glyc: [2, 0],
      g7: [0, 1],
      g4: [3, 1],
      lglc: [0, 2],
      ldex: [1, 2],
      g5: [2, 2],
      udpg: [3, 2],
      g6: [1, 3],
      g3: [3, 3],
      g1p: [2, 4],
      g2: [2, 5],
      g6p: [2, 6],
      g1: [2, 7],
      glc: [2, 8],
    },
    maxW: 186,
    left: ["g7", "g6"],
    areas: { lyso: [0, 1, 0, 2], cyto: [1, 0, 3, 8] },
  },
  fatty_acid_metabolism: {
    cells: spine("cit", "fa1", "accoa_c", "fa2", "malcoa", "fa3", "fa_c", "fa4", "acylcarn", "fa5", "fa_m", "fa6", "accoa_m"),
    beside: true,
    areas: { cyto: [0, 0, 0, 6], mito: [0, 7, 0, 12] },
  },
  ketogenesis: {
    cells: spine("accoa", "k1", "aa_coa", "k2", "hmg", "k3", "acac", "k4", "bhb", "k5", "acac_t", "k6", "aacoa_t"),
    beside: true,
    areas: { liver: [0, 0, 0, 7], blood: [0, 8, 0, 8], tissue: [0, 9, 0, 12] },
  },
  nucleotide_metabolism: {
    cells: {
      gln: [0, 0],
      n1: [0, 1],
      oro: [0, 2],
      n2: [0, 3],
      ump: [0, 4],
      n3: [0, 5],
      dump: [0, 6],
      n4: [0, 7],
      dtmp: [0, 8],
      r5p: [2, 0],
      n5: [2, 1],
      imp: [2, 2],
      n6: [2, 3],
      n7: [1, 3],
      hx: [2, 4],
      n8: [2, 5],
      ua: [2, 6],
      n9: [3, 3],
      gmp: [3, 4],
    },
    left: ["n7"],
    maxW: 190,
    areas: { pyr: [0, 0, 0, 8], pur: [1, 0, 3, 6] },
  },
  catecholamine_synthesis: {
    cells: {
      phe: [1, 0],
      c1: [1, 1],
      tyr: [1, 2],
      c4: [0, 3],
      c2: [1, 3],
      c3: [2, 3],
      hga: [0, 4],
      dopa: [1, 4],
      mel: [2, 4],
      c5: [1, 5],
      da: [1, 6],
      c6: [1, 7],
      ne: [1, 8],
      c7: [1, 9],
      epi: [1, 10],
    },
    left: ["c4"],
  },
  folate_b12_homocysteine: {
    cells: {
      thf: [1, 0],
      met: [3, 0],
      fb4: [0, 1],
      fb2: [1, 2],
      fb6: [3, 1],
      dhf: [0, 2],
      sam: [3, 2],
      fb3: [0, 3],
      fb7: [3, 3],
      m510: [1, 4],
      sah: [3, 4],
      fb1: [2, 3],
      fb5: [1, 5],
      fb8: [3, 5],
      mthf: [1, 6],
      hcy: [3, 6],
      mma: [1, 7],
      fb10: [1, 8],
      succ: [1, 9],
      fb9: [3, 8],
      cys: [3, 9],
    },
    maxW: 178,
    left: ["fb4", "fb3"],
    areas: { fol: [0, 0, 1, 6], met: [3, 0, 3, 9], mito: [1, 7, 1, 9] },
  },
  cholesterol_synthesis: {
    cells: { accoa: [1, 0], ch1: [1, 1], hmg: [1, 2], ch2: [1, 3], mev: [1, 4], ch3: [1, 5], fpp: [1, 6], ch4: [1, 7], chol: [1, 8], ch5: [0, 9], ch6: [2, 9], ba: [0, 10], ldlr: [2, 10] },
    left: ["ch5"],
    areas: { er: [0, 0, 2, 10] },
  },
  adrenal_steroidogenesis: {
    cells: {
      chol: [0, 0],
      s1: [0, 1],
      preg: [0, 2],
      s2: [0, 3],
      prog: [0, 4],
      s3: [0, 5],
      s5: [1, 5],
      doc: [0, 6],
      ohp: [1, 6],
      s4: [0, 7],
      s6: [1, 7],
      s8: [2, 7],
      aldo: [0, 8],
      dcort: [1, 8],
      dhea: [2, 8],
      s7: [1, 9],
      s9: [2, 9],
      cort: [1, 10],
      test: [2, 10],
    },
    areas: { zg: [0, 0, 0, 8], zf: [1, 5, 1, 10], zr: [2, 7, 2, 10] },
  },
  arachidonic_acid: {
    cells: {
      pl: [1, 0],
      aa1: [1, 1],
      aa: [1, 2],
      aa5: [0, 3],
      aa2: [2, 3],
      lta4: [0, 4],
      pgh2: [2, 4],
      aa6: [0, 5],
      aa7: [1, 5],
      aa3: [2, 5],
      aa4: [3, 5],
      ltb4: [0, 6],
      ltc4: [1, 6],
      txa2: [2, 6],
      pgi2: [3, 6],
    },
  },
  cori_cahill_cycle: {
    cells: {
      glc_m: [1, 0],
      cc1: [1, 1],
      pyr_m: [1, 2],
      cc3: [0, 3],
      cc2: [1, 3],
      ala: [0, 4],
      lac: [1, 4],
      cc5: [0, 5],
      cc4: [1, 5],
      pyr_l: [1, 6],
      urea: [0, 7],
      cc6: [1, 7],
      glc_l: [1, 8],
    },
    left: ["cc3", "cc5"],
    areas: { muscle: [0, 0, 1, 4], liver: [0, 5, 1, 8] },
    returns: [{ from: "glc_l", to: "glc_m", label: "Glucose returns to muscle in the blood" }],
  },
  lipid_transport: {
    cells: {
      diet: [0, 0],
      tg: [2, 0],
      pc: [4, 0],
      lt1: [0, 1],
      lt3: [2, 1],
      lt8: [4, 1],
      cm: [0, 2],
      vldl: [2, 2],
      nhdl: [4, 2],
      lt2: [0, 3],
      ffa: [1, 3],
      lt4: [2, 3],
      lt10: [3, 3],
      lt9: [4, 3],
      cmr: [0, 4],
      idl: [2, 4],
      mhdl: [4, 4],
      lt5: [2, 5],
      ldl: [2, 6],
      lt6: [1, 7],
      lt7: [2, 7],
      lt11: [4, 7],
      hc: [2, 8],
      lt12: [2, 9],
      ba: [2, 10],
    },
    left: ["lt1", "lt2", "lt6"],
    maxW: 180,
    areas: { gut: [0, 0, 0, 1], liver1: [2, 0, 2, 1], tissue: [4, 0, 4, 1], blood: [0, 2, 4, 6], liver2: [1, 7, 4, 10] },
    returns: [{ from: "ldl", to: "pc", label: "The rest is taken up by peripheral tissue" }],
  },
};

/** The hand-laid plan, as long as the pathway still has exactly the steps it was drawn for. */
export function planFor(spec: BiochemPathwaySpec): LanePlan | undefined {
  const plan = LANE_PLANS[spec.id ?? ""];
  if (!plan) return undefined;
  const ids = [...spec.metabolites, ...spec.reactions].map((n) => n.id);
  return ids.length === Object.keys(plan.cells).length && ids.every((id) => plan.cells[id]) && Object.keys(plan.areas ?? {}).every((id) => spec.compartments?.some((c) => c.id === id)) ? plan : undefined;
}

/**
 * A plan for pathways without one (written by AI or edited), when they are a simple tree: every metabolite is made by at
 * most one reaction. The first product carries straight on; each further branch gets its own column.
 */
export function autoPlan(spec: BiochemPathwaySpec): LanePlan | undefined {
  const made = new Map<string, number>();
  for (const rx of spec.reactions) {
    if (rx.from.length !== 1 || rx.to.some((t) => rx.from.includes(t))) return undefined;
    for (const t of rx.to) made.set(t, (made.get(t) ?? 0) + 1);
  }
  if ([...made.values()].some((n) => n > 1)) return undefined;
  const roots = spec.metabolites.filter((m) => !made.has(m.id));
  if (roots.length !== 1) return undefined;

  const cells: Record<string, Cell> = {};
  let columns = 1;
  const place = (id: string, col: number, row: number): boolean => {
    if (cells[id]) return false;
    cells[id] = [col, row];
    return spec.reactions
      .filter((rx) => rx.from[0] === id)
      .every((rx, i) => {
        const c = i ? columns++ : col;
        cells[rx.id] = [c, row + 1];
        // Further products of one step continue in columns of their own, level with it.
        return rx.to.every((t, k) => (k ? place(t, columns++, row + 1) : place(t, c, row + 2)));
      });
  };
  if (!place(roots[0].id, 0, 0) || Object.keys(cells).length !== spec.metabolites.length + spec.reactions.length || columns > 4) return undefined;

  // A compartment is drawn only when its members fill a block of the grid that nothing else reaches into.
  const areas: NonNullable<LanePlan["areas"]> = {};
  const where = new Map<string, string | undefined>(spec.metabolites.map((m) => [m.id, m.compartment]));
  for (const rx of spec.reactions) where.set(rx.id, rx.compartment ?? where.get(rx.from[0]));
  for (const c of spec.compartments ?? []) {
    const inside = Object.entries(cells).filter(([id]) => where.get(id) === c.id);
    if (!inside.length) continue;
    const cols = inside.map(([, [col]]) => col);
    const rows = inside.map(([, [, row]]) => row);
    const area: [number, number, number, number] = [Math.min(...cols), Math.min(...rows), Math.max(...cols), Math.max(...rows)];
    const stranger = Object.entries(cells).some(([id, [col, row]]) => where.get(id) !== c.id && col >= area[0] && col <= area[2] && row >= area[1] && row <= area[3]);
    if (stranger) return undefined;
    areas[c.id] = area;
  }
  return { cells, areas, beside: columns === 1 };
}
