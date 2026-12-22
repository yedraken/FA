# Medical Question Bank (MQB)

Version 1.0. A local-first USMLE **Step 1 and Step 2 CK** and UK **MSRA** question creator, exam simulator and Socratic tutor. The **Step 1 | Step 2 CK** switch in the header changes how notes are read, which blueprint is used, how items are written and checked, and what the dashboard, library and stats show. Feed it First Aid (pasted text, pages from the whole PDF, or screenshots). It mines **big concepts** and **niche pearls**, writes NBME-style items (from Free 120-concise to UWorld 3rd-order), and runs them in a Prometric/UWorld-style exam. A **Socratic tutor** walks you through each question. Missed questions, saved insights and your own notes become FSRS flashcards, which you can also export to Anki.

It runs as a **Windows app**, an **Android app**, or in a **browser**. Everything (API keys, PDFs, questions, notes, review history) stays on your device. AI requests go straight from the app to the provider you choose; there is no server.

## Get the apps

The GitHub Action **Build apps** (`.github/workflows/build-apps.yml`) builds both installers:

1. Every push to `main` builds both apps automatically (or run **Actions → Build apps → Run workflow**).
2. When it finishes (about 10–15 minutes), download them from **Releases → Latest build (main)** — `https://github.com/<you>/<repo>/releases/tag/latest` — or from the run's artifacts.
   - **Windows:** run `MQB-Medical-Question-Bank-Setup-x.y.z.exe`. It isn't code-signed, so SmartScreen may show "Windows protected your PC". Click **More info → Run anyway**.
   - **Android:** copy `USMLE-QBank-Studio.apk` to your phone and open it. Allow "Install unknown apps" for your file manager or browser when asked.
3. To publish a GitHub Release with both files attached, push a tag: `git tag v1.0.0 && git push --tags`.

**Keep the same Android signing key so updates keep your data.** Without the secrets below, each build is signed with a throwaway debug key (the build log shows an "Android signing" warning). Android then refuses to install a new build over the old one, and uninstalling first deletes the app's data. Make a backup first: Library → *Back up everything*. Then, once, on your computer (needs a JDK for `keytool`; add `--set-secrets` to store the four secrets with the GitHub CLI):

```bash
node scripts/create-android-keystore.mjs --set-secrets
```

The key is saved in `~/.mqb-android-signing/`, outside the repo; back that folder up. Without `gh`, add the four secrets by hand under **Settings → Secrets and variables → Actions**: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`mqb`) and `ANDROID_KEY_PASSWORD` (the script prints where each value is). Switching from the debug key to the permanent one needs one last uninstall; after that, updates install in place.

**Web version (optional):** enable **Settings → Pages → Source: GitHub Actions**, then run the **Deploy web version** workflow. The app is then served at `https://<you>.github.io/<repo>/` and works on any device, including iPhone.

## Run it locally

Requires Node.js 20.9+.

```bash
npm install          # also copies the pdf.js worker into /public
npm run dev          # http://localhost:3000 (browser)
npm run electron     # build + open the Windows/desktop app
npm run dist:win     # build the Windows installer into /release (run on Windows)
npm run android:init # first time: create the Android project (needs Android Studio + JDK 21)
npm run android:sync # later: copy the latest build into it, then `npm run android:open`
npm test             # unit tests
```

## Step 1 vs Step 2 CK mode

