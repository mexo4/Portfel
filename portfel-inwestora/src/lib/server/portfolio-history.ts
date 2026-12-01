import { getMarketCacheEntry, setMarketCachePayloadIfNewer } from "@/lib/server/market-cache";
import {
  CRYPTO_BINANCE_PAIR_BY_COINGECKO_ID,
  CRYPTO_COINGECKO_ID_BY_SYMBOL,
} from "@/lib/crypto-catalog";
import { fetchBinanceDailyCloses } from "@/lib/server/binance-history";
import { stooqCooldown } from "@/lib/server/provider-cooldown";
import { getPolishInflationIndex } from "@/lib/server/inflation";
import { getPoloniaRates } from "@/lib/server/polonia";
import {
  DEPOSIT_PROVIDER_ID,
  INFLATION_PROVIDER_ID,
  buildDepositIndexPoints,
  buildInflationIndexPoints,
  combineMixSeries,
  isMixBenchmark,
  isSyntheticBenchmark,
} from "@/lib/synthetic-benchmarks";
import {
  migrateLegacyHistoryRangeCache,
  resolveHistoryRangeCache,
} from "@/lib/portfolio-history-range-cache";
import { fetchPreferredHistoryWithHedge } from "@/lib/history-provider-fallback";
import type { PortfolioHistoryProgressUpdate } from "@/lib/portfolio-history-progress";
import { fetchFxRatesServer } from "@/lib/server/market-data";
import { fetchTreasuryBondQuoteSeriesServer } from "@/lib/server/treasury-bonds";
import { fetchYahooDailyHistory, normalizeYahooMoneyUnit } from "@/lib/server/yahoo";
import {
  fetchYahooCryptoHistoryPoints,
  toYahooCryptoSymbol,
} from "@/lib/server/yahoo-backup";
import { isGpwTradingDay, shiftCalendarDate } from "@/lib/gpw-market-calendar";
import { isXetraTradingDay } from "@/lib/market-session-calendar";
import { FALLBACK_FX_RATES } from "@/lib/constants";
import { shouldTrustHistoricalFxRate } from "@/lib/fx-quality";
import {
  getOperationCashDeltas,
  getPortfolioAccountArchivedDate,
  getPortfolioInstrumentId,
} from "@/lib/operation-engine";
import { applyCashFreeMode, type CashMode } from "@/lib/cash-mode";
import { createHash } from "node:crypto";
import https from "node:https";
import {
  getGpwTickerCore,
  getPortfolioAssetGroupKey,
  isGpwSymbol,
  normalizeSymbol,
} from "@/lib/ticker";
import {
  getTickerLookupCandidates,
  resolveTickerAlias,
  resolveTickerIdentity,
  withoutBareTickers,
} from "@/lib/ticker-aliases";
import { round, toCurrencyCode, toDateInputValue } from "@/lib/utils";
import { CASH_SHORTFALL_NOTICE_PLN, MIN_DAILY_RETURN_BASE, calculateDailyReturn, getDailyReturnBase } from "@/lib/daily-return";
import { toSplitAdjustedCloses, type PriceBasis } from "@/lib/price-basis";
import { getCfdQuoteSource, type CfdReference } from "@/lib/cfd";
import { fetchCfdHistory, readCfdReferences } from "@/lib/server/cfd-quotes";
import type {
  AssetKind,
  CurrencyCode,
  PortfolioAsset,
  PortfolioAccount,
  PortfolioAssetHistorySeries,
  PortfolioBenchmarkDefinition,
  PortfolioBenchmarkHistorySeries,
  PortfolioHistoryPoint,
  PortfolioHistoryResponse,
  PortfolioHistoryScope,
  PortfolioOperation,
  PortfolioRealizedAdjustment,
  PortfolioSale,
  QuoteProvider,
} from "@/types/portfolio";

type PricePoint = {
  date: string;
  close: number;
};

type FxPoint = {
  date: string;
  rate: number;
};

type PortfolioHistorySegment = {
  id: string;
  groupKey: string;
  historyKey: string;
  kind: AssetKind;
  symbol: string;
  quantity: number;
  purchaseDate: string;
  startDate: string;
  endDate: string;
  marketCurrency: CurrencyCode;
  marketMic?: string;
  marketExchange?: string;
  purchaseCurrency: CurrencyCode;
  purchasePriceCurrency?: CurrencyCode;
  purchaseFxRateToPln?: number;
  purchasePrice: number;
  provider: QuoteProvider;
  providerId?: string;
  priceScale?: number;
  /**
   * A CFD or a short position: its notional never leaves the cash, so it adds only its result to
   * the value and no money to the capital, exactly as the current view counts it.
   */
  resultOnly?: { direction: 1 | -1; multiplier: number; isCfd: boolean; filePrice?: number };
};

type InstrumentHistoryDefinition = {
  historyKey: string;
  /** A CFD is priced only from a source compared with the broker's, never by its ticker. */
  isCfd?: boolean;
  /** The CFD's trade prices, which a checked quote source must fit. */
  cfdReferences?: CfdReference[];
  kind: AssetKind;
  symbol: string;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  providerId?: string;
  priceScale?: number;
  purchaseDate: string;
  /** Holdings by default; benchmarks ask for total return. */
  priceBasis?: PriceBasis;
};

type InstrumentHistoryResult = {
  points: PricePoint[];
  warning?: string;
};

type AssetSeriesDefinition = {
  groupKey: string;
  label: string;
  symbol: string;
  kind: AssetKind;
};

const EODHD_API_KEY = process.env.EODHD_API_KEY ?? "";
const historyCacheRequestsInFlight = new Map<string, Promise<unknown>>();

const isHistoryDiagnosticsEnabled = () =>
  process.env.PORTFOLIO_HISTORY_DIAGNOSTICS === "true";

const logHistoryDiagnostic = (event: string, fields: Record<string, number | string>) => {
  if (!isHistoryDiagnosticsEnabled()) return;
  console.info(`[portfolio-history] ${event}`, fields);
};
const NBP_CHUNK_MAX_DAYS = 360;

const fetchTextWithNodeHttps = (
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  onUnreachable?: () => void
) =>
  new Promise<string | null>((resolve) => {
    const request = https.get(
      url,
      {
        headers,
        rejectUnauthorized: false,
        timeout: timeoutMs,
      },
      (response) => {
        if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
          response.resume();
          resolve(null);
          return;
        }

        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => {
          resolve(body);
        });
      }
    );

    request.on("timeout", () => {
      onUnreachable?.();
      request.destroy();
      resolve(null);
    });
    request.on("error", () => {
      onUnreachable?.();
      resolve(null);
    });
  });

// Exported for tests only: the fail-fast behaviour is checked against a real
// local server that hangs.
export const safeFetchText = async (
  url: string,
  timeoutMs = 20_000,
  /** Called when the host did not answer at all (timeout or network error), not when it said "no". */
  onUnreachable?: () => void
) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    Accept: "text/plain, text/csv",
    "Accept-Encoding": "identity",
    "User-Agent": "Mozilla/5.0",
  };

  try {
    const response = await fetch(url, {
      headers,
      cache: "no-store",
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const text = await response.text();

    if (!text.includes("/__verify")) {
      return text;
    }

    return await fetchTextAfterStooqVerification(url, text, response, timeoutMs);
  } catch {
    if (controller.signal.aborted) {
      // The request hung until its deadline. The host is not answering, and the
      // same request over a second client (the retry below, meant for TLS
      // problems) hangs just as long: that retry was the other 20 s of the
      // ~31 s a missing symbol cost on production.
      onUnreachable?.();
      return null;
    }

    const text = await fetchTextWithNodeHttps(url, headers, timeoutMs, onUnreachable);
    return text?.includes("/__verify") ? null : text;
  } finally {
    clearTimeout(timeoutId);
  }
};

const getSetCookieHeader = (response: Response) => {
  const headersWithGetSetCookie = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const cookies = headersWithGetSetCookie.getSetCookie?.();

  if (cookies && cookies.length > 0) {
    return cookies.map((cookie) => cookie.split(";")[0]).join("; ");
  }

  return response.headers.get("set-cookie")?.split(",").map((cookie) => cookie.split(";")[0]).join("; ");
};

const solveStooqChallenge = (html: string) => {
  const challenge = html.match(/const c="([^"]+)"/)?.[1];
  const difficulty = Number(html.match(/d=(\d+)/)?.[1] ?? 0);

  if (!challenge || !Number.isFinite(difficulty) || difficulty <= 0) {
    return null;
  }

  const prefix = "0".repeat(difficulty);

  for (let nonce = 0; nonce < 2_000_000; nonce += 1) {
    const hash = createHash("sha256").update(`${challenge}${nonce}`).digest("hex");

    if (hash.startsWith(prefix)) {
      return { challenge, nonce };
    }
  }

  return null;
};

const fetchTextAfterStooqVerification = async (
  url: string,
  challengeHtml: string,
  response: Response,
  timeoutMs: number
) => {
  const solution = solveStooqChallenge(challengeHtml);

  if (!solution) {
    return null;
  }

  const cookie = getSetCookieHeader(response);
  const targetUrl = new URL(url);
  const verifyResponse = await fetch(`${targetUrl.origin}/__verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: new URLSearchParams({
      c: solution.challenge,
      n: String(solution.nonce),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => null);

  if (!verifyResponse?.ok) {
    return null;
  }

  const verifyCookie = getSetCookieHeader(verifyResponse);
  const verifiedResponse = await fetch(url, {
    headers: {
      Accept: "text/plain, text/csv",
      "User-Agent": "Mozilla/5.0",
      ...(verifyCookie || cookie ? { Cookie: verifyCookie ?? cookie } : {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => null);

  if (!verifiedResponse?.ok) {
    return null;
  }

  const verifiedText = await verifiedResponse.text();
  return verifiedText.includes("/__verify") ? null : verifiedText;
};

const safeFetchJson = async <T,>(url: string, timeoutMs = 20_000) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    Accept: "application/json",
    "Accept-Encoding": "identity",
    "User-Agent": "Mozilla/5.0",
  };

  try {
    const response = await fetch(url, {
      headers,
      cache: "no-store",
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as T;
  } catch {
    const text = await fetchTextWithNodeHttps(url, headers, timeoutMs);

    if (!text) {
      return null;
    }

    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  } finally {
    clearTimeout(timeoutId);
  }
};

const formatDateOnly = (value: Date) => value.toISOString().slice(0, 10);

const shiftDateInputValue = (date: string, days: number) => {
  const sourceDate = new Date(`${date}T00:00:00.000Z`);
  sourceDate.setUTCDate(sourceDate.getUTCDate() + days);
  return sourceDate.toISOString().slice(0, 10);
};

const getDateRange = (startDate: string, endDate: string) => {
  const dates: string[] = [];

  for (
    let cursor = toDateInputValue(startDate);
    cursor <= endDate;
    cursor = shiftDateInputValue(cursor, 1)
  ) {
    dates.push(cursor);
  }

  return dates;
};

const addDays = (date: string, days: number) => shiftDateInputValue(date, days);

const getDaysBetween = (startDate: string, endDate: string) => {
  const start = new Date(`${startDate}T00:00:00.000Z`).getTime();
  const end = new Date(`${endDate}T00:00:00.000Z`).getTime();

  return Math.max(0, Math.floor((end - start) / 86_400_000));
};

export const getCachedOrFetchHistoryRange = async <TPoint extends { date: string }>(
  key: string,
  startDate: string,
  endDate: string,
  fetcher: (rangeStart: string, rangeEnd: string) => Promise<TPoint[]>,
  legacyCacheKey?: string,
) => {
  const requestKey = `${key}:${endDate}`;
  const inFlight = historyCacheRequestsInFlight.get(requestKey);
  if (inFlight) return inFlight as Promise<TPoint[]>;

  const request = (async () => {
    const startedAt = performance.now();
    const requestStartedAt = new Date().toISOString();
    let cachedEntry = await getMarketCacheEntry(key, Number.POSITIVE_INFINITY);
    let migratedLegacyCache = false;
    if (!cachedEntry && legacyCacheKey) {
      const legacyEntry = await getMarketCacheEntry(legacyCacheKey, Number.POSITIVE_INFINITY);
      const migratedEntry = migrateLegacyHistoryRangeCache<TPoint>(legacyEntry, startDate, endDate);
      if (migratedEntry) {
        cachedEntry = migratedEntry;
        migratedLegacyCache = true;
      }
    }
    let fetchMs = 0;
    const resolution = await resolveHistoryRangeCache<TPoint>({
      cached: cachedEntry,
      startDate,
      endDate,
      fetchRange: async (rangeStart, rangeEnd) => {
        const fetchStartedAt = performance.now();
        const points = await fetcher(rangeStart, rangeEnd);
        fetchMs += performance.now() - fetchStartedAt;
        return points;
      },
    });
    const storeStartedAt = performance.now();
    if (resolution.cacheStatus !== "hit" || migratedLegacyCache) {
      await setMarketCachePayloadIfNewer(key, resolution.payload, requestStartedAt);
    }
    const sourceParts = key.split(":");
    logHistoryDiagnostic("range-cache", {
      source:
        /^v\d+$/.test(sourceParts[2] ?? "")
          ? sourceParts[3] ?? "history"
          : sourceParts[2] ?? "history",
      cacheAction: resolution.cacheStatus,
      migratedLegacyCache: migratedLegacyCache ? 1 : 0,
      points: resolution.payload.points.length,
      fetchMs: Math.round(fetchMs),
      cacheWriteMs: Math.round(performance.now() - storeStartedAt),
      durationMs: Math.round(performance.now() - startedAt),
    });
    return resolution.payload.points.filter((point) => point.date >= startDate && point.date <= endDate);
  })();

  historyCacheRequestsInFlight.set(requestKey, request);
  try {
    return await request;
  } finally {
    if (historyCacheRequestsInFlight.get(requestKey) === request) {
      historyCacheRequestsInFlight.delete(requestKey);
    }
  }
};

const dedupeAndSortPricePoints = (points: PricePoint[]) => {
  const byDate = new Map<string, number>();

  for (const point of points) {
    if (!point.date || !Number.isFinite(point.close) || point.close <= 0) {
      continue;
    }

    byDate.set(point.date, round(point.close, 8));
  }

  return Array.from(byDate.entries())
    .map(([date, close]) => ({ date, close }))
    .sort((left, right) => left.date.localeCompare(right.date));
};

const MAX_MISSING_PRICE_SESSIONS = 2;
/** Quantities of one purchase are compared across a lot, its sales and a broker row. */
const LEDGER_PURCHASE_QUANTITY_TOLERANCE = 1e-6;

export const hasUnreliableHistoryGap = (
  points: readonly PricePoint[],
  startDate: string,
  endDate: string,
  isTradingDay: (date: string) => boolean = (date) => {
    const dayOfWeek = new Date(`${date}T12:00:00.000Z`).getUTCDay();
    return dayOfWeek !== 0 && dayOfWeek !== 6;
  }
) => {
  const quotedDates = new Set(
    points
      .filter((point) => point.date >= startDate && point.date <= endDate && Number.isFinite(point.close) && point.close > 0)
      .map((point) => point.date)
  );
  let missingPriceSessions = 0;

  for (let date = startDate; date <= endDate; date = shiftCalendarDate(date, 1)) {
    if (!isTradingDay(date)) continue;
    if (quotedDates.has(date)) {
      missingPriceSessions = 0;
      continue;
    }
    missingPriceSessions += 1;
    if (missingPriceSessions > MAX_MISSING_PRICE_SESSIONS) return true;
  }

  return false;
};

export const getHistoryTradingDayPredicate = ({
  symbol,
  providerId,
  kind,
  mic,
  exchange,
}: {
  symbol: string;
  providerId?: string;
  kind: AssetKind;
  mic?: string;
  exchange?: string;
}) => {
  if (isGpwSymbol(symbol)) return isGpwTradingDay;

  const exchangeIdentity = `${mic ?? ""} ${exchange ?? ""}`.toUpperCase();
  const isGermanCashMarket =
    /(?:^|\W)(?:XETR|XFRA)(?:$|\W)/.test(exchangeIdentity) ||
    /XETRA|FRANKFURT/.test(exchangeIdentity) ||
    // Yahoo Finance uses `.DE` for German cash-market listings; this is only
    // a venue-calendar fallback and never determines quote currency.
    /\.DE$/i.test(symbol) ||
    /\.DE$/i.test(providerId ?? "");
  if (isGermanCashMarket) return isXetraTradingDay;
  if (kind === "crypto") return () => true;
  return undefined;
};

const dedupeAndSortFxPoints = (points: FxPoint[]) => {
  const byDate = new Map<string, number>();

  for (const point of points) {
    if (!point.date || !Number.isFinite(point.rate) || point.rate <= 0) {
      continue;
    }

    byDate.set(point.date, round(point.rate, 6));
  }

  return Array.from(byDate.entries())
    .map(([date, rate]) => ({ date, rate }))
    .sort((left, right) => left.date.localeCompare(right.date));
};

const parseStooqHistory = (csv: string) =>
  dedupeAndSortPricePoints(
    csv
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split(","))
      .map((parts) => ({
        date: parts[0] ?? "",
        close: Number(parts[4]),
      }))
  );

type YahooChartResponse = {
  chart?: {
    result?: Array<{
      meta?: {
        currency?: string;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
        }>;
        adjclose?: Array<{
          adjclose?: Array<number | null>;
        }>;
      };
    }>;
  };
};

export const toYahooStockSymbol = (symbol: string) => {
  const normalizedSymbol = normalizeSymbol(symbol);

  if (isGpwSymbol(normalizedSymbol)) {
    return `${getGpwTickerCore(normalizedSymbol)}.WA`;
  }

  return normalizedSymbol.replace(/\.US$/i, "");
};

const fetchYahooStockHistory = async (
  symbol: string,
  startDate: string,
  endDate: string,
  fallbackPriceScale = 1,
  priceBasis: PriceBasis = "traded"
) => {
  const yahooSymbol = toYahooStockSymbol(symbol);
  // Traded prices live in their own cache family (v3); the older entries hold dividend-adjusted
  // closes, which only total return may still use.
  const isTotalReturn = priceBasis === "total-return";

  return getCachedOrFetchHistoryRange<PricePoint>(
    `portfolio-history:${isTotalReturn ? "v2" : "v3"}:yahoo:${isGpwSymbol(yahooSymbol) ? "gpw-v2:" : ""}${normalizeSymbol(
      yahooSymbol
    )}:${startDate}:${
      fallbackPriceScale ?? 1
    }`,
    startDate,
    endDate,
    async (rangeStart, rangeEnd) => {
      const period1 = Math.floor(new Date(`${rangeStart}T00:00:00.000Z`).getTime() / 1_000);
      const period2 = Math.floor(new Date(`${rangeEnd}T23:59:59.000Z`).getTime() / 1_000);
      const payload = await safeFetchJson<YahooChartResponse>(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
          yahooSymbol
        )}?period1=${period1}&period2=${period2}&interval=1d&includePrePost=false&events=div%2Csplits`,
        25_000
      );
      const result = payload?.chart?.result?.[0];
      const timestamps = result?.timestamp ?? [];
      const closes = result?.indicators?.quote?.[0]?.close ?? [];
      const adjustedCloses = result?.indicators?.adjclose?.[0]?.adjclose ?? [];
      const yahooMoneyUnit = normalizeYahooMoneyUnit(result?.meta?.currency);
      const priceScale =
        yahooMoneyUnit.priceScale !== 1 ? yahooMoneyUnit.priceScale : fallbackPriceScale;

      return dedupeAndSortPricePoints(
        timestamps.map((timestamp, index) => ({
          date: formatDateOnly(new Date(timestamp * 1_000)),
          // Yahoo restates `close` for splits only and `adjclose` for dividends too.
          close: Number(isTotalReturn ? adjustedCloses[index] ?? closes[index] : closes[index]) * priceScale,
        }))
      );
    },
    isTotalReturn
      ? `portfolio-history:yahoo:${isGpwSymbol(yahooSymbol) ? "gpw-v2:" : ""}${normalizeSymbol(
          yahooSymbol
        )}:${startDate}:${endDate}:${fallbackPriceScale ?? 1}`
      : undefined
  );
};

