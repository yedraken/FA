import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  MSRA_DEMO_BLOCK,
  MSRA_DEMO_QUESTIONS,
  MSRA_EMQ_INSTRUCTION,
  MSRA_PAPER_ITEMS,
  MSRA_PAPER_MINUTES,
  estimateMsraScore,
} from "../src/lib/data/msraBlueprint";
import { DEMO_BLOCKS } from "../src/lib/data/demoBlocks";
import {
  alphabetizeMsraOptions,
  auditMsraQuestion,
  convertRawMsraItems,
} from "../src/lib/ai/msraService";
import { parseWellcomeResponse, rankOnlineHits } from "../src/lib/media/onlineSearch";
import type { Question } from "../src/lib/types";

describe("MSRA CPS Blueprint & Scoring", () => {
  it("matches official NHS England 86 items in 75 minutes spec", () => {
    assert.equal(MSRA_PAPER_ITEMS, 86);
    assert.equal(MSRA_PAPER_MINUTES, 75);
    assert.ok(DEMO_BLOCKS["demo_msra_cps"], "demo_msra_cps registered in DEMO_BLOCKS");
    assert.equal(MSRA_DEMO_BLOCK.exam, "msra_cps");
    assert.equal(MSRA_DEMO_QUESTIONS.length, 5);
  });

  it("estimates Band 1–4 scaled scores accurately around mean 250 (SD 40) with Band 1 <= 185", () => {
    const fail = estimateMsraScore(40);
    assert.equal(fail.band, 1);
    assert.ok(fail.scaledScore <= 185, `expected <= 185, got ${fail.scaledScore}`);

    const band2 = estimateMsraScore(58);
    assert.equal(band2.band, 2);
    assert.ok(band2.scaledScore > 185 && band2.scaledScore <= 225);

    const band3 = estimateMsraScore(68);
    assert.equal(band3.band, 3);
    assert.equal(band3.scaledScore, 250);

    const band4 = estimateMsraScore(82);
    assert.equal(band4.band, 4);
    assert.ok(band4.scaledScore > 270);
  });

  it("ships clean built-in MSRA demo questions passing strict Critic Audit", () => {
    for (const q of MSRA_DEMO_QUESTIONS) {
      const flags = auditMsraQuestion(q);
      assert.deepEqual(flags, [], `Unexpected audit flags on ${q.id}: ${flags.join("; ")}`);
    }
    const emqs = MSRA_DEMO_QUESTIONS.filter((q) => q.format === "msra_emq");
    assert.equal(emqs.length, 3);
    assert.ok(emqs.every((q) => q.setId && q.setId === emqs[0].setId && q.setSize === 3));
  });
});