| | Step 1 | Step 2 CK |
|---|---|---|
| Question | What is broken (mechanism, enzyme, receptor, embryology)? | What is the single best thing to do for this patient now? |
| Notes become | Big concepts + niche First Aid pearls | **Decision points**: management branches & stability pivots, close-mimic differentials, contraindication overrides, risk factors & screening thresholds |
| Sources | First Aid (text, PDF pages, screenshots) | **Source tray**: several notes at once, each labelled (Inner Circle, White Coat Companion, AMBOSS flowcharts, Mehlman, UWorld incorrects, Divine, guidelines) + PDFs + screenshots |
| No notes? | **Topic only**: the model lists the facts | **Topic / blueprint only**: decision points drafted from guidelines, or skip facts entirely for a pure blueprint block |
| Blueprint | Style blend + niche/big slider | **Physician task mix** (official USMLE ranges, heavy NBSIM, diagnosis & mimics, screening + risk factors, QI/ethics drill), **shelf discipline** filter (Medicine, Surgery, Peds, OB/GYN, Psych), **auto-inject Ethics, Patient Safety/QI & screening** |
| Formats | Vignette, EHR tabs, arrow tables, experimental | Vignette, multi-tab EHR (triage, vital-sign trend, labs, home meds), **split-screen drug-ad / abstract sets** (2 linked questions) |
| Item rules | Buzzword ban, 3rd-order mechanisms | NBSIM traps (gold standard before initial test, CT in an unstable patient, contraindicated first-line, wrong timing), guideline thresholds, NBME ethics positions, Just Culture QI |
| After answering | Test me again / similar | Plus **Flip the clinical pivot**: a sister vignette where one variable changes (unstable, pregnant, failed first line, CKD, child, elderly, allergy, no capacity, or your own) |

Both exams have a ready-to-play demo block on the dashboard. The Step 2 CK demo includes an NBSIM item, an EHR chart, a QI item and a 2-question drug-ad set.

## AI providers

Open **Settings** (top right), pick a provider, paste a key and hit **Test connection**. The model field accepts any model id your key can use, and an optional cheaper **tutor model** can handle the chat, insights and flashcards.

| Provider | Key from | Notes |
|---|---|---|
| Google Gemini | aistudio.google.com | Vision ✓ |
| OpenAI | platform.openai.com | Vision ✓ |
| Anthropic Claude | console.anthropic.com | Vision ✓ |
| DeepSeek | platform.deepseek.com | Text only |
| OpenRouter | openrouter.ai | One key, hundreds of models (use exact ids from openrouter.ai/models) |
| Groq | console.groq.com | Fast, text only |
| Mistral | console.mistral.ai | Pixtral models read images |
| xAI Grok | console.x.ai | |
| Ollama (local) | none | Runs on your own machine; set the URL to `http://<pc-ip>:11434/v1` to reach it from your phone |
| Custom | — | Any OpenAI-compatible endpoint (LM Studio, Together, Fireworks…) |

In a plain **browser**, Gemini, OpenAI, Claude and OpenRouter work directly. Some other providers block browser requests (CORS). The **Windows and Android apps** route requests natively, so every provider works there.

## Socratic tutor, notes & flashcards

- **Tutor** (🎓 in the exam bar):
  - **Before you answer** (Tutor mode), it asks one question at a time: which clues matter, what mechanism is in play, what the lead-in really asks. Hints escalate if you're stuck, and it never reveals or confirms the answer.
  - **After you answer**, it runs a debrief. It asks why you chose what you chose, helps you find the discriminator yourself, answers any follow-up, and ends with a check question.
  - In a **timed block**, the tutor stays locked until you end the block, like the real exam.
- **Save insight** on any tutor reply saves it as a starred note. **★ Save insights** turns the whole conversation into 1–4 crisp takeaways.
- **My notes & insights** sits under every explanation. You can write your own notes and star them.
- The **Notes** page lets you search, filter (starred / mine / tutor / insights), edit and delete notes, and jump back to the question.
- **Make flashcards** on any note: the AI drafts 1–3 atomic cards, or you write your own. They go into the same **FSRS deck** as your missed questions, and the Anki export includes them.
- **Generate similar questions** (under any explanation) creates 1–10 new items on the same First Aid fact from different angles. If you missed the question, at least one item hinges on the distractor you picked.

## Ward mode: patients who sound ill, and collateral history