// Stooq is only the second source here (Yahoo is asked first), and a healthy
// answer for a year or two of daily closes is a few KB, so it gets a short
// deadline. On production it does not answer at all, which made every symbol
// Yahoo did not know cost ~31 s; see `provider-cooldown.ts` (the one cooldown
// the GPW quotes share).
const STOOQ_HISTORY_TIMEOUT_MS = 4_000;

const fetchStooqCsv = async (url: string) => {
  if (stooqCooldown.isCoolingDown()) return null;

  return safeFetchText(url, STOOQ_HISTORY_TIMEOUT_MS, () => stooqCooldown.markUnavailable());
};

const fetchStooqStockHistory = async (
  symbol: string,
  startDate: string,
  endDate: string
) => {
  const normalizedSymbol = normalizeSymbol(symbol);
  const lowerSymbol = normalizedSymbol.toLowerCase();
  const candidates = isGpwSymbol(normalizedSymbol)
    ? [`${getGpwTickerCore(normalizedSymbol).toLowerCase()}.wa`]
    : Array.from(
        new Set(
          lowerSymbol.endsWith(".us")
            ? [lowerSymbol, lowerSymbol.replace(/\.us$/i, "")]
            : [`${lowerSymbol}.us`, lowerSymbol]
        )
      );
  const start = startDate.replaceAll("-", "");

  const fetchCandidate = (candidate: string) => {
    const cacheKey = `portfolio-history:v2:stooq:${candidate}:${start}`;
    return getCachedOrFetchHistoryRange<PricePoint>(
      cacheKey,
      startDate,
      endDate,
      async (rangeStart, rangeEnd) => {
        const rangeStartCompact = rangeStart.replaceAll("-", "");
        const rangeEndCompact = rangeEnd.replaceAll("-", "");
        const csv = await fetchStooqCsv(
          `https://stooq.pl/q/d/l/?s=${encodeURIComponent(candidate)}&d1=${rangeStartCompact}&d2=${rangeEndCompact}&i=d`
        );
        return csv ? parseStooqHistory(csv) : [];
      },
      `portfolio-history:stooq:${candidate}:${start}:${endDate.replaceAll("-", "")}`
    );
  };

  if (candidates.length <= 1) {
    return fetchCandidate(candidates[0] ?? "");
  }

  return fetchPreferredHistoryWithHedge(
    () => fetchCandidate(candidates[0]!),
    async () => {
      for (const candidate of candidates.slice(1)) {
        const points = await fetchCandidate(candidate);
        if (points.length > 0) return points;
      }
      return [];
    },
  );
};

const fetchStockHistory = async (
  symbol: string,
  startDate: string,
  endDate: string,
  yahooFallbackPriceScale?: number,
  priceBasis: PriceBasis = "traded"
) => {
  return fetchPreferredHistoryWithHedge(
    () => fetchYahooStockHistory(
      symbol,
      startDate,
      endDate,
      yahooFallbackPriceScale,
      priceBasis
    ),
    () => fetchStooqStockHistory(symbol, startDate, endDate),
  );
};

const getEodhdHistoryProviderIdCandidates = (providerId: string) => {
  const normalizedProviderId = normalizeSymbol(providerId);
  const providerCore = normalizedProviderId.replace(/\.(PL|WAR)$/i, "");

  if (normalizedProviderId.endsWith(".PL")) {
    return [normalizedProviderId, `${providerCore}.WAR`];
  }

  if (normalizedProviderId.endsWith(".WAR")) {
    return [`${providerCore}.PL`, normalizedProviderId];
  }

  return [normalizedProviderId];
};

const fetchEodhdHistoryForProviderId = async (
  providerId: string,
  startDate: string,
  endDate: string,
  priceScale?: number,
  priceBasis: PriceBasis = "traded"
) => {
  if (!EODHD_API_KEY) {
    return [];
  }

  const normalizedProviderId = normalizeSymbol(providerId);
  const isTotalReturn = priceBasis === "total-return";

  return getCachedOrFetchHistoryRange<PricePoint>(
    `portfolio-history:${isTotalReturn ? "v2" : "v3"}:eodhd:${normalizedProviderId}:${startDate}:${
      priceScale ?? 1
    }`,
    startDate,
    endDate,
    async (rangeStart, rangeEnd) => {
      const payload = await safeFetchJson<
        Array<{
          date?: string;
          close?: number;
          adjusted_close?: number;
        }>
      >(
        `https://eodhd.com/api/eod/${encodeURIComponent(
          normalizedProviderId
        )}?api_token=${encodeURIComponent(
          EODHD_API_KEY
        )}&fmt=json&from=${rangeStart}&to=${rangeEnd}`,
        25_000
      );

      const rows = (payload ?? [])
        .map((item) => ({ date: item.date ?? "", close: item.close ?? 0, adjustedClose: item.adjusted_close }))
        .sort((left, right) => left.date.localeCompare(right.date));
      const closes = isTotalReturn
        ? rows.map((row) => ({ date: row.date, close: row.adjustedClose && row.adjustedClose > 0 ? row.adjustedClose : row.close }))
        : toSplitAdjustedCloses(rows.filter((row) => row.close > 0));

      return dedupeAndSortPricePoints(
        closes.map(({ date, close }) => ({ date, close: close * (priceScale ?? 1) }))
      );
    },
    isTotalReturn
      ? `portfolio-history:eodhd:${normalizedProviderId}:${startDate}:${endDate}:${priceScale ?? 1}`
      : undefined
  );
};

const fetchEodhdHistory = async (
  providerId: string,
  startDate: string,
  endDate: string,
  priceScale?: number,
  priceBasis: PriceBasis = "traded"
) => {
  const candidates = getEodhdHistoryProviderIdCandidates(providerId);
  const fetchCandidate = (candidate: string) =>
    fetchEodhdHistoryForProviderId(candidate, startDate, endDate, priceScale, priceBasis);

  if (candidates.length <= 1) {
    return fetchCandidate(candidates[0] ?? providerId);
  }

  return fetchPreferredHistoryWithHedge(
    () => fetchCandidate(candidates[0]!),
    async () => {
      for (const candidate of candidates.slice(1)) {
        const points = await fetchCandidate(candidate);
        if (points.length > 0) return points;
      }
      return [];
    },
  );
};

// Same symbol -> CoinGecko id table the quotes use, so a coin that is priced
// also gets its history.
const COINGECKO_SYMBOL_PROVIDER_IDS = CRYPTO_COINGECKO_ID_BY_SYMBOL;

const normalizeCoinGeckoHistoryProviderId = (symbol: string, providerId?: string) => {
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedProviderId = providerId?.trim();

  if (!normalizedProviderId) {
    return COINGECKO_SYMBOL_PROVIDER_IDS[normalizedSymbol];
  }

  if (normalizeSymbol(normalizedProviderId) === normalizedSymbol) {
    return COINGECKO_SYMBOL_PROVIDER_IDS[normalizedSymbol] ?? normalizedProviderId.toLowerCase();
  }

  return normalizedProviderId.toLowerCase();
};

const fetchCoinGeckoHistory = async (
  providerId: string,
  startDate: string,
  endDate: string
) => {
  return getCachedOrFetchHistoryRange<PricePoint>(
    `portfolio-history:v2:coingecko:${providerId.toLowerCase()}:${startDate}`,
    startDate,
    endDate,
    async (rangeStart, rangeEnd) => {
      const from = Math.floor(new Date(`${rangeStart}T00:00:00.000Z`).getTime() / 1_000);
      const to = Math.floor(new Date(`${rangeEnd}T23:59:59.000Z`).getTime() / 1_000);
      const payload = await safeFetchJson<{
        prices?: Array<[number, number]>;
      }>(
        `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(
          providerId
        )}/market_chart/range?vs_currency=usd&from=${from}&to=${to}`,
        25_000
      );

      return dedupeAndSortPricePoints(
        (payload?.prices ?? []).map(([timestamp, close]) => ({
          date: formatDateOnly(new Date(timestamp)),
          close: round(close, 8),
        }))
      );
    },
    `portfolio-history:coingecko:${providerId.toLowerCase()}:${startDate}:${endDate}`
  );
};

/**
 * Backup for `fetchCoinGeckoHistory`: Yahoo's `<COIN>-USD` daily closes. It
 * keeps its own cache key family, so a backup series is never mixed into a
 * CoinGecko range, and an empty answer is cached briefly like any other.
 */
const fetchYahooCryptoHistory = async (
  symbol: string,
  providerId: string | undefined,
  startDate: string,
  endDate: string
) => {
  const yahooSymbol = toYahooCryptoSymbol(symbol);

  if (!yahooSymbol) {
    return [];
  }

  return getCachedOrFetchHistoryRange<PricePoint>(
    // Yahoo's coin is confirmed against the saved CoinGecko id (tickers
    // collide), so that id is part of the key: another coin with the same
    // ticker must not read this series from the cache.
    `portfolio-history:v2:yahoo-crypto:${yahooSymbol}:${(providerId ?? "none").toLowerCase()}:${startDate}`,
    startDate,
    endDate,
    (rangeStart, rangeEnd) =>
      fetchYahooCryptoHistoryPoints({
        symbol,
        providerId,
        startDate: rangeStart,
        endDate: rangeEnd,
      })
  );
};

