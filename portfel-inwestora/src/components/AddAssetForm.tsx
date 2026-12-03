"use client";

import { useEffect, useRef, useState } from "react";
import {
  VISIBLE_SEARCH_MODE_OPTIONS,
  SUPPORTED_CURRENCIES,
} from "@/lib/constants";
import CurrencyPicker from "@/components/CurrencyPicker";
import PortfolioTargetSelector from "@/components/PortfolioTargetSelector";
import TruncatedText from "@/components/TruncatedText";
import { getMinimumSearchLength, getSearchPlaceholder } from "@/lib/search";
import { getGpwWatchlistCanonicalKey, isWatchlistEligibleGpwResult } from "@/lib/watchlist";
import type { EntryVariant } from "@/lib/asset-entry-prefill";
import { COMMON_FOREX_PAIRS, getForexPair } from "@/lib/cfd";
import { suggestExchangeProductType } from "@/lib/instrument-classification";
import type {
  AssetDraft,
  AssetSearchMode,
  AssetSearchResult,
  EtfListing,
  EtfSearchGroup,
} from "@/types/portfolio";

type AddAssetFormProps = {
  /** The form of an ordinary instrument, of a CFD or of a short sale; each has a page of its own. */
  variant?: EntryVariant;
  showModeSelector?: boolean;
  searchMode: AssetSearchMode;
  draft: AssetDraft;
  results: AssetSearchResult[];
  etfResultGroups?: EtfSearchGroup[];
  lastAddedResult: AssetSearchResult | null;
  isSearching: boolean;
  isQuoteLoading: boolean;
  isBuyPending: boolean;
  searchError: string | null;
  quoteError?: string | null;
  onDraftChange: (draft: AssetDraft) => void;
  onSearchModeChange: (mode: AssetSearchMode) => void;
  onQueryChange: (query: string) => void;
  onSymbolChange: (symbol: string) => void;
  onPickResult: (result: AssetSearchResult) => void;
  /** On the CFD page: a currency pair chosen from the list. */
  onPickForexPair?: (symbol: string) => void;
  watchlistKeys?: Set<string>;
  isWatchlistTogglePending?: boolean;
  watchlistError?: string | null;
  onToggleWatchlist?: (result: AssetSearchResult) => void;
  onReuseLastAddedResult: (result: AssetSearchResult) => void;
  onBuySubmit: () => void;
  onSellSubmit: () => void;
  targetPortfolios?: import("@/types/portfolio").InvestmentPortfolio[];
  targetPortfolioId?: string;
  onTargetPortfolioChange?: (portfolioId: string) => void;
  isTargetPortfolioPending?: boolean;
  successMessage?: string | null;
  /** The instrument comes from a holding, so there are no suggestions to show for it. */
  isPrefilled?: boolean;
  /** A new non-zero value moves the cursor to the search field. */
  searchFocusKey?: number;
  onSearchFocused?: () => void;
};

const parseNumericInput = (value: string) => {
  if (!value.trim()) {
    return 0;
  }

  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
};

const getCurrencyOptions = (...currencies: string[]) =>
  Array.from(new Set([...SUPPORTED_CURRENCIES, ...currencies.filter(Boolean)])).map(
    (currency) => currency.toUpperCase()
  );

const ETF_GROUPS_PRESENTATION_LIMIT = 15;

const formatEtfListingCount = (count: number) => {
  if (count === 1) return "1 listing";
  if (count % 10 >= 2 && count % 10 <= 4 && (count < 10 || count > 20)) {
    return `${count} listingi`;
  }

  return `${count} listingów`;
};

const FORM_TITLES: Record<EntryVariant, string> = {
  asset: "Dodaj transakcję do portfela",
  cfd: "Nowa transakcja CFD",
  short: "Nowa transakcja na krótkiej pozycji",
  // Bonds use their own form (TreasuryBondForm); this title is never shown.
  bond: "Dodaj transakcję do portfela",
};

