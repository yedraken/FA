// Markdown → sanitized HTML for explanations, rich stems, and structured 2D biological/clinical diagrams.
import DOMPurify from "dompurify";
import { marked } from "marked";
import { isRich2dDiagram, renderDiagram2dSvg } from "./diagram2d";

marked.setOptions({ gfm: true, breaks: false });

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Formats lightweight inline bold/italic/code inside flowchart nodes after HTML escaping. */
function formatInline(s: string): string {
  return escapeHtml(s.trim())
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

interface FlowBranch {
  label?: string;
  body: string;
}

type FlowItem =
  | { kind: "node"; text: string; decision: boolean; terminal: boolean }
  | { kind: "branches"; items: FlowBranch[] };

const BRANCH_RE = /^(?:[├└|│+]\s*[─\-–—]+\s*|[-*•]\s+|\\--\s*)(.+)$/;
const ARROW_SPLIT_RE = /\s*(?:->|-->|=>|→|⟶)\s*/;

function isDecisionText(t: string): boolean {
  const s = t.trim();
  return /\?$/.test(s) || /^(?:decision|check|assess|evaluate|is\b|does\b|are\b|has\b|if\b)/i.test(s);
}

function isTerminalText(t: string): boolean {
  return /^(?:dx|diagnosis|tx|treat|treatment|manage|management|result|outcome|confirm|diagnose|give|start|administer)\b\s*[:\-–]?/i.test(t.trim());
}

/** Parses a fenced ```flowchart / ```pathway block into structured items and renders safe offline HTML. */
export function renderFlowchartHtml(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^[↓|│vV]+$/.test(l));

  if (!lines.length) return "";

  const items: FlowItem[] = [];
  let title: string | null = null;

  for (const line of lines) {
    if (!title && items.length === 0 && /^(?:title|pathway|algorithm|flowchart)\s*:\s*/i.test(line)) {
      title = line.replace(/^(?:title|pathway|algorithm|flowchart)\s*:\s*/i, "").trim();
      continue;
    }

    const bm = line.match(BRANCH_RE);
    if (bm) {
      const content = bm[1].trim();
      let label: string | undefined;
      let body = content;
      const arrowParts = content.split(ARROW_SPLIT_RE).filter(Boolean);
      if (arrowParts.length >= 2) {
        label = arrowParts[0].replace(/:$/, "").trim();
        body = arrowParts.slice(1).join(" → ");
      } else {
        const colonIdx = content.indexOf(":");
        if (colonIdx > 0 && colonIdx <= 48) {
          label = content.slice(0, colonIdx).trim();
          body = content.slice(colonIdx + 1).trim();
        }
      }
      const prev = items[items.length - 1];
      if (prev && prev.kind === "branches") {
        prev.items.push({ label, body });
      } else {
        items.push({ kind: "branches", items: [{ label, body }] });
      }
      continue;
    }

    // Sequential steps: allow "Step A -> Step B -> Step C" on one line
    const parts = line.split(ARROW_SPLIT_RE).filter(Boolean);
    for (const part of parts) {
      const clean = part.replace(/^\[(.*)\]$/, "$1").trim();
      if (!clean) continue;
      const prev = items[items.length - 1];
      if (prev && prev.kind === "node" && prev.text.toLowerCase() === clean.toLowerCase()) continue; // skip accidental duplicate line
      items.push({
        kind: "node",
        text: clean,
        decision: isDecisionText(clean),
        terminal: isTerminalText(clean),
      });
    }
  }

  if (!items.length) return "";

  const htmlParts: string[] = ['<div class="fc-flow" role="region" aria-label="Clinical pathway flowchart">'];
  if (title) {
    htmlParts.push(`<div class="fc-title">${formatInline(title)}</div>`);
  }

  items.forEach((item, idx) => {
    if (idx > 0) {
      htmlParts.push('<div class="fc-arrow" aria-hidden="true">↓</div>');
    }
    if (item.kind === "node") {
      const cls = item.decision ? "fc-node fc-node-decision" : item.terminal ? "fc-node fc-node-terminal" : "fc-node";
      htmlParts.push(`<div class="${cls}">${formatInline(item.text)}</div>`);
    } else {
      htmlParts.push('<div class="fc-branches">');
      for (const b of item.items) {
        htmlParts.push('<div class="fc-branch">');
        if (b.label) htmlParts.push(`<div class="fc-branch-label">${formatInline(b.label)}</div>`);
        htmlParts.push(`<div class="fc-branch-body">${formatInline(b.body)}</div>`);
        htmlParts.push("</div>");
      }
      htmlParts.push("</div>");
    }
  });

  htmlParts.push("</div>");
  return htmlParts.join("");
}