- **Offline voices.** Set **Replies** to *Voice + text* in a ward case. A small speech model that ships with the app reads each answer on the device (Windows, Android and browser), so nothing is sent away and it works without a connection. Each patient, relative and colleague gets their own voice, matched to age and sex. You can fix one voice, or go back to the device's own voices, under **Voice**. If the model can't run, the device's voice takes over.
- **They sound the way they are.** Breathless patients run out of air mid-sentence, and pain, tears, slurring and exhaustion change the voice. It follows the live observations, so a patient who deteriorates sounds worse and one who is treated settles.
- **Muddled patients differ by cause.** Encephalitis gives mostly gibberish. Long-standing dementia gives polite, reasonable answers about now and poor ones about recent events. Delirium, delirium on dementia, both kinds of aphasia, intoxication, post-ictal, psychosis and reduced consciousness each behave in their own way.
- **Collateral history.** Switch **Ask** from *Patient* to the relative, carer or witness, by phone or at the bedside. They know only what they could have seen. Questions that got no usable answer don't count as history taken, and the debrief looks at whether you asked someone else.

The speech model (about 96 MB) is not in the repository. `npm run build` and `npm run dev` fetch it once and check it; see `scripts/fetch-ward-voice.mjs` and `public/voice/CREDITS.txt`.

## Import NBME, Free 120, UWorld & other questions

The **Import** page (`/import`) turns questions you already have into exams you can take in the simulator, alongside AI-generated ones.

- **Sources:** NBME self-assessments, USMLE Free 120, NBME CMS/shelf forms, UWorld, AMBOSS, or any similar-style bank.
- **Text PDFs and pasted text** are parsed **on your device** (free, offline). The parser splits numbered questions or "Item X of Y" / "Question Id" markers, reads options A–J (including wrapped lines and one-line "A) … B) …" lists), and strips page furniture such as headers, page numbers and toolbars. It also picks up answers written inline ("Correct answer: C"), explanations and educational objectives (UWorld exports), and an **Answer Key** page at the end of the PDF.
- **Scanned PDFs and screenshots** are read by your AI model in Vision mode (3 pages or 4 screenshots per call). It transcribes the questions word for word and ignores highlights, strike-throughs and app toolbars. It merges questions that run across two images and captures the answer and explanation when a review screen shows them. It also **finds figures** (ECGs, imaging, histology) and crops them out automatically.
- **Answer key box:** paste keys in any common format (`1:C 2:A`, `1. C`, `1-C`, a two-column table).
- **Review before saving:** every question shows warnings (no key, missing options, cut off at a page edge, figure not cropped). You can edit the stem, lead-in and options, pick the key, **merge** split questions, delete junk, and **draw or adjust figure crops** on the original page.
- **Save as an exam:**
  - **NBME Self-Assessment:** 4 × 50, 75 min each.
  - **Free 120:** 3 × 40, 60 min each.
  - **Shelf form:** 2 × 55, 82 min each.
  - **Prometric block:** 40 Q, 60 min.
  - **Custom.**
- **Optional AI extras:** tag each question with organ system and topic (Step 2 CK also gets physician task and discipline) for the score report, and write UWorld-style explanations up front. Otherwise you can write them later from review.

**Self-assessment mode** works like the real thing:
- Blocks are timed separately, and you can only move within the current block.
- **End Block** locks it and opens a **break screen**. The next block's clock starts when you continue.
- No answers, explanations or tutor until the whole exam is over.

**Score report** (`/report?id=…`):
- Percent correct overall and **per block**, by **organ system**, by **physician task / discipline** (Step 2 CK) or yield tag (Step 1), and imported vs AI-generated.
- A list of missed and omitted questions with review links.
- The **readiness gauge** compares percent correct with a target you set. It is **not** a score conversion: NBME doesn't publish one, and the official NBME report is the estimate to trust.

**Remediation:** one click writes a **sister question** for each missed, omitted or flagged item. Each one tests the same concept with a new patient and aims a distractor at the trap you fell for, and they all go into a tutor-mode block.

