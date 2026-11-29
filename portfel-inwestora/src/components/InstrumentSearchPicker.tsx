"use client";

import { useEffect, useState } from "react";
import TruncatedText from "@/components/TruncatedText";
import { resolveEtfListingPrice, searchAssets, searchEtfInstruments } from "@/lib/api";
import { VISIBLE_SEARCH_MODE_OPTIONS } from "@/lib/constants";
import { describeSearchResult, sortEtfListings } from "@/lib/etf-listing-choice";
import { getModeConfig, getMinimumSearchLength, getSearchPlaceholder } from "@/lib/search";
import type { AssetSearchMode, AssetSearchResult, EtfListing } from "@/types/portfolio";

const SEARCH_DEBOUNCE_MS = 300;
const RESULT_LIMIT = 12;

type SearchState = { identity: string; results: AssetSearchResult[]; error: string | null };

/** Finds any instrument the way the add-transaction form does: a market, then a name or a ticker. */
export default function InstrumentSearchPicker({ onPick, disabled = false }: { onPick: (result: AssetSearchResult, mode: AssetSearchMode) => void; disabled?: boolean }) {
  const [mode, setMode] = useState<AssetSearchMode>("stock-gpw");
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState>({ identity: "", results: [], error: null });
  // An ETF listing from the search has no price source yet; it is looked up when it is picked.
  const [isResolving, setIsResolving] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const trimmed = query.trim();
  const identity = `${mode}|${trimmed}`;
  const isLongEnough = trimmed.length >= getMinimumSearchLength(mode);
  const isSearching = isLongEnough && state.identity !== identity;
  const current = isLongEnough && state.identity === identity ? state : null;

  useEffect(() => {
    if (!isLongEnough) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      // ETFs have their own search, which lists every exchange a fund is traded on.
      const request = mode === "etf"
        ? searchEtfInstruments({ query: trimmed, signal: controller.signal }).then((groups): AssetSearchResult[] => sortEtfListings(groups.flatMap((group) => group.listings)))
        : searchAssets({ query: trimmed, kind: getModeConfig(mode).kind, mode, signal: controller.signal });
      request
        .then((results) => { if (!controller.signal.aborted) setState({ identity: `${mode}|${trimmed}`, results: results.slice(0, RESULT_LIMIT), error: null }); })
        .catch(() => { if (!controller.signal.aborted) setState({ identity: `${mode}|${trimmed}`, results: [], error: "Nie udało się pobrać wyników. Spróbuj ponownie." }); });
    }, SEARCH_DEBOUNCE_MS);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [isLongEnough, mode, trimmed]);

  const pick = async (result: AssetSearchResult) => {
    setPickError(null);
    if (mode !== "etf") {
      onPick(result, mode);
      setQuery("");
      return;
    }
    setIsResolving(true);
    try {
      const listing = await resolveEtfListingPrice(result as EtfListing);
      if (listing.priceStatus === "unavailable") {
        setPickError(`Dla notowania ${describeSearchResult(result)} nie ma kursów. Wybierz inną giełdę.`);
        return;
      }
      onPick(listing, mode);
      setQuery("");
    } catch {
      setPickError("Nie udało się sprawdzić tego notowania. Spróbuj ponownie.");
    } finally {
      setIsResolving(false);
    }
  };

  return (
    <div className="instrument-picker">
      <div className="view-switch instrument-picker-modes" role="group" aria-label="Rynek">
        {VISIBLE_SEARCH_MODE_OPTIONS.map((option) => (
          <button key={option.value} type="button" aria-pressed={mode === option.value} onClick={() => { setMode(option.value); setPickError(null); }}>{option.label}</button>
        ))}
      </div>
      <label className="field instrument-picker-field">
        <span>Dodaj dowolny walor do porównania</span>
        <input value={query} onChange={(event) => { setQuery(event.target.value); setPickError(null); }} placeholder={getSearchPlaceholder(mode)} disabled={disabled} />
      </label>
      {isSearching ? <p className="field-note">Szukam wyników…</p> : null}
      {isResolving ? <p className="field-note" role="status">Sprawdzam notowanie…</p> : null}
      {pickError ? <p className="field-note field-note-error" role="alert">{pickError}</p> : null}
      {current?.error ? <p className="field-note field-note-error">{current.error}</p> : null}
      {current && !current.error && current.results.length === 0 ? <p className="field-note">Brak wyników.</p> : null}
      {current && current.results.length > 0 ? (
        <div className="search-result-list instrument-picker-results" aria-label="Wyniki wyszukiwania">
          {current.results.map((result) => (
            // One fund has one symbol on many exchanges, so a listing is told apart by its id.
            <div key={`${result.provider}:${(result as Partial<EtfListing>).listingId ?? result.providerId ?? result.symbol}:${result.marketCurrency}`} className="search-result-card">
              <button type="button" className="search-result-select text-left" disabled={disabled || isResolving} onClick={() => { void pick(result); }}>
                <TruncatedText as="p" className="search-result-title" text={result.name} />
                <p className="search-result-meta">{describeSearchResult(result)}</p>
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
