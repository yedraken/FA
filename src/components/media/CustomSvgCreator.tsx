"use client";

import {renalRequest,renalPlate} from "@/lib/media/renalIllustration"
import {reviewAnatomy,recheckDrawing} from "@/lib/media/customSvgAi"
import {BookPlate} from "./BookPlate"
import {FigurePicker, LabelPractice} from "./FigurePicker";
import {controls,defaults,bestReference,type Settings} from "@/lib/media/diagramQuality"
import {kidneyRequest,kidneyPlate} from "@/lib/media/kidneyPlate"
import {getOrganPlate,plateRequest,renderOrganPlate} from "@/lib/media/organPlates"
import {listPdfDocs} from "@/lib/db/qbankDb"
import {searchPdf,getPageTexts} from "@/lib/pdf/pdfLibrary"
import {LivingEditor} from './LivingEditor'
import {parseLiving,renderLiving,type Living} from '@/lib/media/living'
import {ReactionEditor} from "./ReactionEditor"
import {renderBiochemPathwayElk, type BiochemPathwaySpec, type PathwayLens} from "@/lib/media/biochemPathway"
import {matchCanonicalPathway} from "@/lib/media/canonicalPathways"
import {renderGraphSvg} from "@/lib/media/graphEngine"
import {ZoomImage} from "./ZoomImage";
import {SceneTools} from "./SceneTools";
import { useEffect, useMemo, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { btn, input } from "@/components/ui/buttons";
import { activeVision, hasKey, useAiSettings } from "@/lib/ai/client";
import {
  getSvgCreatorRuntime,
  resetSvgCreatorSession,
  updateSvgCreatorSession,
  upsertBackgroundJob,
  useSvgCreatorSession,
} from "@/lib/jobs/jobStore";
import {
  CUSTOM_SVG_PRESETS,
  freeformResult,
  generateCustomMedicalSvg,
  replaceSvgTextRun,
  repairFreeformSvg,
  reviewFreeformSvg,
  reviewScene,
  reviseFreeformSvg,
  reviseSceneWithInstruction,
  sanitizeMedicalSvg,
  saveCustomSvgToReservoir,
  sceneResult,
  svgTextRuns,
  type CustomSvgResult,
  type SvgEngine,
  type SvgReferenceImage,
  type SvgSourceContext,
} from "@/lib/media/customSvgAi";
import {mediaCatalogue} from "@/lib/db/qbankDb"
import { getMedia } from "@/lib/media/reservoir";
import { type DiagramArchetype } from "@/lib/media/svgAutoLayout";
import { applySceneOps, EDGE_TYPES, type DiagramScene, type EdgeType, type SceneAuditIssue, type SceneOp } from "@/lib/media/svgScene";
import { referenceFromDataUrl, referenceFromMedia } from "@/lib/media/svgReference";
import { svgToDataUrl } from "@/lib/media/svgPrimitives";
import { ORGAN_SYSTEMS, type MediaItem, type OrganSystem } from "@/lib/types";

import {drawingMode, type DrawingChoice} from "@/lib/media/drawingIntent";


/** Sanitized + auto-repaired SVG source (falls back to the input if it can't be read yet). */
function cleanSvg(src: string): string {
  try {
    return repairFreeformSvg(sanitizeMedicalSvg(src)).svg;
  } catch {
    return src;
  }
}

/** Text box that edits a local draft and commits on blur / Enter (so typing isn't re-validated per keystroke). */
function DraftField({
  value,
  onCommit,
  className,
  placeholder,
  label,
  multiline = false,
}: {
  value: string;
  onCommit: (v: string) => void;
  className: string;
  placeholder?: string;
  label: string;
  multiline?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return multiline ? (
    <textarea
      className={className}
      rows={Math.min(3, Math.max(1, draft.split("\n").length))}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          commit();
        }
      }}
      placeholder={placeholder}
      aria-label={label}
    />
  ) : (
    <input
      className={className}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
      placeholder={placeholder}
      aria-label={label}
    />
  );
}

const EDGE_TYPE_LABELS: Record<EdgeType, string> = {
  arrow: "→ arrow",
  inhibit: "⊣ inhibits",
  both: "↔ both ways",
  reversible: "⇌ reversible",
  line: "— line",
  dashed: "⇢ dashed",
  dotted: "⋯ dotted",
};

const ARCHETYPE_LABELS: Record<DiagramArchetype, string> = {
  pathway: "Pathway / Cascade",
  cycle: "Metabolic Cycle",
  epithelial_cell: "Epithelial Cell Transport",
  comparison_panels: "Comparison Panels",
  synapse: "Synapse / Immune Junction",
  composite: "Graph + Schematic",
};