**Imported questions keep their source.**
- Explanations: review shows the original explanation verbatim. **Write UWorld-style explanation (AI)** adds the full breakdown (walkthrough, comparison table, every option) written against the imported key. The key is never changed; if the AI thinks the key is wrong, it adds a visible note instead.
- Practice tools: **Test similar**, **Flip the clinical pivot**, the Socratic tutor and notes/flashcards all work on imported questions.
- Mixed blocks: in the Library, filter by origin (AI / imported / each source) and **build mixed blocks or full practice exams** with an imported-vs-AI slider.

> Only import material you have access to. Imported questions and figures are stored **only on your device**. Pages are sent only to your own AI provider, and only in Vision mode or for tagging/explanations. **Backups include imported content**, so keep backup files private.

## Pages

| Page | What it does |
|---|---|
| **Dashboard** `/` | Setup checklist, headline stats, resume blocks, demo block |
| **Create** `/create` | Paste text · pick PDF pages (with thumbnails, printed-page numbering, Vision mode) · paste/drop screenshots → **Extract testable facts** → star/edit/add facts → style blend, granularity, formats, tutor/timed, critic review → **Generate** (per-item progress and retry) |
| **First Aid PDF** `/pdf` | Drop, paste (Ctrl+V a copied file) or pick the **whole PDF** once. Every page's text is indexed locally. Search all pages (`"quoted phrases"` supported), with hits highlighted on the page. Jump by PDF or printed FA page, select pages, then **Generate from N pages →** |
| **Import** `/import` | Import NBME / Free 120 / shelf / UWorld / AMBOSS questions from PDFs, screenshots or text → review & fix → save as a block or multi-block self-assessment (see above) |
| **Score report** `/report?id=…` | Per-block / system / task / discipline breakdown, readiness gauge against your target, missed list, one-click remediation |
| **Exam** `/exam?id=…` | Item X of N, Mark, timer (tutor count-up / timed 90 s per item countdown, or per-block timers with break screens in self-assessment mode), zoomable figures, Lab Values side drawer (searchable, conventional + SI), draggable calculator, three themes, text size, yellow highlighter (select to highlight, click to remove), strikethrough (click or right-click option text), EHR chart tabs, arrow tables, keyboard shortcuts (A–J, ←/→ or P/N, Enter submits in tutor) |
| **Library** `/library` | Blocks (start / resume / review / retake / delete); question browser filtered by Missed, Flagged, Incorrect + Flagged, Last correct, Unseen, niche vs big, organ system, and text search; filter by origin (AI / imported / source); build a block or a full multi-block practice exam from the filter (presets, shuffle, imported-vs-AI mix); export Anki/Markdown; full JSON backup & restore |
| **Notes** `/notes` | Notes, starred tutor replies, extracted insights and flashcards; search, edit, star, make flashcards |
| **Review** `/review` | One place for all reviewing, with three tabs. **Due cards** is the FSRS deck: missed questions plus your flashcards, with Again/Hard/Good/Easy (keys 1–4, Space to reveal), interval previews, daily limits and Anki export. **Timed session** `/quick` mixes due cards, misses and clinical decisions into 1, 3, 5 or 10 minutes. **Quick Recall** `/recall` shows one card at a time, full screen |
| **Stats** `/stats` | Accuracy and time by organ system, discipline, niche vs core, style and format; **weakest First Aid topics** (Bayesian-adjusted so 0/1 doesn't outrank 3/10); 30-day trend; 14-day review forecast; **Generate a block on my weak topics** |

## The generation pipeline

All stages run in the app (`src/lib/ai/pipeline.ts`), calling your provider directly.

1. **Extract**: text in ~14k-character chunks, Vision-mode PDF pages 3 at a time (page image + its text), and screenshots 4 at a time. The result is `big_concepts[]` and `niche_pearls[]`, with yield tag and organ system.
2. **Blueprint**: slots are allocated deterministically from the sliders (starred facts first, EHR charts kept to Free 120-style slots). The model then plans each slot: hidden diagnosis, clinical disguise, forbidden buzzwords, lead-in, answer, and same-category distractors, each with its cognitive trap.
3. **Write**: the full stem, EHR tabs or arrow table, plus a UWorld-grade explanation with walkthrough, comparison table, choice-by-choice breakdown, educational objective and FA tag.
4. **Quality gate**: automated checks cover negative/vague lead-ins, buzzword leaks (per-item list + ~90 global eponyms), option count, duplicates, correct-answer length bias, hedge-vs-absolute cues, arrow-cell validity, breakdown coverage and EHR tab count. Any failure triggers a critic repair pass, which is kept only if it doesn't add violations. With **NBME critic review** on, every item also gets a medical-accuracy and single-best-answer review. Finally the options are sorted alphabetically or numerically (arrow rows ↑ < ↓ < ↔) and every `(Choice X)` reference is relabelled.

Prompts live in `src/lib/ai/prompts/` (`nbmeRules.ts` holds the shared item-writing rules); deterministic checks are in `src/lib/ai/quality.ts`.

## Spaced repetition

`src/lib/srs/fsrs.ts` implements **FSRS-6**, the version Anki ships and py-fsrs implements, with the 21 default weights, a retention target you can set in Settings (80–95%, default 90%), 1 m/10 m learning steps and a 10 m relearning step. The memory model sits behind a `MemoryModel` interface (`initial`, `retrievability`, `next`, `intervalDays`), so an FSRS-7 implementation can be swapped in without touching the scheduler, the UI or stored cards.

**Anki export** is Anki's tab-separated import format, with `#deck`, `#notetype:Basic` and a tags column. You get one full-vignette card per miss, plus a "discriminate correct vs what you picked" card. Anki schedules imported cards with its own FSRS settings; text imports can't carry memory state.

## Safety

- **Backups:** everything is stored on this device. The app asks the browser to protect its storage, and the dashboard reminds you when there has been no backup or sync for 14 days.
- **AI check (US/UK)** on notes and cards is the AI's opinion from memory. It doesn't open any guideline, so follow the NICE, BNF or PubMed links beside it.
- **Network:** plain `http` works only for servers on your own computer or home network. Everything else must use `https`.
- **Windows app:** outside links open in your normal browser, and only the app's own pages can use files or the network bridge.

## Troubleshooting

- **Which version do I have?** The bottom of Settings shows the version, build date and commit.

- **PDF upload says the worker failed to load.** Make sure `public/pdf.worker.min.js` exists (`node scripts/copy-pdf-worker.mjs`). If pdf.js still misbehaves under Turbopack, run `npx next dev --webpack`.
- **"Network error … CORS".** That provider blocks browser requests. Use the Windows/Android app or another provider.
- **Scanned PDF pages have no text.** Turn on **Vision mode** in Create so the pages are sent as images.
- **"Response was cut off".** Generate fewer questions per block or use a model with a larger output limit.
- **Lab values**: ranges mirror the NBME reference sheet (https://www.nbme.org/sites/default/files/2024-12/Laboratory_Reference_Values.pdf). Double-check against the current official sheet.

## Layout

```
src/app/            pages (static export → /out)
src/components/     ingestion/, simulator/ (exam, tutor), notes/, pdf/, settings/, ui/
src/lib/ai/         providers (10 providers, 3 wire formats), transport (Electron/Capacitor/browser),
                    prompts/ (NBME rules, extractor, item writer, critic, tutor), pipeline, quality gate, service
src/lib/db/         IndexedDB (sources, questions, blocks, sessions, pdfDocs, pdfPages, cards, reviewLogs,
                    tutorThreads, notes, flashcards, assets = cropped figures)
src/lib/import/     local question parser + answer keys, vision import, figure cropping, record builder
src/lib/examSections.ts  multi-block sections, timers & presets
src/lib/pdf/        pdf.js processing + whole-PDF library/search
src/lib/srs/        FSRS + deck;  src/lib/notes.ts  notes & flashcards
electron/           Windows shell (app:// protocol, native HTTP bridge)
capacitor.config.json  Android shell
.github/workflows/  build-apps.yml (APK + EXE), deploy-web.yml (GitHub Pages)
tests/              node:test unit tests
```
