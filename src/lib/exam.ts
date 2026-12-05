// The app-wide exam switch (Step 1 | Step 2 CK), remembered on this device.

import { useSyncExternalStore } from "react";
import type { Exam } from "./types";

const KEY = "fa-qbank:exam";
const EVENT = "fa-qbank:exam-changed";

export function getExam(): Exam {
  if (typeof window === "undefined") return "step1";
  try {
    return window.localStorage.getItem(KEY) === "step2ck" ? "step2ck" : "step1";
  } catch {
    return "step1";
  }
}

export function setExam(exam: Exam): void {
  try {
    window.localStorage.setItem(KEY, exam);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useExam(): Exam {
  return useSyncExternalStore(subscribe, getExam, () => "step1");
}
