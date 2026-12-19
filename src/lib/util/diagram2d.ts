import { reviewAndRepairSvg } from "../media/svgReview";
// Offline, zero-dependency 2D biological & clinical diagram SVG layout engine.
// Supports compartments/subgraphs (organs, organelles, membranes), cycles/feedback loops,
// reversible reactions (<->), inhibition T-bars (-|), labeled enzyme/cofactor arrows,
// and both Mermaid-style (`graph TD` / `subgraph`) and lightweight `@compartment` syntax.

export type DiagramNodeRole = "default" | "decision" | "hub" | "defect" | "outcome";
export type DiagramEdgeKind = "arrow" | "reversible" | "inhibit" | "dashed";

export interface DiagramNode {
  id: string;
  label: string;
  role: DiagramNodeRole;
  compartment?: string;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
  kind: DiagramEdgeKind;
}

export interface ParsedDiagram2d {
  title?: string;
  direction: "TD" | "LR";
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  compartments: { id: string; label: string }[];
}

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function slugId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "")
    || "n";
}

function inferRole(label: string, explicit?: DiagramNodeRole): DiagramNodeRole {
  if (explicit && explicit !== "default") return explicit;
  const s = label.trim();
  if (/\?$/.test(s) || /^(?:decision|check|assess|is\b|does\b|are\b|has\b|if\b)/i.test(s)) return "decision";
  if (/^!|\b(deficien|defect|blockade|inhibit|toxic|acidosis|shock|failure|mutat|absent|impaired|necros)/i.test(s)) return "defect";
  if (/^(?:dx|tx|treat|diagnos|excret|output|outcome|confirm|give|start)\b/i.test(s)) return "outcome";
  return "default";
}

interface ParsedToken {
  id: string;
  label: string;
  role: DiagramNodeRole;
}

