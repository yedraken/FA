# USMLE QBank Studio (Step 1 + Step 2 CK)

A local-first USMLE **Step 1 and Step 2 CK** question creator, exam simulator and Socratic tutor. The **Step 1 | Step 2 CK** switch in the header changes how notes are read, which blueprint is used, how items are written and checked, and what the dashboard, library and stats show. Feed it First Aid (pasted text, pages from the whole PDF, or screenshots). It mines **big concepts** and **niche pearls**, writes NBME-style items (from Free 120-concise to UWorld 3rd-order), and runs them in a Prometric/UWorld-style exam. A **Socratic tutor** walks you through each question. Missed questions, saved insights and your own notes become FSRS flashcards, which you can also export to Anki.

It runs as a **Windows app**, an **Android app**, or in a **browser**. Everything (API keys, PDFs, questions, notes, review history) stays on your device. AI requests go straight from the app to the provider you choose; there is no server.

## Get the apps

The GitHub Action **Build apps** (`.github/workflows/build-apps.yml`) builds both installers:

1. Every push to `main` builds both apps automatically (or run **Actions → Build apps → Run workflow**).
2. When it finishes (about 10–15 minutes), download them from **Releases → Latest build (main)** — `https://github.com/<you>/<repo>/releases/tag/latest` — or from the run's artifacts.
   - **Windows:** run `FA-Step1-QBank-Setup-x.y.z.exe`. It isn't code-signed, so SmartScreen may show "Windows protected your PC". Click **More info → Run anyway**.
   - **Android:** copy the `.apk` to your phone and open it. Allow "Install unknown apps" for your file manager or browser when asked.
3. To publish a GitHub Release with both files attached, push a tag: `git tag v0.2.0 && git push --tags`.

**Keep the same Android signing key so updates keep your data.** Without the secrets below, each build is signed with a throwaway debug key. Android then refuses to install a new build over the old one, and uninstalling first deletes the app's data. Make a backup first: Library → *Back up everything*. To sign every build with one permanent key, create a keystore once:

```bash
keytool -genkeypair -v -keystore qbank.keystore -alias qbank -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 qbank.keystore   # (macOS: base64 -i qbank.keystore)
```

Then add four repository secrets under **Settings → Secrets and variables → Actions**: `ANDROID_KEYSTORE_BASE64` (the base64 output), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`qbank`) and `ANDROID_KEY_PASSWORD`. Keep the keystore file somewhere safe and out of the repo.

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

## Pages

| Page | What it does |
|---|---|
| **Dashboard** `/` | Setup checklist, headline stats, resume blocks, demo block |
| **Create** `/create` | Paste text · pick PDF pages (with thumbnails, printed-page numbering, Vision mode) · paste/drop screenshots → **Extract testable facts** → star/edit/add facts → style blend, granularity, formats, tutor/timed, critic review → **Generate** (per-item progress and retry) |
| **First Aid PDF** `/pdf` | Drop, paste (Ctrl+V a copied file) or pick the **whole PDF** once. Every page's text is indexed locally. Search all pages (`"quoted phrases"` supported), with hits highlighted on the page. Jump by PDF or printed FA page, select pages, then **Generate from N pages →** |
| **Exam** `/exam?id=…` | Item X of N, Mark, timer (tutor count-up / timed 90 s per item countdown), Lab Values side drawer (searchable, conventional + SI), draggable calculator, three themes, text size, yellow highlighter (select to highlight, click to remove), strikethrough (click or right-click option text), EHR chart tabs, arrow tables, keyboard shortcuts (A–F, ←/→ or P/N, Enter submits in tutor) |
| **Library** `/library` | Blocks (start / resume / review / retake / delete); question browser filtered by Missed, Flagged, Incorrect + Flagged, Last correct, Unseen, niche vs big, organ system, and text search; build a review block from the filter; export Anki/Markdown; full JSON backup & restore |
| **Notes** `/notes` | Notes, starred tutor replies, extracted insights and flashcards; search, edit, star, make flashcards |
| **Review** `/review` | The FSRS deck: missed questions plus your note flashcards. Study with Again/Hard/Good/Easy (keys 1–4, Space to reveal) and interval previews. Suspend/remove cards. **Download Anki file**: only cards not exported before, by default |
| **Stats** `/stats` | Accuracy and time by organ system, discipline, niche vs core, style and format; **weakest First Aid topics** (Bayesian-adjusted so 0/1 doesn't outrank 3/10); 30-day trend; 14-day review forecast; **Generate a block on my weak topics** |

## The generation pipeline

All stages run in the app (`src/lib/ai/pipeline.ts`), calling your provider directly.

1. **Extract**: text in ~14k-character chunks, Vision-mode PDF pages 3 at a time (page image + its text), and screenshots 4 at a time. The result is `big_concepts[]` and `niche_pearls[]`, with yield tag and organ system.
2. **Blueprint**: slots are allocated deterministically from the sliders (starred facts first, EHR charts kept to Free 120-style slots). The model then plans each slot: hidden diagnosis, clinical disguise, forbidden buzzwords, lead-in, answer, and same-category distractors, each with its cognitive trap.
3. **Write**: the full stem, EHR tabs or arrow table, plus a UWorld-grade explanation with walkthrough, comparison table, choice-by-choice breakdown, educational objective and FA tag.
4. **Quality gate**: automated checks cover negative/vague lead-ins, buzzword leaks (per-item list + ~90 global eponyms), option count, duplicates, correct-answer length bias, hedge-vs-absolute cues, arrow-cell validity, breakdown coverage and EHR tab count. Any failure triggers a critic repair pass, which is kept only if it doesn't add violations. With **NBME critic review** on, every item also gets a medical-accuracy and single-best-answer review. Finally the options are sorted alphabetically or numerically (arrow rows ↑ < ↓ < ↔) and every `(Choice X)` reference is relabelled.

Prompts live in `src/lib/ai/prompts/` (`nbmeRules.ts` holds the shared item-writing rules); deterministic checks are in `src/lib/ai/quality.ts`.

## Spaced repetition

`src/lib/srs/fsrs.ts` implements **FSRS-6**, the version Anki ships and py-fsrs implements, with the 21 default weights, 90% desired retention, 1 m/10 m learning steps and a 10 m relearning step. The memory model sits behind a `MemoryModel` interface (`initial`, `retrievability`, `next`, `intervalDays`), so an FSRS-7 implementation can be swapped in without touching the scheduler, the UI or stored cards.

**Anki export** is Anki's tab-separated import format, with `#deck`, `#notetype:Basic` and a tags column. You get one full-vignette card per miss, plus a "discriminate correct vs what you picked" card. Anki schedules imported cards with its own FSRS settings; text imports can't carry memory state.

## Troubleshooting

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
                    tutorThreads, notes, flashcards)
src/lib/pdf/        pdf.js processing + whole-PDF library/search
src/lib/srs/        FSRS + deck;  src/lib/notes.ts  notes & flashcards
electron/           Windows shell (app:// protocol, native HTTP bridge)
capacitor.config.json  Android shell
.github/workflows/  build-apps.yml (APK + EXE), deploy-web.yml (GitHub Pages)
tests/              node:test unit tests
```
