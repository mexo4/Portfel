"use client";

import { useEffect, useState } from "react";
import TruncatedText from "@/components/TruncatedText";
import { searchAssets, searchEtfInstruments } from "@/lib/api";
import { VISIBLE_SEARCH_MODE_OPTIONS } from "@/lib/constants";
import { getModeConfig, getMinimumSearchLength, getSearchPlaceholder } from "@/lib/search";
import type { AssetSearchMode, AssetSearchResult, EtfListing } from "@/types/portfolio";

const SEARCH_DEBOUNCE_MS = 300;
const RESULT_LIMIT = 12;

/** Where an ETF listing is traded and in what currency: one fund has several listings. */
const describeResult = (result: AssetSearchResult) => {
  const listing = result as Partial<EtfListing>;
  return [result.symbol, listing.exchange ?? listing.exchangeCode, listing.listingId ? result.marketCurrency : undefined].filter(Boolean).join(" · ");
};

/** Small German regional exchanges often have next to no price history, so their listings go last. */
const THIN_VENUE = /d(u|ü)sseldorf|m(u|ü)nich|stuttgart|frankfurt|hamburg|berlin|hanover|hannover|tradegate|gettex/i;
const isThinListing = (result: AssetSearchResult) => THIN_VENUE.test((result as Partial<EtfListing>).exchange ?? "");

type SearchState = { identity: string; results: AssetSearchResult[]; error: string | null };

/** Finds any instrument the way the add-transaction form does: a market, then a name or a ticker. */
export default function InstrumentSearchPicker({ onPick, disabled = false }: { onPick: (result: AssetSearchResult, mode: AssetSearchMode) => void; disabled?: boolean }) {
  const [mode, setMode] = useState<AssetSearchMode>("stock-gpw");
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState>({ identity: "", results: [], error: null });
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
        ? searchEtfInstruments({ query: trimmed, signal: controller.signal }).then((groups) => groups.flatMap((group): AssetSearchResult[] => group.listings).sort((left, right) => Number(isThinListing(left)) - Number(isThinListing(right))))
        : searchAssets({ query: trimmed, kind: getModeConfig(mode).kind, mode, signal: controller.signal });
      request
        .then((results) => { if (!controller.signal.aborted) setState({ identity: `${mode}|${trimmed}`, results: results.slice(0, RESULT_LIMIT), error: null }); })
        .catch(() => { if (!controller.signal.aborted) setState({ identity: `${mode}|${trimmed}`, results: [], error: "Nie udało się pobrać wyników. Spróbuj ponownie." }); });
    }, SEARCH_DEBOUNCE_MS);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [isLongEnough, mode, trimmed]);

  return (
    <div className="instrument-picker">
      <div className="view-switch instrument-picker-modes" role="group" aria-label="Rynek">
        {VISIBLE_SEARCH_MODE_OPTIONS.map((option) => (
          <button key={option.value} type="button" aria-pressed={mode === option.value} onClick={() => setMode(option.value)}>{option.label}</button>
        ))}
      </div>
      <label className="field instrument-picker-field">
        <span>Dodaj dowolny walor do porównania</span>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={getSearchPlaceholder(mode)} disabled={disabled} />
      </label>
      {isSearching ? <p className="field-note">Szukam wyników…</p> : null}
      {current?.error ? <p className="field-note field-note-error">{current.error}</p> : null}
      {current && !current.error && current.results.length === 0 ? <p className="field-note">Brak wyników.</p> : null}
      {current && current.results.length > 0 ? (
        <div className="search-result-list instrument-picker-results" aria-label="Wyniki wyszukiwania">
          {current.results.map((result) => (
            <div key={`${result.provider}:${result.providerId ?? result.symbol}:${result.marketCurrency}`} className="search-result-card">
              <button type="button" className="search-result-select text-left" disabled={disabled} onClick={() => { onPick(result, mode); setQuery(""); }}>
                <TruncatedText as="p" className="search-result-title" text={result.name} />
                <p className="search-result-meta">{describeResult(result)}</p>
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