/**
 * Second source for a catalogue coin, between CoinGecko and the Yahoo backup.
 * The pair is looked up by CoinGecko id, so a coin that merely shares a ticker
 * with a listed one never reads its series. Keyed by pair in its own cache
 * family, so it is never mixed into a CoinGecko range.
 */
const fetchBinanceCryptoHistory = async (
  coinGeckoId: string | undefined,
  startDate: string,
  endDate: string
) => {
  const coinId = coinGeckoId?.toLowerCase();
  const pair =
    coinId && Object.hasOwn(CRYPTO_BINANCE_PAIR_BY_COINGECKO_ID, coinId)
      ? CRYPTO_BINANCE_PAIR_BY_COINGECKO_ID[coinId]
      : undefined;

  if (!pair) {
    return [];
  }

  return getCachedOrFetchHistoryRange<PricePoint>(
    `portfolio-history:v2:binance:${pair}:${startDate}`,
    startDate,
    endDate,
    (rangeStart, rangeEnd) =>
      fetchBinanceDailyCloses({ pair, startDate: rangeStart, endDate: rangeEnd })
  );
};

const getHistoryLookupSymbols = ({
  symbol,
  kind,
  marketCurrency,
  providerId,
}: {
  symbol: string;
  kind: AssetKind;
  marketCurrency: CurrencyCode;
  providerId?: string;
}) =>
  withoutBareTickers(
    getTickerLookupCandidates({
      symbol,
      kind,
      marketCurrency,
      providerId,
    }).map((candidate) => normalizeSymbol(candidate.value)),
    providerId
  );

const getGpwScopedHistorySymbols = (symbols: string[], fallbackSymbol: string) =>
  Array.from(
    new Set(
      [fallbackSymbol, ...symbols]
        .map((symbol) => normalizeSymbol(symbol))
        .filter((symbol) => isGpwSymbol(symbol))
    )
  );

/** Which symbols and providers stand for a saved holding when its price history is asked for. */
export const resolveHistoryDefinition = ({
  kind,
  symbol,
  marketCurrency,
  provider,
  providerId,
  priceScale,
}: Pick<InstrumentHistoryDefinition, "kind" | "symbol" | "marketCurrency" | "provider" | "providerId" | "priceScale">) => {
  const normalizedSymbol = normalizeSymbol(symbol);
  const identity = resolveTickerIdentity({
    symbol: normalizedSymbol,
    kind,
    marketCurrency,
  });
  const alias = identity.alias ?? resolveTickerAlias(normalizedSymbol, kind);
  const resolvedKind = identity.kind ?? alias?.kind ?? kind;
  const resolvedSymbol = normalizeSymbol(identity.symbol);
  const resolvedMarketCurrency = toCurrencyCode(
    identity.marketCurrency ?? alias?.marketCurrency ?? marketCurrency,
    marketCurrency
  );
  const resolvedProvider = alias?.provider ?? provider;
  const resolvedProviderId = identity.providerId ?? alias?.providerId ?? providerId;
  const resolvedPriceScale = identity.priceScale ?? alias?.priceScale ?? priceScale;
  const lookupSymbols = getHistoryLookupSymbols({
    symbol: resolvedSymbol,
    kind: resolvedKind,
    marketCurrency: resolvedMarketCurrency,
    providerId: resolvedProviderId,
  });
  const isGpwStockRequest =
    resolvedKind === "stock" &&
    (isGpwSymbol(resolvedSymbol) || resolvedMarketCurrency === "PLN");

  return {
    kind: resolvedKind,
    symbol: resolvedSymbol,
    marketCurrency: resolvedMarketCurrency,
    provider: resolvedProvider,
    providerId: resolvedProviderId,
    priceScale: resolvedPriceScale,
    lookupSymbols,
    historyLookupSymbols: isGpwStockRequest
      ? getGpwScopedHistorySymbols(lookupSymbols, resolvedSymbol)
      : lookupSymbols,
  };
};

const fetchInstrumentHistory = async ({
  kind,
  symbol,
  marketCurrency,
  provider,
  providerId,
  priceScale,
  purchaseDate,
  isCfd,
  cfdReferences = [],
  priceBasis = "traded",
}: InstrumentHistoryDefinition,
  startDate: string,
  endDate: string
): Promise<InstrumentHistoryResult> => {
  try {
    if (isCfd) {
      const source = getCfdQuoteSource({ instrumentType: "CFD", symbol, marketCurrency });
      // The prices are in the source's currency; the position's own currency is what its size is
      // counted in, which for a CFD from a broker's file is the account's.
      const history = source ? await fetchCfdHistory(source, readCfdReferences(cfdReferences), startDate, endDate) : null;
      const points = history?.status === "ok" ? history.candles : [];
      return {
        points: dedupeAndSortPricePoints(points.map((point) => ({ date: point.date, close: point.close }))),
        ...(points.length ? {} : {
          warning: history?.status === "mismatch"
            ? `Publiczne notowanie nie zgadza się z cenami transakcji CFD ${symbol}; przed dzisiejszym dniem jego wynik liczymy jako zero.`
            : `CFD ${symbol} nie ma historii notowań; przed dzisiejszym dniem jego wynik liczymy jako zero.`,
        }),
      };
    }

    const {
      kind: resolvedKind,
      symbol: resolvedSymbol,
      marketCurrency: resolvedMarketCurrency,
      provider: resolvedProvider,
      providerId: resolvedProviderId,
      priceScale: resolvedPriceScale,
      lookupSymbols,
      historyLookupSymbols,
    } = resolveHistoryDefinition({ kind, symbol, marketCurrency, provider, providerId, priceScale });

    if (resolvedKind === "bond") {
      const points = await fetchTreasuryBondQuoteSeriesServer({
        code: resolvedSymbol,
        purchaseDate,
        startDate,
        endDate,
      });

      return {
        points: dedupeAndSortPricePoints(
          points.map((point) => ({
            date: point.date,
            close: point.price,
          }))
        ),
      };
    }

    if (resolvedKind === "stock") {
      const symbolHistory = async () => {
        for (const stockHistorySymbol of historyLookupSymbols) {
          const points = await fetchStockHistory(
            stockHistorySymbol,
            startDate,
            endDate,
            resolvedPriceScale,
            priceBasis
          );
          if (points.length > 0) return points;
        }
        return [];
      };
      const points = resolvedProvider === "eodhd" && resolvedProviderId
        ? await fetchPreferredHistoryWithHedge(
            () => fetchEodhdHistory(resolvedProviderId, startDate, endDate, resolvedPriceScale, priceBasis),
            symbolHistory,
          )
        : await symbolHistory();
      if (points.length > 0) return { points };

      return {
        points: [],
        warning: `Nie udało się pobrać pełnej historii cen dla ${symbol}; użyto fallbacku z danych zakupu.`,
      };
    }

    if (resolvedKind === "etf") {
      const symbolHistory = async () => {
        for (const etfHistorySymbol of lookupSymbols) {
          const points = await fetchStockHistory(
            etfHistorySymbol,
            startDate,
            endDate,
            resolvedPriceScale,
            priceBasis
          );
          if (points.length > 0) return points;
        }
        return [];
      };
      const points = resolvedProvider === "eodhd" && resolvedProviderId
        ? await fetchPreferredHistoryWithHedge(
            () => fetchEodhdHistory(resolvedProviderId, startDate, endDate, resolvedPriceScale, priceBasis),
            symbolHistory,
          )
        : await symbolHistory();
      if (points.length > 0) return { points };

      return {
        points: [],
        warning: `Nie udało się pobrać pełnej historii cen dla ETF ${symbol}; użyto fallbacku z danych zakupu.`,
      };
    }

    if (resolvedKind === "crypto") {
      const coinGeckoProviderId = normalizeCoinGeckoHistoryProviderId(
        resolvedSymbol,
        resolvedProviderId
      );
      const isInRange = (point: PricePoint) =>
        point.date >= startDate && point.date <= endDate;
      const coinGeckoPoints = coinGeckoProviderId
        ? (await fetchCoinGeckoHistory(coinGeckoProviderId, startDate, endDate)).filter(
            isInRange
          )
        : [];
      // No CoinGecko id for this coin, or CoinGecko came back empty (outage,
      // exhausted limit, or a range its free plan refuses). The backups are asked
      // only then, one after the other, so they cost nothing while CoinGecko
      // works: Binance for a catalogue coin first (its pair is tied to the coin
      // id), then Yahoo.
      const binancePoints =
        coinGeckoPoints.length > 0
          ? []
          : (await fetchBinanceCryptoHistory(coinGeckoProviderId, startDate, endDate)).filter(
              isInRange
            );
      const filteredPoints =
        coinGeckoPoints.length > 0
          ? coinGeckoPoints
          : binancePoints.length > 0
            ? binancePoints
            : (
                await fetchYahooCryptoHistory(
                  resolvedSymbol,
                  coinGeckoProviderId ?? resolvedProviderId,
                  startDate,
                  endDate
                )
              ).filter(isInRange);

      if (filteredPoints.length > 0) {
        return { points: filteredPoints };
      }

      return {
        points: [],
        warning: coinGeckoProviderId
          ? `Nie udało się pobrać pełnej historii cen dla krypto ${symbol}; użyto fallbacku z danych zakupu.`
          : `Krypto ${symbol} nie ma providerId CoinGecko; użyto fallbacku z danych zakupu.`,
      };
    }

    return {
      points: [],
      warning: `Brakuje historii cen dla ${symbol} (${resolvedMarketCurrency}); użyto fallbacku z danych zakupu.`,
    };
  } catch {
    return {
      points: [],
      warning: `Nie udało się zbudować historii dla ${symbol}; użyto fallbacku z danych zakupu.`,
    };
  }
};

/**
 * Daily closes of one instrument in its quote currency, from the same cached providers as the
 * portfolio history (used by the instrument chart and the comparison of holdings).
 */
export const fetchInstrumentPriceHistory = (
  definition: Omit<InstrumentHistoryDefinition, "historyKey">,
  startDate: string,
  endDate: string
) => fetchInstrumentHistory({ historyKey: "instrument-chart", ...definition }, startDate, endDate);

const chunkDateRange = (startDate: string, endDate: string) => {
  const chunks: Array<{ startDate: string; endDate: string }> = [];
  let cursor = startDate;

  while (cursor <= endDate) {
    const nextEnd = addDays(
      cursor,
      Math.min(NBP_CHUNK_MAX_DAYS - 1, getDaysBetween(cursor, endDate))
    );

    chunks.push({
      startDate: cursor,
      endDate: nextEnd,
    });

    cursor = addDays(nextEnd, 1);
  }

  return chunks;
};

const fetchNbpFxChunk = async (
  table: "A" | "B",
  code: CurrencyCode,
  startDate: string,
  endDate: string
) => {
  const payload = await safeFetchJson<{
    rates?: Array<{
      effectiveDate?: string;
      mid?: number;
    }>;
  }>(
    `https://api.nbp.pl/api/exchangerates/rates/${table}/${encodeURIComponent(
      code
    )}/${startDate}/${endDate}?format=json`,
    20_000
  );

  return dedupeAndSortFxPoints(
    (payload?.rates ?? []).map((rate) => ({
      date: rate.effectiveDate ?? "",
      rate: rate.mid ?? 0,
    }))
  );
};

/** NBP average rates of one currency between two dates (cached; shared with the tax report). */
export const fetchHistoricalFxPoints = async (
  code: CurrencyCode,
  startDate: string,
  endDate: string
) => {
  if (code === "PLN") {
    return [{ date: startDate, rate: 1 }];
  }

  const cacheKey = `portfolio-history:v2:fx:${code}:${startDate}`;

  return getCachedOrFetchHistoryRange<FxPoint>(
    cacheKey,
    startDate,
    endDate,
    async (rangeStart, rangeEnd) => {
      const chunkPoints = await Promise.all(
        chunkDateRange(rangeStart, rangeEnd).map(async (chunk) => {
          const tableAPoints = await fetchNbpFxChunk("A", code, chunk.startDate, chunk.endDate);

          if (tableAPoints.length > 0) {
            return tableAPoints;
          }

          return fetchNbpFxChunk("B", code, chunk.startDate, chunk.endDate);
        })
      );

      return dedupeAndSortFxPoints(chunkPoints.flat());
    },
    `portfolio-history:fx:${code}:${startDate}:${endDate}`
  );
};

const buildFxSeries = async (
  codes: CurrencyCode[],
  startDate: string,
  endDate: string
) => {
  const uniqueCodes = Array.from(
    new Set(codes.map((code) => toCurrencyCode(code, "PLN")).concat("PLN"))
  );
  const dates = getDateRange(startDate, endDate);
  const fxEntries = await Promise.all(
    uniqueCodes.map(async (code) => {
      if (code === "PLN") {
        return {
          code,
          dailyRates: new Map(dates.map((date) => [date, 1] as const)),
          historicalDailyRates: new Map(dates.map((date) => [date, 1] as const)),
          warnings: [] as string[],
        };
      }

      const [points, fallbackRates] = await Promise.all([
        fetchHistoricalFxPoints(code, startDate, endDate),
        fetchFxRatesServer([code]).catch(() => ({} as Record<CurrencyCode, number>)),
      ]);
      const fallbackFxRates: Record<CurrencyCode, number> = FALLBACK_FX_RATES;
      const fallbackRate = fallbackRates[code] ?? fallbackFxRates[code];
      const dailyRates = new Map<string, number>();
      const historicalDailyRates = new Map<string, number | null>();
      let pointIndex = 0;
      let lastKnownRate: number | undefined;
      let lastKnownDate: string | undefined;
      let usedFallback = false;
      let missingRate = false;
      let firstUnavailableDate: string | null = null;
      let lastUnavailableDate: string | null = null;

      for (const date of dates) {
        while (pointIndex < points.length && points[pointIndex]!.date <= date) {
          lastKnownRate = points[pointIndex]!.rate;
          lastKnownDate = points[pointIndex]!.date;
          pointIndex += 1;
        }

        if (typeof lastKnownRate === "number" && shouldTrustHistoricalFxRate(lastKnownRate, lastKnownDate, date)) {
          dailyRates.set(date, lastKnownRate);
          historicalDailyRates.set(date, lastKnownRate);
          continue;
        }

        // Keep historical conversion separate from the valuation fallback.
        // The latter is useful for a provisional PLN history, but must never
        // be presented as an actual historic exchange rate.
        historicalDailyRates.set(date, null);
        firstUnavailableDate ??= date;
        lastUnavailableDate = date;
        if (lastKnownDate) missingRate = true;

        if (typeof fallbackRate === "number" && Number.isFinite(fallbackRate) && fallbackRate > 0) {
          dailyRates.set(date, fallbackRate);
          usedFallback = true;
        } else {
          dailyRates.set(date, 0);
          missingRate = true;
        }
      }

      return {
        code,
        dailyRates,
        historicalDailyRates,
        warnings:
          missingRate
            ? [`Brakuje historycznego kursu FX ${code} dla zakresu ${firstUnavailableDate}–${lastUnavailableDate}; części historii nie można wiarygodnie przeliczyć.`]
            : usedFallback || points.length === 0
              ? [
                  `Brak wcześniejszej historii FX ${code} przed ${firstUnavailableDate}; wstępna wycena PLN użyła kursu bieżącego, dlatego zwrot w tym okresie jest niepełny.`,
                ]
              : [],
      };
    })
  );

  const fxSeriesByCode = new Map(
    fxEntries.map((entry) => [entry.code, entry.dailyRates] as const)
  );
  const historicalFxSeriesByCode = new Map(
    fxEntries.map((entry) => [entry.code, entry.historicalDailyRates] as const)
  );
  const warnings = fxEntries.flatMap((entry) => entry.warnings);
  const warningsByCode = new Map(
    fxEntries.map((entry) => [entry.code, entry.warnings] as const)
  );

  return {
    fxSeriesByCode,
    historicalFxSeriesByCode,
    warnings,
    warningsByCode,
  };
};