describe("MSRA CPS Deterministic Alphabetiser & Critic Guard", () => {
  it("alphabetises scrambled options A–J and resolves correctChoiceId from correctText even when LLM letter is wrong", () => {
    const raw = [
      { id: "A", text: "Topical hydrocortisone 1% cream" },
      { id: "B", text: "Oral amoxicillin" },
      { id: "C", text: "Topical acetic acid 2% ear spray" },
      { id: "D", text: "Oral flucloxacillin" },
      { id: "E", text: "Chloramphenicol eye drops" },
    ];
    // LLM mistakenly passes fallbackId "A" even though correctText is "Topical acetic acid 2% ear spray"
    const res = alphabetizeMsraOptions(raw, "Topical acetic acid 2% ear spray", "A");
    assert.deepEqual(
      res.choices.map((c) => `${c.id}:${c.text}`),
      [
        "A:Chloramphenicol eye drops",
        "B:Oral amoxicillin",
        "C:Oral flucloxacillin",
        "D:Topical acetic acid 2% ear spray",
        "E:Topical hydrocortisone 1% cream",
      ],
    );
    assert.equal(res.correctChoiceId, "D");
    assert.equal(res.oldToNew.get("C"), "D");
    assert.equal(res.oldToNew.get("E"), "A");
  });

  it("flags US-isms, stem bloat, non-alphabetical order, and simultaneous routine baseline tests", () => {
    const bloatedUsQ: Question = {
      id: "q_bad",
      blockId: "b1",
      exam: "msra_cps",
      style: "uworld",
      format: "msra_sba",
      granularity: "management",
      system: "Cardiovascular",
      yieldTag: "Pathophys",
      sourceFact: { title: "Chest pain", fact: "Troponin first" },
      qualityFlags: [],
      stem:
        "A 62-year-old man presents to the emergency room with chest pain after taking acetaminophen and having a CBC showing glucose 180 mg/dL. " +
        Array(80).fill("word").join(" "),
      leadIn: "What is the most appropriate investigation?",
      choices: [
        { id: "A", text: "Troponin" },
        { id: "B", text: "12-lead ECG" },
        { id: "C", text: "Chest X-ray" },
        { id: "D", text: "CT pulmonary angiography" },
        { id: "E", text: "Transthoracic echocardiogram" },
      ],
      correctChoiceId: "B",
      explanation: {
        walkthrough: "Test",
        comparisonTable: "",
        choiceBreakdown: [],
        educationalObjective: "Test",
        faFactTag: "Test",
      },
      tags: [],
      createdAt: 0,
      msra: {
        format: "SBA",
        topicArea: "Cardiovascular",
        domain: "Investigation",
        header: "Chest pain",
      },
    };
    const flags = auditMsraQuestion(bloatedUsQ);
    assert.ok(flags.some((f) => /Stem bloat/i.test(f)), "should flag stem bloat");
    assert.ok(flags.some((f) => /US-ism/i.test(f)), "should flag US-ism");
    assert.ok(flags.some((f) => /not strictly alphabetised/i.test(f)), "should flag non-alphabetical options");
    assert.ok(flags.some((f) => /baseline tests/i.test(f)), "should flag multiple routine baseline tests");
  });

  it("converts raw SBA (with labTable) and linked 3-case EMQ set cleanly", () => {
    const qs = convertRawMsraItems(
      [
        {
          format: "SBA",
          topicArea: "Endocrinology / Metabolic",
          domain: "Diagnosis",
          header: "Tired all the time",
          stem: "A 46-year-old woman reports fatigue and weight gain.",
          labTable: [
            { test: "TSH", value: "18.4 mU/L", normalRange: "(0.4–4.0)" },
            { test: "Free T4", value: "7.1 pmol/L", normalRange: "(9.0–25.0)" },
          ],
          leadIn: "What is the most likely diagnosis?",
          options: [
            { id: "A", text: "Primary hypothyroidism" },
            { id: "B", text: "Addison disease" },
            { id: "C", text: "Iron-deficiency anaemia" },
            { id: "D", text: "Coeliac disease" },
            { id: "E", text: "Secondary hypothyroidism" },
          ],
          correctText: "Primary hypothyroidism",
          ukGuidelineRef: "NICE NG145: Thyroid disease",
          rationale: {
            keyPivot: "Raised TSH + low free T4 confirms primary thyroid failure.",
            whyCorrect: "Primary hypothyroidism causes elevated TSH with low free T4.",
            distractorBreakdown: [
              { id: "E", text: "Secondary hypothyroidism", whyWrong: "TSH would be low or inappropriately normal." },
            ],
            clinicalTakeaway: "High TSH + low free T4 = primary hypothyroidism.",
          },
        },
        {
          format: "EMQ",
          topicArea: "Pharmacology and therapeutics",
          domain: "Prescribing",
          themeTitle: "Antibiotic adverse effects",
          leadIn: "For each patient, select the single most likely causative drug.",
          options: [
            { id: "A", text: "Nitrofurantoin" },
            { id: "B", text: "Amoxicillin" },
            { id: "C", text: "Ciprofloxacin" },
            { id: "D", text: "Co-amoxiclav" },
            { id: "E", text: "Doxycycline" },
            { id: "F", text: "Gentamicin" },
            { id: "G", text: "Trimethoprim" },
          ],
          ukGuidelineRef: "BNF: Antibacterials",
          cases: [
            {
              caseNumber: "1",
              stem: "A 68-year-old man develops acute Achilles tendon pain 5 days into treatment for prostatitis.",
              correctText: "Ciprofloxacin",
              keyPivot: "Fluoroquinolone tendinopathy.",
              explanation: "Ciprofloxacin causes tendonitis and rupture, especially in older adults.",
            },
            {
              caseNumber: "2",
              stem: "A 72-year-old woman develops painless cholestatic jaundice 3 weeks after cellulitis therapy.",
              correctText: "Co-amoxiclav",
              keyPivot: "Delayed cholestatic hepatotoxicity.",
              explanation: "Co-amoxiclav causes cholestatic jaundice up to 6 weeks post-course.",
            },
          ],
        },
      ],
      "blk_test",
      "band3",
    );

    assert.equal(qs.length, 3);
    const sba = qs[0];
    assert.equal(sba.format, "msra_sba");
    assert.ok(sba.stem.includes("| TSH | 18.4 mU/L | (0.4–4.0) |"), "labTable appended as markdown");
    assert.equal(sba.choices[3].text, "Primary hypothyroidism");
    assert.equal(sba.correctChoiceId, "D");
    assert.equal(sba.msra?.ukGuidelineRef, "NICE NG145: Thyroid disease");

    const emq1 = qs[1];
    const emq2 = qs[2];
    assert.equal(emq1.format, "msra_emq");
    assert.equal(emq1.setId, emq2.setId);
    assert.equal(emq1.setIndex, 0);
    assert.equal(emq2.setIndex, 1);
    assert.equal(emq1.setSize, 2);
    assert.equal(emq1.msra?.instruction, MSRA_EMQ_INSTRUCTION);
    assert.equal(emq1.choices.find((c) => c.id === emq1.correctChoiceId)?.text, "Ciprofloxacin");
    assert.equal(emq2.choices.find((c) => c.id === emq2.correctChoiceId)?.text, "Co-amoxiclav");
  });
});

