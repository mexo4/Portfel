import { keepChosenInstrumentType } from "@/lib/instrument-classification";
import type {
  AuthenticatedUser,
  AssetKind,
  AssetQuote,
  AssetSearchMode,
  AssetSearchResult,
  EtfListing,
  EtfSearchGroup,
  BenchmarkComparison,
  BenchmarkInvestment,
  BondRedemptionQuote,
  BondSwapQuote,
  FxRates,
  CashHistoryEntry,
  CurrencyCode,
  PortfolioAccount,
  PortfolioAsset,
  PortfolioBook,
  PortfolioDividend,
  PortfolioEngineSnapshot,
  PortfolioOperation,
  PortfolioAccountType,
  InvestmentPortfolio,
  PortfolioBenchmarkDefinition,
  PortfolioHistoryResponse,
  PortfolioHistoryScope,
  PortfolioRealizedAdjustment,
  PortfolioSale,
  QuoteProvider,
  SubscriptionPlan,
  TreasuryBondQuote,
  TreasuryBondSeries,
  UserProfile,
} from "@/types/portfolio";
import { getCfdQuoteSource, type CfdReference } from "@/lib/cfd";
import { isGpwSymbol } from "@/lib/ticker";
import type { CorporateEventsResponse, CorporateEventType } from "@/lib/corporate-events";
import type { DashboardScopeLayouts } from "@/lib/dashboard-layout";
import type { WatchlistItem, WatchlistItemInput } from "@/lib/watchlist";
import type { PerformanceMetricId } from "@/lib/performance-preferences";
import type { EspiFeedResponse, EspiIssuerSuggestion, EspiReport } from "@/lib/espi";
import type { RiskFreeRatePoint } from "@/lib/portfolio-risk-analytics";
import type { AccountSecuritySettings } from "@/lib/security-settings";

type SearchParams = {
  query: string;
  kind: AssetKind;
  mode?: AssetSearchMode;
  signal?: AbortSignal;
};

type QuoteRequest = Pick<
  PortfolioAsset,
  "symbol" | "kind" | "marketCurrency" | "provider" | "providerId" | "priceScale"
> & {
  purchaseDate?: string;
  instrumentType?: PortfolioAsset["instrumentType"];
  /** A CFD's trade prices; a quote source that must fit them is used only then. */
  cfdReferences?: CfdReference[];
};

