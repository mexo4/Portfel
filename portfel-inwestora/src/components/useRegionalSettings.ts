"use client";

import { useSyncExternalStore } from "react";
import { isDefaultRegionalFormat, setRegionalFormat } from "@/lib/regional-format";
import { normalizeUiPreferences } from "@/lib/ui-preferences";

/** For useSyncExternalStore when only "is this the browser" is asked: the answer never changes. */
const subscribeToNothing = () => () => {};

/**
 * Applies the account's number and date notation and says which currency to show by default.
 *
 * The notation is a browser-side setting: the server's variables are shared between everybody's
 * requests. So it is set once the page runs in the browser, and a page with another notation than
 * the Polish one waits for that (isReady), rather than showing one and then the other.
 */
export default function useRegionalSettings(savedPreferences: unknown) {
  const { numberStyle, dateStyle, displayCurrency } = normalizeUiPreferences(savedPreferences);
  const isInBrowser = useSyncExternalStore(subscribeToNothing, () => true, () => false);
  if (isInBrowser) setRegionalFormat({ numberStyle, dateStyle });
  return { displayCurrency, isReady: isInBrowser || isDefaultRegionalFormat({ numberStyle, dateStyle }) };
}