const getSegmentHistoryKey = ({
  kind,
  symbol,
  providerId,
  purchaseDate,
}: {
  kind: AssetKind;
  symbol: string;
  providerId?: string;
  purchaseDate: string;
}) => {
  if (kind === "bond") {
    return `${kind}:${normalizeSymbol(symbol)}:${purchaseDate}`;
  }

  if (kind === "crypto" || kind === "etf" || (kind === "stock" && providerId)) {
    return `${kind}:${normalizeSymbol(providerId ?? symbol)}`;
  }

  return `${kind}:${normalizeSymbol(symbol)}`;
};

type PositionShape = { instrumentType?: string; positionDirection?: string; contractMultiplier?: number };

const isResultOnlyPosition = (position: PositionShape) =>
  position.instrumentType === "CFD" || position.positionDirection === "SHORT";

const toResultOnly = (position: PositionShape, filePrice?: number): PortfolioHistorySegment["resultOnly"] =>
  isResultOnlyPosition(position)
    ? {
        direction: position.positionDirection === "SHORT" ? -1 : 1,
        multiplier: position.contractMultiplier && position.contractMultiplier > 0 ? position.contractMultiplier : 1,
        isCfd: position.instrumentType === "CFD",
        ...(filePrice && filePrice > 0 ? { filePrice } : {}),
      }
    : undefined;

/** A CFD keeps its history apart from a share that happens to have the same ticker. */
const getPositionHistoryKey = (position: PositionShape, key: Parameters<typeof getSegmentHistoryKey>[0]) =>
  position.instrumentType === "CFD" ? `cfd:${normalizeSymbol(key.symbol)}` : getSegmentHistoryKey(key);

const buildOpenAssetSegment = (asset: PortfolioAsset, today: string): PortfolioHistorySegment => ({
  id: asset.id,
  groupKey: getPortfolioAssetGroupKey(asset),
  historyKey: getPositionHistoryKey(asset, {
    kind: asset.kind,
    symbol: asset.symbol,
    providerId: asset.providerId,
    purchaseDate: asset.purchaseDate,
  }),
  resultOnly: toResultOnly(asset, asset.latestPrice),
  kind: asset.kind,
  symbol: asset.symbol,
  quantity: round(asset.quantity, 6),
  purchaseDate: asset.purchaseDate,
  startDate: asset.purchaseDate,
  endDate: today,
  marketCurrency: toCurrencyCode(asset.marketCurrency),
  marketMic: asset.instrumentIdentity?.mic,
  marketExchange: asset.instrumentIdentity?.exchangeCode ?? asset.instrumentIdentity?.exchange,
  purchaseCurrency: toCurrencyCode(asset.purchaseCurrency),
  purchasePriceCurrency:
    typeof asset.purchasePriceCurrency === "string" && asset.purchasePriceCurrency
      ? toCurrencyCode(asset.purchasePriceCurrency)
      : undefined,
  purchaseFxRateToPln:
    typeof asset.purchaseFxRateToPln === "number" &&
    Number.isFinite(asset.purchaseFxRateToPln) &&
    asset.purchaseFxRateToPln > 0
      ? round(asset.purchaseFxRateToPln, 8)
      : undefined,
  purchasePrice: round(asset.purchasePrice, 8),
  provider: asset.provider,
  providerId: asset.providerId,
  priceScale: asset.priceScale,
});

const getAllocationShape = (sale: PortfolioSale, allocation: PortfolioSale["allocations"][number]): PositionShape => ({
  instrumentType: allocation.instrumentType ?? sale.instrumentType,
  positionDirection: allocation.positionDirection ?? sale.positionDirection,
  contractMultiplier: allocation.contractMultiplier ?? sale.contractMultiplier,
});

const buildSoldAllocationSegment = (
  sale: PortfolioSale,
  allocation: PortfolioSale["allocations"][number]
): PortfolioHistorySegment | null => {
  const startDate = toDateInputValue(allocation.purchaseDate);
  const endDate = shiftDateInputValue(toDateInputValue(sale.saleDate), -1);

  if (endDate < startDate) {
    return null;
  }

  return {
    id: `${sale.id}:${allocation.lotId}`,
    groupKey: getPortfolioAssetGroupKey({
      kind: allocation.kind ?? sale.kind,
      symbol: allocation.symbol ?? sale.symbol,
    }),
    historyKey: getPositionHistoryKey(getAllocationShape(sale, allocation), {
      kind: allocation.kind ?? sale.kind,
      symbol: allocation.symbol ?? sale.symbol,
      providerId: allocation.providerId ?? sale.providerId,
      purchaseDate: allocation.purchaseDate,
    }),
    resultOnly: toResultOnly(getAllocationShape(sale, allocation)),
    kind: allocation.kind ?? sale.kind,
    symbol: allocation.symbol ?? sale.symbol,
    quantity: round(allocation.quantity, 6),
    purchaseDate: allocation.purchaseDate,
    startDate,
    endDate,
    marketCurrency: toCurrencyCode(allocation.marketCurrency ?? sale.marketCurrency),
    marketMic: allocation.instrumentIdentity?.mic ?? sale.instrumentIdentity?.mic,
    marketExchange:
      allocation.instrumentIdentity?.exchangeCode ??
      allocation.instrumentIdentity?.exchange ??
      sale.instrumentIdentity?.exchangeCode ??
      sale.instrumentIdentity?.exchange,
    purchaseCurrency: toCurrencyCode(allocation.purchaseCurrency),
    purchasePriceCurrency:
      typeof allocation.purchasePriceCurrency === "string" && allocation.purchasePriceCurrency
        ? toCurrencyCode(allocation.purchasePriceCurrency)
        : undefined,
    purchaseFxRateToPln:
      typeof allocation.purchaseFxRateToPln === "number" &&
      Number.isFinite(allocation.purchaseFxRateToPln) &&
      allocation.purchaseFxRateToPln > 0
        ? round(allocation.purchaseFxRateToPln, 8)
        : undefined,
    purchasePrice: round(allocation.purchasePrice, 8),
    provider: allocation.provider ?? sale.provider,
    providerId: allocation.providerId ?? sale.providerId,
    priceScale: allocation.priceScale ?? sale.priceScale,
  } satisfies PortfolioHistorySegment;
};

const getNeededFxCodes = (
  assets: PortfolioAsset[],
  sales: PortfolioSale[],
  benchmarks: PortfolioBenchmarkDefinition[] = [],
  operations: PortfolioOperation[] = []
) => {
  const codes = new Set<CurrencyCode>(["PLN"]);

  for (const asset of assets) {
    codes.add(toCurrencyCode(asset.marketCurrency));
    codes.add(toCurrencyCode(asset.purchaseCurrency));
    codes.add(toCurrencyCode(asset.purchasePriceCurrency, asset.purchaseCurrency));
  }

  for (const sale of sales) {
    for (const allocation of sale.allocations) {
      codes.add(toCurrencyCode(allocation.purchaseCurrency));
      codes.add(toCurrencyCode(allocation.purchasePriceCurrency, allocation.purchaseCurrency));
      codes.add(toCurrencyCode(allocation.marketCurrency ?? sale.marketCurrency));
    }
  }

  for (const benchmark of benchmarks) {
    codes.add(toCurrencyCode(benchmark.marketCurrency));
  }

  for (const operation of operations) {
    for (const delta of getOperationCashDeltas(operation)) {
      codes.add(toCurrencyCode(delta.currency));
    }
  }

  return Array.from(codes);
};

const getPortfolioHistoryStartDate = ({
  assets,
  sales,
  realizedAdjustments,
  operations = [],
}: {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
  operations?: PortfolioOperation[];
}) => {
  const candidateDates = [
    ...assets.map((asset) => asset.purchaseDate),
    ...sales.flatMap((sale) => [sale.saleDate, ...sale.allocations.map((allocation) => allocation.purchaseDate)]),
    ...realizedAdjustments.map((adjustment) => adjustment.date),
    ...operations
      .filter((operation) => getOperationCashDeltas(operation).length > 0)
      .map((operation) => operation.date),
  ]
    .map((date) => toDateInputValue(date, ""))
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right));

  return candidateDates[0] ?? null;
};

const addAmountToDateMap = (map: Map<string, number>, date: string, amount: number) => {
  if (!Number.isFinite(amount) || amount === 0) {
    return;
  }

  map.set(date, round((map.get(date) ?? 0) + amount));
};

const getFxRateForDate = (
  fxSeriesByCode: Map<CurrencyCode, Map<string, number>>,
  code: CurrencyCode,
  date: string
) => {
  const normalizedCode = toCurrencyCode(code, "PLN");

  if (normalizedCode === "PLN") {
    return 1;
  }

  const fallbackFxRates: Record<CurrencyCode, number> = FALLBACK_FX_RATES;
  return fxSeriesByCode.get(normalizedCode)?.get(date) ?? fallbackFxRates[normalizedCode] ?? 0;
};

const getHistoricalFxRateForDate = (
  fxSeriesByCode: Map<CurrencyCode, Map<string, number | null>>,
  code: CurrencyCode,
  date: string
) => fxSeriesByCode.get(toCurrencyCode(code, "PLN"))?.get(date) ?? null;

export const getPortfolioTwrFxWarnings = (
  requiredFxCodes: readonly CurrencyCode[],
  warningsByCode: ReadonlyMap<CurrencyCode, readonly string[]>
) => requiredFxCodes.flatMap((code) => warningsByCode.get(code) ?? []);

const convertToPlnOnDate = (
  amount: number,
  currency: CurrencyCode,
  date: string,
  fxSeriesByCode: Map<CurrencyCode, Map<string, number>>
) => round(amount * getFxRateForDate(fxSeriesByCode, currency, date));

type PurchaseValueSource = {
  purchaseCurrency: CurrencyCode;
  purchasePriceCurrency?: CurrencyCode;
  purchaseFxRateToPln?: number;
  purchaseDate: string;
};

const getPurchasePriceCurrency = (source: PurchaseValueSource) =>
  toCurrencyCode(source.purchasePriceCurrency, source.purchaseCurrency);

const convertPurchaseValueToPlnOnDate = (
  amount: number,
  source: PurchaseValueSource,
  fxSeriesByCode: Map<CurrencyCode, Map<string, number>>
) => {
  if (
    typeof source.purchaseFxRateToPln === "number" &&
    Number.isFinite(source.purchaseFxRateToPln) &&
    source.purchaseFxRateToPln > 0
  ) {
    return round(amount * source.purchaseFxRateToPln);
  }

  return convertToPlnOnDate(
    amount,
    getPurchasePriceCurrency(source),
    source.purchaseDate,
    fxSeriesByCode
  );
};

