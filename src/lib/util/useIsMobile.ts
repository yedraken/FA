"use client";
import { useSyncExternalStore } from "react";
import { isMobileDevice } from "./device";

const subscribe = () => () => {};

/** True in the Android app or a phone/tablet browser. False while pre-rendering, so hydration always matches. */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, isMobileDevice, () => false);
}