function parseNodeToken(raw: string): ParsedToken {
  const s = raw.trim().replace(/;+$/, "").trim();
  // Mermaid / shaped forms:
  // id((Label)), id([Label]), id{Label}, id[Label], id(Label)
  const dbl = s.match(/^([A-Za-z0-9_.-]+)\s*\(\((.+)\)\)$/);
  if (dbl) {
    const label = dbl[2].trim().replace(/^["']|["']$/g, "");
    return { id: slugId(dbl[1]), label, role: "hub" };
  }
  const dia = s.match(/^([A-Za-z0-9_.-]+)\s*\{(.+)\}$/);
  if (dia) {
    const label = dia[2].trim().replace(/^["']|["']$/g, "");
    return { id: slugId(dia[1]), label, role: "decision" };
  }
  const brk = s.match(/^([A-Za-z0-9_.-]+)\s*\[\[?([^\]]+)\]?\]$/);
  if (brk) {
    const rawLbl = brk[2].trim().replace(/^["']|["']$/g, "");
    const defect = rawLbl.startsWith("!");
    const label = defect ? rawLbl.slice(1).trim() : rawLbl;
    return { id: slugId(brk[1]), label, role: inferRole(label, defect ? "defect" : "default") };
  }
  const par = s.match(/^([A-Za-z0-9_.-]+)\s*\(([^()]+)\)$/);
  if (par && !/\s/.test(par[1]) && par[1].length <= 18 && !/^(?:transamination|vitamin|atp|nad|nadph|urea|cycle)$/i.test(par[2].trim())) {
    const label = par[2].trim().replace(/^["']|["']$/g, "");
    return { id: slugId(par[1]), label, role: inferRole(label) };
  }
  // Standalone shaped token without explicit ID
  const bareDia = s.match(/^\{(.+)\}$/);
  if (bareDia) {
    const label = bareDia[1].trim();
    return { id: slugId(label), label, role: "decision" };
  }
  const bareHub = s.match(/^\(\((.+)\)\)$/);
  if (bareHub) {
    const label = bareHub[1].trim();
    return { id: slugId(label), label, role: "hub" };
  }
  const bareBrk = s.match(/^\[(.+)\]$/);
  const clean = (bareBrk ? bareBrk[1] : s).trim().replace(/^["']|["']$/g, "");
  const defect = clean.startsWith("!");
  const label = defect ? clean.slice(1).trim() : clean;
  return { id: slugId(label), label, role: inferRole(label, defect ? "defect" : "default") };
}

interface RawEdgeSplit {
  left: string;
  right: string;
  kind: DiagramEdgeKind;
  label?: string;
}

/** Splits the first edge operator in a line, supporting labeled Mermaid & shorthand biology arrows. */
function splitFirstEdge(line: string): RawEdgeSplit | null {
  // 1) Mermaid labeled arrow: A -->|label| B, A -.->|label| B, A <-->|label| B, A --x|label| B, A --|label|--> B
  const mPipe = line.match(
    /^(.+?)\s*(<-->|<->|-\.->|-\.->|-->|->|=>|→|--x|-x|--\||-\|)\s*\|([^|]+)\|\s*(.+)$/,
  );
  if (mPipe) {
    return { left: mPipe[1], right: mPipe[4], kind: classifyOp(mPipe[2]), label: mPipe[3].trim() };
  }
  // 2) Inline text arrow: A -- label --> B  or  A -- label -| B
  const mInline = line.match(/^(.+?)\s*--\s+([^->|]+?)\s+(-->|->|--\||-\||--x|-x)\s*(.+)$/);
  if (mInline) {
    return { left: mInline[1], right: mInline[4], kind: classifyOp(mInline[3]), label: mInline[2].trim() };
  }
  // 3) Unlabeled arrow with optional trailing [edge label]: A -> B [ALT / Vit B6]
  const mPlain = line.match(/^(.+?)\s*(<-->|<->|-\.->|-->|->|=>|→|⟶|--x|-x|--\||-\|)\s*(.+)$/);
  if (mPlain) {
    let right = mPlain[3].trim();
    let label: string | undefined;
    // Only treat trailing [label] as edge label when right isn't just `id[Label]`
    const trail = right.match(/^(.+?\S)\s+\[([^\]]+)\]\s*$/);
    if (trail && !/^[A-Za-z0-9_.-]+$/.test(trail[1].trim())) {
      right = trail[1].trim();
      label = trail[2].trim();
    }
    return { left: mPlain[1], right, kind: classifyOp(mPlain[2]), label };
  }
  return null;
}

function classifyOp(op: string): DiagramEdgeKind {
  if (op === "<->" || op === "<-->") return "reversible";
  if (op === "-|" || op === "--|" || op === "-x" || op === "--x") return "inhibit";
  if (op === "-.->") return "dashed";
  return "arrow";
}

const BRANCH_RE = /^(?:[├└|│+]\s*[─\-–—]+\s*|[-*•]\s+|\\--\s*)(.+)$/;

/** Parses compartmentalized 2D biology/pathway diagrams (Mermaid or `@compartment` shorthand). */
export function parseDiagram2d(raw: string): ParsedDiagram2d {
  const lines = (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^[↓|│vV]+$/.test(l));

  let title: string | undefined;
  let direction: "TD" | "LR" = "TD";
  const nodeMap = new Map<string, DiagramNode>();
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const compMap = new Map<string, string>();
  const compartments: { id: string; label: string }[] = [];
  let activeComp: string | undefined;
  let lastNodeId: string | undefined;

  const ensureComp = (label: string): string => {
    const clean = label.trim().replace(/^["']|["']$/g, "");
    const id = slugId(clean);
    if (!compMap.has(id)) {
      compMap.set(id, clean);
      compartments.push({ id, label: clean });
    }
    return id;
  };

  const upsertNode = (tok: ParsedToken, comp?: string): DiagramNode => {
    const existing = nodeMap.get(tok.id);
    if (existing) {
      // Upgrade bare ID label if a richer label is later given
      // ("A" then "A[Alanine]"), but never rename a named node from a later annotation ("Glutamate [Inhibits]").
      if (tok.label !== tok.id && slugId(existing.label) === existing.id && (tok.label.length > existing.label.length || existing.label.length <= 2)) {
        existing.label = tok.label;
      }
      if (existing.role === "default" && tok.role !== "default") existing.role = tok.role;
      if (!existing.compartment && comp) existing.compartment = comp;
      return existing;
    }
    const created: DiagramNode = {
      id: tok.id,
      label: tok.label,
      role: tok.role,
      ...(comp ? { compartment: comp } : {}),
    };
    nodeMap.set(tok.id, created);
    nodes.push(created);
    return created;
  };

  for (const line of lines) {
    // Comments / Mermaid directives
    if (/^%%/.test(line)) {
      const tm = line.match(/^%%\s*title\s*:\s*(.+)$/i);
      if (tm && !title) title = tm[1].trim();
      continue;
    }
    if (/^(?:classDef|class|style|linkStyle|click)\s+/i.test(line)) continue;

    // Header: graph TD / flowchart LR
    const hdr = line.match(/^(?:graph|flowchart)\s+(TD|TB|LR|RL)\b/i);
    if (hdr) {
      direction = hdr[1].toUpperCase() === "LR" || hdr[1].toUpperCase() === "RL" ? "LR" : "TD";
      continue;
    }
    const dirLine = line.match(/^direction\s*:\s*(TD|TB|LR)\b/i);
    if (dirLine) {
      direction = dirLine[1].toUpperCase() === "LR" ? "LR" : "TD";
      continue;
    }
    if (!title && /^(?:title|pathway|algorithm|flowchart|diagram)\s*:\s*/i.test(line)) {
      title = line.replace(/^(?:title|pathway|algorithm|flowchart|diagram)\s*:\s*/i, "").trim();
      continue;
    }

    // Compartment start/end
    const sg = line.match(/^subgraph\s+(.+)$/i);
    if (sg) {
      const rest = sg[1].trim();
      const bracketed = rest.match(/^[A-Za-z0-9_.-]+\s*\[([^\]]+)\]$/) ?? rest.match(/^["'](.+)["']$/);
      activeComp = ensureComp(bracketed ? bracketed[1] : rest);
      continue;
    }
    const shorthand = line.match(/^@(?!end\b)([a-zA-Z][\w-]*):?$/i);
    if (shorthand) {
      activeComp = ensureComp(shorthand[1]);
      continue;
    }
    const atComp = line.match(/^@(?:compartment|organ|zone|group)\s*:?\s*(.+)$/i);
    if (atComp) {
      activeComp = ensureComp(atComp[1]);
      continue;
    }
    if (/^(?:end|@end)$/i.test(line)) {
      activeComp = undefined;
      continue;
    }

    // Legacy tree branch from lastNodeId: "├─ High: CTPA"
    const bm = line.match(BRANCH_RE);
    if (bm && lastNodeId) {
      const body = bm[1].trim();
      const subEdge = splitFirstEdge(body);
      if (subEdge) {
        const edgeLabel = subEdge.left.replace(/:$/, "").trim();
        const targetTok = parseNodeToken(subEdge.right);
        const target = upsertNode(targetTok, activeComp);
        if (target.id !== lastNodeId) {
          edges.push({ from: lastNodeId, to: target.id, label: edgeLabel || subEdge.label, kind: subEdge.kind });
        }
      } else {
        const colonIdx = body.indexOf(":");
        let edgeLabel: string | undefined;
        let targetText = body;
        if (colonIdx > 0 && colonIdx <= 44) {
          edgeLabel = body.slice(0, colonIdx).trim();
          targetText = body.slice(colonIdx + 1).trim();
        }
        const targetTok = parseNodeToken(targetText);
        const target = upsertNode(targetTok, activeComp);
        if (target.id !== lastNodeId) {
          edges.push({ from: lastNodeId, to: target.id, label: edgeLabel, kind: "arrow" });
        }
      }
      continue;
    }

    // Chain of edges on one line: A -> B -> C
    let remainder = line;
    let parsedAnyEdge = false;
    while (true) {
      const sp = splitFirstEdge(remainder);
      if (!sp) break;
      parsedAnyEdge = true;
      const leftTok = parseNodeToken(sp.left);
      const fromNode = upsertNode(leftTok, activeComp);

      // Check if sp.right itself has another arrow
      const nextSp = splitFirstEdge(sp.right);
      if (nextSp) {
        const midTok = parseNodeToken(nextSp.left);
        const midNode = upsertNode(midTok, activeComp);
        if (fromNode.id !== midNode.id) {
          edges.push({ from: fromNode.id, to: midNode.id, label: sp.label, kind: sp.kind });
        }
        lastNodeId = midNode.id;
        remainder = sp.right;
      } else {
        const rightTok = parseNodeToken(sp.right);
        const toNode = upsertNode(rightTok, activeComp);
        if (fromNode.id !== toNode.id) {
          edges.push({ from: fromNode.id, to: toNode.id, label: sp.label, kind: sp.kind });
        }
        lastNodeId = toNode.id;
        break;
      }
    }

    if (!parsedAnyEdge) {
      const tok = parseNodeToken(line);
      if (tok.label) {
        const node = upsertNode(tok, activeComp);
        // Only auto-chain bare lines if we're in simple sequential mode with no explicit IDs
        if (lastNodeId && lastNodeId !== node.id && !compartments.length && !/^[A-Za-z0-9_.-]+\s*[\[\(\{]/.test(line)) {
          edges.push({ from: lastNodeId, to: node.id, kind: "arrow" });
        }
        lastNodeId = node.id;
      }
    }
  }

  // Deduplicate identical edges
  const seenEdge = new Set<string>();
  const uniqEdges = edges.filter((e) => {
    if (e.from === e.to) return false;
    const key = `${e.from}|${e.to}|${e.kind}|${e.label ?? ""}`;
    if (seenEdge.has(key)) return false;
    seenEdge.add(key);
    return true;
  });

  for (const n of nodes) {
    const suffix = n.label.match(/_(m|c)$/);
    if (suffix) {
      const location = compartments.find(c => suffix[1] === "m" ? /^mitochond/i.test(c.label) : /^cytosol/i.test(c.label));
      if (location) {
        n.compartment = location.id;
        n.label = n.label.slice(0, -2);
      }
    }
    n.label = readableLabel(n.label);
    n.role = inferRole(n.label, n.role);
  }
  for (const e of uniqEdges) if (e.label) e.label = readableLabel(e.label);
  for (const c of compartments) c.label = readableLabel(c.label);
  return { title: title && readableLabel(title), direction, nodes, edges: uniqEdges, compartments };
}

/** True when a parsed diagram genuinely benefits from 2D SVG graph layout (vs simple text). */
export function isRich2dDiagram(raw: string): boolean {
  const s = (raw ?? "").trim();
  if (/^(?:graph|flowchart)\s+(?:TD|TB|LR|RL)\b/im.test(s)) return true;
  if (/^\s*(?:subgraph\s+|@(?:compartment|organ|zone|group)\b)/im.test(s)) return true;
  if (/(?:<-->|<->|-\.->|--\||-\||--x|-x|\|[^|\n]+\|)/.test(s)) return true;
  const parsed = parseDiagram2d(s);
  if (parsed.nodes.length >= 2 && parsed.edges.length > 0 && parsed.nodes.some((n) => BIOCHEM_TERM_RE.test(n.label))) return true;
  if (parsed.compartments.length > 0) return true;
  // Cycles, convergence (in-degree >= 2), or labeled edges
  const inDeg = new Map<string, number>();
  for (const e of parsed.edges) {
    if (e.label) return true;
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
    if ((inDeg.get(e.to) ?? 0) >= 2) return true;
  }
  return hasCycle(parsed.nodes, parsed.edges);
}

function hasCycle(nodes: DiagramNode[], edges: DiagramEdge[]): boolean {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) adj.get(e.from)?.push(e.to);
  const state = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
  const dfs = (u: string): boolean => {
    state.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const st = state.get(v) ?? 0;
      if (st === 1) return true;
      if (st === 0 && dfs(v)) return true;
    }
    state.set(u, 2);
    return false;
  };
  for (const n of nodes) {
    if ((state.get(n.id) ?? 0) === 0 && dfs(n.id)) return true;
  }
  return false;
}

/** Splits a token longer than `max` after hyphens or slashes first ("Glucose-6-" / "phosphate"), then by length. */
export function splitLongToken(w: string, max: number): string[] {
  if (w.length <= max) return [w];
  const out: string[] = [];
  let cur = "";
  for (const part of w.split(/(?<=[-/])/u)) {
    if ((cur + part).length <= max) cur += part;
    else {
      if (cur) out.push(cur);
      cur = part;
    }
  }
  if (cur) out.push(cur);
  return out.flatMap((x) => (x.length <= max ? [x] : (x.match(new RegExp(`.{1,${max}}`, "gu")) ?? [x])));
}

function wrapText(text: string, maxChars = 22): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let cur = "";
  // Break single tokens longer than a line so boxes never overflow (never truncate medical terms).
  const pieces = words.flatMap((w) => splitLongToken(w, maxChars));
  for (const w of pieces) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += " " + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

const COMP_PALETTE = [
  { fill: "#eff6ff", stroke: "#93c5fd", badge: "#1d4ed8" }, // blue (Liver / CVS)
  { fill: "#ecfdf5", stroke: "#6ee7b7", badge: "#047857" }, // emerald (Muscle / Metabolic)
  { fill: "#fef3c7", stroke: "#fcd34d", badge: "#b45309" }, // amber (Kidney / Endocrine)
  { fill: "#f5f3ff", stroke: "#c4b5fd", badge: "#6d28d9" }, // violet (Brain / Neuro)
  { fill: "#fff1f2", stroke: "#fda4af", badge: "#be123c" }, // rose (Blood / Immune)
];

function nodeColors(role: DiagramNodeRole): { fill: string; stroke: string; text: string } {
  switch (role) {
    case "decision":
      return { fill: "#fefce8", stroke: "#eab308", text: "#713f12" };
    case "hub":
      return { fill: "#ecfeff", stroke: "#0891b2", text: "#164e63" };
    case "defect":
      return { fill: "#fff1f2", stroke: "#e11d48", text: "#881337" };
    case "outcome":
      return { fill: "#ecfdf5", stroke: "#059669", text: "#064e3b" };
    default:
      return { fill: "#ffffff", stroke: "#94a3b8", text: "#0f172a" };
  }
}

function arrowheadPolygon(x: number, y: number, angleRad: number, color: string): string {
  const len = 8.5;
  const halfW = 4.2;
  const x1 = x - len * Math.cos(angleRad) + halfW * Math.sin(angleRad);
  const y1 = y - len * Math.sin(angleRad) - halfW * Math.cos(angleRad);
  const x2 = x - len * Math.cos(angleRad) - halfW * Math.sin(angleRad);
  const y2 = y - len * Math.sin(angleRad) + halfW * Math.cos(angleRad);
  return `<polygon points="${x.toFixed(1)},${y.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}" fill="${color}" />`;
}

function tBarSegment(x: number, y: number, angleRad: number, color: string): string {
  const halfW = 6.5;
  const x1 = x + halfW * Math.sin(angleRad);
  const y1 = y - halfW * Math.cos(angleRad);
  const x2 = x - halfW * Math.sin(angleRad);
  const y2 = y + halfW * Math.cos(angleRad);
  return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="2.4" stroke-linecap="round" />`;
}

function readableLabel(value: string): string {
  // Only lowercase _m/_c are location shorthand; "Protein_C" or "Vitamin_C" are real names.
  return value.replace(/_(m|c)$/, (_, suffix: string) => suffix === "m" ? " (mitochondrial)" : " (cytosolic)")
    .replace(/_+/g, " ").replace(/\bAcetylCoA\b/gi, "Acetyl-CoA")
    // Split identifier humps of 3+ letters only (PyruvateCarboxylase), never McArdle, DiGeorge, NaCl or CaCl2.
    .replace(/([A-Z][a-z]{2,}|\b[a-z]{3,})(?=[A-Z][a-z]{2,})/g, "$1 ")
    .replace(/\band Ammonia\b/g, "and ammonia")
    .replace(/\s+/g, " ").trim();
}

// Structural symbols are only attached to explicitly named locations.
function compartmentGlyph(name: string): string {
  const shell = 'stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"';
  if (/mitochond/i.test(name)) return `<g ${shell} color="#0f766e"><ellipse cx="17" cy="12" rx="16" ry="10" fill="#ccfbf1"/><path d="M5 13Q6 4 10 7L12 16Q14 20 15 9T20 10L22 16Q24 19 25 8L29 12"/></g>`;
  if (/membrane|channel|receptor/i.test(name)) return `<g ${shell} color="#0369a1">${[3,9,25,31].map(x => `<circle cx="${x}" cy="5" r="2"/><circle cx="${x}" cy="19" r="2"/><path d="M${x} 7v4m0 2v4"/>`).join("")}<path fill="#ddd6fe" stroke="#6941ad" d="M13 2h8l-1 10 1 10h-8l1-10Z"/></g>`;
  if (/nucle(us|ar)/i.test(name)) return `<g ${shell} color="#6d28d9"><circle cx="17" cy="12" r="11" fill="#ede9fe"/><circle cx="17" cy="12" r="8"/><circle cx="19" cy="11" r="3" fill="#a78bfa"/></g>`;
  return `<g ${shell} color="#42748b"><ellipse cx="17" cy="12" rx="15" ry="10" fill="#e0f2fe"/><circle cx="11" cy="11" r="2"/><circle cx="23" cy="14" r="2"/><circle cx="19" cy="7" r="1"/></g>`;
}

function pathwayStyle(node: DiagramNode): [string, string, string] {
  const s = node.label;
  if (node.role === "defect" || /↓|deficien|blockage/i.test(s)) return ["#fff1f2", "#b42335", "!"];
  if (/accumul|excess|build.up/i.test(s)) return ["#fff7ed", "#a64309", "↑"];
  if (/↑|activat|increas/i.test(s)) return ["#ecfdf5", "#047857", "+"];
  if (/^(ATP|GTP|energy)\b/i.test(s)) return ["#fef9c3", "#854d0e", "ϟ"];
  if (/ase\b|enzyme|receptor|transporter/i.test(s)) return ["#f5f3ff", "#6d28d9", "◆"];
  return ["#eff6ff", "#14578a", "●"];
}

// Each reaction has its own lane. Repeat endpoints at branches and cycles instead
// of routing return paths through another reaction. Never truncate a long term.
function pathwaySvg(parsed: ParsedDiagram2d): string {
  const nodes = new Map(parsed.nodes.map(n => [n.id, n]));
  const locations = new Map(parsed.compartments.map(c => [c.id, c.label]));
  const parts: string[] = [];
  let y = 10;
  const lines = (s: string, limit: number) => wrapText(s, limit);
  const label = (rows: string[], x: number, top: number, ink: string, size = 14) =>
    rows.map((row, i) => {
      const maxWidth = x === 210 ? 396 : size === 13 ? 106 : 130;
      const fit = row.length * size * 0.7 > maxWidth ? ` textLength="${maxWidth}" lengthAdjust="spacingAndGlyphs"` : "";
      return `<text${fit} x="${x}" y="${top + 15 + i * 19}" font-size="${size}" fill="${ink}">${escXml(row)}</text>`;
    }).join("");
  if (parsed.title) {
    const heading = lines(parsed.title, 27);
    parts.push(label(heading, 210, y, "#172f46", 16));
    y += heading.length * 19 + 12;
  }
  function endpoint(n: DiagramNode) {
    const location = n.compartment ? locations.get(n.compartment) : undefined;
    const header = location ? lines(location, 12) : [];
    const body = lines(n.label, 14);
    return { n, location, header, body, height: (body.length + header.length) * 19 + 28 + (location ? 14 : 0) };
  }
  function draw(box: ReturnType<typeof endpoint>, x: number, h: number) {
    const [bg, ink, symbol] = pathwayStyle(box.n);
    const cap = box.location ? box.header.length * 19 + 14 : 0;
    parts.push(`<rect x="${x}" y="${y}" width="156" height="${h}" rx="16" fill="${bg}" stroke="${ink}"/>`);
    if (box.location) {
      parts.push(`<g transform="translate(${x + 7} ${y + cap / 2 - 12})">${compartmentGlyph(box.location)}</g>`,
        label(box.header, x + 98, y + 7, "#334155", 13),
        `<path d="M${x + 10} ${y + cap}h136" stroke="${ink}" opacity=".3"/>`);
    }
    const top = y + cap + (h - cap - box.body.length * 19) / 2;
    parts.push(label([symbol], x + 13, y + (h + cap) / 2 - 10, ink), label(box.body, x + 84, top, ink));
  }
  const seen = new Set<string>();
  for (const e of parsed.edges) {
    const left = endpoint(nodes.get(e.from)!);
    const right = endpoint(nodes.get(e.to)!);
    const caption = e.label ? lines(e.label, 29) : [];
    const h = Math.max(left.height, right.height);
    if (caption.length) {
      parts.push(label(caption, 210, y, e.kind === "inhibit" ? "#b42335" : "#6d28d9"));
      y += caption.length * 19 + 6;
    }
    draw(left, 8, h);
    draw(right, 256, h);
    const mid = y + h / 2;
    const block = e.kind === "inhibit";
    const ink = block ? "#b42335" : /activat|stimulat/i.test(e.label ?? "") ? "#047857" : "#14578a";
    parts.push(`<path d="M171 ${mid}H249" stroke="${ink}" stroke-width="2.5" ${e.kind === "dashed" ? 'stroke-dasharray="5 4"' : ""}/>`,
      block ? tBarSegment(249, mid, 0, ink) : arrowheadPolygon(249, mid, 0, ink));
    if (e.kind === "reversible") parts.push(arrowheadPolygon(171, mid, Math.PI, ink));
    seen.add(e.from);
    seen.add(e.to);
    y += h + 18;
  }
  for (const n of parsed.nodes) {
    if (seen.has(n.id)) continue;
    const box = endpoint(n);
    draw(box, 132, box.height);
    y += box.height + 12;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="fc-svg" viewBox="0 0 420 ${y}" width="420" height="${y}" style="min-width:340px;background:#fff" role="img" aria-label="${escXml(parsed.title || "Biological pathway")}"><g text-anchor="middle" font-family="Arial,sans-serif" font-weight="600">${parts.join("")}</g></svg>`;
}

const BIOCHEM_TERM_RE = /\b(ATP|CoA|mitochond\w*|cytosol\w*|enzyme|receptor|pyruvate|glucose|membrane)\b/i;
const SUBCELLULAR_RE =
  /^(?:mitochond\w*|matrix|inner membrane|outer membrane|intermembrane\w*|cytosol\w*|cytoplasm\w*|membrane|plasma membrane|cell membrane|nucle\w*|endoplasmic\w*|er|smooth er|rough er|golgi\w*|lysosom\w*|peroxisom\w*|vesicle\w*|lumen|extracellular\w*|synap\w*|cleft|axon\w*)\b/i;

/**
 * Lane layout suits subcellular biochemistry (cytosol ↔ mitochondria, membrane transport). Organ- or cell-level
 * compartments (Muscle → Liver → Kidney, "Liver Hepatocyte") and decision algorithms keep the compartment-box
 * Sugiyama layout, which shows inter-organ flow at a glance.
 */
export function usesPathwayLanes(parsed: ParsedDiagram2d): boolean {
  if (!parsed.nodes.length || parsed.nodes.some((n) => n.role === "decision")) return false;
  if (parsed.compartments.length) return parsed.compartments.every((c) => SUBCELLULAR_RE.test(c.label.trim()));
  return parsed.nodes.some((n) => BIOCHEM_TERM_RE.test(n.label));
}

/**
 * Renders a 2D compartmentalized biological/clinical diagram into crisp, self-contained SVG.
 * Uses Sugiyama-style DAG layering with automatic cycle back-edge detection and compartment bounding boxes.
 */
export function renderDiagram2dSvg(raw: string): string {
  const parsed = parseDiagram2d(raw);
  if (!parsed.nodes.length) return "";

  const { nodes, edges, compartments, title, direction } = parsed;

  if (usesPathwayLanes(parsed)) return reviewAndRepairSvg(pathwaySvg(parsed)).svg;

  // 1. Identify back-edges (cycles / feedback loops) via DFS so topological layering always terminates
  const adj = new Map<string, DiagramEdge[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) adj.get(e.from)?.push(e);

  const backEdges = new Set<DiagramEdge>();
  const vis = new Map<string, number>();
  const dfs = (u: string) => {
    vis.set(u, 1);
    for (const e of adj.get(u) ?? []) {
      const st = vis.get(e.to) ?? 0;
      if (st === 1) {
        backEdges.add(e);
      } else if (st === 0) {
        dfs(e.to);
      }
    }
    vis.set(u, 2);
  };
  // Prefer starting DFS from sources (in-degree 0)
  const inDegAll = new Map<string, number>();
  for (const n of nodes) inDegAll.set(n.id, 0);
  for (const e of edges) inDegAll.set(e.to, (inDegAll.get(e.to) ?? 0) + 1);
  const orderedStarts = [...nodes].sort((a, b) => (inDegAll.get(a.id) ?? 0) - (inDegAll.get(b.id) ?? 0));
  for (const n of orderedStarts) {
    if ((vis.get(n.id) ?? 0) === 0) dfs(n.id);
  }

  // 2. Assign layers (ranks) on the DAG (excluding back-edges).
  // When 2+ compartments exist, give each compartment a disjoint contiguous rank band so compartment boxes NEVER overlap!
  const rank = new Map<string, number>();
  const dagEdges = edges.filter((e) => !backEdges.has(e));
  const compOrder = new Map<string, number>(compartments.map((c, i) => [c.id, i]));
  const layerComp = new Map<number, string | undefined>();

  if (compartments.length >= 2) {
    const groupIds: (string | undefined)[] = [...compartments.map((c) => c.id)];
    if (nodes.some((n) => !n.compartment)) groupIds.push(undefined);
    let baseRank = 0;
    for (const gid of groupIds) {
      const members = nodes.filter((n) => n.compartment === gid);
      if (!members.length) continue;
      const memberSet = new Set(members.map((m) => m.id));
      const local = new Map<string, number>();
      for (const m of members) local.set(m.id, 0);
      const intraEdges = dagEdges.filter((e) => memberSet.has(e.from) && memberSet.has(e.to));
      for (let pass = 0; pass < members.length + 1; pass++) {
        let changed = false;
        for (const e of intraEdges) {
          const nr = (local.get(e.from) ?? 0) + 1;
          if (nr > (local.get(e.to) ?? 0)) {
            local.set(e.to, nr);
            changed = true;
          }
        }
        if (!changed) break;
      }
      let localMax = 0;
      for (const m of members) {
        const lr = local.get(m.id) ?? 0;
        if (lr > localMax) localMax = lr;
        rank.set(m.id, baseRank + lr);
        layerComp.set(baseRank + lr, gid);
      }
      baseRank += localMax + 1;
    }
  } else {
    for (const n of nodes) rank.set(n.id, 0);
    for (let pass = 0; pass < nodes.length + 1; pass++) {
      let changed = false;
      for (const e of dagEdges) {
        const nr = (rank.get(e.from) ?? 0) + 1;
        if (nr > (rank.get(e.to) ?? 0)) {
          rank.set(e.to, nr);
          changed = true;
        }
      }
      if (!changed) break;
    }
  }

  // 3. Measure every node box from wrapped label lines
  interface Box {
    node: DiagramNode;
    lines: string[];
    w: number;
    h: number;
    x: number;
    y: number;
    rank: number;
  }
  const boxes = new Map<string, Box>();
  for (const n of nodes) {
    const lines = wrapText(n.label, 22);
    const maxLen = Math.max(8, ...lines.map((l) => l.length));
    const w = Math.max(118, Math.min(210, Math.round(maxLen * 7.2 + 26)));
    const h = Math.max(38, lines.length * 16 + 18);
    boxes.set(n.id, { node: n, lines, w, h, x: 0, y: 0, rank: rank.get(n.id) ?? 0 });
  }

  // 4. Group nodes by rank, clustering same-compartment nodes adjacent inside each rank
  const maxRank = Math.max(0, ...nodes.map((n) => rank.get(n.id) ?? 0));
  const layers: Box[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const n of nodes) {
    layers[rank.get(n.id) ?? 0].push(boxes.get(n.id)!);
  }
  for (const layer of layers) {
    layer.sort((a, b) => {
      const ca = a.node.compartment ? (compOrder.get(a.node.compartment) ?? 99) : 99;
      const cb = b.node.compartment ? (compOrder.get(b.node.compartment) ?? 99) : 99;
      return ca - cb;
    });
  }

  // 5. Assign 2D coordinates (TD or LR) with generous breathing room for labeled enzyme arrows and compartment frames
  const hasLabeledEdges = edges.some((e) => !!e.label);
  const padX = 38;
  const titleOffset = title ? 36 : 16;
  const padTop = titleOffset + (compartments.length ? 26 : 8);
  const gapCross = 32;
  const gapMain = direction === "LR" ? (hasLabeledEdges ? 86 : 62) : (hasLabeledEdges ? 64 : 52);
  const compGapExtra = compartments.length >= 2 ? 32 : 0;
  const backEdgeMargin = backEdges.size > 0 ? 54 : 0;

  let canvasW = 360;
  let canvasH = 200;

  if (direction === "TD") {
    const rowWidths = layers.map((l) => l.reduce((s, b) => s + b.w, 0) + Math.max(0, l.length - 1) * gapCross);
    const maxRowW = Math.max(260, ...rowWidths);
    let y = padTop;
    for (let r = 0; r < layers.length; r++) {
      const layer = layers[r];
      const rowH = Math.max(40, ...layer.map((b) => b.h));
      const rowW = rowWidths[r];
      let x = padX + (maxRowW - rowW) / 2;
      for (const b of layer) {
        b.x = x;
        b.y = y + (rowH - b.h) / 2;
        x += b.w + gapCross;
      }
      if (r < layers.length - 1) {
        const crossComp = compartments.length >= 2 && layerComp.get(r) !== layerComp.get(r + 1);
        y += rowH + gapMain + (crossComp ? compGapExtra : 0);
      } else {
        y += rowH;
      }
    }
    canvasW = Math.ceil(padX * 2 + maxRowW + backEdgeMargin);
    canvasH = Math.ceil(y + 30);
  } else {
    const colHeights = layers.map((l) => l.reduce((s, b) => s + b.h, 0) + Math.max(0, l.length - 1) * gapCross);
    const maxColH = Math.max(160, ...colHeights);
    let x = padX;
    for (let r = 0; r < layers.length; r++) {
      const layer = layers[r];
      const colW = Math.max(120, ...layer.map((b) => b.w));
      const colH = colHeights[r];
      let y = padTop + (maxColH - colH) / 2;
      for (const b of layer) {
        b.x = x + (colW - b.w) / 2;
        b.y = y;
        y += b.h + gapCross;
      }
      if (r < layers.length - 1) {
        const crossComp = compartments.length >= 2 && layerComp.get(r) !== layerComp.get(r + 1);
        x += colW + gapMain + (crossComp ? compGapExtra : 0);
      } else {
        x += colW;
      }
    }
    canvasW = Math.ceil(x + padX);
    canvasH = Math.ceil(padTop + maxColH + 36 + backEdgeMargin);
  }

  // 5b. Forward edges that skip a rank would run straight through the nodes in between (and their label would sit
  // on top of one): route them along a detour lane below (LR) or to the right (TD) of every node instead.
  const nodeBoxes = [...boxes.values()];
  const detourLane = new Map<DiagramEdge, number>();
  {
    let k = 0;
    const maxBottom = Math.max(...nodeBoxes.map((bx) => bx.y + bx.h));
    const maxRight = Math.max(...nodeBoxes.map((bx) => bx.x + bx.w));
    for (const e of edges) {
      if (backEdges.has(e)) continue;
      const a = boxes.get(e.from);
      const b = boxes.get(e.to);
      if (!a || !b || a.rank === b.rank) continue;
      const blocked = nodeBoxes.some((o) => {
        if (o === a || o === b) return false;
        if (direction === "LR") {
          const x0 = Math.min(a.x + a.w, b.x);
          const x1 = Math.max(a.x + a.w, b.x);
          const y0 = Math.min(a.y + a.h / 2, b.y + b.h / 2) - 6;
          const y1 = Math.max(a.y + a.h / 2, b.y + b.h / 2) + 6;
          return o.x < x1 && o.x + o.w > x0 && o.y < y1 && o.y + o.h > y0;
        }
        const y0 = Math.min(a.y + a.h, b.y);
        const y1 = Math.max(a.y + a.h, b.y);
        const x0 = Math.min(a.x + a.w / 2, b.x + b.w / 2) - 6;
        const x1 = Math.max(a.x + a.w / 2, b.x + b.w / 2) + 6;
        return o.y < y1 && o.y + o.h > y0 && o.x < x1 && o.x + o.w > x0;
      });
      if (!blocked) continue;
      detourLane.set(e, (direction === "LR" ? maxBottom : maxRight) + 22 + k * 16);
      k++;
    }
    if (k) {
      if (direction === "LR") canvasH += k * 16 + 14;
      else canvasW += k * 16 + 14;
    }
  }

  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasW} ${canvasH}" width="${canvasW}" height="${canvasH}" class="fc-svg" role="img" aria-label="${escXml(title || "Biological pathway diagram")}">`,
    `<rect x="0.5" y="0.5" width="${canvasW - 1}" height="${canvasH - 1}" rx="10" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1" />`,
  ];

  if (title) {
    svgParts.push(
      `<text x="${(canvasW / 2).toFixed(1)}" y="24" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12.5" font-weight="700" fill="#0f172a">${escXml(title.toUpperCase())}</text>`,
    );
  }

  // 6. Draw compartment boxes behind nodes
  compartments.forEach((comp, idx) => {
    const members = [...boxes.values()].filter((b) => b.node.compartment === comp.id);
    if (!members.length) return;
    const minX = Math.min(...members.map((m) => m.x)) - 14;
    const minY = Math.min(...members.map((m) => m.y)) - 24;
    const maxX = Math.max(...members.map((m) => m.x + m.w)) + 14;
    const maxY = Math.max(...members.map((m) => m.y + m.h)) + 12;
    const pal = COMP_PALETTE[idx % COMP_PALETTE.length];
    svgParts.push(
      `<rect x="${minX.toFixed(1)}" y="${minY.toFixed(1)}" width="${(maxX - minX).toFixed(1)}" height="${(maxY - minY).toFixed(1)}" rx="10" fill="${pal.fill}" stroke="${pal.stroke}" stroke-width="1.4" stroke-dasharray="5 3" />`,
      `<text x="${(minX + 10).toFixed(1)}" y="${(minY + 15).toFixed(1)}" font-family="system-ui, -apple-system, sans-serif" font-size="10.5" font-weight="700" fill="${pal.badge}">${escXml(comp.label.toUpperCase())}</text>`,
    );
  });

  // 7. Draw edges (curved Beziers + outer loop arcs for cycles + edge labels)
  let backIdx = 0;
  for (const e of edges) {
    const a = boxes.get(e.from);
    const b = boxes.get(e.to);
    if (!a || !b) continue;
    const isBack = backEdges.has(e);
    const color = e.kind === "inhibit" ? "#dc2626" : isBack ? "#0284c7" : "#475569";
    const dash = e.kind === "dashed" || isBack ? ' stroke-dasharray="5 3"' : "";

    let sx: number;
    let sy: number;
    let ex: number;
    let ey: number;
    let cx1: number;
    let cy1: number;
    let cx2: number;
    let cy2: number;
    let mx: number;
    let my: number;
    let endAngle: number;
    let startAngle: number;

    if (isBack) {
      backIdx++;
      if (direction === "TD") {
        // Sweep around the right side for clean cycle / feedback loop
        const laneX = canvasW - 18 - (backIdx - 1) * 16;
        sx = a.x + a.w;
        sy = a.y + a.h / 2;
        ex = b.x + b.w;
        ey = b.y + b.h / 2;
        cx1 = laneX;
        cy1 = sy;
        cx2 = laneX;
        cy2 = ey;
        mx = Math.min(canvasW - 42, laneX - 6);
        my = (sy + ey) / 2;
        endAngle = Math.PI; // pointing left into target's right edge
        startAngle = 0;
      } else {
        const laneY = canvasH - 18 - (backIdx - 1) * 16;
        sx = a.x + a.w / 2;
        sy = a.y + a.h;
        ex = b.x + b.w / 2;
        ey = b.y + b.h;
        cx1 = sx;
        cy1 = laneY;
        cx2 = ex;
        cy2 = laneY;
        mx = (sx + ex) / 2;
        my = laneY - 6;
        endAngle = -Math.PI / 2;
        startAngle = Math.PI / 2;
      }
    } else if (detourLane.has(e)) {
      const lane = detourLane.get(e)!;
      if (direction === "LR") {
        sx = a.x + a.w / 2;
        sy = a.y + a.h;
        ex = b.x + b.w / 2;
        ey = b.y + b.h;
        // Control points chosen so the curve's lowest point lands exactly on the lane.
        const cy = (lane - 0.125 * (sy + ey)) / 0.75;
        cx1 = sx;
        cy1 = cy;
        cx2 = ex;
        cy2 = cy;
        mx = (sx + ex) / 2;
        my = lane;
        endAngle = -Math.PI / 2;
        startAngle = Math.PI / 2;
      } else {
        sx = a.x + a.w;
        sy = a.y + a.h / 2;
        ex = b.x + b.w;
        ey = b.y + b.h / 2;
        const cx = (lane - 0.125 * (sx + ex)) / 0.75;
        cx1 = cx;
        cy1 = sy;
        cx2 = cx;
        cy2 = ey;
        mx = lane;
        my = (sy + ey) / 2;
        endAngle = Math.PI;
        startAngle = 0;
      }
    } else if (direction === "TD") {
      if (a.rank === b.rank) {
        // Horizontal neighbor edge within same rank
        const leftToRight = a.x <= b.x;
        sx = leftToRight ? a.x + a.w : a.x;
        sy = a.y + a.h / 2;
        ex = leftToRight ? b.x : b.x + b.w;
        ey = b.y + b.h / 2;
        cx1 = (sx + ex) / 2;
        cy1 = sy;
        cx2 = (sx + ex) / 2;
        cy2 = ey;
        mx = (sx + ex) / 2;
        my = sy - 10;
        endAngle = leftToRight ? 0 : Math.PI;
        startAngle = leftToRight ? Math.PI : 0;
      } else {
        sx = a.x + a.w / 2;
        sy = a.y + a.h;
        ex = b.x + b.w / 2;
        ey = b.y;
        const dy = Math.max(20, (ey - sy) * 0.52);
        cx1 = sx;
        cy1 = sy + dy;
        cx2 = ex;
        cy2 = ey - dy;
        mx = 0.125 * sx + 0.375 * cx1 + 0.375 * cx2 + 0.125 * ex;
        my = 0.125 * sy + 0.375 * cy1 + 0.375 * cy2 + 0.125 * ey;
        endAngle = Math.atan2(ey - cy2, ex - cx2);
        startAngle = Math.atan2(sy - cy1, sx - cx1);
      }
    } else {
      sx = a.x + a.w;
      sy = a.y + a.h / 2;
      ex = b.x;
      ey = b.y + b.h / 2;
      const dx = Math.max(20, (ex - sx) * 0.52);
      cx1 = sx + dx;
      cy1 = sy;
      cx2 = ex - dx;
      cy2 = ey;
      mx = 0.125 * sx + 0.375 * cx1 + 0.375 * cx2 + 0.125 * ex;
      my = 0.125 * sy + 0.375 * cy1 + 0.375 * cy2 + 0.125 * ey;
      endAngle = Math.atan2(ey - cy2, ex - cx2);
      startAngle = Math.atan2(sy - cy1, sx - cx1);
    }

    svgParts.push(
      `<path d="M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${cx1.toFixed(1)} ${cy1.toFixed(1)}, ${cx2.toFixed(1)} ${cy2.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.8"${dash} />`,
    );

    if (e.kind === "inhibit") {
      svgParts.push(tBarSegment(ex, ey, endAngle, color));
    } else {
      svgParts.push(arrowheadPolygon(ex, ey, endAngle, color));
      if (e.kind === "reversible") {
        svgParts.push(arrowheadPolygon(sx, sy, startAngle, color));
      }
    }

    if (e.label) {
      // Wrapped, never truncated (enzyme and cofactor names matter). Kept off other nodes, which are drawn on top.
      const lines = wrapText(e.label, 24);
      const pillW = Math.max(36, Math.round(Math.max(...lines.map((l) => l.length)) * 6.0 + 12));
      const pillH = 5 + lines.length * 12;
      const clampX = (x: number) => Math.max(8, Math.min(canvasW - pillW - 8, x));
      const clampY = (y: number) => Math.max(6, Math.min(canvasH - pillH - 6, y));
      let px = clampX(mx - pillW / 2);
      let py = clampY(my - pillH / 2);
      const others = nodeBoxes.filter((o) => o !== a && o !== b);
      const hits = (x: number, y: number) => others.some((o) => x < o.x + o.w + 3 && x + pillW > o.x - 3 && y < o.y + o.h + 3 && y + pillH > o.y - 3);
      if (hits(px, py)) {
        for (const d of [1, -1, 2, -2, 3, -3]) {
          const nx = direction === "TD" ? clampX(px + d * (pillW / 2 + 12)) : px;
          const ny = direction === "LR" ? clampY(py + d * (pillH + 10)) : py;
          if (!hits(nx, ny)) {
            px = nx;
            py = ny;
            break;
          }
        }
      }
      svgParts.push(
        `<rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${pillW}" height="${pillH}" rx="8.5" fill="#ffffff" stroke="${e.kind === "inhibit" ? "#fca5a5" : "#cbd5e1"}" stroke-width="1" />`,
        ...lines.map(
          (line, li) =>
            `<text x="${(px + pillW / 2).toFixed(1)}" y="${(py + 12 + li * 12).toFixed(1)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" font-weight="600" fill="${e.kind === "inhibit" ? "#b91c1c" : "#334155"}">${escXml(line)}</text>`,
        ),
      );
    }
  }

  // 8. Draw nodes on top
  for (const b of boxes.values()) {
    const col = nodeColors(b.node.role);
    const rx = b.node.role === "hub" ? Math.round(b.h / 2) : b.node.role === "decision" ? 6 : 8;
    const strokeW = b.node.role === "defect" || b.node.role === "outcome" || b.node.role === "hub" ? 2 : 1.5;
    svgParts.push(
      `<rect x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.w.toFixed(1)}" height="${b.h.toFixed(1)}" rx="${rx}" fill="${col.fill}" stroke="${col.stroke}" stroke-width="${strokeW}" />`,
    );
    const startY = b.y + b.h / 2 - ((b.lines.length - 1) * 15) / 2 + 4;
    b.lines.forEach((line, i) => {
      svgParts.push(
        `<text x="${(b.x + b.w / 2).toFixed(1)}" y="${(startY + i * 15).toFixed(1)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11.5" font-weight="600" fill="${col.text}">${escXml(line)}</text>`,
      );
    });
  }

  svgParts.push("</svg>");
  // Final automated visual review (labels vs boxes, overlaps, canvas bounds) with deterministic repair.
  return reviewAndRepairSvg(svgParts.join("")).svg;
}