export const buildBuyCashflowEvents = (
  assets: PortfolioAsset[],
  sales: PortfolioSale[],
  fxSeriesByCode: Map<CurrencyCode, Map<string, number>>,
  operations: PortfolioOperation[] = []
) => {
  const events = new Map<string, number>();
  const cashImpactLotIds = new Set(
    operations
      .filter(
        (operation) =>
          operation.operationType === "BUY" && operation.metadata.cashImpact === true
      )
      .map((operation) => operation.metadata.lotId)
      .filter((lotId): lotId is string => typeof lotId === "string")
  );
  const cashImpactSaleIds = new Set(
    operations
      .filter(
        (operation) =>
          operation.operationType === "SELL" && operation.metadata.cashImpact === true
      )
      .map((operation) => operation.metadata.saleId)
      .filter((saleId): saleId is string => typeof saleId === "string")
  );

  // A purchase imported from a broker (XTB) is a cash-ledger BUY with cashImpact,
  // but it carries no lotId: the importer links one only for the lots that are
  // still open, so the purchases of positions that were sold later (88 of 141 on
  // a real import) could not be recognised. Their cost was then counted as new
  // capital at the purchase date while their sale, being mirrored, took nothing
  // out, so "net invested" grew by the cost of every sold lot (5,493 PLN on a
  // 7,019 PLN account), the P/L turned negative and the daily returns showed
  // -67% and -82% on days with a purchase (TWR -97.8%, instead of +48.7%).
  // Such a purchase is matched by instrument and day, and by the quantity that
  // is left on that day, so that a legacy lot bought the same day is not lost.
  const portfolioId = operations.find((operation) => operation.portfolioId)?.portfolioId;
  const unlinkedLedgerPurchases = new Map<string, number>();
  if (portfolioId) {
    for (const operation of operations) {
      if (
        operation.operationType !== "BUY" ||
        operation.metadata.cashImpact !== true ||
        typeof operation.metadata.lotId === "string" ||
        !operation.assetId ||
        !(typeof operation.quantity === "number" && operation.quantity > 0)
      ) {
        continue;
      }
      const key = `${operation.assetId}|${toDateInputValue(operation.date, "")}`;
      unlinkedLedgerPurchases.set(key, (unlinkedLedgerPurchases.get(key) ?? 0) + operation.quantity);
    }
  }
  const takeUnlinkedLedgerPurchase = (
    target: Parameters<typeof getPortfolioInstrumentId>[1],
    purchaseDate: string,
    quantity: number
  ) => {
    if (!portfolioId || !(quantity > 0)) return false;
    const key = `${getPortfolioInstrumentId(portfolioId, target)}|${toDateInputValue(purchaseDate, "")}`;
    const remaining = unlinkedLedgerPurchases.get(key);
    if (remaining === undefined || remaining + LEDGER_PURCHASE_QUANTITY_TOLERANCE < quantity) return false;
    unlinkedLedgerPurchases.set(key, remaining - quantity);
    return true;
  };

  for (const asset of assets) {
    // A CFD or a short never puts its notional into the portfolio.
    if (cashImpactLotIds.has(asset.id) || isResultOnlyPosition(asset)) {
      continue;
    }
    if (takeUnlinkedLedgerPurchase(asset, asset.purchaseDate, asset.quantity)) {
      continue;
    }
    const investedPln = round(
      convertPurchaseValueToPlnOnDate(
        asset.purchasePrice * asset.quantity,
        asset,
        fxSeriesByCode
      ) + asset.feePln
    );

    addAmountToDateMap(events, asset.purchaseDate, investedPln);
  }

  for (const sale of sales) {
    for (const allocation of sale.allocations) {
      if (cashImpactLotIds.has(allocation.lotId) || isResultOnlyPosition(getAllocationShape(sale, allocation))) {
        continue;
      }
      if (
        takeUnlinkedLedgerPurchase(
          {
            kind: allocation.kind ?? sale.kind,
            symbol: allocation.symbol ?? sale.symbol,
            instrumentIdentity: allocation.instrumentIdentity ?? sale.instrumentIdentity,
            instrumentType: allocation.instrumentType ?? sale.instrumentType,
            positionDirection: allocation.positionDirection ?? sale.positionDirection,
          },
          allocation.purchaseDate,
          allocation.quantity
        )
      ) {
        continue;
      }
      const investedPln = round(
        convertPurchaseValueToPlnOnDate(
          allocation.purchasePrice * allocation.quantity,
          allocation,
          fxSeriesByCode
        ) + allocation.allocatedBuyFeePln
      );

      addAmountToDateMap(events, allocation.purchaseDate, investedPln);
    }
  }

  // A sale with no cash row of its own. A sold CFD or short never has one and moves no capital.
  // For the others the cash ledger either holds the money under a row that does not name the sale
  // (matched like the purchases above), or does not hold it at all: then the money left the
  // portfolio, and the whole proceeds are taken out, so that the realized result stays in the
  // profit and the day's return is only the price change. Taking out just the cost lost that result,
  // which is why every such sale used to hide all percentage returns.
  const unlinkedLedgerSales = operations.flatMap((operation) =>
    operation.operationType === "SELL" &&
    operation.metadata.cashImpact === true &&
    typeof operation.metadata.saleId !== "string" &&
    operation.assetId &&
    typeof operation.quantity === "number" && operation.quantity > 0
      ? [{ assetId: operation.assetId, date: toDateInputValue(operation.date, ""), left: operation.quantity }]
      : []
  );
  const salesWithoutCashRow = sales.filter((sale) => {
    if (cashImpactSaleIds.has(sale.id) || isResultOnlyPosition(sale)) return false;
    if (!portfolioId) return true;
    const assetId = getPortfolioInstrumentId(portfolioId, sale);
    const date = toDateInputValue(sale.saleDate, "");
    const row = unlinkedLedgerSales.find(
      (item) => item.assetId === assetId && item.date === date && item.left + LEDGER_PURCHASE_QUANTITY_TOLERANCE >= sale.quantity
    );
    if (!row) return true;
    row.left -= sale.quantity;
    return false;
  });

  let hasUnmirroredSale = false;
  let salesWithoutCashRecord = 0;
  for (const sale of salesWithoutCashRow) {
    // A cash row left over for the same instrument or day may be this sale's money: taking the
    // proceeds out as well would count it twice, so the returns stay withheld.
    const assetId = portfolioId ? getPortfolioInstrumentId(portfolioId, sale) : null;
    const date = toDateInputValue(sale.saleDate, "");
    const mayBeBooked = unlinkedLedgerSales.some(
      (item) => item.left > LEDGER_PURCHASE_QUANTITY_TOLERANCE && (item.assetId === assetId || item.date === date)
    );
    if (mayBeBooked) {
      hasUnmirroredSale = true;
      addAmountToDateMap(events, sale.saleDate, -round(sale.realizedInvestedPln));
      continue;
    }
    salesWithoutCashRecord += 1;
    const result = Number.isFinite(sale.realizedProfitLossPln) ? sale.realizedProfitLossPln : 0;
    addAmountToDateMap(events, sale.saleDate, -round(sale.realizedInvestedPln + result));
  }

  return { events, hasUnmirroredSale, salesWithoutCashRecord };
};

const buildCashLedgerEvents = (
  operations: PortfolioOperation[],
  accounts: PortfolioAccount[],
  fxSeriesByCode: Map<CurrencyCode, Map<string, number>>
) => {
  const deltasByDate = new Map<string, ReturnType<typeof getOperationCashDeltas>>();
  const externalFlowsByDate = new Map<string, number>();
  const externalCashFlowEntries: Array<{ date: string; amountPln: number; kind: "DEPOSIT" | "WITHDRAW" | "BALANCE_ADJUSTMENT" | "ARCHIVE_ADJUSTMENT" }> = [];

  operations.forEach((operation) => {
    const date = toDateInputValue(operation.date, "");
    if (!date) return;

    const deltas = getOperationCashDeltas(operation);
    if (!deltas.length) return;

    deltasByDate.set(date, [...(deltasByDate.get(date) ?? []), ...deltas]);

    const isExternalFlow =
      operation.operationType === "DEPOSIT" ||
      operation.operationType === "WITHDRAW" ||
      (operation.operationType === "CUSTOM" &&
        operation.metadata.cashEntryKind === "BALANCE_ADJUSTMENT");

    if (isExternalFlow) {
      const flowPln = deltas.reduce(
        (total, delta) =>
          total + convertToPlnOnDate(delta.amount, delta.currency, date, fxSeriesByCode),
        0
      );
      addAmountToDateMap(externalFlowsByDate, date, flowPln);
      if (flowPln !== 0) {
        externalCashFlowEntries.push({
          date,
          amountPln: round(flowPln),
          kind: operation.operationType === "DEPOSIT"
            ? "DEPOSIT"
            : operation.operationType === "WITHDRAW"
              ? "WITHDRAW"
              : "BALANCE_ADJUSTMENT",
        });
      }
    }
  });

  // Archiving is a current-state choice, not a deletion of the ledger. Keep
  // every historical side of transfers/conversions, then neutralize only a
  // residual balance removed from the current view on the archive date. A
  // fully transferred account therefore contributes exactly zero external
  // flow and can never manufacture P/L.
  const archivedByDate = new Map<string, PortfolioAccount[]>();
  for (const account of accounts) {
    const archivedDate = getPortfolioAccountArchivedDate(account);
    if (!archivedDate) continue;
    archivedByDate.set(archivedDate, [...(archivedByDate.get(archivedDate) ?? []), account]);
  }

  const balancesByKey = new Map<string, { accountId: string; currency: CurrencyCode; amount: number }>();
  const ledgerDates = Array.from(new Set([...deltasByDate.keys(), ...archivedByDate.keys()])).sort();
  for (const date of ledgerDates) {
    for (const delta of deltasByDate.get(date) ?? []) {
      const key = `${delta.accountId}:${delta.currency}`;
      const current = balancesByKey.get(key);
      balancesByKey.set(key, {
        accountId: delta.accountId,
        currency: delta.currency,
        amount: round((current?.amount ?? 0) + delta.amount, 8),
      });
    }

    for (const account of archivedByDate.get(date) ?? []) {
      const removedValuePln = Array.from(balancesByKey.values())
        .filter((balance) => balance.accountId === account.id && balance.amount !== 0)
        .reduce(
          (total, balance) =>
            total + convertToPlnOnDate(balance.amount, balance.currency, date, fxSeriesByCode),
          0
        );
      if (removedValuePln !== 0) {
        addAmountToDateMap(externalFlowsByDate, date, -removedValuePln);
        externalCashFlowEntries.push({
          date,
          amountPln: round(-removedValuePln),
          kind: "ARCHIVE_ADJUSTMENT",
        });
      }
    }
  }

  return { deltasByDate, externalFlowsByDate, externalCashFlowEntries };
};

/**
 * Results kept beside the cash ledger, which the history has to add to the profit.
 *
 * A broker import writes some results twice: as a cash row (the money) and as a saved result, which
 * the current view uses. The money is already in the history's value, so adding the saved result
 * again counted it twice. The two share the import key, as the closed-CFD list relies on.
 * A sold CFD or short without a cash row is the opposite case: neither its money nor its result is
 * anywhere else in the history, so the result is added here.
 */
export const buildAdjustmentEvents = (
  realizedAdjustments: PortfolioRealizedAdjustment[],
  operations: PortfolioOperation[] = [],
  sales: PortfolioSale[] = []
) => {
  const bookedInCash = new Set<string>();
  const salesBookedInCash = new Set<string>();
  for (const operation of operations) {
    if (!getOperationCashDeltas(operation).length) continue;
    if (typeof operation.metadata.importKey === "string") bookedInCash.add(`${operation.metadata.importKey}:result`);
    bookedInCash.add(`${operation.id}:result`);
    if (operation.operationType === "SELL" && typeof operation.metadata.saleId === "string") salesBookedInCash.add(operation.metadata.saleId);
  }

  const events = new Map<string, number>();
  for (const adjustment of realizedAdjustments) {
    if (adjustment.importKey && bookedInCash.has(adjustment.importKey)) continue;
    addAmountToDateMap(events, adjustment.date, adjustment.amountPlnSnapshot);
  }
  for (const sale of sales) {
    if (!isResultOnlyPosition(sale) || salesBookedInCash.has(sale.id)) continue;
    addAmountToDateMap(events, sale.saleDate, sale.realizedProfitLossPln);
  }

  return events;
};

const buildInstrumentDefinitions = (segments: PortfolioHistorySegment[]) => {
  const definitions = new Map<string, InstrumentHistoryDefinition>();

  for (const segment of segments) {
    const reference = segment.resultOnly?.isCfd ? [{ date: segment.purchaseDate, price: segment.purchasePrice }] : [];
    const known = definitions.get(segment.historyKey);

    if (known) {
      if (reference.length > 0) known.cfdReferences = [...(known.cfdReferences ?? []), ...reference];
      continue;
    }

    definitions.set(segment.historyKey, {
      historyKey: segment.historyKey,
      kind: segment.kind,
      symbol: segment.symbol,
      marketCurrency: segment.marketCurrency,
      provider: segment.provider,
      providerId: segment.providerId,
      priceScale: segment.priceScale,
      purchaseDate: segment.purchaseDate,
      ...(segment.resultOnly?.isCfd ? { isCfd: true, cfdReferences: reference } : {}),
    });
  }

  return Array.from(definitions.values());
};

/** A mix is replaced by its parts: those are what needs quotes and exchange rates. */
const expandBenchmarks = (benchmarks: PortfolioBenchmarkDefinition[]) =>
  benchmarks.flatMap((benchmark) => (isMixBenchmark(benchmark) ? (benchmark.components ?? []).map((part) => part.benchmark) : [benchmark]));

/**
 * A benchmark has a key of its own even when the same instrument is held: the holding is valued at
 * traded prices, the benchmark at total return, and the two series must not replace each other.
 */
const getBenchmarkHistoryKey = (benchmark: PortfolioBenchmarkDefinition) =>
  isSyntheticBenchmark(benchmark)
    ? `mexo:${benchmark.id}`
    : benchmark.kind === "crypto" ||
  benchmark.kind === "etf" ||
  (benchmark.kind === "stock" && benchmark.providerId)
    ? `benchmark:${benchmark.kind}:${normalizeSymbol(benchmark.providerId ?? benchmark.symbol)}`
    : `benchmark:${benchmark.kind}:${normalizeSymbol(benchmark.symbol)}`;

const buildBenchmarkInstrumentDefinitions = ({
  benchmarks,
  startDate,
}: {
  benchmarks: PortfolioBenchmarkDefinition[];
  startDate: string;
}) => {
  const definitions = new Map<string, InstrumentHistoryDefinition>();

  // Inflation, the deposit and mixes are computed here, not fetched as quotes.
  for (const benchmark of expandBenchmarks(benchmarks).filter((item) => !isSyntheticBenchmark(item))) {
    const historyKey = getBenchmarkHistoryKey(benchmark);

    if (definitions.has(historyKey)) {
      continue;
    }

    definitions.set(historyKey, {
      historyKey,
      kind: benchmark.kind,
      symbol: benchmark.symbol,
      marketCurrency: toCurrencyCode(benchmark.marketCurrency),
      provider: benchmark.provider,
      providerId: benchmark.providerId,
      priceScale: benchmark.priceScale,
      purchaseDate: startDate,
      priceBasis: "total-return",
    });
  }

  return Array.from(definitions.values());
};

type SyntheticBenchmarkData = {
  inflation: Array<{ month: string; index: number }> | null;
  deposit: Array<{ date: string; annualRate: number }> | null;
};

/** Reads only the sources the selected benchmarks need; a failed read leaves that source empty. */
const loadSyntheticBenchmarkData = async (benchmarks: PortfolioBenchmarkDefinition[]): Promise<SyntheticBenchmarkData> => {
  const used = new Set(expandBenchmarks(benchmarks).filter(isSyntheticBenchmark).map((benchmark) => benchmark.providerId));
  const [inflation, deposit] = await Promise.all([
    used.has(INFLATION_PROVIDER_ID) ? getPolishInflationIndex().catch(() => []) : Promise.resolve(null),
    used.has(DEPOSIT_PROVIDER_ID) ? getPoloniaRates().then((response) => response.rates).catch(() => []) : Promise.resolve(null),
  ]);
  return { inflation, deposit };
};

/**
 * Puts inflation and the deposit into the instrument histories as PLN price series, then each
 * mix, built from its parts' PLN prices. `buildBenchmarkReturnSeries` then treats them like quotes.
 */