describe("Wellcome Collection Open Medical Images Search", () => {
  it("parses IIIF image results, filters historical caricatures, and ranks medical hits cleanly", () => {
    const payload = {
      results: [
        {
          id: "wc_img_1",
          aspectRatio: 1.5,
          source: { id: "work123", title: "Glomerulus histology micrograph, human kidney" },
          locations: [
            {
              url: "https://iiif.wellcomecollection.org/image/B0001234/info.json",
              credit: "Wellcome Collection · Anne Weston",
              license: { id: "cc-by", label: "Attribution 4.0 International (CC BY 4.0)" },
            },
          ],
        },
        {
          id: "wc_img_1",
          source: { id: "work123", title: "Duplicate id should be skipped" },
          locations: [{ url: "https://iiif.wellcomecollection.org/image/B0001234/info.json" }],
        },
        {
          id: "wc_caricature",
          source: { id: "work999", title: "Satirical caricature of a 18th century physician" },
          locations: [{ url: "https://iiif.wellcomecollection.org/image/V0009999/info.json" }],
        },
      ],
    };

    const hits = parseWellcomeResponse(payload, "histology");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].source, "wellcome");
    assert.equal(hits[0].id, "wc_wc_img_1");
    assert.equal(hits[0].thumbUrl, "https://iiif.wellcomecollection.org/image/B0001234/full/640,/0/default.jpg");
    assert.equal(hits[0].fullUrl, "https://iiif.wellcomecollection.org/image/B0001234/full/1200,/0/default.jpg");
    assert.equal(hits[0].pageUrl, "https://wellcomecollection.org/works/work123");
    assert.equal(hits[0].suggestedKind, "histology");

    const ranked = rankOnlineHits(hits, "glomerulus kidney", new Set(), "exhibit");
    assert.equal(ranked.length, 1);
    assert.equal(ranked[0].id, "wc_wc_img_1");
  });
});