export function CustomSvgCreator({
  initialPrompt = "",
  initialTitle = "",
  initialSystem = "Biochemistry",
  compact = false,
  attachLabel = "Save & Attach",
  onSaved,
  onAttach,
}: {
  initialPrompt?: string;
  initialTitle?: string;
  initialSystem?: OrganSystem;
  compact?: boolean;
  attachLabel?: string;
  onSaved?: (item: MediaItem) => void;
  onAttach?: (item: MediaItem) => void;
}) {
  const shared = useSvgCreatorSession();
  const [localPrompt, setLocalPrompt] = useState(initialPrompt);
  const [localTitle, setLocalTitle] = useState(initialTitle);
  const prompt = compact ? localPrompt : (shared.prompt || initialPrompt);
  const setPrompt = (v: string) => (compact ? setLocalPrompt(v) : updateSvgCreatorSession({ prompt: v }));
  const title = compact ? localTitle : (shared.title || initialTitle);
  const setTitle = (v: string) => (compact ? setLocalTitle(v) : updateSvgCreatorSession({ title: v }));
  const [localSystem, localSetSystem] = useState<OrganSystem>(initialSystem);
  const [localTags, localSetTags] = useState("");
  const system=compact?localSystem:shared.system??initialSystem
  const tags=compact?localTags:shared.tags??""
  const setSystem=(v:OrganSystem)=>compact?localSetSystem(v):updateSvgCreatorSession({system:v})
  const setTags=(v:string)=>compact?localSetTags(v):updateSvgCreatorSession({tags:v})
  const preview=useRef<HTMLDivElement>(null)
  const [editingTemplate,editTemplate]=useState(false)
  const [reservoirImgs, setReservoirImgs] = useState<MediaItem[]>([]);
  const [refMediaId, setRefMediaId] = useState<string>("");
  const [refFilter, setRefFilter] = useState("");
  const [uploadedRef, setUploadedRef] = useState<{ dataUrl: string; title: string } | null>(null);
  const [style,styleSet]=useState<"Faithful"|"Simplified"|"Explanatory">("Simplified")
 const [choice,setChoice]=useState<DrawingChoice>("auto")
 const [localLiving,changeLiving]=useState<Living>()
 const living=compact?localLiving:shared.living
 const setLiving=(value?:Living)=>compact?changeLiving(value):updateSvgCreatorSession({living:value})
 const [library,librarySet]=useState<MediaItem[]>([])

  const [localReaction,changeLocal]=useState<CustomSvgResult["reaction"]>()
  const reaction=compact?localReaction:shared.reaction
  const setReaction=(r:CustomSvgResult["reaction"])=>compact?changeLocal(r):updateSvgCreatorSession({reaction:r})

  const [localPathway, setLocalPathway] = useState<BiochemPathwaySpec | undefined>()
  const [localPathwayLens, setLocalPathwayLens] = useState<PathwayLens>({})
  const pathway = compact ? localPathway : shared.pathway
  const pathwayLens = compact ? localPathwayLens : (shared.pathwayLens ?? {})
  const setPathway = (p?: BiochemPathwaySpec) => (compact ? setLocalPathway(p) : updateSvgCreatorSession({ pathway: p }))
  const setPathwayLens = (l: PathwayLens) => (compact ? setLocalPathwayLens(l) : updateSvgCreatorSession({ pathwayLens: l }))
  const [focusDraft, setFocusDraft] = useState(() => (pathwayLens.focusTerms ?? []).join(", "))
  const lensReqRef = useRef(0)

  const [archetype, setArchetype] = useState<"" | DiagramArchetype>("");
  const [books,booksSet]=useState<Awaited<ReturnType<typeof listPdfDocs>>>([])
  const [book,chooseBook]=useState("")
  const [bookPage,pageSet]=useState("")
  useEffect(()=>{void listPdfDocs().then(booksSet).catch(()=>{})},[])

  const [prefs,configure]=useState<Settings>(defaults)
  const [autoRef,allowRef]=useState("")
  const [reuse,allowReuse]=useState(false)

  const [localBusy, setLocalBusy] = useState(false);
  const [localStatus, setLocalStatus] = useState<string | null>(null);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [localSvg, setLocalSvg] = useState<string | null>(null);
  const [localDataUrl, setLocalDataUrl] = useState<string | null>(null);
  const [localScene, setLocalScene] = useState<DiagramScene | null>(null);
  const [localResultEngine, setLocalResultEngine] = useState<SvgEngine | null>(null);
  const [localIssues, setLocalIssues] = useState<string[]>([]);
  const [localCheckNote, setLocalCheckNote] = useState<string | null>(null);
  const [localWarnings, setLocalWarnings] = useState<string[]>([]);
  const [localMissingWords, setLocalMissingWords] = useState<string[]>([]);
  const [localAuditIssues, setLocalAuditIssues] = useState<SceneAuditIssue[]>([]);
  const [localGroundedOn, setLocalGroundedOn] = useState<string | null>(null);
  const [localUsedArchetype, setLocalUsedArchetype] = useState<DiagramArchetype | null>(null);
  const [localActiveSourceContext, setLocalActiveSourceContext] = useState<SvgSourceContext | null>(null);
  const [localActiveRef, setLocalActiveRef] = useState<SvgReferenceImage | null>(null);
  const [localActiveRefUrl, setLocalActiveRefUrl] = useState<string | null>(null);
  const [localSavedMsg, setLocalSavedMsg] = useState<string | null>(null);
  const [fixText, setFixText] = useState("");
  const [showCode, setShowCode] = useState(false);
  const localAbortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const busy = compact ? localBusy : shared.busy;
  const status = compact ? localStatus : shared.status;
  const err = compact ? localErr : shared.err;
  const svg = compact ? localSvg : shared.svg;
  const dataUrl = compact ? localDataUrl : shared.dataUrl;
  const scene = compact ? localScene : (shared.scene as DiagramScene | null);
  const resultEngine = compact ? localResultEngine : shared.resultEngine;
  const issues = compact ? localIssues : shared.issues;
  const checkNote = compact ? localCheckNote : shared.checkNote;
  const warnings = compact ? localWarnings : shared.warnings;
  const missingWords = compact ? localMissingWords : shared.missingWords;
  const auditIssues = compact ? localAuditIssues : (shared.auditIssues as SceneAuditIssue[]);
  const groundedOn = compact ? localGroundedOn : shared.groundedOn;
  const usedArchetype = compact ? localUsedArchetype : (shared.usedArchetype as DiagramArchetype | null);
  const activeRefUrl = compact ? localActiveRefUrl : shared.activeRefUrl;
  const savedMsg = compact ? localSavedMsg : shared.savedMsg;
  const activeRef = compact ? localActiveRef : (getSvgCreatorRuntime().activeRef as SvgReferenceImage | null);
  const activeSourceContext = compact ? localActiveSourceContext : (getSvgCreatorRuntime().activeSourceContext as SvgSourceContext | null);

  const setBusy = (v: boolean) => (compact ? setLocalBusy(v) : updateSvgCreatorSession({ busy: v }));
  const setStatus = (v: string | null) => {
    if (compact) setLocalStatus(v);
    else updateSvgCreatorSession({ status: v });
    if (!compact && v) {
      upsertBackgroundJob({
        id: "svg:create",
        kind: "svg",
        title: title.trim() ? `SVG · ${title.trim().slice(0, 32)}` : "Custom SVG diagram",
        detail: v,
        status: "running",
        href: "/media/?tab=graphs&studio=custom_svg",
      });
    }
  };
  const setErr = (v: string | null) => (compact ? setLocalErr(v) : updateSvgCreatorSession({ err: v }));
  const setSvg = (v: string | null) => (compact ? setLocalSvg(v) : updateSvgCreatorSession({ svg: v }));
  const setDataUrl = (v: string | null) => (compact ? setLocalDataUrl(v) : updateSvgCreatorSession({ dataUrl: v }));
  const setScene = (v: DiagramScene | null) => (compact ? setLocalScene(v) : updateSvgCreatorSession({ scene: v }));
  const setResultEngine = (v: SvgEngine | null) => (compact ? setLocalResultEngine(v) : updateSvgCreatorSession({ resultEngine: v }));
  const setIssues = (v: string[]) => (compact ? setLocalIssues(v) : updateSvgCreatorSession({ issues: v }));
  const setCheckNote = (v: string | null) => (compact ? setLocalCheckNote(v) : updateSvgCreatorSession({ checkNote: v }));
  const setWarnings = (v: string[]) => (compact ? setLocalWarnings(v) : updateSvgCreatorSession({ warnings: v }));
  const setMissingWords = (v: string[]) => (compact ? setLocalMissingWords(v) : updateSvgCreatorSession({ missingWords: v }));
  const setAuditIssues = (v: SceneAuditIssue[]) => (compact ? setLocalAuditIssues(v) : updateSvgCreatorSession({ auditIssues: v }));
  const setGroundedOn = (v: string | null) => (compact ? setLocalGroundedOn(v) : updateSvgCreatorSession({ groundedOn: v }));
  const setUsedArchetype = (v: DiagramArchetype | null) => (compact ? setLocalUsedArchetype(v) : updateSvgCreatorSession({ usedArchetype: v }));
  const setActiveRefUrl = (v: string | null) => (compact ? setLocalActiveRefUrl(v) : updateSvgCreatorSession({ activeRefUrl: v }));
  const setSavedMsg = (v: string | null) => (compact ? setLocalSavedMsg(v) : updateSvgCreatorSession({ savedMsg: v }));
  const setActiveRef = (v: SvgReferenceImage | null) => {
    if (compact) setLocalActiveRef(v);
    else getSvgCreatorRuntime().activeRef = v;
  };
  const setActiveSourceContext = (v: SvgSourceContext | null) => {
    if (compact) setLocalActiveSourceContext(v);
    else getSvgCreatorRuntime().activeSourceContext = v;
  };
  const setAbortCtrl = (ctrl: AbortController | null) => {
    if (compact) localAbortRef.current = ctrl;
    else getSvgCreatorRuntime().abortCtrl = ctrl;
  };
  const getAbortCtrl = () => (compact ? localAbortRef.current : getSvgCreatorRuntime().abortCtrl);

  useEffect(() => {
    void mediaCatalogue()
      .then(all=>{librarySet(all.filter(m=>m.living));return all})
      .then((all) => setReservoirImgs(all.filter(m=>m.origin!=="generated_graph")))
      .catch(() => {});
  }, []);

  const [selectedRef,showRef]=useState<MediaItem|null>(null)
  useEffect(()=>{let active=true;showRef(null);if(refMediaId)void getMedia(refMediaId).then(m=>{if(active)showRef(m??null)}).catch(()=>{});return ()=>{active=false}},[refMediaId])
  const filteredRefs = useMemo(() => {
    const needle = refFilter.trim().toLowerCase();
    if (!needle) return reservoirImgs;
    return reservoirImgs.filter(
      (m) => m.id === refMediaId || m.title.toLowerCase().includes(needle) || m.tags.some((t) => t.toLowerCase().includes(needle)) || (m.pdfDocName ?? "").toLowerCase().includes(needle),
    );
  }, [reservoirImgs, refFilter, refMediaId]);
  useAiSettings();
  const hasRef = !!uploadedRef || !!selectedRef;
  const canSee = activeVision();

  const [localDraft,markDraft]=useState(false)
  const draft=compact?localDraft:!!shared.draft
  const setDraft=(draft:boolean)=>compact?markDraft(draft):updateSvgCreatorSession({draft})
  const renal=renalRequest(prompt)
  // Built-in organ plates (heart, lungs, liver, GI tract; normal or a named disease) are drawn without an AI call.
  const organ=renal||kidneyRequest(prompt)?null:plateRequest(prompt)
  const organPlate=organ?getOrganPlate(organ.plateId):undefined
  const organState=organPlate?.states.find(x=>x.id===organ?.stateId)
  const plateName=renal?"glomerulus":organPlate?`${organPlate.organ.toLowerCase()} plate`:"kidney plate"
  const plate=prefs.view==="Auto"&&prefs.accuracy!=="Reference-guided"&&prefs.accuracy!=="Verified"&&choice==='auto'&&!hasRef&&!book&&(renal||kidneyRequest(prompt)||!!organ)
  const canonicalMatch = useMemo(
    () =>
      !plate &&
      prefs.accuracy !== "Reference-guided" &&
      choice !== "freeform" &&
      choice !== "living" &&
      choice !== "reaction" &&
      !hasRef &&
      !book
        ? matchCanonicalPathway(prompt)
        : null,
    [plate, prefs.accuracy, choice, hasRef, book, prompt],
  );
  const requested=choice==="auto"&&prefs.view!=="Auto"?prompt+" "+prefs.view+" anatomy":prompt
  const mode = drawingMode(requested, choice, hasRef);
  const structural = mode === "living";
  const candidate=useMemo(()=>structural&&!hasRef?bestReference(prompt,reservoirImgs):undefined,[structural,hasRef,prompt,reservoirImgs])
  const [match,updateMatch]=useState<MediaItem>()
  useEffect(()=>{let active=true;updateMatch(undefined);const timer=setTimeout(()=>{if(candidate)void getMedia(candidate.id).then(m=>{if(active)updateMatch(m)}).catch(()=>{})},300);return ()=>{active=false;clearTimeout(timer)}},[candidate])
  const suggested=!book&&autoRef===match?.id&&canSee?match:undefined
  const sequence = mode === "reaction";
  const engine: SvgEngine = mode === "freeform" ? "freeform" : "structured";
  const pickEngine = (e: DrawingChoice) => {
    setChoice(e);
    setArchetype("");
  };

  const showResult = (res: CustomSvgResult) => {
    lensReqRef.current++;
    if(res.draft!==undefined)setDraft(res.draft)

    setCheckNote(res.reviewSummary??null);setLiving(res.living);setReaction(res.reaction);setPathway(res.pathway);setPathwayLens(res.pathwayLens??{});setFocusDraft((res.pathwayLens?.focusTerms??[]).join(", "));setSavedMsg(null);setSvg(res.svg);
    setDataUrl(res.dataUrl);
    setScene(res.scene ?? null);
    setResultEngine(res.engine);
    setWarnings(res.warnings);
    setMissingWords(res.missingWords ?? []);
    setAuditIssues((res.audit?.issues ?? []).filter((x) => x.kind !== "missing_words"));
    if (res.groundedOn !== undefined) setGroundedOn(res.groundedOn ?? null);
    if (res.archetype !== undefined) setUsedArchetype(res.archetype ?? null);
  };

  const applyPathwayLens = async (nextLens: PathwayLens) => {
    if (!pathway) return;
    const reqId = ++lensReqRef.current;
    setPathwayLens(nextLens);
    try {
      const rendered = await renderBiochemPathwayElk(pathway, nextLens);
      if (reqId !== lensReqRef.current) return;
      const safe = sanitizeMedicalSvg(rendered.svg);
      setSvg(safe);
      setDataUrl(svgToDataUrl(safe));
      setSavedMsg(null);
    } catch (e) {
      if (reqId === lensReqRef.current) setErr((e as Error).message);
    }
  };

  const loadImageFile = async (file: File) => {
    if (!file.type.startsWith("image/")) return;
    const url = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
    const name = file.name && file.name !== "image.png" ? file.name.replace(/\.[a-z0-9]+$/i, "") : "Pasted diagram";
    setUploadedRef({ dataUrl: url, title: name });
    setRefMediaId("");
    if (!prompt.trim()) setPrompt(`Recreate this diagram exactly: ${name}`);
    if (!title.trim()) setTitle(name);
  };

  const [repairPart,selectPart]=useState("")
  const [prior,previous]=useState<CustomSvgResult>()
  const runGenerate = async (repair=false, forceAiPathway=false) => {
    const p = prompt.trim() || (hasRef ? "Recreate this diagram exactly." : "");
    if (!p) return;
    if(refMediaId&&selectedRef?.id!==refMediaId){setErr("Reference still loading. Wait or choose a different figure.");return}
    if(!repair&&plate&&!suggested){
     previous(undefined);setSystem(organPlate?.system??"Renal")
     const svg=organ&&organPlate?renderOrganPlate(organ.plateId,organ.stateId):renal?renalPlate():kidneyPlate()
     const plateTitle=organPlate&&organState?`${organPlate.title} · ${organState.name}`:renal?"Glomerulus · renal corpuscle and filtration barrier":"Kidney · coronal section"
     setActiveRef(null);setActiveRefUrl(null);setActiveSourceContext(null);setErr(null);setIssues([]);setTitle(plateTitle);setShowCode(false);setUsedArchetype(null);setGroundedOn(null)
     if(organState)setTags([organPlate!.organ.toLowerCase(),...organState.tags.slice(0,5)].join(", "))
     showResult({draft:false,svg,dataUrl:svgToDataUrl(svg),engine:"freeform",issues:[],warnings:[],reviewSummary:organPlate?`Built-in ${organPlate.organ.toLowerCase()} plate (${organState?.name ?? "Normal"}) · no AI call`:renal?"Two-scale glomerulus · schematic · no AI call":"Built-in kidney plate · no AI call"})
     return
    }
    if (!repair && !forceAiPathway && canonicalMatch && !suggested) {
      previous(undefined);
      setSystem(canonicalMatch.entry.spec.system ?? "Biochemistry");
      const lens: PathwayLens = canonicalMatch.focusTerms.length ? { focusTerms: canonicalMatch.focusTerms } : {};
      const rendered = await renderBiochemPathwayElk(canonicalMatch.entry.spec, lens);
      const safe = sanitizeMedicalSvg(rendered.svg);
      setActiveRef(null);
      setActiveRefUrl(null);
      setActiveSourceContext(null);
      setErr(null);
      setIssues([]);
      setTitle(canonicalMatch.entry.spec.title);
      setTags((canonicalMatch.entry.spec.tags ?? []).join(", "));
      setShowCode(false);
      setUsedArchetype(canonicalMatch.entry.spec.layout === "cycle" || canonicalMatch.entry.spec.layout === "split_cycle" || canonicalMatch.entry.spec.layout === "dual_ring" ? "cycle" : "pathway");
      setGroundedOn(null);
      showResult({
        draft: false,
        svg: safe,
        dataUrl: svgToDataUrl(safe),
        engine: "structured",
        pathway: canonicalMatch.entry.spec,
        pathwayLens: lens,
        issues: [],
        warnings: [],
        reviewSummary: `Curated First Aid pathway · ${canonicalMatch.entry.spec.reactions.length} verified reactions${canonicalMatch.focusTerms.length ? ` · Focus: ${canonicalMatch.focusTerms.join(", ")}` : ""} · no AI call`,
      });
      return;
    }
    if (!hasKey()) {
      openSettings();
      return;
    }
    if(hasRef && !canSee){setErr("Select an image reader in Settings first.");return}
    getAbortCtrl()?.abort();
    const ctrl = new AbortController();
    setAbortCtrl(ctrl);
    const jobTitle = `SVG · ${(title.trim() || selectedRef?.title || uploadedRef?.title || p).slice(0, 32)}`;
    setBusy(true);
    setErr(null);
    setSavedMsg(null);
    setIssues([]);
    setCheckNote(null);
    setStatus("Planning diagram…");
    try {
      let reference: SvgReferenceImage | null = null;
      let sourceContext: SvgSourceContext | null = null;
      if(repair){reference=activeRef;sourceContext=activeSourceContext}
      else if (canSee && (uploadedRef || selectedRef || suggested)) {
        setStatus("Preparing sharp reference (with coordinate ruler & PDF vectors)…");
        reference = uploadedRef ? await referenceFromDataUrl(uploadedRef.dataUrl, uploadedRef.title) : await referenceFromMedia((selectedRef??suggested)!);
        if(!reference)throw Error("Could not read this image. Select another reference.")
      } else if(!hasRef&&book){
       const selected=books.find(x=>x.id===book)
       if(!selected)throw Error("Choose an available PDF.")
       const pages=bookPage?[Number(bookPage)]:(await searchPdf(book,p)).slice(0,2).map(h=>h.page)
       const excerpt=(await getPageTexts(book,pages)).map(h=>h.text).join("\n").trim().slice(0,3200)
       if(!excerpt)throw Error("No indexed passage. Enter a PDF page or select a cropped image.")
       sourceContext={label:selected.name+" · PDF "+pages.join(", "),excerpt}
      }
      const selected=living?.parts.find(x=>x.id===repairPart)
      if(repair&&(!selected||!living))throw Error("Choose a structure first.")
      const res = await generateCustomMedicalSvg(repair?p+"\nCorrect "+selected!.name+" only. "+fixText:p, {
        ...(repair?{previous:living,repairIds:new Set([repairPart])}:{}),
        system,
        referenceImage: reference ?? undefined,
        archetype: !structural && !reference && archetype ? archetype : undefined,
        sourceContext: sourceContext ?? undefined,
        engine,reactionMap:!repair&&sequence,structure:repair||structural?style:undefined,examples:structural&&reuse?library.flatMap(m=>{try{return [parseLiving(m.living)]}catch{return []}}):[],
        preferences:prefs,
        forceAiPathway,
        signal: ctrl.signal,
        onStatus: setStatus,
      });
      ctrl.signal.throwIfAborted()
      setActiveRef(reference);
      setActiveRefUrl(reference ? `data:${reference.mimeType};base64,${reference.base64}` : null);
      setActiveSourceContext(sourceContext);
      setUsedArchetype(res.archetype??null)
      setGroundedOn(res.groundedOn??reference?.title??null)
      previous(repair&&svg&&dataUrl?{svg,dataUrl,living,engine:"structured",warnings,issues,draft,reviewSummary:checkNote??undefined}:undefined)
      if(repair)setFixText("")
      showResult({...res,draft:!!res.draft});
      setIssues(res.issues);
      setCheckNote(res.reviewSummary??null)
      setTitle((res.living?.title||res.pathway?.title||p).slice(0, 90));
      if (!compact) {
        upsertBackgroundJob({
          id: "svg:create",
          kind: "svg",
          title: jobTitle,
          detail: res.warnings.length?"Diagram needs review":"Diagram ready",
          status: "done",
          href: "/media/?tab=graphs&studio=custom_svg",
        });
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        const msg = (e as Error).message;
        setErr(msg);
        if (!compact) {
          upsertBackgroundJob({
            id: "svg:create",
            kind: "svg",
            title: jobTitle,
            detail: msg,
            status: "error",
            href: "/media/?tab=graphs&studio=custom_svg",
          });
        }
      }
    } finally {
      if (getAbortCtrl() === ctrl) setAbortCtrl(null);
      setBusy(false);
      setStatus(null);
    }
  };

  const runCheckAgain = async () => {
    if (!scene && !svg) return;
    getAbortCtrl()?.abort();
    const ctrl = new AbortController();
    setAbortCtrl(ctrl);
    setBusy(true);
    setErr(null);
    setStatus(activeRef ? "Comparing the drawing with the reference again…" : "Checking the drawing again…");
    try {
      const reference = activeRef ?? undefined;
      const sourceContext = activeSourceContext ?? undefined;
      if(living){
        const checked=await reviewAnatomy(living,prompt,reference,sourceContext,ctrl.signal)
        ctrl.signal.throwIfAborted()
        showResult(checked)
        setIssues(checked.issues)
        return
      }
      if(draft&&svg){
        const result=scene?sceneResult(scene,{reference}):freeformResult(cleanSvg(svg),{reference})
        const checked=await recheckDrawing(result,prompt,reference,sourceContext,ctrl.signal)
        ctrl.signal.throwIfAborted()
        showResult({...checked,reaction})
        return
      }
      const r = scene
        ? await reviewScene(scene, { reference, topic: prompt, sourceContext, signal: ctrl.signal }).then((x) => ({
            ...x,
            result: sceneResult(x.scene, { reference, archetype: usedArchetype ?? undefined, groundedOn: groundedOn ?? undefined }),
          }))
        : await reviewFreeformSvg(cleanSvg(svg!), { reference, topic: prompt, signal: ctrl.signal }).then((x) => ({ ...x, result: freeformResult(x.svg, { reference }) }));
      if (!r.checked) {
        setIssues(r.issues);
        setCheckNote(r.issues.length ? "Couldn't check:" : "No model here can look at images, so the drawing can't be checked automatically.");
        return;
      }
      showResult(r.result);
      setIssues(r.issues);
      setCheckNote(r.issues.length ? `The check found ${r.issues.length} more problem(s) and fixed them:` : "No further differences found.");
      if (!compact) {
        upsertBackgroundJob({
          id: "svg:create",
          kind: "svg",
          title: title.trim() ? `SVG · ${title.trim().slice(0, 32)}` : "Custom SVG diagram",
          detail: r.issues.length ? `Fixed ${r.issues.length} issue(s)` : "Visual check passed",
          status: "done",
          href: "/media/?tab=graphs&studio=custom_svg",
        });
      }
    } catch (e) {
      if (!ctrl.signal.aborted) setErr((e as Error).message);
    } finally {
      if (getAbortCtrl() === ctrl) setAbortCtrl(null);
      setBusy(false);
      setStatus(null);
    }
  };

  const runFix = async () => {
    if ((!scene && !svg) || !fixText.trim()) return;
    getAbortCtrl()?.abort();
    const ctrl = new AbortController();
    setAbortCtrl(ctrl);
    setBusy(true);
    setErr(null);
    setStatus("Applying your correction…");
    try {
      const reference = activeRef ?? undefined;
      const r = scene
        ? await reviseSceneWithInstruction(scene, fixText, { reference, signal: ctrl.signal }).then((x) => ({ ...x, result: sceneResult(x.scene, { reference }) }))
        : await reviseFreeformSvg(cleanSvg(svg!), fixText, { reference, signal: ctrl.signal }).then((x) => ({ ...x, result: freeformResult(x.svg, { reference }) }));
      showResult(r.result);
      setIssues(r.issues);
      setCheckNote(r.applied ? `Applied ${r.applied} change(s):` : "Nothing was changed:");
      if (r.applied) setFixText("");
      if (!compact) {
        upsertBackgroundJob({
          id: "svg:create",
          kind: "svg",
          title: title.trim() ? `SVG · ${title.trim().slice(0, 32)}` : "Custom SVG diagram",
          detail: r.applied ? `Applied ${r.applied} change(s)` : "Revision finished",
          status: "done",
          href: "/media/?tab=graphs&studio=custom_svg",
        });
      }
    } catch (e) {
      if (!ctrl.signal.aborted) setErr((e as Error).message);
    } finally {
      if (getAbortCtrl() === ctrl) setAbortCtrl(null);
      setBusy(false);
      setStatus(null);
    }
  };

  /** Local edit (no AI): change a label, an arrow type, or delete a part. */
  const editScene = (ops: SceneOp[]) => {
    if (!scene) return;
    const next = applySceneOps(scene, ops).scene;
    try {
      showResult(sceneResult(next, { reference: activeRef ?? undefined }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  /** Local edit of one label in SVG source (freehand / hand-edited drawings). */
  const editSvgText = (index: number, text: string) => {
    if (!svg) return;
    const run = svgTextRuns(svg)[index];
    if (!run) return;
    try {
      const next = sanitizeMedicalSvg(replaceSvgTextRun(svg, run, text));
      showResult(freeformResult(next, { reference: activeRef ?? undefined }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const textRuns = useMemo(() => (svg && !scene && !living ? svgTextRuns(svg) : []), [svg, scene, living]);
  const canRefine = !!svg && (!!scene || resultEngine === "freeform");

  const handleSave = async (andAttach = false) => {
    if (!svg||draft) return;
    setErr(null);
    try {
      const saved = await saveCustomSvgToReservoir({
        svg,living,
        title: title.trim() || prompt.trim().slice(0, 80) || "Custom medical diagram",
        description: prompt.trim().slice(0, 350),
        system,
        tags: tags
          .split(/[,;]+/)
          .map((t) => t.trim())
          .filter(Boolean),
        usage: "teaching",
      });
      if(saved.living)librarySet([saved,...library])
      setSavedMsg(`Saved “${saved.title}” to your Media Reservoir.`);
      onSaved?.(saved);
      if (andAttach) onAttach?.(saved);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const nodeName = (id: string) => scene?.nodes.find((n) => n.id === id)?.text.split("\n")[0].slice(0, 24) || (scene?.edges.some((e) => e.id === id) ? `arrow ${id}` : id);

  return (
    <div
      className="space-y-4"
      onPaste={(e) => {
        const files: File[] = Array.from(e.clipboardData?.files ?? []);
        const file = files.find((f) => f.type.startsWith("image/"));
        if (file) {
          e.preventDefault();
          void loadImageFile(file);
        }
      }}
    >
      <div>
        <h3 className={compact ? "text-sm font-semibold" : "text-base font-semibold"}>Medical SVG studio</h3>
        <p className="mt-1 text-xs text-app-muted">Browse exam figures, redraw a reference or describe a new diagram. Edit and practise labels locally.</p>
      </div>
      <BookPlate topic={prompt} drawing={dataUrl||undefined} terms={living?.parts.map(p=>p.name)??scene?.nodes.map(n=>n.text)??textRuns.map(t=>t.text)}/>
      {!svg && !busy && !hasRef && <FigurePicker compact={compact} load={(t,result,v)=>{
        setSystem(t.system);setTags(t.tags.join(", "));setTitle(t.name+(v===-1?" · Custom":t.variants?(t.variantNames?" · "+t.variants[v]:" · Case "+String.fromCharCode(65+v)):""))
        setPrompt(t.name);setErr(null);setIssues([]);setSavedMsg(null);setCheckNote(null)
        setActiveRef(null);setActiveRefUrl(null);setActiveSourceContext(null);setGroundedOn(null);setUsedArchetype(null)
        previous(undefined);setDraft(false);setChoice(result.reaction ? "reaction" : "auto");setFixText("");setShowCode(false);editTemplate(true);showResult(result)
        requestAnimationFrame(()=>preview.current?.scrollIntoView({block:"start"}))
      }}/>}
      <details open={(!editingTemplate && (!!svg||hasRef||compact||!!initialPrompt))||busy} className="space-y-3">
      <summary className="cursor-pointer text-sm font-semibold text-app-accent">Create with AI · Describe or copy a reference</summary>
      {/* 1-Click Presets */}
      {!compact && (
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-app-muted">Step 1 mechanisms &amp; Step 2 clinical reasoning</div>
          <div className="flex flex-wrap gap-1.5">
            {CUSTOM_SVG_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setUploadedRef(null);
                  setRefMediaId("");
                  pickEngine("auto");
                  setPrompt(p.prompt);
                  setTitle(p.label);
                  setSystem(p.system);
                  setTags(p.label.toLowerCase());
                }}
                className="rounded-full border border-app-border bg-app-bg px-2.5 py-1 text-xs font-medium text-app-text transition hover:border-app-accent hover:text-app-accent"
              >
                + {p.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Reference image: from the Reservoir, uploaded, or pasted */}
      <div className="space-y-2 rounded-lg border border-app-border bg-app-bg/50 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="shrink-0 font-medium text-app-muted">Reference PDF diagram:</span>
          {reservoirImgs.length > 12 && (
            <input className={`${input} w-36 flex-none py-1 text-xs`} value={refFilter} onChange={(e) => setRefFilter(e.target.value)} placeholder="Search Reservoir…" aria-label="Search reference diagrams" />
          )}
          <select
            className={`${input} min-w-0 flex-1 basis-48 py-1 text-xs`}
            value={uploadedRef ? "__upload__" : refMediaId}
            onChange={(e) => {
              setUploadedRef(null);
              setRefMediaId(e.target.value === "__upload__" ? "" : e.target.value);
              const chosen = reservoirImgs.find((m) => m.id === e.target.value);
              if (chosen) {
                setSystem(chosen.system);
                if (!prompt.trim()) setPrompt(`Recreate this diagram exactly: ${chosen.title}`);
                if (!title.trim()) setTitle(chosen.title);
              }
            }}
            aria-label="Reference diagram"
          >
            <option value="">None (generate from text prompt)</option>
            {uploadedRef && <option value="__upload__">Uploaded: {uploadedRef.title}</option>}
            {filteredRefs.slice(0,100).map((m) => (
              <option key={m.id} value={m.id}>
                {m.title} ({m.system}){m.pdfPage ? ` · p. ${m.pdfPage}` : ""}
              </option>
            ))}
          </select>
          <button type="button" className={`${btn.secondary} px-2.5 py-1 text-xs`} onClick={() => fileRef.current?.click()}>
            Upload image
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void loadImageFile(f);
              e.target.value = "";
            }}
          />
        </div>
        {(selectedRef || uploadedRef) && (
          <div className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={uploadedRef?.dataUrl ?? selectedRef!.dataUrl} alt="Reference" className="h-12 w-16 rounded border border-app-border bg-white object-contain" />
            {canSee ? (
              <span className="text-[11px] text-app-good">
                Grounded on reference{selectedRef?.pdfDocId ? " · sharp PDF crop + vector geometry, exact label positions & coordinate ruler" : " · framed with 0–1000 coordinate ruler"}
              </span>
            ) : (
              <span className="text-[11px] text-app-amber">Add a vision-capable model (or an Image reader) in Settings to copy references.</span>
            )}
            <button type="button" className={`${btn.ghost} ml-auto px-2 py-0.5 text-[11px]`} onClick={() => { setUploadedRef(null); setRefMediaId(""); }}>
              Clear
            </button>
          </div>
        )}
        {!selectedRef && !uploadedRef && <p className="text-[11px] text-app-muted">Tip: paste a screenshot here (Ctrl+V) to copy it.</p>}
      </div>

      <div className={compact ? "space-y-2.5" : "grid gap-3 sm:grid-cols-[1fr_220px]"}>
        <label className="block text-xs">
          <span className="mb-1 block font-medium">{hasRef ? "Notes for the copy (optional)" : "Describe what the student should see, compare or predict"}</span>
          <textarea
            className={`${input} ${compact ? "min-h-20 text-xs" : "min-h-24 text-sm"}`}
            value={prompt}
            onChange={(e) => {setPrompt(e.target.value);setArchetype("");allowRef("")}}
            placeholder={
              hasRef
                ? "e.g. Recreate this diagram exactly"
                : "e.g. Heme synthesis across Mitochondria and Cytosol with red inhibition T-bars for Lead (ALA dehydratase, ferrochelatase) and heme feedback on ALA synthase…"
            }
          />
        </label>
        <div className="space-y-2 text-xs">
          <label className="block">
            <span className="mb-1 block font-medium">Organ System</span>
            <select className={input} value={system} onChange={(e) => setSystem(e.target.value as OrganSystem)}>
              {ORGAN_SYSTEMS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block font-medium">Drawing engine</span>
            <select className={input} value={choice} onChange={e=>pickEngine(e.target.value as DrawingChoice)} aria-label="Drawing engine">
              <option value="auto">Auto · {structural ? "Anatomy & structures" : hasRef ? "Copy reference" : "Diagram layout"}</option>
              <option value="structured">Faithful · flowchart or mechanism</option>
              <option value="living">Anatomy &amp; structures · interactive</option>
              <option value="reaction">Biochemistry · Reaction map</option>
              <option value="freeform">Freehand (AI writes the SVG)</option>
            </select>
          </label>
          <a className="block underline" href="/media/?tab=graphs&studio=parametric">Open graph editor</a>
          {plate&&!suggested?<p>{renal?"Two linked views of the renal corpuscle and filtration barrier":organPlate?`Built-in ${organPlate.organ.toLowerCase()} plate · ${organState?.name ?? "Normal"} · labelled parts, no AI call`:"Hand-drawn kidney plate"} · choose Anatomy &amp; structures to generate a different view.</p>:structural&&<div className="space-y-2"><p role="status">Drawing a spatial illustration with editable parts.</p><select aria-label="Reconstruction" className={input} value={style} onChange={e=>styleSet(e.target.value as typeof style)}>{["Faithful","Simplified","Explanatory"].map(x=><option key={x}>{x}</option>)}</select>
 <p>Use a reference to guide landmarks. Save approved plans to reuse their geometry in future drawings.</p>
 {!!library.length&&<select aria-label="Open saved structure" value="" className={input} onChange={e=>{const item=library.find(x=>x.id===e.target.value);if(!item)return;try{const living=parseLiving(item.living);setTitle(item.title);setSystem(item.system);setActiveRefUrl(null);showResult({...freeformResult(renderLiving(living)),living,engine:'structured'})}catch(err){setErr(String(err))}}}><option value="">Reopen a saved structure…</option>{library.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select>}</div>}
          {sequence&&<p>Read one pathway or cycle into editable steps. Use Faithful for branches and membrane diagrams.</p>}
          {!hasRef && !sequence && !structural && (
            <label className="block">
              <span className="mb-1 block font-medium">Layout archetype</span>
              <select
                className={input}
                value={archetype}
                onChange={(e) => setArchetype(e.target.value as "" | DiagramArchetype)}
                aria-label="Layout archetype"
              >
                <option value="">Auto (match topic)</option>
                {(Object.entries(ARCHETYPE_LABELS) as [DiagramArchetype, string][]).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!hasRef&&<><label>AI reference · indexed text<select className={input} value={book} onChange={e=>{chooseBook(e.target.value);pageSet("");allowRef("")}}><option value="">No excerpt</option>{books.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
          {book&&<label>PDF page (optional)<input className={input} type="number" min={1} value={bookPage} onChange={e=>pageSet(e.target.value)}/>Uses page text with your configured AI. For images and local-only study use the textbook viewer above.</label>}</>}
          {!book&&match&&<label className="block rounded-lg border border-app-border p-2">
            <input type="checkbox" disabled={!canSee} checked={!!suggested} onChange={e=>allowRef(e.target.checked?match.id:"")}/> Use matching Reservoir figure with the image reader · {match.title}
            <img src={match.dataUrl} className="mt-1 max-h-28 max-w-full" alt="Suggested source"/>
          </label>}
          {!hasRef&&<a className="block underline" href="/media/?tab=online">Find an external image for the Reservoir</a>}
          {structural&&library.length>0&&<label className="block"><input type="checkbox" checked={reuse} onChange={e=>allowReuse(e.target.checked)}/> Include geometry from saved diagrams in the AI request</label>}
          <details className="rounded-lg border border-app-border p-2">
          <summary className="cursor-pointer font-medium">Drawing options · {prefs.detail} · {prefs.accuracy}</summary>
          <div className="mt-2 grid gap-2">
          {Object.entries(controls).map(([key,values])=><label key={key} className="block">
          <span className="capitalize">{key}</span>
          <select className={input} value={String(prefs[key as keyof Settings])} onChange={e=>configure({...prefs,[key]:e.target.value})}>{values.map(v=><option key={v}>{v}</option>)}</select></label>)}
          <label><input type="checkbox" checked={prefs.clinical} onChange={e=>configure({...prefs,clinical:e.target.checked})}/> Include clinical correlations</label>
          <button type="button" className={btn.ghost} onClick={()=>configure(defaults)}>Reset drawing options</button>
          </div></details>
          <p className="text-app-muted">{prefs.accuracy==='Fast'?'Local checks only.':"AI review can send the drawing and source to your configured reader and retry once (up to two generation and two review passes). Verified requires visual review. Reference-guided also requires a source."}</p>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={`${btn.primary} flex-1`} disabled={busy || (!prompt.trim() && !hasRef)} onClick={() => void runGenerate()}>
              {busy
                ? "Working…"
                : plate && !suggested
                  ? renal
                    ? "Draw glomerulus"
                    : organPlate
                      ? `Draw built-in ${plateName}`
                      : "Draw built-in kidney"
                  : canonicalMatch && !suggested
                    ? `Open curated ${canonicalMatch.entry.spec.title.split(" ")[0]} pathway`
                    : sequence
                      ? "Build reaction map"
                      : structural
                        ? "Draw anatomy & structures"
                        : hasRef
                          ? "Copy reference"
                          : "Generate SVG Diagram"}
            </button>
            {canonicalMatch && !suggested && !busy && (
              <button
                type="button"
                className={btn.secondary}
                title="Ignore the built-in curated pathway and ask AI to draft a custom reaction graph"
                onClick={() => void runGenerate(false, true)}
              >
                Custom AI
              </button>
            )}
            {busy ? (
              <button type="button" className={btn.ghost} onClick={() => getAbortCtrl()?.abort()}>
                Stop
              </button>
            ) : (prompt.trim() || title.trim() || svg || err || savedMsg || hasRef) ? (
              <button
                type="button"
                className={btn.ghost}
                title="Clear prompt, reference, and current diagram to start fresh"
                onClick={() => {
                  setUploadedRef(null);
                  setRefMediaId("");
                  lensReqRef.current++;
                  setDraft(false);pickEngine("auto");chooseBook("");pageSet("");allowRef("");setLiving(undefined);setReaction(undefined);setPathway(undefined);setPathwayLens({});setFocusDraft("");setActiveRef(null);setActiveRefUrl(null);setActiveSourceContext(null);setGroundedOn(null);setUsedArchetype(null);editTemplate(false);
                  if (compact) {
                    setPrompt("");
                    setTitle("");
                    setErr(null);
                    setSvg(null);
                    setDataUrl(null);
                    setScene(null);
                    setSavedMsg(null);
                  } else {
                    resetSvgCreatorSession();
                  }
                }}
              >
                Start fresh
              </button>
            ) : null}
          </div>
        </div>
      </div>

      </details>
      {status && <p className="rounded-lg bg-app-accent-soft px-3 py-2 text-xs font-medium text-app-accent">{status}</p>}
      {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-app-bad">{err}</p>}
      {savedMsg && <p className="rounded-lg bg-app-good-soft px-3 py-2 text-xs font-medium text-app-good">✓ {savedMsg}</p>}

      {dataUrl && svg && (
        <div ref={preview} className="min-w-0 scroll-mt-24 space-y-3 rounded-xl border border-app-border bg-app-bg/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b className="min-w-0 break-words text-sm">{title||"Diagram preview"}</b>
            <button type="button" className={btn.secondary} disabled={busy} onClick={()=>{
              if(!savedMsg && !window.confirm("Discard this unsaved diagram and return to the library?"))return
              lensReqRef.current++;
              setUploadedRef(null);setRefMediaId("");setSvg(null);setDataUrl(null);setScene(null);setTitle("");setPrompt("");setTags("");setSavedMsg(null);setErr(null);setDraft(false);pickEngine("auto");setLiving(undefined);setPathway(undefined);setPathwayLens({});setFocusDraft("");editTemplate(false);setShowCode(false)
              if(!compact)resetSvgCreatorSession()
            }}>← Diagram library</button>
          </div>
          {pathway && !busy && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-xs">
              <span className="font-semibold text-app-text">Pathway Lens:</span>
              <input
                className={`${input} min-h-7 w-44 flex-none py-1 text-xs`}
                placeholder="Highlight enzyme, drug, block…"
                aria-label="Highlight pathway terms"
                value={focusDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setFocusDraft(raw);
                  const terms = raw
                    .split(/[,;]+/)
                    .map((t) => t.trim())
                    .filter(Boolean);
                  void applyPathwayLens({ ...pathwayLens, focusTerms: terms });
                }}
              />
              <select
                className={`${input} min-h-7 w-auto flex-none py-1 text-xs`}
                aria-label="Active-recall blind mode"
                value={pathwayLens.blind ?? "none"}
                onChange={(e) =>
                  void applyPathwayLens({
                    ...pathwayLens,
                    blind: e.target.value as NonNullable<PathwayLens["blind"]>,
                  })
                }
              >
                <option value="none">Show all labels</option>
                <option value="enzymes">Blind enzymes</option>
                <option value="metabolites">Blind metabolites</option>
                <option value="deficiencies">Blind deficiencies</option>
                <option value="all">Blind all</option>
              </select>
              {(
                [
                  ["showCofactors", "Cofactors"],
                  ["showRegulators", "Drugs / Regs"],
                  ["showDeficiencies", "Deficiencies"],
                  ["showPearls", "Pearls"],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className="inline-flex min-h-7 cursor-pointer items-center gap-1 text-[11px] text-app-muted">
                  <input
                    type="checkbox"
                    checked={pathwayLens[k] !== false}
                    onChange={(e) => void applyPathwayLens({ ...pathwayLens, [k]: e.target.checked })}
                  />
                  {lbl}
                </label>
              ))}
              {(focusDraft.trim().length > 0 || (pathwayLens.focusTerms?.length ?? 0) > 0 || (pathwayLens.blind && pathwayLens.blind !== "none")) && (
                <button
                  type="button"
                  className={`${btn.ghost} min-h-7 px-2 py-1 text-[11px]`}
                  onClick={() => {
                    setFocusDraft("");
                    void applyPathwayLens({});
                  }}
                >
                  Reset lens
                </button>
              )}
            </div>
          )}
          {(groundedOn || usedArchetype) && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {groundedOn && (
                <span className="rounded-full border border-app-good/30 bg-app-good-soft px-2.5 py-0.5 font-medium text-app-good">
                  Source supplied · {groundedOn}
                </span>
              )}
              {usedArchetype && (
                <span className="rounded-full border border-app-border bg-app-surface px-2.5 py-0.5 text-app-muted">
                  Layout: {ARCHETYPE_LABELS[usedArchetype]}
                </span>
              )}
            </div>
          )}
          {draft&&<div role="status" className="rounded-lg border border-amber-500 p-3 text-sm"><b>Draft · review required</b><p>Inspect and edit before studying. Saving to the Reservoir and creating cards are paused.</p>
          <button type="button" className={btn.secondary} disabled={busy} onClick={()=>void runCheckAgain()}>Check edited drawing</button>
          <a className="ml-2 underline" href={dataUrl} download="unreviewed-draft.svg">Download draft</a></div>}
          {!!warnings.length&&<details className="rounded-lg border border-app-amber/50 p-3 text-sm"><summary>Check before studying · {warnings.length}</summary><ul className="list-disc pl-5">{warnings.map((w,i)=><li key={i}>{w}</li>)}</ul></details>}
          {living&&<details className="rounded-xl border border-app-border p-3 text-sm">
          <summary className="cursor-pointer py-2 font-semibold">Repair one structure</summary>
          <p>Only the selected part can change. Connected structures follow their anchors.</p>
          <select aria-label="Structure to repair" value={repairPart} onChange={e=>selectPart(e.target.value)} className={input}><option value="">Choose a part</option>{living.parts.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <textarea className={input} placeholder="What needs correcting?" value={fixText} onChange={e=>setFixText(e.target.value)}/>
          <button type="button" disabled={busy||!repairPart||!fixText.trim()} className={btn.primary} onClick={()=>void runGenerate(true)}>Repair selected part</button>
          {prior&&<button type="button" disabled={busy} className={btn.ghost} onClick={()=>{showResult(prior);setIssues(prior.issues);previous(undefined)}}>Undo repair</button>}</details>}
          {living?<LivingEditor draft={draft} topic={prompt} key={living.title+String(draft)} scene={living} system={system} reference={activeRefUrl} change={next=>{const xml=renderLiving(next);setLiving(next);setCheckNote("Edited locally. Check the revised drawing against the source.");if(!draft)setWarnings([]);setSvg(xml);setDataUrl('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml));setSavedMsg(null)}}/>:<div className={activeRefUrl && !compact ? "grid gap-2 lg:grid-cols-2" : ""}>
            {activeRefUrl && !compact && (
              <figure className="min-w-0 space-y-1">
                <figcaption className="text-[11px] font-medium text-app-muted">Reference</figcaption>
                <div className="overflow-auto rounded-lg border border-app-border bg-white p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={activeRefUrl} alt="Reference diagram" className="mx-auto max-h-[540px] w-full object-contain" />
                </div>
              </figure>
            )}
            <figure className="min-w-0 space-y-1">
              {activeRefUrl && !compact && <figcaption className="text-[11px] font-medium text-app-muted">Redraw</figcaption>}
              <div className="relative overflow-auto rounded-lg border border-app-border bg-white p-2 shadow-sm">
                <ZoomImage src={dataUrl} title={title||"Diagram"}/>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={dataUrl} alt={title || "Generated medical SVG"} className="mx-auto h-auto w-full object-contain" />
              </div>
            </figure>
          </div>

          }
          {reaction&&!busy&&!showCode&&<ReactionEditor spec={reaction} change={r=>showResult({...freeformResult(renderGraphSvg(r)),reaction:r})}/>}
          {!draft && !busy && !showCode && <LabelPractice key={svg} svg={svg} title={title||"Diagram"} system={system} save={async masked=>{
            const saved=await saveCustomSvgToReservoir({svg:masked,title:(title||"Diagram")+" · Masked",description:"Label identification exercise",system,tags:tags.split(",").map(t=>t.trim()).filter(Boolean),usage:"exhibit"})
            onSaved?.(saved)
          }}/>}
          {checkNote && (
            <div className="rounded-lg border border-app-border bg-app-surface px-3 py-2 text-xs">
              <p className="font-medium">{checkNote}</p>
              {issues.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-app-muted">
                  {issues.slice(0, 12).map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                  {issues.length > 12 && <li>…and {issues.length - 12} more</li>}
                </ul>
              )}
            </div>
          )}
          {missingWords.length > 0 && (
            <p className="rounded-lg bg-app-amber-soft px-3 py-2 text-xs text-app-amber">
              Printed in the PDF figure but not in the drawing: <b>{missingWords.join(", ")}</b>. Check the reference — use “Fix with AI” or edit the labels below if any are missing.
            </p>
          )}
          {auditIssues.length > 0 && (
            <div className="rounded-lg border border-app-border bg-app-bg/70 px-3 py-2 text-[11px] text-app-muted">
              <span className="font-medium text-app-text">Layout check ({auditIssues.length}):</span>{" "}
              {auditIssues
                .slice(0, 4)
                .map((x) => x.message)
                .join(" · ")}
              {auditIssues.length > 4 ? ` · +${auditIssues.length - 4} more` : ""}
            </div>
          )}


          {canRefine && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${input} min-w-0 flex-1 basis-60 py-1.5 text-xs`}
                value={fixText}
                onChange={(e) => setFixText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && fixText.trim() && !busy) {
                    e.preventDefault();
                    void runFix();
                  }
                }}
                placeholder="Tell the AI what's wrong, e.g. “Lead should inhibit ferrochelatase too” or “move Heme under Protoporphyrin”"
                aria-label="Describe a correction"
              />
              <button type="button" className={`${btn.secondary} py-1.5 text-xs`} disabled={busy || !fixText.trim()} onClick={() => void runFix()}>
                Fix with AI
              </button>
              {canSee && (
                <button type="button" className={`${btn.ghost} text-xs`} disabled={busy} onClick={() => void runCheckAgain()}>
                  {activeRef ? "Compare with reference again" : "Check again"}
                </button>
              )}
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="mb-1 block font-medium">Reservoir title</span>
              <input className={input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Diagram title" />
            </label>
            <label className="block text-xs">
              <span className="mb-1 block font-medium">Auto-matching tags (comma-separated)</span>
              <input className={input} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="heme, porphyria, lead, ala synthase" />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onAttach ? (
              <button type="button" className={btn.primary} disabled={draft||busy} onClick={() => void handleSave(true)}>
                {attachLabel}
              </button>
            ) : (
              <button type="button" className={btn.primary} disabled={draft||busy} onClick={() => void handleSave(false)}>
                Save to Media Reservoir
              </button>
            )}
            {onAttach && (
              <button type="button" className={btn.secondary} disabled={draft||busy} onClick={() => void handleSave(false)}>
                Save to Reservoir only
              </button>
            )}
            <button type="button" className={btn.secondary} disabled={busy} onClick={() => void runGenerate()}>
              {plate&&!suggested?`Restore ${plateName}`:"↻ Regenerate with AI"}
            </button>
            <button type="button" className={btn.ghost} onClick={() => setShowCode((v) => !v)}>
              {showCode ? "Hide SVG code" : "Edit SVG code"}
            </button>
          </div>

          {scene && !busy && <SceneTools scene={scene} title={title||prompt} system={system} edit={editScene}/>}
          {scene && (
            <details className="rounded-lg border border-app-border bg-app-surface px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium">
                Edit labels &amp; arrows ({scene.nodes.length} labels, {scene.edges.length} arrows)
              </summary>
              <div className="mt-2 grid gap-1.5">
                {scene.nodes.map((n) => (
                  <div key={n.id} className="flex items-start gap-1.5">
                    <DraftField
                      multiline
                      className={`${input} min-h-0 flex-1 resize-y py-1 text-xs`}
                      value={n.text}
                      onCommit={(v) => editScene([{ op: "update", id: n.id, data: { text: v } }])}
                      label={`Label ${n.id}`}
                    />
                    <DraftField
                      className={`${input} w-20 flex-none py-1 text-[11px]`}
                      value={n.badge ?? ""}
                      onCommit={(v) => editScene([{ op: "update", id: n.id, data: { badge: v.trim() || undefined } }])}
                      placeholder="badge"
                      label={`Badge ${n.id}`}
                    />
                    <button type="button" className={`${btn.ghost} px-1.5 py-1 text-[11px]`} title="Delete this box and its arrows" onClick={() => editScene([{ op: "remove", id: n.id }])}>
                      ✕
                    </button>
                  </div>
                ))}
                {scene.edges.length > 0 && <div className="mt-2 font-medium text-app-muted">Arrows</div>}
                {scene.edges.map((e) => (
                  <div key={e.id} className="flex flex-wrap items-center gap-1.5">
                    <span className="min-w-0 flex-1 basis-40 truncate text-[11px] text-app-muted" title={`${nodeName(e.from)} → ${nodeName(e.to)}`}>
                      {nodeName(e.from)} → {nodeName(e.to)}
                    </span>
                    <select
                      className={`${input} w-32 flex-none py-1 text-[11px]`}
                      value={e.type}
                      onChange={(ev) => editScene([{ op: "update", id: e.id, data: { type: ev.target.value } }])}
                      aria-label={`Arrow type ${e.id}`}
                    >
                      {EDGE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {EDGE_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>
                    <DraftField
                      className={`${input} w-36 flex-none py-1 text-[11px]`}
                      value={e.label ?? ""}
                      onCommit={(v) => editScene([{ op: "update", id: e.id, data: { label: v } }])}
                      placeholder="label"
                      label={`Arrow label ${e.id}`}
                    />
                    <select
                      className={`${input} w-14 flex-none py-1 text-[11px]`}
                      value={e.sign ?? ""}
                      onChange={(ev) => editScene([{ op: "update", id: e.id, data: { sign: ev.target.value || undefined } }])}
                      aria-label={`Arrow sign ${e.id}`}
                      title="Allosteric / regulatory sign (⊕ / ⊖)"
                    >
                      <option value="">±</option>
                      <option value="+">⊕</option>
                      <option value="-">⊖</option>
                    </select>
                    <button
                      type="button"
                      className={`${btn.ghost} px-1.5 py-1 text-[11px] ${e.dashed ? "border-app-accent text-app-accent" : ""}`}
                      title="Toggle dashed stroke (e.g. feedback inhibition)"
                      onClick={() => editScene([{ op: "update", id: e.id, data: { dashed: !e.dashed } }])}
                    >
                      ┄
                    </button>
                    <button
                      type="button"
                      className={`${btn.ghost} px-1.5 py-1 text-[11px]`}
                      title="Reverse direction"
                      onClick={() => editScene([{ op: "update", id: e.id, data: { from: e.to, to: e.from, via: e.via ? [...e.via].reverse() : undefined } }])}
                    >
                      ⇄
                    </button>
                    <button type="button" className={`${btn.ghost} px-1.5 py-1 text-[11px]`} title="Delete arrow" onClick={() => editScene([{ op: "remove", id: e.id }])}>
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </details>
          )}

          {!scene && !reaction && canRefine && textRuns.length > 0 && (
            <details className="rounded-lg border border-app-border bg-app-surface px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium">Edit labels ({textRuns.length})</summary>
              <div className="mt-2 grid gap-1.5">
                {textRuns.map((r, i) => (
                  <DraftField
                    key={`${i}-${r.start}`}
                    className={`${input} py-1 text-xs`}
                    value={r.text}
                    onCommit={(v) => editSvgText(i, v)}
                    label={`Label ${i + 1}`}
                  />
                ))}
                <p className="text-[11px] text-app-muted">To change arrows or layout, describe it in “Fix with AI” above.</p>
              </div>
            </details>
          )}

          {showCode && (
            <div className="space-y-2">
              <textarea
                className={`${input} h-48 font-mono text-[11px]`}
                value={svg}
                onChange={(e) => {
                  const val = e.target.value;
                  setLiving(undefined);setReaction(undefined);setSavedMsg(null);setSvg(val);
                  // hand-edited markup no longer matches the structured parts: from here on it is edited as SVG source
                  setScene(null);
                  setResultEngine("freeform");
                  try {
                    const safe = repairFreeformSvg(sanitizeMedicalSvg(val)).svg;
                    setDataUrl(svgToDataUrl(safe));
                    setErr(null);
                  } catch {
                    /* wait until user completes tag */
                  }
                }}
              />
              <p className="text-[11px] text-app-muted">Hand-edited SVG is checked and fixed as SVG source (labels, Fix with AI, Compare again still work).</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