const addSyntheticBenchmarkHistories = ({
  benchmarks,
  dates,
  fxSeriesByCode,
  instrumentHistoryByKey,
  warnings,
  data,
}: {
  benchmarks: PortfolioBenchmarkDefinition[];
  dates: string[];
  fxSeriesByCode: Map<CurrencyCode, Map<string, number>>;
  instrumentHistoryByKey: Map<string, InstrumentHistoryResult>;
  warnings: Set<string>;
  data: SyntheticBenchmarkData;
}) => {
  for (const benchmark of expandBenchmarks(benchmarks).filter(isSyntheticBenchmark)) {
    const key = getBenchmarkHistoryKey(benchmark);
    if (instrumentHistoryByKey.has(key)) continue;
    if (benchmark.providerId === INFLATION_PROVIDER_ID) {
      instrumentHistoryByKey.set(key, { points: buildInflationIndexPoints(data.inflation ?? [], dates) });
    } else if (benchmark.providerId === DEPOSIT_PROVIDER_ID) {
      instrumentHistoryByKey.set(key, { points: buildDepositIndexPoints(data.deposit ?? [], dates) });
    }
  }

  for (const mix of benchmarks.filter(isMixBenchmark)) {
    const parts = mix.components ?? [];
    const partSeries = buildBenchmarkReturnSeries({
      benchmarks: parts.map((part) => part.benchmark),
      dates,
      fxSeriesByCode,
      instrumentHistoryByKey,
      warnings: new Set<string>(),
    });
    const missing = parts.filter((part) => !partSeries.some((series) => series.id === part.benchmark.id));
    if (missing.length > 0) {
      warnings.add(`Benchmark złożony ${mix.name} nie ma historii składnika ${missing.map((part) => part.benchmark.name).join(", ")}; pominięto go na wykresie.`);
      continue;
    }
    const points = combineMixSeries(
      parts.map((part) => ({ weight: part.weight, points: partSeries.find((series) => series.id === part.benchmark.id)?.points ?? [] })),
      dates
    );
    instrumentHistoryByKey.set(getBenchmarkHistoryKey(mix), { points });
  }
};

const buildBenchmarkReturnSeries = ({
  benchmarks,
  dates,
  fxSeriesByCode,
  instrumentHistoryByKey,
  warnings,
}: {
  benchmarks: PortfolioBenchmarkDefinition[];
  dates: string[];
  fxSeriesByCode: Map<CurrencyCode, Map<string, number>>;
  instrumentHistoryByKey: Map<string, InstrumentHistoryResult>;
  warnings: Set<string>;
}): PortfolioBenchmarkHistorySeries[] =>
  benchmarks
    .map((benchmark) => {
      const history = instrumentHistoryByKey.get(getBenchmarkHistoryKey(benchmark));
      const historyPoints = history?.points ?? [];
      const marketCurrency = toCurrencyCode(benchmark.marketCurrency);

      if (historyPoints.length === 0 || dates.length === 0) {
        // Always said, even when the instrument history carries its own warning:
        // that one ("uzyto fallbacku z danych zakupu") is about holdings, the UI
        // hides it, and a benchmark with no series then vanished without a word.
        warnings.add(
          `Nie udało się pobrać historii dla benchmarku ${benchmark.name}; pominięto go na wykresie.`
        );
        return null;
      }

      let pointIndex = 0;
      let lastKnownClose: number | undefined;
      let previousPricePln: number | null = null;
      let cumulativeReturnFactor = 1;

      const points = dates.reduce<PortfolioBenchmarkHistorySeries["points"]>((nextPoints, date) => {
        while (pointIndex < historyPoints.length && historyPoints[pointIndex]!.date <= date) {
          lastKnownClose = historyPoints[pointIndex]!.close;
          pointIndex += 1;
        }

        if (
          typeof lastKnownClose === "number" &&
          Number.isFinite(lastKnownClose) &&
          lastKnownClose > 0
        ) {
          const pricePln =
            lastKnownClose * getFxRateForDate(fxSeriesByCode, marketCurrency, date);

          if (pricePln > 0) {
            if (previousPricePln !== null && previousPricePln > 0) {
              cumulativeReturnFactor *= pricePln / previousPricePln;
            }

            previousPricePln = pricePln;

            nextPoints.push({
              date,
              price: round(lastKnownClose, 8),
              pricePln: round(pricePln, 6),
              returnPercent: round((cumulativeReturnFactor - 1) * 100, 2),
            });
          }
        }

        return nextPoints;
      }, []);

      if (points.length === 0) {
        warnings.add(
          `Nie udało się dopasować historii kursu dla benchmarku ${benchmark.name}; pominięto go na wykresie.`
        );
        return null;
      }

      return {
        id: benchmark.id,
        label: benchmark.name,
        points,
      } satisfies PortfolioBenchmarkHistorySeries;
    })
    .filter((series): series is PortfolioBenchmarkHistorySeries => Boolean(series));

const buildAssetSeriesDefinitions = ({
  assets,
  sales,
}: {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
}) => {
  const definitions = new Map<string, AssetSeriesDefinition>();

  for (const asset of assets) {
    const groupKey = getPortfolioAssetGroupKey(asset);

    if (!definitions.has(groupKey)) {
      definitions.set(groupKey, {
        groupKey,
        label: asset.name,
        symbol: asset.symbol,
        kind: asset.kind,
      });
    }
  }

  for (const sale of sales) {
    for (const allocation of sale.allocations) {
      const kind = allocation.kind ?? sale.kind;
      const symbol = allocation.symbol ?? sale.symbol;
      const groupKey = getPortfolioAssetGroupKey({ kind, symbol });

      if (!definitions.has(groupKey)) {
        definitions.set(groupKey, {
          groupKey,
          label: allocation.name ?? sale.name,
          symbol,
          kind,
        });
      }
    }
  }

  return Array.from(definitions.values()).sort((left, right) =>
    left.label.localeCompare(right.label, "pl")
  );
};