export class ApiError extends Error {
  status: number;
  payload: unknown;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

const requestJson = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  const headers = new Headers(init?.headers);

  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(url, {
    cache: "no-store",
    credentials: "same-origin",
    ...init,
    headers,
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String(payload.error)
        : "Request failed";
    throw new ApiError(message, response.status, payload);
  }

  return (await response.json()) as T;
};

export type FxRateQuality = {
  status: "confirmed" | "historically-carried" | "stale" | "fallback" | "unavailable";
  source: string;
  asOf: string | null;
};

export type FxRatesResponse = {
  rates: FxRates;
  fetchedAt: string;
  quality?: Partial<Record<CurrencyCode, FxRateQuality>>;
  /** Today's request only: each currency's rate at the previous session, when known. */
  previousRates?: Partial<FxRates>;
};

const fxRequestsInFlight = new Map<string, Promise<FxRatesResponse>>();

type EtfSearchErrorPayload = {
  code?: unknown;
};

const isAbortError = (error: unknown) =>
  (error instanceof DOMException && error.name === "AbortError") ||
  (typeof error === "object" && error !== null && "name" in error && error.name === "AbortError");

const getEtfSearchErrorMessage = (status: number, payload: EtfSearchErrorPayload | null) => {
  const code = typeof payload?.code === "string" ? payload.code : "";

  if (status === 429 || code === "rate_limit") {
    return "Limit wyszukiwania został chwilowo wykorzystany. Spróbuj ponownie za moment.";
  }

  if (code === "configuration" || code === "invalid_credentials") {
    return "Wyszukiwanie ETF jest obecnie niedostępne.";
  }

  if (code === "network" || code === "timeout") {
    return "Nie udało się połączyć z usługą wyszukiwania ETF.";
  }

  return "Nie udało się wyszukać ETF-ów. Spróbuj ponownie.";
};

/**
 * ETF discovery has its own error contract.  It must never pass an HTML
 * response, browser transport error or provider detail through to the UI.
 */
const requestEtfSearch = async (url: string, signal?: AbortSignal) => {
  let response: Response;

  try {
    response = await fetch(url, {
      cache: "no-store",
      credentials: "same-origin",
      signal,
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    throw new ApiError("Nie udało się połączyć z usługą wyszukiwania ETF.", 0, null);
  }

  const body = await response.text();
  let payload: unknown = null;

  if (body.trim()) {
    try {
      payload = JSON.parse(body) as unknown;
    } catch {
      payload = null;
    }
  }

  const errorPayload =
    payload !== null && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as EtfSearchErrorPayload)
      : null;

  if (!response.ok) {
    throw new ApiError(
      getEtfSearchErrorMessage(response.status, errorPayload),
      response.status,
      payload
    );
  }

  if (
    payload === null ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !("groups" in payload) ||
    !Array.isArray(payload.groups)
  ) {
    throw new ApiError("Nie udało się wyszukać ETF-ów. Spróbuj ponownie.", 502, null);
  }

  return payload.groups as EtfSearchGroup[];
};

export const searchAssets = async ({ query, kind, mode, signal }: SearchParams) => {
  const params = new URLSearchParams({
    q: query,
    kind,
  });

  if (mode) {
    params.set("mode", mode);
  }

  const data = await requestJson<{ results: AssetSearchResult[] }>(
    `/api/search?${params.toString()}`,
    { signal }
  );

  return data.results;
};

export const searchEtfInstruments = async ({ query, signal }: Pick<SearchParams, "query" | "signal">) => {
  const params = new URLSearchParams({ q: query });
  return requestEtfSearch(`/api/etf/search?${params.toString()}`, signal);
};

export const fetchCorporateEvents = async ({
  portfolioId,
  portfolioIds,
  instrumentId,
  days = 60,
  meetingDays,
  reportDays,
  eventTypes,
  signal,
}: {
  portfolioId: string;
  portfolioIds?: string[];
  instrumentId?: string;
  days?: number;
  meetingDays?: number;
  reportDays?: number;
  eventTypes?: CorporateEventType[];
  signal?: AbortSignal;
}) => {
  const params = new URLSearchParams({
    portfolio: portfolioId,
    days: String(days),
  });
  if (portfolioIds?.length) params.set("portfolioIds", portfolioIds.join(","));
  if (meetingDays !== undefined) params.set("meetingDays", String(meetingDays));
  if (reportDays !== undefined) params.set("reportDays", String(reportDays));

  if (instrumentId) {
    params.set("instrumentId", instrumentId);
  }
  for (const eventType of eventTypes ?? []) {
    params.append("eventType", eventType);
  }

  return requestJson<CorporateEventsResponse>(
    `/api/corporate-events?${params.toString()}`,
    { signal }
  );
};

export const fetchGeneralMeetings = async ({
  scope = "all",
  days = 180,
  signal,
}: {
  scope?: import("@/lib/corporate-events").GeneralMeetingScope;
  days?: number;
  signal?: AbortSignal;
}) => {
  const params = new URLSearchParams({ scope, days: String(days) });
  return requestJson<import("@/lib/corporate-events").GeneralMeetingsResponse>(
    `/api/general-meetings?${params.toString()}`,
    { signal }
  );
};

export const fetchGpwReports = async ({
  scope = "all",
  days = 365,
  portfolioId,
  portfolioIds,
  signal,
}: {
  scope?: import("@/lib/corporate-events").GeneralMeetingScope;
  days?: number;
  portfolioId?: string;
  portfolioIds?: string[];
  signal?: AbortSignal;
}) => {
  const params = new URLSearchParams({ scope, days: String(days) });
  if (portfolioId) params.set("portfolio", portfolioId);
  if (portfolioIds?.length) params.set("portfolioIds", portfolioIds.join(","));
  return requestJson<import("@/lib/corporate-events").ReportCalendarResponse>(
    `/api/gpw-reports?${params.toString()}`,
    { signal }
  );
};

export const fetchDividendCalendar = async ({
  scope = "all",
  signal,
}: {
  scope?: import("@/lib/corporate-events").DividendCalendarScope;
  signal?: AbortSignal;
}) => {
  const params = new URLSearchParams({ scope });
  return requestJson<import("@/lib/corporate-events").DividendCalendarResponse>(
    `/api/dividend-calendar?${params.toString()}`,
    { signal }
  );
};

export const fetchWatchlist = async (signal?: AbortSignal) =>
  requestJson<{ items: WatchlistItem[] }>("/api/watchlist", { signal });

export const addWatchlistItem = async (item: WatchlistItemInput) =>
  requestJson<{ item: WatchlistItem }>("/api/watchlist", {
    method: "POST",
    body: JSON.stringify({ item }),
  });

export const removeWatchlistItem = async (canonicalKey: string) =>
  requestJson<{ removed: boolean }>(
    `/api/watchlist?${new URLSearchParams({ key: canonicalKey }).toString()}`,
    { method: "DELETE" }
  );

export const fetchPerformancePreferences = async (signal?: AbortSignal) =>
  requestJson<{ visibleMetrics: PerformanceMetricId[]; revision: number; updatedAt: string | null }>(
    "/api/performance-preferences",
    { signal }
  );

export const savePerformancePreferences = async (visibleMetrics: PerformanceMetricId[]) =>
  requestJson<{ visibleMetrics: PerformanceMetricId[]; revision: number; updatedAt: string | null }>(
    "/api/performance-preferences",
    { method: "PUT", body: JSON.stringify({ visibleMetrics }) }
  );

export type DashboardLayoutResponse = {
  scopeKey: string;
  layouts: DashboardScopeLayouts;
  revision: number;
  updatedAt: string | null;
  inheritedFromLegacy?: boolean;
};

export const fetchDashboardLayout = async (scopeKey = "all", signal?: AbortSignal) =>
  requestJson<DashboardLayoutResponse>(
    `/api/dashboard-layout?${new URLSearchParams({ scope: scopeKey }).toString()}`,
    { signal }
  );

export const saveDashboardLayout = async (scopeKey: string, layouts: DashboardScopeLayouts) =>
  requestJson<DashboardLayoutResponse>(
    `/api/dashboard-layout?${new URLSearchParams({ scope: scopeKey }).toString()}`,
    {
    method: "PUT",
      body: JSON.stringify({ layouts }),
    }
  );

export const resolveEtfListingPrice = async (listing: EtfListing) => {
  const data = await requestJson<{ listing: EtfListing }>(
    "/api/instruments/etf/resolve-price",
    {
      method: "POST",
      body: JSON.stringify({ listing }),
    }
  );

  return data.listing;
};

export const fetchQuotePreview = async (request: QuoteRequest) => {
  const params = new URLSearchParams({
    symbol: request.symbol,
    kind: request.kind,
    marketCurrency: request.marketCurrency,
    provider: request.provider,
  });

  if (request.providerId) {
    params.set("providerId", request.providerId);
  }

  if (getCfdQuoteSource(request)) {
    params.set("cfd", "1");
    for (const reference of request.cfdReferences ?? []) params.append("ref", `${reference.date}@${reference.price}`);
  }

  if (request.purchaseDate) {
    params.set("purchaseDate", request.purchaseDate);
  }

  if (typeof request.priceScale === "number" && Number.isFinite(request.priceScale)) {
    params.set("priceScale", String(request.priceScale));
  }

  try {
    const data = await requestJson<{ quote: AssetQuote }>(
      `/api/quote?${params.toString()}`
    );
    return data.quote;
  } catch {
    return null;
  }
};

export const fetchAssetQuote = fetchQuotePreview;

export const fetchTreasuryBondSeries = async ({
  code,
  purchaseDate,
}: {
  code: string;
  purchaseDate: string;
}) => {
  const params = new URLSearchParams({
    code,
    purchaseDate,
  });

  return requestJson<{
    series: TreasuryBondSeries;
    quote: TreasuryBondQuote;
  }>(`/api/bonds/series?${params.toString()}`);
};

export const fetchTreasuryBondRedemption = async ({
  code,
  purchaseDate,
  requestDate,
  quantity,
  accountType = "STANDARD",
}: {
  code: string;
  purchaseDate: string;
  requestDate: string;
  quantity: number;
  accountType?: PortfolioAccountType;
}) => {
  const params = new URLSearchParams({
    code,
    purchaseDate,
    requestDate,
    quantity: String(quantity),
    accountType,
  });

  return requestJson<{
    redemption: BondRedemptionQuote;
  }>(`/api/bonds/redemption?${params.toString()}`);
};

export const fetchTreasuryBondSwap = async ({
  sourceRedemption,
  targetCode,
  targetQuantity,
}: {
  sourceRedemption: BondRedemptionQuote;
  targetCode: string;
  targetQuantity: number;
}) => {
  return requestJson<{
    swap: BondSwapQuote;
  }>("/api/bonds/swap", {
    method: "POST",
    body: JSON.stringify({
      sourceRedemption,
      targetCode,
      targetQuantity,
    }),
  });
};

export type QuoteRefreshProgress = {
  completed: number;
  total: number;
};

export type PortfolioQuoteRefreshResult = {
  assets: PortfolioAsset[];
  total: number;
  missing: number;
};

const isUsableAssetQuote = (quote: AssetQuote | null | undefined): quote is AssetQuote =>
  Boolean(
    quote &&
      typeof quote.price === "number" &&
      Number.isFinite(quote.price) &&
      quote.price > 0 &&
      typeof quote.symbol === "string" &&
      quote.symbol.trim() &&
      typeof quote.marketCurrency === "string" &&
      quote.marketCurrency.trim() &&
      typeof quote.fetchedAt === "string" &&
      Number.isFinite(Date.parse(quote.fetchedAt))
  );

const getStoredQuoteFetchedAt = (asset: PortfolioAsset) =>
  asset.latestPriceFetchedAt ?? asset.lastUpdatedAt;

const getStoredQuoteMarketTimestamp = (asset: PortfolioAsset) =>
  asset.latestPriceMarketTimestamp;

const hasUsableStoredUnitPrice = (asset: PortfolioAsset) =>
  typeof asset.latestPrice === "number" &&
  Number.isFinite(asset.latestPrice) &&
  asset.latestPrice > 0;

export const countAssetsWithoutUsableQuote = (assets: PortfolioAsset[]) =>
  assets.filter(
    (asset) =>
      asset.instrumentType !== "CFD" &&
      asset.instrumentType !== "OTHER" &&
      !hasUsableStoredUnitPrice(asset)
  ).length;

/**
 * A provider can legitimately return the same market quote again.  Treating
 * a new HTTP fetch timestamp as a new quote caused the dashboard to rebuild
 * every portfolio, chart fallback and quote-snapshot payload on each polling
 * interval.  `fetchedAt` deliberately is not part of this comparison: it is
 * not a market-data change, and must not make an unchanged quote look newer.
 */
export const hasSameStoredQuoteSnapshot = (
  current: PortfolioAsset,
  next: PortfolioAsset
) =>
  current.symbol === next.symbol &&
  current.name === next.name &&
  current.latestPrice === next.latestPrice &&
  (current.priceSource ?? "AUTOMATIC") === (next.priceSource ?? "AUTOMATIC") &&
  current.latestPriceDate === next.latestPriceDate &&
  current.latestPriceMarketTimestamp === next.latestPriceMarketTimestamp &&
  current.previousClose === next.previousClose &&
  current.marketCurrency === next.marketCurrency &&
  current.provider === next.provider &&
  current.providerId === next.providerId &&
  current.priceScale === next.priceScale &&
  current.instrumentType === next.instrumentType &&
  JSON.stringify(current.bondMeta ?? null) === JSON.stringify(next.bondMeta ?? null);

const keepExistingAssetForUnchangedQuote = (
  current: PortfolioAsset,
  next: PortfolioAsset
) => (hasSameStoredQuoteSnapshot(current, next) ? current : next);

/**
 * The previous close that goes with a new price. A quote without one keeps the stored one only for
 * the same session: a close from an older session made a fresh price look like a move of several
 * days (the stored 27.11 close next to the 3.12 price, when a source stopped sending it).
 */
export const getPreviousCloseForQuote = (
  stored: { latestPriceDate?: string; previousClose?: number },
  quote: { priceDate?: string; previousClose?: number }
) => quote.previousClose ??
  (quote.priceDate && stored.latestPriceDate && quote.priceDate === stored.latestPriceDate ? stored.previousClose : undefined);

/**
 * Quote refresh updates market data, not the user's stored instrument
 * identity.  Polish equities are particularly sensitive because a bare
 * ticker can collide with an unrelated US listing (for example DIA).
 */
export const mergeQuoteIntoPortfolioAsset = (
  asset: PortfolioAsset,
  quote: AssetQuote | null | undefined
): PortfolioAsset => {
  // Manual overrides belong to one user's portfolio and must not be replaced
  // by an automatic provider response until the override is explicitly cleared.
  if (asset.priceSource === "MANUAL") return asset;

  // A failed, malformed or zero-valued response must never replace the last
  // known good price. This is the client-side half of stale-while-revalidate.
  if (!isUsableAssetQuote(quote)) {
    return asset;
  }

  if (asset.instrumentType === "CFD") {
    // A CFD takes only the price and its times: its ticker is the broker's, and a share with the
    // same letters must not rename it or change its source.
    if (!getCfdQuoteSource(asset)) return asset;
    return keepExistingAssetForUnchangedQuote(asset, {
      ...asset,
      priceSource: "AUTOMATIC",
      latestPrice: quote.price,
      latestPriceDate: quote.priceDate ?? asset.latestPriceDate,
      latestPriceMarketTimestamp: quote.marketTimestamp ?? asset.latestPriceMarketTimestamp,
      latestPriceFetchedAt: quote.fetchedAt,
      previousClose: quote.previousClose,
      lastUpdatedAt: quote.fetchedAt,
    });
  }

  const isGpwStock =
    asset.kind === "stock" &&
    (isGpwSymbol(asset.symbol) || asset.marketCurrency === "PLN");

  if (isGpwStock) {
    // A USD response cannot be a quote for the persisted GPW identity.  Do
    // not write its price, name, provider or currency into local state.
    if (quote.marketCurrency !== "PLN") {
      return asset;
    }

    return keepExistingAssetForUnchangedQuote(asset, {
      ...asset,
      priceSource: "AUTOMATIC",
      latestPrice: quote.price,
      latestPriceDate: quote.priceDate ?? asset.latestPriceDate,
      latestPriceMarketTimestamp:
        quote.marketTimestamp ?? asset.latestPriceMarketTimestamp,
      latestPriceFetchedAt: quote.fetchedAt,
      previousClose: getPreviousCloseForQuote(asset, quote),
      lastUpdatedAt: quote.fetchedAt,
      instrumentType: keepChosenInstrumentType(asset.instrumentType, quote.instrumentType),
    });
  }

  return keepExistingAssetForUnchangedQuote(asset, {
    ...asset,
    priceSource: "AUTOMATIC",
    symbol: quote.symbol,
    latestPrice: quote.price,
    latestPriceDate: quote.priceDate ?? asset.latestPriceDate,
    latestPriceMarketTimestamp:
      quote.marketTimestamp ?? asset.latestPriceMarketTimestamp,
    latestPriceFetchedAt: quote.fetchedAt,
    previousClose: getPreviousCloseForQuote(asset, quote),
    marketCurrency: quote.marketCurrency,
    provider: quote.provider,
    providerId: quote.providerId ?? asset.providerId,
    priceScale: quote.priceScale ?? asset.priceScale,
    bondMeta: quote.bondMeta ?? asset.bondMeta,
    lastUpdatedAt: quote.fetchedAt,
    name: quote.name ?? asset.name,
    instrumentType: keepChosenInstrumentType(asset.instrumentType, quote.instrumentType),
  });
};

/**
 * Applies a completed refresh to the state that is current at commit time.
 * A request may have started from an older React snapshot, so this helper
 * refuses to replace a newer last-known-good quote with an older or malformed
 * snapshot. Instrument identity protection stays in mergeQuoteIntoPortfolioAsset.
 */
export const applyRefreshedPortfolioAssetSnapshot = (
  current: PortfolioAsset,
  refreshed: PortfolioAsset | undefined
): PortfolioAsset => {
  if (current.priceSource === "MANUAL" || !refreshed || !hasUsableStoredUnitPrice(refreshed)) {
    return current;
  }

  const refreshedAt = getStoredQuoteFetchedAt(refreshed);
  const currentAt = getStoredQuoteFetchedAt(current);
  const refreshedMarketAt = getStoredQuoteMarketTimestamp(refreshed);
  const currentMarketAt = getStoredQuoteMarketTimestamp(current);
  const refreshedMarketTime = refreshedMarketAt
    ? Date.parse(refreshedMarketAt)
    : Number.NaN;
  const currentMarketTime = currentMarketAt ? Date.parse(currentMarketAt) : Number.NaN;
  const refreshedTime = refreshedAt ? Date.parse(refreshedAt) : Number.NaN;
  const currentTime = currentAt ? Date.parse(currentAt) : Number.NaN;

  if (
    hasUsableStoredUnitPrice(current) &&
    ((Number.isFinite(currentMarketTime) &&
      (!Number.isFinite(refreshedMarketTime) || refreshedMarketTime < currentMarketTime)) ||
      (!Number.isFinite(currentMarketTime) &&
        (!Number.isFinite(refreshedTime) ||
          (Number.isFinite(currentTime) && refreshedTime < currentTime))))
  ) {
    return current;
  }

  const merged = mergeQuoteIntoPortfolioAsset(current, {
    symbol: refreshed.symbol,
    price: refreshed.latestPrice!,
    marketCurrency: refreshed.marketCurrency,
    provider: refreshed.provider,
    providerId: refreshed.providerId,
    priceScale: refreshed.priceScale,
    name: refreshed.name,
    fetchedAt: refreshedAt ?? new Date().toISOString(),
    priceDate: refreshed.latestPriceDate,
    marketTimestamp: refreshed.latestPriceMarketTimestamp,
    previousClose: refreshed.previousClose,
    bondMeta: refreshed.bondMeta,
    instrumentType: refreshed.instrumentType,
  });

  return hasSameStoredQuoteSnapshot(current, merged) ? current : merged;
};

export const refreshPortfolioQuotesWithProgress = async (
  assets: PortfolioAsset[],
  onProgress?: (progress: QuoteRefreshProgress) => void
): Promise<PortfolioQuoteRefreshResult> => {
  const quoteRequestKey = (asset: PortfolioAsset) =>
    [
      asset.instrumentType === "CFD" ? "cfd" : "",
      asset.kind,
      asset.symbol,
      asset.marketCurrency,
      asset.provider,
      asset.providerId ?? "",
      asset.priceScale ?? "",
    ].join(":");
  const assetsByQuoteKey = new Map<string, PortfolioAsset>();
  // Every lot's opening price goes with a CFD's request, to compare its quote source with.
  const cfdReferencesByKey = new Map<string, CfdReference[]>();

  assets
    .filter(
      (asset) => (asset.instrumentType !== "CFD" || getCfdQuoteSource(asset) !== null) &&
        asset.instrumentType !== "OTHER" && asset.priceSource !== "MANUAL"
    )
    .forEach((asset) => {
    const key = quoteRequestKey(asset);

    if (asset.instrumentType === "CFD" && asset.purchasePrice > 0) {
      cfdReferencesByKey.set(key, [...(cfdReferencesByKey.get(key) ?? []), { date: asset.purchaseDate, price: asset.purchasePrice }]);
    }

    if (!assetsByQuoteKey.has(key)) {
      assetsByQuoteKey.set(key, asset);
    }
  });

  const quoteRequests = Array.from(assetsByQuoteKey.entries());
  const quotesByKey = new Map<string, AssetQuote | null>();
  let nextRequestIndex = 0;
  let completed = 0;
  let missing = 0;
  const workerCount = Math.min(6, quoteRequests.length);

  onProgress?.({ completed, total: quoteRequests.length });

  const refreshNextQuote = async () => {
    while (nextRequestIndex < quoteRequests.length) {
      const requestIndex = nextRequestIndex;
      nextRequestIndex += 1;
      const [key, asset] = quoteRequests[requestIndex];
      const responseQuote = await fetchAssetQuote({ ...asset, cfdReferences: cfdReferencesByKey.get(key) });
      const quote = isUsableAssetQuote(responseQuote) ? responseQuote : null;
      quotesByKey.set(key, quote);

      if (!quote) {
        missing += 1;
      }

      completed += 1;
      onProgress?.({ completed, total: quoteRequests.length });
    }
  };

  await Promise.all(Array.from({ length: workerCount }, refreshNextQuote));

  return {
    assets: assets.map((asset) => {
      const quote = quotesByKey.get(quoteRequestKey(asset));

      return mergeQuoteIntoPortfolioAsset(asset, quote);
    }),
    total: quoteRequests.length,
    missing,
  };
};

export const refreshPortfolioQuotes = async (assets: PortfolioAsset[]) =>
  (await refreshPortfolioQuotesWithProgress(assets)).assets;

export const fetchFxRates = async (codes?: string[], date?: string, historicalOnly = false) => {
  const params = new URLSearchParams();

  if (codes && codes.length > 0) {
    params.set("codes", codes.join(","));
  }

  if (date) {
    params.set("date", date);
  }
  if (historicalOnly) {
    params.set("historicalOnly", "1");
  }

  const url = `/api/fx${params.size > 0 ? `?${params.toString()}` : ""}`;
  const existing = fxRequestsInFlight.get(url);
  if (existing) {
    return existing;
  }

  const request = requestJson<FxRatesResponse>(url).finally(() => {
    fxRequestsInFlight.delete(url);
  });
  fxRequestsInFlight.set(url, request);
  return request;
};

/** NBP rates of one currency from a day until today, for the cost of purchases at their own day's rate. */
export const fetchBaseRateHistory = (code: string, from: string) =>
  requestJson<{ code: string; points: Array<{ date: string; rate: number }> }>(
    `/api/fx/history?${new URLSearchParams({ code, from }).toString()}`
  );

export const saveUserProfile = async (profile: UserProfile) => {
  const data = await requestJson<{ user: AuthenticatedUser; profile: UserProfile }>(
    "/api/profile",
    {
      method: "PUT",
      body: JSON.stringify({ profile }),
    }
  );

  return data;
};

export const savePortfolioState = async ({
  assets,
  sales,
  realizedAdjustments,
  portfolios,
  activePortfolioId,
  portfolioRevision,
}: {
  assets?: PortfolioAsset[];
  sales?: PortfolioSale[];
  realizedAdjustments?: PortfolioRealizedAdjustment[];
  portfolios?: InvestmentPortfolio[];
  activePortfolioId?: string;
  portfolioRevision?: number;
}) => {
  const body = JSON.stringify(
    portfolios
      ? { portfolios, activePortfolioId, portfolioRevision }
      : {
          assets: assets ?? [],
          sales: sales ?? [],
          realizedAdjustments: realizedAdjustments ?? [],
          portfolioRevision,
        }
  );
  const data = await requestJson<{
    saved: true;
    portfolios: InvestmentPortfolio[];
    activePortfolioId: string;
    portfolioRevision: number;
  }>("/api/portfolio", {
    method: "PUT",
    body,
    // The browser lets a request outlive the page only up to 64 KB.
    keepalive: new TextEncoder().encode(body).length < 60_000,
  });

  return data;
};

export const savePortfolioQuoteSnapshots = async (
  snapshots: Array<{
    portfolioId: string;
    assetId: string;
    latestPrice: number;
    latestPriceDate?: string;
    latestPriceMarketTimestamp?: string;
    latestPriceFetchedAt?: string;
    previousClose?: number;
    lastUpdatedAt?: string;
    marketCurrency?: PortfolioAsset["marketCurrency"];
    provider?: PortfolioAsset["provider"];
    providerId?: string;
    priceScale?: number;
    instrumentType?: PortfolioAsset["instrumentType"];
  }>
) =>
  requestJson<{ saved: number }>("/api/portfolio/quotes", {
    method: "POST",
    body: JSON.stringify({ snapshots }),
  });

export const setManualPortfolioQuote = async (input: {
  portfolioId: string;
  assetIds: string[];
  price: number;
  currency: PortfolioAsset["marketCurrency"];
}) => requestJson<{ saved: number; updatedAt: string; priceDate: string }>("/api/portfolio/manual-quote", {
  method: "PUT",
  body: JSON.stringify(input),
});

export const clearManualPortfolioQuote = async (input: {
  portfolioId: string;
  assetIds: string[];
}) => requestJson<{
  cleared: number;
  restoredAutomatic: number;
  restoredSnapshots: Array<{
    assetId: string;
    snapshot?: {
      latestPrice?: number;
      latestPriceDate?: string;
      latestPriceMarketTimestamp?: string;
      latestPriceFetchedAt?: string;
      previousClose?: number;
      lastUpdatedAt?: string;
      marketCurrency?: PortfolioAsset["marketCurrency"];
      provider?: PortfolioAsset["provider"];
      providerId?: string;
      priceScale?: number;
      instrumentType?: PortfolioAsset["instrumentType"];
    };
  }>;
}>("/api/portfolio/manual-quote", {
  method: "DELETE",
  body: JSON.stringify(input),
});

export const fetchPortfolioCore = async () => {
  return requestJson<{
    schemaVersion: 2;
    portfolios: InvestmentPortfolio[];
    activePortfolioId: string;
    activePortfolio: InvestmentPortfolio;
    snapshot: PortfolioEngineSnapshot;
  }>("/api/portfolio/v2");
};

export const savePortfolioCore = async (portfolioBook: PortfolioBook) => {
  return requestJson<PortfolioBook>("/api/portfolio/v2", {
    method: "PUT",
    body: JSON.stringify(portfolioBook),
  });
};

export const fetchPortfolioOperations = async (portfolioId?: string) => {
  const params = new URLSearchParams();

  if (portfolioId) {
    params.set("portfolioId", portfolioId);
  }

  return requestJson<{
    portfolioId: string;
    operations: PortfolioOperation[];
  }>(`/api/portfolio/v2/operations${params.size > 0 ? `?${params.toString()}` : ""}`);
};

export const appendPortfolioOperation = async (
  operation: Partial<PortfolioOperation>,
  portfolioId?: string
) => {
  return requestJson<{
    operation: PortfolioOperation;
    portfolios: InvestmentPortfolio[];
    activePortfolioId: string;
  }>("/api/portfolio/v2/operations", {
    method: "POST",
    body: JSON.stringify({ portfolioId, operation }),
  });
};

export const fetchPortfolioDividends = async (portfolioId?: string) => {
  const params = new URLSearchParams();

  if (portfolioId) {
    params.set("portfolioId", portfolioId);
  }

  return requestJson<{
    portfolioId: string;
    dividends: PortfolioDividend[];
  }>(`/api/portfolio/v2/dividends${params.size > 0 ? `?${params.toString()}` : ""}`);
};

export const createPortfolioDividend = async (
  dividend: Partial<PortfolioDividend>,
  portfolioId?: string
) => {
  return requestJson<{
    dividend: PortfolioDividend;
    portfolios: InvestmentPortfolio[];
    activePortfolioId: string;
  }>("/api/portfolio/v2/dividends", {
    method: "POST",
    body: JSON.stringify({ ...dividend, portfolioId }),
  });
};

export const updatePortfolioDividend = async (
  dividendId: string,
  dividend: Partial<PortfolioDividend>,
  portfolioId?: string
) => {
  return requestJson<{
    dividend: PortfolioDividend;
    portfolios: InvestmentPortfolio[];
    activePortfolioId: string;
  }>(`/api/portfolio/v2/dividends/${encodeURIComponent(dividendId)}`, {
    method: "PUT",
    body: JSON.stringify({ ...dividend, portfolioId }),
  });
};

export const deletePortfolioDividend = async (
  dividendId: string,
  portfolioId?: string
) => {
  const params = new URLSearchParams();

  if (portfolioId) {
    params.set("portfolioId", portfolioId);
  }

  return requestJson<{
    success: boolean;
    portfolios: InvestmentPortfolio[];
    activePortfolioId: string;
  }>(
    `/api/portfolio/v2/dividends/${encodeURIComponent(dividendId)}${
      params.size > 0 ? `?${params.toString()}` : ""
    }`,
    { method: "DELETE" }
  );
};

export const fetchCashHistory = async (portfolioId?: string) => {
  const params = new URLSearchParams();

  if (portfolioId) {
    params.set("portfolioId", portfolioId);
  }

  return requestJson<{
    portfolioId: string;
    history: CashHistoryEntry[];
  }>(`/api/portfolio/v2/cash-history${params.size > 0 ? `?${params.toString()}` : ""}`);
};

/** Signed in, or (with the e-mail code turned on) a token to send back with the code. */
export type LoginResult = { user?: AuthenticatedUser; twoFactorRequired?: boolean; challenge?: string; previewCode?: string };

export const loginUser = async (payload: { email: string; password: string }) => {
  return requestJson<LoginResult>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
};

export const verifyLoginCode = async (payload: { challenge: string; code: string }) =>
  requestJson<{ success: boolean }>("/api/auth/login/verify", { method: "POST", body: JSON.stringify(payload) });

export const saveSecuritySettings = async (patch: Partial<AccountSecuritySettings>) =>
  requestJson<{ security: AccountSecuritySettings }>("/api/account/security", { method: "PUT", body: JSON.stringify(patch) });

export const changeTwoFactor = async (payload: { action: "start" | "confirm" | "disable"; challenge?: string; code?: string; password?: string }) =>
  requestJson<{ security?: AccountSecuritySettings; challenge?: string; previewCode?: string }>("/api/account/security/two-factor", {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const registerUser = async (payload: {
  displayName: string;
  email: string;
  password: string;
}) => {
  return requestJson<{
    user: AuthenticatedUser;
    requiresVerification: boolean;
    verificationSent: boolean;
    previewUrl: string | null;
  }>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
};

export const logoutUser = async () => {
  return requestJson<{ success: boolean }>("/api/auth/logout", {
    method: "POST",
  });
};

export const requestEmailVerification = async () => {
  return requestJson<{
    success: boolean;
    alreadyVerified: boolean;
    sent: boolean;
    previewUrl: string | null;
  }>("/api/auth/request-verification", {
    method: "POST",
  });
};

export const deleteAdminUser = async (userId: string) => {
  return requestJson<{ success: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
};

export const requestPasswordReset = async (email: string) => {
  return requestJson<{
    success: boolean;
    previewUrl: string | null;
  }>("/api/auth/request-password-reset", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
};

export const resetPassword = async (payload: { token: string; password: string }) => {
  return requestJson<{ success: boolean }>("/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
};

/** Sends the code that confirms a password change; the token goes back with the code. */
export const requestPasswordChangeCode = async () =>
  requestJson<{ challenge: string; previewCode?: string }>("/api/auth/change-password", {
    method: "POST",
    body: JSON.stringify({ action: "send-code" }),
  });

/** Confirmed either by the current password or by the code from the e-mail. */
export const changePassword = async (
  payload: { newPassword: string } & ({ currentPassword: string } | { challenge: string; code: string })
) => {
  return requestJson<{ success: boolean }>("/api/auth/change-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
};

export const updateSubscriptionPlan = async (plan: SubscriptionPlan) => {
  return requestJson<{ user: AuthenticatedUser; plan: SubscriptionPlan }>("/api/subscription", {
    method: "PUT",
    body: JSON.stringify({ plan }),
  });
};

export const fetchBenchmarkComparisons = async (
  investments: BenchmarkInvestment[]
) => {
  const data = await requestJson<{ comparisons: BenchmarkComparison[] }>(
    "/api/benchmarks",
    {
      method: "POST",
      body: JSON.stringify({ investments }),
    }
  );

  return data.comparisons;
};

export const fetchPortfolioHistory = async ({
  assets,
  sales,
  realizedAdjustments,
  operations,
  accounts,
  accountType,
  benchmarks,
  portfolioScopes,
  presentationCurrency,
  progressId,
  forceRefresh,
  signal,
}: {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
  operations?: PortfolioOperation[];
  accounts?: PortfolioAccount[];
  accountType?: PortfolioAccountType;
  benchmarks?: PortfolioBenchmarkDefinition[];
  portfolioScopes?: PortfolioHistoryScope[];
  presentationCurrency?: CurrencyCode;
  progressId?: string;
  /** An explicit "refresh data": the server builds again instead of reusing a stored history. */
  forceRefresh?: boolean;
  signal?: AbortSignal;
}) => {
  const body = portfolioScopes !== undefined
    ? { portfolioScopeIds: portfolioScopes.map(({ portfolioId }) => portfolioId), benchmarks, presentationCurrency, progressId, forceRefresh }
    : { assets, sales, realizedAdjustments, operations, accounts, accountType, benchmarks, presentationCurrency, progressId, forceRefresh };
  return requestJson<PortfolioHistoryResponse>("/api/portfolio-history", {
    method: "POST",
    signal,
    body: JSON.stringify(body),
  });
};

/** The weekly make-up of the user's own portfolios; the server reads their saved data. */
export const fetchPortfolioStructure = async ({
  portfolioScopeIds,
  presentationCurrency,
  signal,
}: {
  portfolioScopeIds: string[];
  presentationCurrency: CurrencyCode;
  signal?: AbortSignal;
}) =>
  requestJson<import("@/lib/portfolio-structure").PortfolioStructureResponse>("/api/portfolio-structure", {
    method: "POST",
    signal,
    body: JSON.stringify({ portfolioScopeIds, presentationCurrency }),
  });

export type InstrumentHistoryRequestItem = {
  key: string;
  symbol: string;
  kind: AssetKind;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  providerId?: string;
  priceScale?: number;
  isCfd?: boolean;
  cfdReferences?: CfdReference[];
};

export type InstrumentHistoryResponseItem = {
  key: string;
  points: Array<{ date: string; close: number }>;
  /** Present when Yahoo has the instrument's sessions; the points are then their closes. */
  candles?: Array<{ date: string; open: number; high: number; low: number; close: number }>;
  warning?: string;
  /** For a CFD: whether its public source could be used. */
  cfdStatus?: "ok" | "mismatch" | "unavailable" | "unsupported";
};

/** Daily closes of up to eight instruments since `startDate`, in each instrument's quote currency. */
export const fetchListingVenues = async (symbols: string[], signal?: AbortSignal) =>
  requestJson<{ venues: Record<string, string> }>("/api/instruments/venues", {
    method: "POST",
    signal,
    body: JSON.stringify({ symbols }),
  });

export const fetchInstrumentHistories = async ({
  instruments,
  startDate,
  signal,
}: {
  instruments: InstrumentHistoryRequestItem[];
  startDate: string;
  signal?: AbortSignal;
}) =>
  requestJson<{ series: InstrumentHistoryResponseItem[] }>("/api/instrument-history", {
    method: "POST",
    signal,
    body: JSON.stringify({ instruments, startDate }),
  });

/** The members of an index with today's change, for the heat map. */
export const fetchMarketHeatmap = async (id: import("@/lib/market-heatmap").MarketHeatmapId, signal?: AbortSignal) =>
  requestJson<import("@/lib/market-heatmap").MarketHeatmapResult>(`/api/market-heatmap?id=${encodeURIComponent(id)}`, { signal });

export type IntradayBarResponse ={ t: number; open: number; high: number; low: number; close: number };

/** Prices through the day of one instrument for the 1D and 7D chart ranges. */
export const fetchInstrumentIntraday = async ({ instrument, span, signal }: {
  instrument: InstrumentHistoryRequestItem;
  span: "1D" | "7D";
  signal?: AbortSignal;
}) =>
  requestJson<{ bars: IntradayBarResponse[]; previousClose?: number }>("/api/instrument-intraday", {
    method: "POST",
    signal,
    body: JSON.stringify({ instrument, span }),
  });

export const fetchPoloniaRates = async (signal?: AbortSignal) =>
  requestJson<{
    rates: RiskFreeRatePoint[];
    sourceUrl: string;
    descriptionUrl: string;
    fetchedAt: string;
    stale: boolean;
  }>("/api/risk-analytics/polonia", { signal });

export const fetchEspiFeed = async ({
  scope = "mine",
  market = "GPW",
  cursor,
  limit = 20,
  query,
  company,
  ticker,
  category,
  reportType,
  dateFrom,
  dateTo,
  signal,
}: {
  scope?: "mine" | "all" | "watchlist" | "portfolio";
  market?: "GPW" | "NEWCONNECT";
  cursor?: string;
  limit?: number;
  query?: string;
  company?: string;
  ticker?: string;
  category?: string;
  reportType?: string;
  dateFrom?: string;
  dateTo?: string;
  signal?: AbortSignal;
}) => {
  const params = new URLSearchParams({ scope, market, limit: String(limit) });
  for (const [key, value] of Object.entries({ cursor, query, company, ticker, category, reportType, dateFrom, dateTo })) {
    if (value) params.set(key, value);
  }
  return requestJson<EspiFeedResponse>(`/api/espi?${params.toString()}`, { signal });
};

export const fetchEspiIssuers = async (query: string, market: "GPW" | "NEWCONNECT", signal?: AbortSignal) => {
  const params = new URLSearchParams({ query, market });
  const response = await requestJson<{ items: EspiIssuerSuggestion[] }>(`/api/espi/issuers?${params.toString()}`, { signal });
  return response.items;
};

export const fetchEspiReport = async (reportId: string, signal?: AbortSignal) => {
  const response = await requestJson<{ report: EspiReport }>(
    `/api/espi/${encodeURIComponent(reportId)}`,
    { signal }
  );
  return response.report;
};

export const refreshEspi = async (backfillPages = 1) =>
  requestJson<{
    status: string;
    insertedOrUpdated: number;
    skippedExisting: number;
    parsed: number;
    pagesRead: number;
    locked: boolean;
  }>("/api/espi", {
    method: "POST",
    body: JSON.stringify({ backfillPages }),
  });