export default function AddAssetForm({
  variant = "asset",
  showModeSelector = true,
  searchMode,
  draft,
  results,
  etfResultGroups,
  lastAddedResult,
  isSearching,
  isQuoteLoading,
  isBuyPending,
  searchError,
  quoteError,
  onDraftChange,
  onSearchModeChange,
  onQueryChange,
  onSymbolChange,
  onPickResult,
  onPickForexPair,
  watchlistKeys,
  isWatchlistTogglePending = false,
  watchlistError,
  onToggleWatchlist,
  onReuseLastAddedResult,
  onBuySubmit,
  onSellSubmit,
  targetPortfolios,
  targetPortfolioId,
  onTargetPortfolioChange,
  isTargetPortfolioPending = false,
  successMessage,
  isPrefilled = false,
  searchFocusKey = 0,
  onSearchFocused,
}: AddAssetFormProps) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const onSearchFocusedRef = useRef(onSearchFocused);
  useEffect(() => { onSearchFocusedRef.current = onSearchFocused; }, [onSearchFocused]);
  useEffect(() => {
    if (!searchFocusKey) return;
    // After the navigation has scrolled the new page to the top.
    const timeoutId = window.setTimeout(() => {
      const input = searchInputRef.current;
      if (!input) return;
      input.scrollIntoView({ block: "center" });
      input.focus({ preventScroll: true });
      input.select();
      onSearchFocusedRef.current?.();
    }, 60);
    return () => window.clearTimeout(timeoutId);
  }, [searchFocusKey]);
  const [selectedEtfListing, setSelectedEtfListing] = useState<EtfListing | null>(null);
  const [expandedEtfGroupId, setExpandedEtfGroupId] = useState<string | null>(null);
  const trimmedQuery = draft.query.trim();
  const trimmedSymbol = draft.symbol.trim();
  const activeSearchText = trimmedQuery || trimmedSymbol;
  const minimumSearchLength = getMinimumSearchLength(searchMode);
  const hasActiveSearchText = activeSearchText.length > 0;
  const hasReachedMinimumSearchLength = activeSearchText.length >= minimumSearchLength;
  const isEtfSearch = searchMode === "etf";
  const groupedEtfResults = isEtfSearch ? etfResultGroups ?? [] : [];
  const presentedEtfGroups = groupedEtfResults.slice(0, ETF_GROUPS_PRESENTATION_LIMIT);
  const hasSearchResults = isEtfSearch ? groupedEtfResults.length > 0 : results.length > 0;
  const activeSelectedEtfListing =
    isEtfSearch &&
    selectedEtfListing !== null &&
    selectedEtfListing.symbol.trim().toUpperCase() === trimmedSymbol.toUpperCase();
  const shouldShowSearchPanel =
    !isPrefilled &&
    !activeSelectedEtfListing &&
    (isEtfSearch || hasActiveSearchText || hasSearchResults || isSearching);
  const shouldShowLastAdded =
    !hasActiveSearchText && !isSearching && !searchError && Boolean(lastAddedResult);
  const currencyOptions = getCurrencyOptions(draft.purchaseCurrency, draft.marketCurrency);
  const priceCurrency = draft.marketCurrency || "PLN";
  const isCfd = draft.instrumentType === "CFD";
  const isShort = draft.positionDirection === "SHORT";
  const isCashSettledPosition = isCfd || isShort;
  const forexPair = isCfd ? getForexPair(draft.symbol) : null;
  // The ETF and ETC tabs search the same products. A name that says ETC on the ETF tab gets a
  // word: switching the tab keeps the choice and only changes what is recorded. (Many ETCs do not
  // say so in their name, so the opposite case cannot be told and gets no hint.)
  const fundTypeHint = variant === "asset" && draft.kind === "etf" && trimmedSymbol && (draft.fundType ?? "ETF") === "ETF" &&
    suggestExchangeProductType(draft.name || draft.query, draft.instrumentIdentity?.securityType, draft.instrumentIdentity?.securityType2) === "ETC"
    ? "Nazwa wskazuje na ETC (np. złoto lub inny surowiec). Jeśli to ETC, wybierz zakładkę ETC: wybrany produkt zostanie."
    : null;

  const getListingLabel = (listing: EtfListing) =>
    [
      listing.symbol,
      listing.subtitle ?? "Rynek do potwierdzenia",
      listing.instrumentIdentity.currency ?? "Waluta do potwierdzenia",
    ]
      .filter(Boolean)
      .join(" · ");

  const handleEtfListingPick = (listing: EtfListing) => {
    setSelectedEtfListing(listing);
    onPickResult(listing);
  };

  const handleQueryChange = (query: string) => {
    setSelectedEtfListing(null);
    setExpandedEtfGroupId(null);
    onQueryChange(query);
  };

  const handleSymbolChange = (symbol: string) => {
    setSelectedEtfListing(null);
    setExpandedEtfGroupId(null);
    onSymbolChange(symbol);
  };

  const handleEtfGroupToggle = (groupId: string) => {
    setExpandedEtfGroupId((currentGroupId) =>
      currentGroupId === groupId ? null : groupId
    );
  };

  return (
    <section className="panel">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="eyebrow">Transakcja</p>
          <h2 className="section-title">{FORM_TITLES[variant]}</h2>
        </div>

        <p className="section-copy">
          Rejestrujesz transakcję w Mexo. Mexo nie składa zleceń giełdowych.
        </p>
      </div>

      {showModeSelector ? (
        <div className="mode-grid mt-6">
          {VISIBLE_SEARCH_MODE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={searchMode === option.value ? "mode-card is-active" : "mode-card"}
              onClick={() => onSearchModeChange(option.value)}
            >
              <span className="mode-title">{option.label}</span>
            </button>
          ))}
        </div>
      ) : null}

      {fundTypeHint ? <p className="field-note mt-4" role="status">{fundTypeHint}</p> : null}

      {variant === "cfd" ? (
      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {onPickForexPair ? (
          <label className="field">
            <span>Para walutowa (forex)</span>
            <select
              value={forexPair && COMMON_FOREX_PAIRS.includes(forexPair.symbol) ? forexPair.symbol : ""}
              onChange={(event) => { if (event.target.value) onPickForexPair(event.target.value); }}
            >
              <option value="">Wybierz parę lub wyszukaj inny instrument</option>
              {COMMON_FOREX_PAIRS.map((pair) => (
                <option key={pair} value={pair}>{`${pair.slice(0, 3)}/${pair.slice(3)}`}</option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="field">
          <span>Kierunek</span>
          <select
            value={isShort ? "SHORT" : "LONG"}
            onChange={(event) =>
              onDraftChange({
                ...draft,
                positionDirection: event.target.value === "SHORT" ? "SHORT" : "LONG",
              })
            }
          >
            <option value="LONG">Long: zysk, gdy kurs rośnie</option>
            <option value="SHORT">Short: zysk, gdy kurs spada</option>
          </select>
        </label>

        {isCfd ? (
          <label className="field">
            <span>Mnożnik kontraktu</span>
            <input
              type="number"
              min="0.00000001"
              step="any"
              value={draft.contractMultiplierInput ?? ""}
              onChange={(event) =>
                onDraftChange({
                  ...draft,
                  contractMultiplierInput: event.target.value,
                  contractMultiplier: parseNumericInput(event.target.value),
                })
              }
              placeholder="Zgodnie ze specyfikacją brokera"
              required
            />
          </label>
        ) : null}
      </div>
      ) : null}

      {forexPair ? (
        <p className="field-note mt-2">
          Para {forexPair.base}/{forexPair.quote}: 1 lot to zwykle 100 000 {forexPair.base}, a kurs i wynik są w {forexPair.quote}. Sprawdź wielkość lota u swojego brokera.
        </p>
      ) : variant === "cfd" ? (
        <p className="field-note mt-2">
          Podaj mnożnik z umowy/specyfikacji brokera — Mexo nie zgaduje wielkości kontraktu ani depozytu zabezpieczającego.
          P/L uwzględnia kierunek, mnożnik i prowizje; finansowanie overnight nie jest tu automatycznie naliczane.
        </p>
      ) : variant === "short" ? (
        <p className="field-note mt-2">
          Short jest osobną pozycją i nie zmienia liczby jednostek pozycji long. Wartość zabezpieczenia/depozytu nie jest wyliczana przez Mexo.
        </p>
      ) : null}

      <div className="mt-6 grid gap-4 xl:grid-cols-6">
        <div className="search-stack xl:col-span-2">
          <label className="field">
            <span>Wyszukiwarka</span>
            <input
              ref={searchInputRef}
              value={draft.query}
              onChange={(event) => handleQueryChange(event.target.value)}
              placeholder={variant === "asset" && draft.kind === "etf" && draft.fundType === "ETC" ? "Np. SGLD, 4GLD (złoto), PHAG (srebro)" : getSearchPlaceholder(searchMode)}
            />
            {isQuoteLoading ? <small className="field-note">Pobieram kurs...</small> : null}
            {isEtfSearch && !hasActiveSearchText && !selectedEtfListing ? (
              <small className="field-note">
                Wpisz ticker, nazwę, FIGI lub ISIN, aby wybrać konkretne notowanie.
              </small>
            ) : null}
            {!isSearching && activeSelectedEtfListing ? (
              <small className="field-note etf-selected-listing">
                Wybrany listing: {getListingLabel(selectedEtfListing)}
              </small>
            ) : !isSearching && draft.symbol ? (
              <small className="field-note">{forexPair ? `Wybrana para: ${forexPair.base}/${forexPair.quote}` : `Wybrany ticker: ${draft.symbol}${isPrefilled ? " (z Twojej pozycji). Aby wybrać inny walor, wpisz go w wyszukiwarce." : ""}`}</small>
            ) : null}
            {!hasActiveSearchText && searchError ? (
              <small className="field-note field-note-error">{searchError}</small>
            ) : null}
            {quoteError ? (
              <small className="field-note field-note-error">{quoteError}</small>
            ) : null}
            {watchlistError ? (
              <small className="field-note field-note-error">{watchlistError}</small>
            ) : null}
          </label>

        </div>

        <label className="field">
          <span>Ticker / symbol</span>
          <input
            value={draft.symbol}
            onChange={(event) => handleSymbolChange(event.target.value)}
            placeholder="AAPL / XTB / VWCE"
          />
        </label>

        <label className="field">
          <span>{variant === "cfd" ? "Wolumen (loty)" : "Ilość"}</span>
          <input
            type="number"
            min="0"
            step={draft.kind === "crypto" ? "any" : "0.0001"}
            value={draft.quantityInput}
            onChange={(event) =>
              onDraftChange({
                ...draft,
                quantityInput: event.target.value,
                quantity: parseNumericInput(event.target.value),
              })
            }
          />
        </label>

        <label className="field">
          <span>{forexPair ? `Kurs transakcji (${forexPair.quote} za 1 ${forexPair.base})` : `Cena transakcji (1 szt, ${priceCurrency})`}</span>
          <input
            type="number"
            min="0"
            step={draft.kind === "crypto" ? "any" : "0.0001"}
            value={draft.purchasePriceInput}
            onChange={(event) =>
              onDraftChange({
                ...draft,
                purchasePriceInput: event.target.value,
                purchasePrice: parseNumericInput(event.target.value),
              })
            }
          />
        </label>

        <label className="field">
          <span>Data transakcji</span>
          <input
            type="date"
            value={draft.purchaseDate}
            onChange={(event) =>
              onDraftChange({
                ...draft,
                purchaseDate: event.target.value,
              })
            }
          />
        </label>
      </div>

      {shouldShowSearchPanel ? (
        <div className="mt-4">
          <div
            className={
              isEtfSearch
                ? "search-stack-panel search-stack-panel-prominent etf-search-stack-panel"
                : "search-stack-panel search-stack-panel-prominent"
            }
          >
            <div className="search-panel-header">
              <p className="search-panel-title">Sugestie</p>
              {hasSearchResults ? (
                <span className="search-panel-count">
                  {isEtfSearch
                    ? presentedEtfGroups.length === groupedEtfResults.length
                      ? `${presentedEtfGroups.length} funduszy`
                      : `${presentedEtfGroups.length} z ${groupedEtfResults.length}`
                    : results.length}
                </span>
              ) : null}
            </div>

            {hasActiveSearchText && isSearching ? (
              <p className="field-note">
                {isEtfSearch ? "Wyszukuję instrumenty ETF..." : "Szukam wyników..."}
              </p>
            ) : null}

            {isEtfSearch && !hasActiveSearchText && !isSearching && !hasSearchResults ? (
              <p className="field-note">Wpisz ticker, nazwę, FIGI lub ISIN, aby znaleźć ETF.</p>
            ) : null}

            {hasActiveSearchText && searchError ? (
              <p className="field-note field-note-error">{searchError}</p>
            ) : null}

            {!isSearching && hasActiveSearchText && !hasReachedMinimumSearchLength ? (
              <p className="field-note">
                Wpisz min. {minimumSearchLength} znaki, aby zobaczyć wyniki.
              </p>
            ) : null}

            {!isSearching &&
            hasReachedMinimumSearchLength &&
            !hasSearchResults &&
            !searchError ? (
              <p className="field-note">
                {isEtfSearch ? "Nie znaleziono pasujących ETF-ów." : "Brak wyników"}
              </p>
            ) : null}

            {isEtfSearch && groupedEtfResults.length > 0 ? (
              <div className="etf-search-groups" aria-label="Wyniki ETF">
                {presentedEtfGroups.map((group) => {
                  const isExpanded = expandedEtfGroupId === group.id;
                  const listingsId = `etf-listings-${group.id}`;

                  return (
                    <section className="etf-search-group" key={group.id}>
                      <button
                        type="button"
                        className={
                          isExpanded
                            ? "etf-search-group-toggle is-expanded"
                            : "etf-search-group-toggle"
                        }
                        onClick={() => handleEtfGroupToggle(group.id)}
                        aria-expanded={isExpanded}
                        aria-controls={listingsId}
                      >
                        <span className="etf-search-group-heading">
                          <span className="etf-search-group-title" title={group.name}>
                            {group.name}
                          </span>
                          <span className="etf-search-group-copy">
                            Fundusz / share class
                          </span>
                        </span>
                        <span className="etf-search-group-meta">
                          <span className="etf-type-label">ETF</span>
                          <span className="etf-listing-count">
                            {formatEtfListingCount(group.listings.length)}
                          </span>
                        </span>
                        <span className="etf-search-group-chevron" aria-hidden="true">
                          {isExpanded ? "−" : "+"}
                        </span>
                      </button>

                      {isExpanded ? (
                        <div className="etf-listing-inset" id={listingsId}>
                          <div className="etf-listing-inset-header">
                            <span>Wybierz konkretne notowanie</span>
                            <span>{formatEtfListingCount(group.listings.length)}</span>
                          </div>
                          <p className="etf-expanded-fund-name">{group.name}</p>
                          <div className="etf-listing-list" role="list">
                            {group.listings.map((listing) => {
                              const listingLabel = getListingLabel(listing);
                              const isSelected =
                                activeSelectedEtfListing &&
                                selectedEtfListing?.listingId === listing.listingId;
                              const isVenueUnconfirmed =
                                listing.subtitle === "Rynek do potwierdzenia" &&
                                Boolean(listing.exchangeCode);

                              return (
                                <div key={listing.listingId} role="listitem">
                                  <button
                                    type="button"
                                    className={
                                      isSelected
                                        ? "etf-listing-choice is-selected"
                                        : "etf-listing-choice"
                                    }
                                    onClick={() => handleEtfListingPick(listing)}
                                    aria-label={`Wybierz listing: ${listingLabel}`}
                                    aria-pressed={isSelected}
                                  >
                                    <span className="etf-listing-choice-content">
                                      <span className="etf-listing-choice-main">{listingLabel}</span>
                                      {isVenueUnconfirmed ? (
                                        <span className="etf-listing-technical-meta">
                                          Kod OpenFIGI: {listing.exchangeCode}
                                        </span>
                                      ) : null}
                                    </span>
                                    {listing.priceStatus === "unavailable" ? (
                                      <span className="etf-listing-price-status">
                                        Brak aktualnego kursu
                                      </span>
                                    ) : null}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </section>
                  );
                })}
              </div>
            ) : results.length > 0 ? (
              <div className="search-result-list search-result-list-prominent">
                {results.map((result) => {
                  const isWatchlistEligible = isWatchlistEligibleGpwResult(result);
                  const watchlistKey = isWatchlistEligible
                    ? getGpwWatchlistCanonicalKey(result.symbol)
                    : "";
                  const isWatchlisted = Boolean(watchlistKey && watchlistKeys?.has(watchlistKey));

                  return (
                    <div
                      key={`${result.symbol}-${result.providerId ?? "none"}`}
                      className="search-result-card search-result-card-prominent search-result-card-with-watch"
                    >
                      <button
                        type="button"
                        className="search-result-select text-left"
                        onClick={() => onPickResult(result)}
                      >
                        <TruncatedText as="p" className="search-result-title" text={result.name} />
                        <p className="search-result-meta">{result.symbol}</p>
                      </button>
                      {isWatchlistEligible && onToggleWatchlist ? (
                        <button
                          type="button"
                          className={isWatchlisted ? "watchlist-toggle is-watched" : "watchlist-toggle"}
                          onClick={() => onToggleWatchlist(result)}
                          disabled={isWatchlistTogglePending}
                          aria-pressed={isWatchlisted}
                          aria-label={isWatchlisted ? `Usuń ${result.name} z obserwowanych` : `Dodaj ${result.name} do obserwowanych`}
                          title={isWatchlisted ? "Usuń z obserwowanych" : "Dodaj do obserwowanych"}
                        >
                          <span aria-hidden="true">{isWatchlisted ? "★" : "☆"}</span>
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {shouldShowLastAdded && lastAddedResult ? (
        <div className="mt-4 max-w-xl">
          <p className="eyebrow">Ostatnio dodane</p>
          <button
            type="button"
            className="result-card mt-3 w-full text-left"
            onClick={() => onReuseLastAddedResult(lastAddedResult)}
          >
            <TruncatedText as="p" className="result-title" text={lastAddedResult.name} />
            <p className="result-meta">{lastAddedResult.symbol}</p>
          </button>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_1fr_1fr_auto_auto]">
        <CurrencyPicker
          label="Waluta zakupu / konta"
          value={draft.purchaseCurrency}
          currencies={currencyOptions}
          onChange={(currency) =>
            onDraftChange({
              ...draft,
              purchaseCurrency: currency,
            })
          }
        />

        <CurrencyPicker
          label="Waluta instrumentu / ceny"
          value={draft.marketCurrency}
          currencies={currencyOptions}
            onChange={(currency) =>
              onDraftChange({
                ...draft,
                marketCurrency: currency,
                marketCurrencyConfirmed: true,
                instrumentIdentity:
                  draft.kind === "etf" && draft.instrumentIdentity
                    ? {
                        ...draft.instrumentIdentity,
                        currency,
                      }
                    : draft.instrumentIdentity,
              })
            }
        />

        <label className="field">
          <span>Prowizja w PLN</span>
          <input
            type="number"
            min="0"
            step="0.01"
            value={draft.feePln}
            onChange={(event) =>
              onDraftChange({
                ...draft,
                feePln: Number(event.target.value),
              })
            }
          />
        </label>

        {targetPortfolios && onTargetPortfolioChange ? (
          <div className="xl:col-span-full">
            <PortfolioTargetSelector
              portfolios={targetPortfolios}
              value={targetPortfolioId ?? ""}
              onChange={onTargetPortfolioChange}
              disabled={isTargetPortfolioPending || isBuyPending}
              id="asset-target-portfolio"
            />
          </div>
        ) : null}

        <button
          // Opening a short is a sale, so there the colours change places: green still buys.
          className={`transaction-button transaction-button-compact ${variant === "short" ? "transaction-button-sell" : "transaction-button-buy"} self-end`}
          type="button"
          onClick={onBuySubmit}
          disabled={(!isCashSettledPosition && isQuoteLoading) || isBuyPending}
          aria-busy={isBuyPending}
        >
          {isBuyPending
            ? "Zapisuję…"
            : isQuoteLoading && !isCashSettledPosition
              ? "Pobieram kurs..."
              : variant === "short"
                ? "Sprzedaj krótko"
                : variant === "cfd"
                  ? isShort ? "Otwórz pozycję short" : "Otwórz pozycję long"
                  : "Kup"}
        </button>

        <button
          className={`transaction-button transaction-button-compact ${variant === "short" ? "transaction-button-buy" : "transaction-button-sell"} self-end`}
          type="button"
          onClick={onSellSubmit}
          disabled={isBuyPending || isTargetPortfolioPending}
        >
          {variant === "short" ? "Odkup (zamknij)" : variant === "cfd" ? "Zamknij pozycję" : "Sprzedaj"}
        </button>

        {isBuyPending ? (
          <p className="asset-submit-feedback" role="status" aria-live="polite">
            Dodaję pozycję do portfela…
          </p>
        ) : null}
      </div>

      {successMessage ? (
        <p className="field-note tone-positive mt-4" role="status" aria-live="polite">
          {successMessage}
        </p>
      ) : null}
    </section>
  );
}