export const buildPortfolioHistory = async ({
  assets,
  sales,
  realizedAdjustments,
  operations: storedOperations = [],
  cashMode = "unset",
  accounts = [],
  benchmarks = [],
  presentationCurrency = "PLN",
  includeAssetSeries = true,
  bucketOfSegment,
  onProgress,
}: {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
  operations?: PortfolioOperation[];
  /** "off": the cash is not kept, so every trade and income is money paid in or taken out. */
  cashMode?: CashMode;
  accounts?: PortfolioAccount[];
  benchmarks?: PortfolioBenchmarkDefinition[];
  presentationCurrency?: CurrencyCode;
  /** Per-instrument daily series are optional; portfolio charts only need total points. */
  includeAssetSeries?: boolean;
  /**
   * Splits each day's value into named parts, for the OKI simulation. A lot is named by its
   * segment id (the asset's id, or "sale:lot" for a sold one); money above zero is counted as
   * "cash:PLN" or "cash:foreign".
   */
  bucketOfSegment?: (segmentId: string) => string;
  onProgress?: (progress: PortfolioHistoryProgressUpdate) => void;
}): Promise<PortfolioHistoryResponse> => {
  const isCashFree = cashMode === "off";
  const operations = isCashFree ? applyCashFreeMode(storedOperations) : storedOperations;
  const normalizedPresentationCurrency = toCurrencyCode(presentationCurrency, "PLN");
  const buildStartedAt = performance.now();
  const today = toDateInputValue(new Date().toISOString());
  const startDate = getPortfolioHistoryStartDate({
    assets,
    sales,
    realizedAdjustments,
    operations,
  });

  if (!startDate) {
    onProgress?.({ completed: 1, total: 1, phase: "Brak historii do pobrania" });
    return {
      points: [],
      warnings: [],
      twrStatus: "unavailable",
      twrStatusReason: "Brak danych historycznych do wyliczenia zwrotu.",
      presentationCurrency: normalizedPresentationCurrency,
      presentationTwrStatus: "unavailable",
      presentationTwrStatusReason: "Brak danych historycznych do wyliczenia zwrotu.",
      assetSeries: [],
      benchmarkSeries: [],
    };
  }

  const dates = getDateRange(startDate, today);
  const openSegments = assets.map((asset) => buildOpenAssetSegment(asset, today));
  const soldSegments = sales
    .flatMap((sale) => sale.allocations.map((allocation) => buildSoldAllocationSegment(sale, allocation)))
    .filter((segment): segment is PortfolioHistorySegment => Boolean(segment));
  const segments = [...openSegments, ...soldSegments];
  const warnings = new Set<string>();
  const twrIssues = new Set<string>();

  const instrumentDefinitions = Array.from(
    new Map(
      [
        ...buildInstrumentDefinitions(segments),
        ...buildBenchmarkInstrumentDefinitions({
          benchmarks,
          startDate,
        }),
      ].map((definition) => [definition.historyKey, definition] as const)
    ).values()
  );
  let completedHistoryTasks = 0;
  const totalHistoryTasks = instrumentDefinitions.length + 2;
  const reportHistoryTask = (phase: string) => {
    completedHistoryTasks = Math.min(totalHistoryTasks, completedHistoryTasks + 1);
    onProgress?.({
      completed: completedHistoryTasks,
      total: totalHistoryTasks,
      phase,
    });
  };
  onProgress?.({
    completed: 0,
    total: totalHistoryTasks,
    phase: "Przygotowuję historię portfela",
  });

  const fxStartedAt = performance.now();
  const requiredFxCodes = getNeededFxCodes(assets, sales, expandBenchmarks(benchmarks), operations);
  const syntheticBenchmarkDataPromise = loadSyntheticBenchmarkData(benchmarks);
  // Historical FX and instrument quotes are independent remote reads. Start the
  // FX side before assembling quote definitions, then wait for both below.
  // This deliberately leaves the cache keys, fallbacks and post-fetch
  // calculations unchanged.
  const fxSeriesPromise = buildFxSeries(
    [...new Set([...requiredFxCodes, normalizedPresentationCurrency])],
    startDate,
    today
  ).then((fxSeries) => {
    logHistoryDiagnostic("fx-ready", {
      currencies: requiredFxCodes.length,
      durationMs: Math.round(performance.now() - fxStartedAt),
    });
    reportHistoryTask("Historia kursów walut gotowa");
    return fxSeries;
  });
  const quotesStartedAt = performance.now();
  const instrumentHistoryEntriesPromise = Promise.all(
    instrumentDefinitions.map(async (definition, index) => {
      const history = await fetchInstrumentHistory(definition, startDate, today);
      reportHistoryTask(`Notowania ${index + 1}/${instrumentDefinitions.length} gotowe`);
      return [definition.historyKey, history] as const;
    })
  ).then((entries) => {
    logHistoryDiagnostic("quotes-ready", {
      instruments: instrumentDefinitions.length,
      durationMs: Math.round(performance.now() - quotesStartedAt),
    });
    return entries;
  });
  const [
    { fxSeriesByCode, historicalFxSeriesByCode, warnings: fxWarnings, warningsByCode },
    instrumentHistoryEntries,
  ] = await Promise.all([fxSeriesPromise, instrumentHistoryEntriesPromise]);

  for (const warning of fxWarnings) {
    warnings.add(warning);
  }
  // A missing rate for a source-currency cash flow/asset makes the PLN history
  // unreliable. A missing rate only for the selected display currency must
  // not invalidate the independently calculated PLN TWR.
  getPortfolioTwrFxWarnings(requiredFxCodes, warningsByCode).forEach((warning) => twrIssues.add(warning));

  const legacyCashflows = buildBuyCashflowEvents(
    assets,
    sales,
    fxSeriesByCode,
    operations
  );
  // Without cash, the trades that have no cash row are money paid in and taken out as well, and
  // XIRR has to see them. The map is copied before the ledger's flows are added to it.
  const unrecordedFlows = isCashFree ? Array.from(legacyCashflows.events) : [];
  const netInvestedEvents = legacyCashflows.events;
  if (legacyCashflows.hasUnmirroredSale) {
    // It is not known whether the cash ledger already holds this money, so neither
    // reading of the sale is safe for the percentage returns.
    twrIssues.add("Nie wiadomo, czy pieniądze ze starszej sprzedaży są już w rejestrze gotówki.");
  }
  const cashLedgerEvents = buildCashLedgerEvents(
    operations,
    accounts,
    fxSeriesByCode
  );
  cashLedgerEvents.externalFlowsByDate.forEach((amount, date) =>
    addAmountToDateMap(netInvestedEvents, date, amount)
  );
  const adjustmentEvents = buildAdjustmentEvents(realizedAdjustments, operations, sales);
  // Aggregate history discards per-asset lines, and the current chart screens
  // consume only portfolio-level points. Avoid allocating and filling another
  // date map per instrument unless an explicit caller asks for these series.
  const assetSeriesDefinitions = includeAssetSeries
    ? buildAssetSeriesDefinitions({ assets, sales })
    : [];
  const assetValueByGroupKey = new Map(
    assetSeriesDefinitions.map((definition) => [
      definition.groupKey,
      new Map<string, number>(dates.map((date) => [date, 0] as [string, number])),
    ] as const)
  );
  const instrumentHistoryByKey = new Map<string, InstrumentHistoryResult>(
    instrumentHistoryEntries
  );

  // A benchmark that is not also a holding has no purchase to fall back to, so
  // the "used the purchase data" wording would be wrong for it; it gets its own
  // warning from `buildBenchmarkReturnSeries`.
  const holdingHistoryKeys = new Set(segments.map((segment) => segment.historyKey));

  for (const [historyKey, history] of instrumentHistoryEntries) {
    if (history.warning && holdingHistoryKeys.has(historyKey)) {
      warnings.add(history.warning);
    }
  }

  addSyntheticBenchmarkHistories({
    benchmarks,
    dates,
    fxSeriesByCode,
    instrumentHistoryByKey,
    warnings,
    data: await syntheticBenchmarkDataPromise,
  });

  const benchmarkSeries = buildBenchmarkReturnSeries({
    benchmarks,
    dates,
    fxSeriesByCode,
    instrumentHistoryByKey,
    warnings,
  });

  const portfolioValueByDate = new Map<string, number>(dates.map((date) => [date, 0]));
  const bucketValuesByDate = new Map<string, Record<string, number>>();
  const addToBucket = (date: string, bucket: string, value: number) => {
    const values = bucketValuesByDate.get(date) ?? {};
    values[bucket] = round((values[bucket] ?? 0) + value);
    bucketValuesByDate.set(date, values);
  };

  for (const segment of segments) {
    const history = instrumentHistoryByKey.get(segment.historyKey);
    const historyPoints = history?.points ?? [];
    const firstHistoryDate = historyPoints[0]?.date;
    const initialGapDays =
      firstHistoryDate && firstHistoryDate > segment.startDate
        ? getDaysBetween(segment.startDate, firstHistoryDate)
        : 0;
    if (history?.warning) {
      twrIssues.add(`Brak pełnej historii notowań ${segment.symbol} (${segment.startDate}–${segment.endDate}).`);
    }
    const historyTradingDayPredicate = getHistoryTradingDayPredicate({
      symbol: segment.symbol,
      providerId: segment.providerId,
      kind: segment.kind,
      mic: segment.marketMic,
      exchange: segment.marketExchange,
    });
    if (hasUnreliableHistoryGap(historyPoints, segment.startDate, segment.endDate, historyTradingDayPredicate)) {
      twrIssues.add(`Historia notowań ${segment.symbol} pomija więcej niż ${MAX_MISSING_PRICE_SESSIONS} kolejnych sesji (${segment.startDate}–${segment.endDate}).`);
    }
    let pointIndex = 0;
    let lastKnownClose: number | undefined;
    let usedFallback = false;
    let usedFallbackAfterEntry = false;

    for (const date of dates) {
      if (date < segment.startDate || date > segment.endDate) {
        continue;
      }

      while (pointIndex < historyPoints.length && historyPoints[pointIndex]!.date <= date) {
        lastKnownClose = historyPoints[pointIndex]!.close;
        pointIndex += 1;
      }

      // A CFD with no quote history (no checked source) ends at the price the current view shows:
      // the one from the imported file. With a history it is priced from it, like a share.
      const filePrice = date === today && !historyPoints.length ? segment.resultOnly?.filePrice : undefined;
      const hasProviderPrice = filePrice !== undefined || (typeof lastKnownClose === "number" && lastKnownClose > 0);
      const unitPrice = filePrice ?? (hasProviderPrice ? lastKnownClose! : segment.purchasePrice);
      const convertedValue = segment.resultOnly
        ? hasProviderPrice
          ? convertToPlnOnDate(
              (unitPrice - segment.purchasePrice) * segment.quantity * segment.resultOnly.multiplier * segment.resultOnly.direction,
              segment.marketCurrency,
              date,
              fxSeriesByCode
            )
          : 0
        : convertToPlnOnDate(
            unitPrice * segment.quantity,
            hasProviderPrice ? segment.marketCurrency : getPurchasePriceCurrency(segment),
            date,
            fxSeriesByCode
          );
      const nextValue = round((portfolioValueByDate.get(date) ?? 0) + convertedValue);

      portfolioValueByDate.set(date, nextValue);
      if (bucketOfSegment) addToBucket(date, bucketOfSegment(segment.id), convertedValue);
      if (includeAssetSeries) {
        assetValueByGroupKey
          .get(segment.groupKey)
          ?.set(
            date,
            round((assetValueByGroupKey.get(segment.groupKey)?.get(date) ?? 0) + convertedValue)
          );
      }

      if (!hasProviderPrice) {
        usedFallback = true;
        if (date > segment.startDate) {
          usedFallbackAfterEntry = true;
        }
      }
    }

    if (usedFallbackAfterEntry) {
      twrIssues.add(`Pozycja ${segment.symbol} używa ceny zakupu zamiast kursu rynkowego po ${segment.startDate}.`);
    }

    if (usedFallback && historyPoints.length > 0 && initialGapDays > 5) {
      warnings.add(
        `Historia ${segment.symbol} ma braki na początku zakresu; brakujące dni wyceniono po cenie zakupu.`
      );
    }
  }

  const points: PortfolioHistoryPoint[] = [];
  let cumulativeNetInvestedPln = 0;
  let cumulativeAdjustmentsPln = 0;
  let cumulativeTimeWeightedReturnFactor = 1;
  let previousPortfolioValuePln: number | null = null;
  let previousCashShortfallPln = 0;
  let previousCashShortfallPresentation: number | null = 0;
  let cashShortfallSince: string | undefined;
  let cumulativeNetInvestedPresentation = 0;
  let cumulativeAdjustmentsPresentation = 0;
  let cumulativePresentationReturnFactor = 1;
  let previousPortfolioValuePresentation: number | null = null;
  let presentationFlowsComplete = true;
  let presentationAdjustmentsComplete = true;
  let hasMissingPresentationFx = false;
  const cashBalancesByKey = new Map<string, { accountId: string; currency: CurrencyCode; amount: number }>();
  const accountArchivedDates = new Map(
    accounts.map((account) => [account.id, getPortfolioAccountArchivedDate(account)] as const)
  );

  for (const date of dates) {
    const externalFlowPln = netInvestedEvents.get(date) ?? 0;
    const realizedAdjustmentPln = adjustmentEvents.get(date) ?? 0;

    cumulativeNetInvestedPln = round(
      cumulativeNetInvestedPln + externalFlowPln
    );
    cumulativeAdjustmentsPln = round(
      cumulativeAdjustmentsPln + realizedAdjustmentPln
    );

    for (const delta of cashLedgerEvents.deltasByDate.get(date) ?? []) {
      const key = `${delta.accountId}:${delta.currency}`;
      const current = cashBalancesByKey.get(key);
      cashBalancesByKey.set(key, {
        accountId: delta.accountId,
        currency: delta.currency,
        amount: round((current?.amount ?? 0) + delta.amount, 8),
      });
    }
    const cashValuePln = Array.from(cashBalancesByKey.values()).reduce(
      (total, balance) => {
        const archivedDate = accountArchivedDates.get(balance.accountId);
        if (archivedDate && archivedDate <= date) return total;
        const balancePln = convertToPlnOnDate(balance.amount, balance.currency, date, fxSeriesByCode);
        if (bucketOfSegment && balancePln > 0) addToBucket(date, balance.currency === "PLN" ? "cash:PLN" : "cash:foreign", balancePln);
        return total + balancePln;
      },
      0
    );
    const portfolioValuePln = round(
      (portfolioValueByDate.get(date) ?? 0) + cashValuePln
    );
    const netInvestedPln = round(cumulativeNetInvestedPln);
    const cashShortfallPln = round(Math.max(0, -cashValuePln));
    if (!cashShortfallSince && cashShortfallPln > CASH_SHORTFALL_NOTICE_PLN) cashShortfallSince = date;
    const profitLossPln = round(
      portfolioValuePln - netInvestedPln + cumulativeAdjustmentsPln
    );

    const presentationRateToPln = getHistoricalFxRateForDate(
      historicalFxSeriesByCode,
      normalizedPresentationCurrency,
      date
    );
    const canPresentValue = typeof presentationRateToPln === "number" && presentationRateToPln > 0;
    const portfolioValuePresentation = canPresentValue
      ? round(portfolioValuePln / presentationRateToPln)
      : null;
    const externalFlowPresentation = externalFlowPln === 0
      ? 0
      : canPresentValue ? externalFlowPln / presentationRateToPln : null;
    const realizedAdjustmentPresentation = realizedAdjustmentPln === 0
      ? 0
      : canPresentValue ? realizedAdjustmentPln / presentationRateToPln : null;

    if (!canPresentValue && (portfolioValuePln !== 0 || externalFlowPln !== 0 || realizedAdjustmentPln !== 0)) {
      hasMissingPresentationFx = true;
    }
    if (externalFlowPresentation === null) presentationFlowsComplete = false;
    else cumulativeNetInvestedPresentation = round(cumulativeNetInvestedPresentation + externalFlowPresentation);
    if (realizedAdjustmentPresentation === null) presentationAdjustmentsComplete = false;
    else cumulativeAdjustmentsPresentation = round(cumulativeAdjustmentsPresentation + realizedAdjustmentPresentation);

    const presentationNetInvested = presentationFlowsComplete ? cumulativeNetInvestedPresentation : null;
    const presentationProfitLoss =
      portfolioValuePresentation !== null && presentationNetInvested !== null && presentationAdjustmentsComplete
        ? round(portfolioValuePresentation - presentationNetInvested + cumulativeAdjustmentsPresentation)
        : null;

    const cashShortfallPresentation = cashShortfallPln === 0
      ? 0
      : canPresentValue ? cashShortfallPln / presentationRateToPln : null;

    let presentationDailyTimeWeightedReturnDecimal: number | null = null;
    let presentationDailyReturnBase: number | null = null;
    if (
      previousPortfolioValuePresentation !== null &&
      previousCashShortfallPresentation !== null &&
      portfolioValuePresentation !== null &&
      cashShortfallPresentation !== null &&
      externalFlowPresentation !== null &&
      realizedAdjustmentPresentation !== null
    ) {
      const base = getDailyReturnBase({
        previousValue: previousPortfolioValuePresentation,
        previousShortfall: previousCashShortfallPresentation,
        externalFlow: externalFlowPresentation,
        shortfall: cashShortfallPresentation,
      });
      presentationDailyTimeWeightedReturnDecimal = calculateDailyReturn(
        portfolioValuePresentation + realizedAdjustmentPresentation -
          previousPortfolioValuePresentation - externalFlowPresentation,
        base
      );
      if (presentationDailyTimeWeightedReturnDecimal !== null) {
        presentationDailyReturnBase = round(base);
        cumulativePresentationReturnFactor *= 1 + presentationDailyTimeWeightedReturnDecimal;
      }
    }

    let dailyTimeWeightedReturnDecimal: number | null = null;
    let dailyReturnBasePln: number | null = null;
    if (previousPortfolioValuePln !== null) {
      const base = getDailyReturnBase({
        previousValue: previousPortfolioValuePln,
        previousShortfall: previousCashShortfallPln,
        externalFlow: externalFlowPln,
        shortfall: cashShortfallPln,
      });
      dailyTimeWeightedReturnDecimal = calculateDailyReturn(
        portfolioValuePln + realizedAdjustmentPln - previousPortfolioValuePln - externalFlowPln,
        base
      );
      if (dailyTimeWeightedReturnDecimal !== null) {
        dailyReturnBasePln = round(base);
        cumulativeTimeWeightedReturnFactor *= 1 + dailyTimeWeightedReturnDecimal;
      }
    }

    points.push({
      date,
      portfolioValuePln,
      netInvestedPln,
      profitLossPln,
      dailyTimeWeightedReturnDecimal,
      dailyReturnBasePln,
      ...(cashShortfallPln > 0 ? { cashShortfallPln, presentationCashShortfall: cashShortfallPresentation } : {}),
      timeWeightedReturnPercent: round(
        (cumulativeTimeWeightedReturnFactor - 1) * 100,
        2
      ),
      presentationPortfolioValue: portfolioValuePresentation,
      presentationNetInvested,
      presentationProfitLoss,
      presentationDailyTimeWeightedReturnDecimal,
      presentationDailyReturnBase,
      presentationTimeWeightedReturnPercent: round(
        (cumulativePresentationReturnFactor - 1) * 100,
        2
      ),
    });

    previousCashShortfallPln = cashShortfallPln;
    previousCashShortfallPresentation = cashShortfallPresentation;
    previousPortfolioValuePln = portfolioValuePln;
    previousPortfolioValuePresentation = portfolioValuePresentation;
  }

  const hasValuableHistory = points.some((point) => point.portfolioValuePln > 0);
  const twrStatus: PortfolioHistoryResponse["twrStatus"] = !hasValuableHistory
    ? "unavailable"
    : twrIssues.size > 0
      ? "incomplete"
      : "complete";
  if (twrStatus !== "complete") {
    for (const point of points) {
      point.timeWeightedReturnPercent = null;
    }
  }

  const presentationTwrStatus: NonNullable<PortfolioHistoryResponse["presentationTwrStatus"]> =
    !hasValuableHistory
      ? "unavailable"
      : twrStatus !== "complete" || hasMissingPresentationFx
        ? "incomplete"
        : "complete";
  if (presentationTwrStatus !== "complete") {
    for (const point of points) point.presentationTimeWeightedReturnPercent = null;
  }

  // Keep the external ledger movements alongside the derived history. This is
  // intentionally a narrow feed: buys, sells, dividends and internal
  // transfers stay inside the portfolio and must never become XIRR cash flows.
  const externalCashFlows = [
    ...cashLedgerEvents.externalCashFlowEntries,
    ...unrecordedFlows
      .filter(([, amountPln]) => round(amountPln) !== 0)
      .map(([date, amountPln]) => ({ date, amountPln, kind: amountPln > 0 ? "DEPOSIT" as const : "WITHDRAW" as const })),
  ]
    .sort((left, right) => left.date.localeCompare(right.date))
    .map(({ date, amountPln, kind }) => {
      const presentationRateToPln = getHistoricalFxRateForDate(
        historicalFxSeriesByCode,
        normalizedPresentationCurrency,
        date
      );
      return {
        date,
        amountPln: round(amountPln),
        kind,
        presentationAmount:
          typeof presentationRateToPln === "number" && presentationRateToPln > 0
            ? round(amountPln / presentationRateToPln)
            : null,
      };
    });

  const assetSeries: PortfolioAssetHistorySeries[] = assetSeriesDefinitions
    .map((definition) => ({
      groupKey: definition.groupKey,
      label: definition.label,
      symbol: definition.symbol,
      kind: definition.kind,
      points: dates.map((date) => ({
        date,
        valuePln: round(assetValueByGroupKey.get(definition.groupKey)?.get(date) ?? 0),
        valuePresentation: (() => {
          const rate = getHistoricalFxRateForDate(historicalFxSeriesByCode, normalizedPresentationCurrency, date);
          return typeof rate === "number" && rate > 0
            ? round((assetValueByGroupKey.get(definition.groupKey)?.get(date) ?? 0) / rate)
            : null;
        })(),
      })),
    }))
    .filter((series) => series.points.some((point) => point.valuePln !== 0));

  logHistoryDiagnostic("portfolio-ready", {
    days: points.length,
    instruments: instrumentDefinitions.length,
    segments: segments.length,
    assetSeries: assetSeries.length,
    operations: operations.length,
    accounts: accounts.length,
    warnings: warnings.size,
    durationMs: Math.round(performance.now() - buildStartedAt),
    twrStatus: twrStatus ?? "unavailable",
  });

  reportHistoryTask("Przeliczanie portfela zakończone");
  return {
    points,
    ...(bucketOfSegment ? { dailyBuckets: dates.map((date) => ({ date, values: bucketValuesByDate.get(date) ?? {} })) } : {}),
    assetSeries,
    benchmarkSeries: benchmarkSeries.map((series) => {
      let presentationStartPrice: number | null = null;
      return {
        ...series,
        points: series.points.map((point) => {
          const rate = getHistoricalFxRateForDate(historicalFxSeriesByCode, normalizedPresentationCurrency, point.date);
          const pricePresentation = typeof rate === "number" && rate > 0 ? round(point.pricePln / rate) : null;
          if (presentationStartPrice === null && pricePresentation !== null) presentationStartPrice = pricePresentation;
          return {
            ...point,
            pricePresentation,
            presentationReturnPercent: pricePresentation !== null && presentationStartPrice
              ? round(((pricePresentation / presentationStartPrice) - 1) * 100, 2)
              : null,
          };
        }),
      };
    }),
    warnings: Array.from(warnings).sort((left, right) => left.localeCompare(right, "pl")),
    twrStatus,
    presentationCurrency: normalizedPresentationCurrency,
    presentationTwrStatus,
    ...(twrStatus === "incomplete"
      ? { twrStatusReason: Array.from(twrIssues).slice(0, 5).join(" ") }
      : twrStatus === "unavailable"
        ? { twrStatusReason: "Brak wystarczających danych historycznych do wyliczenia zwrotu." }
        : {}),
    ...(presentationTwrStatus === "incomplete"
      ? { presentationTwrStatusReason: hasMissingPresentationFx
          ? `Brakuje historycznego kursu ${normalizedPresentationCurrency} w części zakresu; zwrot w tej walucie nie jest dostępny. ${Array.from(twrIssues).slice(0, 5).join(" ")}`
          : Array.from(twrIssues).slice(0, 5).join(" ") }
      : presentationTwrStatus === "unavailable"
        ? { presentationTwrStatusReason: "Brak wystarczających danych historycznych do wyliczenia zwrotu." }
        : {}),
    externalCashFlows,
    ...(cashShortfallSince ? { cashShortfallSince } : {}),
    ...(!isCashFree && legacyCashflows.salesWithoutCashRecord > 0
      ? { salesWithoutCashRecord: legacyCashflows.salesWithoutCashRecord }
      : {}),
  };
};

