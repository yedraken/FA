/**
 * The sync round that's running right now, kept outside any screen so it survives moving around the app.
 * The Sync screen reads it (progress, Pause) whenever it's open, including when you come back mid-sync.
 */
import type { DeletionHold } from "./deletionSafety";
import type { SyncProgress } from "./fileSync";

export interface ActiveSyncResult {
  message: string;
  paused: boolean;
  pulledRemote: boolean;
  error?: string;
  interactive: boolean;
  at: number;
}

export interface ActiveSyncState {
  running: boolean;
  /** Started by you (Sync Now / linking) rather than a background check */
  interactive: boolean;
  /** Worth showing: interactive rounds at once, background ones once they've run a moment */
  visible: boolean;
  status: string | null;
  progress: SyncProgress | null;
  pausing: boolean;
  last: ActiveSyncResult | null;
  /** A round stopped because it would delete a lot here. Background rounds wait until you choose. */
  held: DeletionHold | null;
}

const IDLE: ActiveSyncState = { running: false, interactive: false, visible: false, status: null, progress: null, pausing: false, last: null, held: null };
let state: ActiveSyncState = IDLE;
let controller: AbortController | null = null;
let showTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function update(patch: Partial<ActiveSyncState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function getActiveSync(): ActiveSyncState {
  return state;
}

export function subscribeActiveSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Starts tracking a round; returns the signal that Pause aborts. An outside signal (if any) also aborts it. */
export function beginActiveSync(interactive: boolean, outside?: AbortSignal): AbortSignal {
  controller = new AbortController();
  const c = controller;
  if (outside) {
    if (outside.aborted) c.abort();
    else outside.addEventListener("abort", () => c.abort(), { once: true });
  }
  if (showTimer) clearTimeout(showTimer);
  showTimer = interactive ? null : setTimeout(() => state.running && update({ visible: true }), 1000);
  update({ running: true, interactive, visible: interactive, status: null, progress: null, pausing: false });
  return c.signal;
}

export function reportActiveSync(patch: { status?: string; progress?: SyncProgress }): void {
  if (!state.running) return;
  update(patch);
}

export function endActiveSync(result: Omit<ActiveSyncResult, "at" | "interactive">, held: DeletionHold | null = null): void {
  if (showTimer) clearTimeout(showTimer);
  showTimer = null;
  controller = null;
  update({ running: false, visible: false, status: null, progress: null, pausing: false, last: { ...result, interactive: state.interactive, at: Date.now() }, held });
}

/** The question no longer applies (unlinked, or the data was reset or restored). */
export function clearHeldSync(): void {
  if (state.held) update({ held: null });
}

/** Pause the running round after its current batch (Study Core already saved stays saved). */
export function pauseActiveSync(): void {
  if (!controller || controller.signal.aborted) return;
  update({ pausing: true });
  controller.abort();
}
