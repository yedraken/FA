// The app-wide exam switch (Step 1 | Step 2 CK | MSRA CPS), remembered on this device.

import { useSyncExternalStore } from "react";
import type { Exam } from "./types";
import { setLabUnits } from "./units";
import { setGuidelineStyle } from "./guidelines";

const KEY = "fa-qbank:exam";
const EVENT = "fa-qbank:exam-changed";

export function getExam(): Exam {
  if (typeof window === "undefined") return "step1";
  try {
    const v = window.localStorage.getItem(KEY);
    if (v === "step2ck" || v === "msra_cps") return v;
    return "step1";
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
  // MSRA CPS is strictly UK NHS (SI units + NICE/BNF/UKMEC)
  if (exam === "msra_cps" && typeof window !== "undefined") {
    setLabUnits("uk");
    setGuidelineStyle("uk");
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