/**
 * Combines independently calculated real portfolios into the virtual
 * all-portfolios view. Each input keeps its own instrument identity and is
 * valued in PLN first; only the final chart presentation converts currency.
 * This deliberately does not fake a combined benchmark or asset OHLC series.
 */
export const aggregatePortfolioHistoryPoints = (
  histories: Array<Pick<PortfolioHistoryResponse, "points">>
): PortfolioHistoryPoint[] => {
  const scopedPoints = histories.map(({ points }) =>
    [...points].sort((left, right) => left.date.localeCompare(right.date))
  );
  const dates = Array.from(new Set(scopedPoints.flatMap((points) => points.map(({ date }) => date))))
    .sort((left, right) => left.localeCompare(right));
  const pointIndices = scopedPoints.map(() => -1);
  let cumulativeTimeWeightedReturnFactor = 1;
  let cumulativePresentationReturnFactor = 1;

  return dates.map((date) => {
    let aggregateReturnBasePln = 0;
    let aggregateProfitLossDeltaPln = 0;
    let aggregatePresentationReturnBase = 0;
    let aggregatePresentationProfitLossDelta = 0;
    let presentationValuesComplete = true;
    let presentationHistoryCount = 0;
    const currentPoints: PortfolioHistoryPoint[] = [];
    scopedPoints.forEach((points, scopeIndex) => {
      const previousPointIndex = pointIndices[scopeIndex] ?? -1;
      let pointIndex = pointIndices[scopeIndex] ?? -1;
      while (pointIndex + 1 < points.length && points[pointIndex + 1]!.date <= date) {
        pointIndex += 1;
      }
      pointIndices[scopeIndex] = pointIndex;
      const currentPoint = pointIndex >= 0 ? points[pointIndex] : undefined;
      const previousPoint = previousPointIndex >= 0 ? points[previousPointIndex] : undefined;
      if (currentPoint) currentPoints.push(currentPoint);
      if (currentPoint && previousPoint) {
        // Combine constituent daily TWR numerators over the money that was
        // actually at work in this interval. A portfolio whose first history
        // point falls on this date is an inception, not a gain on the other
        // selected portfolios.
        const base = getDailyReturnBase({
          previousValue: previousPoint.portfolioValuePln,
          previousShortfall: previousPoint.cashShortfallPln ?? 0,
          externalFlow: currentPoint.netInvestedPln - previousPoint.netInvestedPln,
          shortfall: currentPoint.cashShortfallPln ?? 0,
        });
        if (base >= MIN_DAILY_RETURN_BASE) {
          aggregateReturnBasePln += base;
          aggregateProfitLossDeltaPln += currentPoint.profitLossPln - previousPoint.profitLossPln;
        }
      }
      if (currentPoint) {
        if (typeof currentPoint.presentationPortfolioValue === "number") {
          presentationHistoryCount += 1;
        } else {
          presentationValuesComplete = false;
        }
      }
      if (
        currentPoint && previousPoint &&
        typeof previousPoint.presentationPortfolioValue === "number" &&
        typeof previousPoint.presentationProfitLoss === "number" &&
        typeof currentPoint.presentationProfitLoss === "number"
      ) {
        const base = getDailyReturnBase({
          previousValue: previousPoint.presentationPortfolioValue,
          previousShortfall: previousPoint.presentationCashShortfall ?? 0,
          externalFlow: typeof currentPoint.presentationNetInvested === "number" && typeof previousPoint.presentationNetInvested === "number"
            ? currentPoint.presentationNetInvested - previousPoint.presentationNetInvested
            : 0,
          shortfall: currentPoint.presentationCashShortfall ?? 0,
        });
        if (base >= MIN_DAILY_RETURN_BASE) {
          aggregatePresentationReturnBase += base;
          aggregatePresentationProfitLossDelta +=
            currentPoint.presentationProfitLoss - previousPoint.presentationProfitLoss;
        }
      }
    });
    const portfolioValuePln = round(currentPoints.reduce((total, point) => total + point.portfolioValuePln, 0));
    const netInvestedPln = round(currentPoints.reduce((total, point) => total + point.netInvestedPln, 0));
    const profitLossPln = round(currentPoints.reduce((total, point) => total + point.profitLossPln, 0));

    // Per-portfolio P/L deltas already remove deposits/withdrawals and add
    // realized adjustments. Weight their returns by the money each had at work.
    const dailyTimeWeightedReturnDecimal = calculateDailyReturn(aggregateProfitLossDeltaPln, aggregateReturnBasePln);
    if (dailyTimeWeightedReturnDecimal !== null) {
      cumulativeTimeWeightedReturnFactor *= 1 + dailyTimeWeightedReturnDecimal;
    }

    const presentationDailyTimeWeightedReturnDecimal = calculateDailyReturn(aggregatePresentationProfitLossDelta, aggregatePresentationReturnBase);
    if (presentationDailyTimeWeightedReturnDecimal !== null) {
      cumulativePresentationReturnFactor *= 1 + presentationDailyTimeWeightedReturnDecimal;
    }

    const canPresentAggregate = currentPoints.length > 0 && presentationValuesComplete &&
      currentPoints.every((point) => typeof point.presentationPortfolioValue === "number");
    const presentationPortfolioValue = canPresentAggregate
      ? round(currentPoints.reduce((total, point) => total + point.presentationPortfolioValue!, 0))
      : null;
    const presentationNetInvested = canPresentAggregate && currentPoints.every((point) => typeof point.presentationNetInvested === "number")
      ? round(currentPoints.reduce((total, point) => total + point.presentationNetInvested!, 0))
      : null;
    const presentationProfitLoss = canPresentAggregate && currentPoints.every((point) => typeof point.presentationProfitLoss === "number")
      ? round(currentPoints.reduce((total, point) => total + point.presentationProfitLoss!, 0))
      : null;

    return {
      date,
      portfolioValuePln,
      netInvestedPln,
      profitLossPln,
      dailyTimeWeightedReturnDecimal,
      dailyReturnBasePln: dailyTimeWeightedReturnDecimal === null ? null : round(aggregateReturnBasePln),
      timeWeightedReturnPercent: round((cumulativeTimeWeightedReturnFactor - 1) * 100, 2),
      ...(presentationHistoryCount > 0
        ? {
            presentationPortfolioValue,
            presentationNetInvested,
            presentationProfitLoss,
            presentationDailyTimeWeightedReturnDecimal,
            presentationDailyReturnBase: presentationDailyTimeWeightedReturnDecimal === null ? null : round(aggregatePresentationReturnBase),
            presentationTimeWeightedReturnPercent: round((cumulativePresentationReturnFactor - 1) * 100, 2),
          }
        : {}),
    };
  });
};

export const getAggregateTwrStatus = (
  histories: ReadonlyArray<Pick<PortfolioHistoryResponse, "twrStatus">>
): NonNullable<PortfolioHistoryResponse["twrStatus"]> => {
  if (histories.length === 0) return "unavailable";
  if (histories.every((history) => history.twrStatus === "complete")) return "complete";
  return histories.some((history) => history.twrStatus === "incomplete")
    ? "incomplete"
    : "unavailable";
};

const aggregateExternalCashFlows = (
  histories: ReadonlyArray<Pick<PortfolioHistoryResponse, "externalCashFlows">>
) => {
  // Preserve individual dated entries so gross contributions remain visible.
  // XIRR combines same-date movements internally for its NPV calculation.
  return histories
    .flatMap((history) => history.externalCashFlows ?? [])
    .sort((left, right) => left.date.localeCompare(right.date));
};

export const buildAggregatePortfolioHistory = async ({
  portfolioScopes,
  benchmarks = [],
  presentationCurrency = "PLN",
  onProgress,
}: {
  portfolioScopes: PortfolioHistoryScope[];
  benchmarks?: PortfolioBenchmarkDefinition[];
  presentationCurrency?: CurrencyCode;
  onProgress?: (progress: PortfolioHistoryProgressUpdate) => void;
}): Promise<PortfolioHistoryResponse> => {
  const aggregateStartedAt = performance.now();
  const normalizedPresentationCurrency = toCurrencyCode(presentationCurrency, "PLN");
  const uniqueScopes = Array.from(
    new Map(
      portfolioScopes
        .filter(
          (scope) =>
            scope.portfolioId &&
            (scope.assets.length ||
              scope.sales.length ||
              scope.realizedAdjustments.length ||
              (scope.operations?.length ?? 0))
        )
        .map((scope) => [scope.portfolioId, scope] as const)
    ).values()
  );

  if (uniqueScopes.length === 0) {
    return {
      points: [],
      warnings: [],
      twrStatus: "unavailable",
      twrStatusReason: "Brak danych historycznych do wyliczenia zwrotu.",
      presentationCurrency: normalizedPresentationCurrency,
      presentationTwrStatus: "unavailable",
      presentationTwrStatusReason: "Brak danych historycznych do wyliczenia zwrotu.",
      externalCashFlows: [],
      assetSeries: [],
      benchmarkSeries: [],
    };
  }

  const benchmarkScopeId = uniqueScopes
    .map((scope) => ({
      portfolioId: scope.portfolioId,
      startDate: getPortfolioHistoryStartDate(scope),
    }))
    .filter((scope): scope is { portfolioId: string; startDate: string } => Boolean(scope.startDate))
    .sort((left, right) => left.startDate.localeCompare(right.startDate))[0]?.portfolioId;

  const scopedProgress = new Map<string, PortfolioHistoryProgressUpdate>();
  const histories = await Promise.all(
    uniqueScopes.map((scope) =>
      buildPortfolioHistory({
        assets: scope.assets,
        sales: scope.sales,
        realizedAdjustments: scope.realizedAdjustments,
        operations: scope.operations ?? [],
        cashMode: scope.cashMode,
        accounts: scope.accounts ?? [],
        presentationCurrency: normalizedPresentationCurrency,
        includeAssetSeries: false,
        benchmarks: scope.portfolioId === benchmarkScopeId ? benchmarks : [],
        onProgress: (progress) => {
          scopedProgress.set(scope.portfolioId, progress);
          if (scopedProgress.size !== uniqueScopes.length) {
            onProgress?.({
              completed: 0,
              total: uniqueScopes.length,
              phase: `Przygotowuję historię: ${scopedProgress.size}/${uniqueScopes.length} portfeli`,
            });
            return;
          }

          const progressValues = Array.from(scopedProgress.values());
          const total = progressValues.reduce((sum, item) => sum + item.total, 0);
          const completed = progressValues.reduce((sum, item) => sum + item.completed, 0);
          const slowest = [...progressValues].sort((left, right) =>
            left.completed / Math.max(1, left.total) - right.completed / Math.max(1, right.total)
          )[0];
          onProgress?.({
            completed,
            total: total + 1,
            phase: slowest?.phase ?? "Pobieram historię wybranych portfeli",
          });
        },
      })
    )
  );
  const warnings = new Set(histories.flatMap((history) => history.warnings));
  const twrStatus = getAggregateTwrStatus(histories);
  const presentationTwrStatus = getAggregateTwrStatus(histories.map((history) => ({
    twrStatus: history.presentationTwrStatus ?? history.twrStatus,
  })));
  const points = aggregatePortfolioHistoryPoints(histories).map((point) => ({
    ...point,
    timeWeightedReturnPercent:
      twrStatus === "complete" ? point.timeWeightedReturnPercent : null,
    presentationTimeWeightedReturnPercent:
      presentationTwrStatus === "complete" ? point.presentationTimeWeightedReturnPercent ?? null : null,
  }));
  const benchmarkSeries = histories.find(
    (_, index) => uniqueScopes[index]?.portfolioId === benchmarkScopeId
  )?.benchmarkSeries ?? [];
  const externalCashFlows = aggregateExternalCashFlows(histories);
  const cashShortfallSince = histories.flatMap((history) => history.cashShortfallSince ?? []).sort()[0];
  const salesWithoutCashRecord = histories.reduce((total, history) => total + (history.salesWithoutCashRecord ?? 0), 0);
  const twrStatusReason = Array.from(
    new Set(histories.flatMap((history, index) => history.twrStatusReason
      ? [`${uniqueScopes[index]?.portfolioName ?? "Portfel"}: ${history.twrStatusReason}`]
      : []))
  ).join(" ");
  const presentationTwrStatusReason = Array.from(
    new Set(histories.flatMap((history, index) => history.presentationTwrStatusReason
      ? [`${uniqueScopes[index]?.portfolioName ?? "Portfel"}: ${history.presentationTwrStatusReason}`]
      : []))
  ).join(" ");

  logHistoryDiagnostic("aggregate-ready", {
    portfolios: uniqueScopes.length,
    days: points.length,
    durationMs: Math.round(performance.now() - aggregateStartedAt),
    twrStatus: twrStatus ?? "unavailable",
  });

  const finalProgress = Array.from(scopedProgress.values());
  const scopedTaskTotal = finalProgress.reduce((sum, item) => sum + item.total, 0);
  onProgress?.({
    completed: scopedTaskTotal + 1,
    total: scopedTaskTotal + 1,
    phase: "Wykres gotowy",
  });

  return {
    points,
    warnings: Array.from(warnings).sort((left, right) => left.localeCompare(right, "pl")),
    twrStatus,
    presentationCurrency: normalizedPresentationCurrency,
    presentationTwrStatus,
    ...(twrStatusReason ? { twrStatusReason } : {}),
    ...(presentationTwrStatusReason ? { presentationTwrStatusReason } : {}),
    externalCashFlows,
    ...(cashShortfallSince ? { cashShortfallSince } : {}),
    ...(salesWithoutCashRecord > 0 ? { salesWithoutCashRecord } : {}),
    assetSeries: [],
    benchmarkSeries,
  };
};
