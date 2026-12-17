# Interactive structures and Quick Recall

## Study in short breaks

Open **Quick Recall** from Home or Quick Study. It starts untimed. Pick 10 or 30 seconds, or 1, 3, 5 or 10 minutes. The budget controls which card starts next. You can finish the current one after time runs out.

- Reveal after attempting recall, then grade. Space reveals, 1–4 grade, and Right skips. Swipe left on text cards to skip. Skips, passive viewing and practice in the diagram editor do not schedule reviews.
- On Windows, Ctrl+Shift+Q opens a compact second window while the app is active. The original window stays open. Close the compact window when finished.
- On Android, install a build made with the repository setup script. Long press the home screen, open Widgets and add Quick Recall. The widget is a launcher and shows no private content. Local English voices enable optional read-aloud when available in the web view.
- To revise a mistake, change the reason beneath its answer. This preference is local to Quick Recall. The full clinical case remains independently scheduled.
- Timing estimates adapt locally by exercise type. Items that cannot fit are left for later. Older overdue cards have priority. Other cards compete by category with target weights of 40 due, 25 recent misses, 15 weak areas, 10 visual and 10 pearls. These are preferences, not quotas.
- Quick Recall uses the active exam's saved cards, answered questions, explanations and short starred notes linked to questions. Long prompts, suspended cards and uncertain diagram targets are excluded. Home prepares a short-lived queue in memory. After a cold launch the queue is rebuilt from IndexedDB. No network or AI call is required for recall.
- Eligible misses produce source-based exercises on demand. A first grade saves a separate flashcard, schedule and log in one transaction. Pace and mistake preferences remain on this device. Use existing sync for core study data.

## Build a structure

Open Media, Custom SVG, Drawing engine, **Anatomy & structures · interactive**. Use a topic, local PDF context or a reference image. Image tracing and optional visual checks need a configured vision model. Review the provider and source before generation. Optional checks can send the rendered image, source and a similar saved geometry example to the configured model.

1. Choose Faithful to trace, Simplified to reduce detail, or Explanatory to reorganise. Each is a planning instruction. The renderer uses the same geometry model for every topic.
2. In Structure lab, toggle layers or trace over the original. Use Adjust to drag landmarks. Use the correction panel for relationships, label edits, facts and questions. Child coordinates range from 0 to 1000 inside the parent bounds. Connections can override endpoints.
3. Check labels, connectivity, proportions and statements against the source. Local warnings check geometry. A model review cannot certify medical accuracy. A flagged draft may be regenerated once. Compare the result with the original source before approving cards.
4. Save a reviewed structure to the Reservoir and reopen it using the saved structure selector. Export current view for a standalone SVG. The editable plan lives in the Reservoir item. Raw SVG edits switch to the freehand workflow. Reference overlays are for local comparison and optional view export.
5. Try Explore, Recall or Locate. Mechanism, Pharmacology and Pathology filter existing layers. Exam hides labels. Approve the cards separately to schedule identification, location, connections and any source-supported cue or prediction. Cards are snapshots. Review saved cards after corrections.

## Drawing options and review

Auto recognises descriptions of physical views and keeps explicit flowcharts in the graph layout engine. Override it with the Drawing engine selector. Use Open graph editor to work with quantitative plots. Drawing options control detail, illustration style, view, annotations, canvas, extra clinical correlations and the review mode. For interactive drawings, canvas, annotations and style can also change locally. Other engines receive these choices as generation guidance.

- **Fast** uses local checks without a second AI review. These can flag an unexpected inhibition symbol, invalid endpoints, degenerate outlines, or coincident parts. They do not prove medical correctness.
- **Auto** requests a separate AI review of the plan and uses a rendering when the image reader is available. It can return a draft with unresolved warnings. The geometry score measures drawing properties only. Text review cannot assess the final image.
- **Verified** requires a successful visual review, a verdict on every listed relationship and no unresolved review flags. **Reference-guided** additionally requires a supplied image or matching PDF excerpt and source locations for the relationships. These are automated model checks, not clinical validation. In both modes an unresolved result stops generation.
- Review can use the same configured model as generation. It can send the drawing, its source and relationship data to the reader. A flagged drawing can trigger one extra generation and review. Provider retries and the existing fallback for malformed outputs can add calls.

Select a suggested Reservoir image to send it with the request. A match is based on topic words, not a medical judgement. Use the online image search link to find alternatives. Local PDF grounding remains available for text. When no source is used, the review summary says so.

Auto canvas uses numbered markers and a key in narrow Structure lab views. For a portable phone layout select Mobile before saving. The other canvas options position labels around the subject, with detours around other anchors where possible. Use the local layout controls to adjust a result without generating again.

Prefer or reject a layout to record feedback for that topic. The last 20 choices are kept on this device. The next request uses the selected reason and downranks a repeated rejection. Enable saved geometry to include shapes from saved examples in the request. Save corrected plans in the Reservoir for reuse.

## Verification before release

Run npm run typecheck, npm test and npm run build from a complete checkout. Use npm run android:init for a new Android project or npm run android:sync for an existing one. Build with the Android SDK. Use npm run dist:win for the Windows installer.

Check cold and warm widget launch, interruption mid-card, airplane mode, rotation, a small screen, keyboard-only grading and two windows grading the same item. Verify review history after relaunch. Compare both drawing engines on the same references for kidney, hepatic lobule, brachial plexus, sarcomere, cardiac section, intestinal villus, synapse and cell membrane. Record incorrect connections, hidden labels, editing time, latency, cost and reviewer corrections. Measure time to first prompt and delayed recall separately from cards per minute.
