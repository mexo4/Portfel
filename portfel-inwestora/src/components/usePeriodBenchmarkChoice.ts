"use client";

import { useSyncExternalStore } from "react";

/** What the periods table is compared with: one choice for the viewer, kept in this browser. */
const STORAGE_KEY = "mexo.periods-benchmark";
const CHANGE_EVENT = "mexo:periods-benchmark";
let memoryChoice: string | null | undefined;

const read = (): string | null => {
  if (memoryChoice !== undefined) return memoryChoice;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
};

export const setPeriodBenchmarkChoice = (choice: string) => {
  memoryChoice = choice;
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // The choice is a convenience: without storage it lasts until the page is reloaded.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

export const usePeriodBenchmarkChoice = () => useSyncExternalStore<string | null>(subscribe, read, () => null);