const FLOWCHART_FENCE_RE = /```(flowchart|pathway|algorithm|diagram|mermaid)\s*\n([\s\S]*?)```/gi;

/** Splits a question stem into paragraph/rich blocks while keeping fenced blocks and markdown tables intact. */
export function splitStemBlocks(stem: string): string[] {
  const src = (stem ?? "").replace(/\r\n?/g, "\n").trim();
  if (!src) return [];
  const lines = src.split("\n");
  const blocks: string[] = [];
  let buf: string[] = [];
  let inFence = false;

  const flush = () => {
    const joined = buf.join("\n").trim();
    if (joined) blocks.push(joined);
    buf = [];
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (!inFence) {
        if (buf.length) flush();
        inFence = true;
        buf.push(line);
      } else {
        buf.push(line);
        inFence = false;
        flush();
      }
      continue;
    }
    if (inFence) {
      buf.push(line);
      continue;
    }
    if (!line.trim()) {
      flush();
    } else {
      buf.push(line);
    }
  }
  flush();
  return blocks;
}

/** True when a stem block contains a Markdown table or fenced diagram/flowchart/pathway block that needs <Markdown />. */
export function isRichStemBlock(block: string): boolean {
  const s = (block ?? "").trim();
  if (!s) return false;
  if (/^```(?:flowchart|pathway|algorithm|diagram|mermaid)\b/i.test(s)) return true;
  const lines = s.split("\n").map((l) => l.trim()).filter(Boolean);
  // Standard GFM table: header row with pipes + separator row like | --- | --- |
  const hasSep = lines.some((l) => /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/.test(l));
  const pipeLines = lines.filter((l) => l.includes("|")).length;
  if (hasSep && pipeLines >= 2) return true;
  return false;
}

export function hasRichMarkdown(text: string): boolean {
  return splitStemBlocks(text).some(isRichStemBlock);
}

/** Outside links leave the app open: they go to a new tab, or to the normal browser in the Windows and Android apps. */
let linkHookAdded = false;
function openLinksOutside() {
  if (linkHookAdded) return;
  linkHookAdded = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.nodeName.toLowerCase() !== "a" || !/^https?:/i.test(node.getAttribute("href") ?? "")) return;
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  });
}

export function renderMarkdown(md: string): string {
  const placeholders: string[] = [];
  const pre = (md ?? "").replace(FLOWCHART_FENCE_RE, (_m, lang: string, body: string) => {
    const force2d = /^(?:diagram|mermaid)$/i.test(lang) || isRich2dDiagram(body);
    let rendered = "";
    if (force2d) {
      const svg = renderDiagram2dSvg(body);
      if (svg) rendered = `<div class="fc-diagram-wrap" role="region" aria-label="Biological pathway diagram">${svg}</div>`;
    }
    if (!rendered) rendered = renderFlowchartHtml(body);
    if (!rendered) return "";
    const token = `@@FCBLOCK${placeholders.length}@@`;
    placeholders.push(rendered);
    return `\n\n${token}\n\n`;
  });

  let html = marked.parse(pre, { async: false }) as string;

  // Wrap tables so wide comparison/lab tables scroll horizontally on mobile/Android
  html = html.replace(/<table\b/g, '<div class="md-table-wrap"><table').replace(/<\/table>/g, "</table></div>");

  for (let i = 0; i < placeholders.length; i++) {
    const token = `@@FCBLOCK${i}@@`;
    html = html.replace(`<p>${token}</p>`, placeholders[i]).replace(token, placeholders[i]);
  }

  if (typeof DOMPurify?.sanitize === "function") {
    openLinksOutside();
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true, svg: true },
      ADD_ATTR: ["viewBox", "text-anchor", "stroke-dasharray", "stroke-linecap", "stroke-width", "rx", "ry", "role", "aria-label"],
    });
  }
  return html;
}

