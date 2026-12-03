import { inferCurrencyFromSymbol, normalizeSymbol } from "@/lib/ticker";
import { withoutBareTickers } from "@/lib/ticker-normalizer";
import { normalizeProviderInstrumentType } from "@/lib/instrument-classification";
import { logProviderHttpFailure } from "@/lib/server/provider-diagnostics";
import { normalizeText, round, toCurrencyCode, uniqueBy } from "@/lib/utils";
import type { Candle } from "@/lib/instrument-chart";
import type { AssetQuote, AssetSearchResult, CurrencyCode } from "@/types/portfolio";

type YahooSearchResponse = {
  quotes?: Array<{
    symbol?: string;
    shortname?: string;
    longname?: string;
    exchange?: string;
    exchDisp?: string;
    quoteType?: string;
    typeDisp?: string;
    currency?: string;
  }>;
};

type YahooChartResponse = {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        currency?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketTime?: number;
        /** Seconds the exchange's local time is ahead of UTC. */
        gmtoffset?: number;
        instrumentType?: string;
        shortName?: string;
        longName?: string;
        exchangeName?: string;
        fullExchangeName?: string;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
        }>;
        adjclose?: Array<{
          adjclose?: Array<number | null>;
        }>;
      };
    }>;
    error?: {
      description?: string;
    } | null;
  };
};

type YahooQuoteSummaryResponse = {
  quoteResponse?: {
    result?: Array<{
      symbol?: string;
      currency?: string;
      regularMarketPrice?: number;
      regularMarketPreviousClose?: number;
      regularMarketTime?: number;
      shortName?: string;
      longName?: string;
      quoteType?: string;
    }>;
    error?: {
      description?: string;
    } | null;
  };
};

type YahooChartResult = NonNullable<
  NonNullable<YahooChartResponse["chart"]>["result"]
>[number];

type YahooMoneyUnit = {
  currency: CurrencyCode;
  priceScale: number;
};

/**
 * ISO 4217 "no currency". Pass it as `fallbackCurrency` to make
 * `fetchYahooQuote` return `null` when Yahoo does not state a currency, instead
 * of silently labelling the price with a guessed one.
 */
export const YAHOO_UNKNOWN_CURRENCY: CurrencyCode = "XXX";

const YAHOO_SEARCH_CACHE_TTL_MS = 60_000;
const YAHOO_QUOTE_CACHE_TTL_MS = 30_000;
const YAHOO_SEARCH_TIMEOUT_MS = 3_000;
const YAHOO_QUOTE_TIMEOUT_MS = 2_500;
const YAHOO_HISTORY_TIMEOUT_MS = 20_000;
const MAX_YAHOO_RESPONSE_BYTES = 1_000_000;
// A daily series since 2000 carries open/high/low/close/volume for ~6,900 days.
const MAX_YAHOO_HISTORY_BYTES = 4_000_000;

const searchCache = new Map<string, { results: AssetSearchResult[]; expiresAt: number }>();
const quoteCache = new Map<string, { quote: AssetQuote; expiresAt: number }>();
const quoteInFlight = new Map<string, Promise<AssetQuote | null>>();

export const normalizeYahooMoneyUnit = (
  value?: string,
  fallbackCurrency: CurrencyCode = "USD"
): YahooMoneyUnit => {
  const rawValue = value?.trim();
  const normalizedValue = rawValue?.toUpperCase();

  if (rawValue === "GBp" || normalizedValue === "GBX") {
    return {
      currency: "GBP",
      priceScale: 0.01,
    };
  }

  if (normalizedValue === "ZAC") {
    return {
      currency: "ZAR",
      priceScale: 0.01,
    };
  }

  return {
    currency: toCurrencyCode(rawValue, fallbackCurrency),
    priceScale: 1,
  };
};

const safeFetchJson = async <T,>(
  url: string,
  timeoutMs: number,
  maxBytes = MAX_YAHOO_RESPONSE_BYTES
) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0",
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      // A 429 here means Yahoo is throttling this server, not that the symbol
      // is unknown. Callers still see `null`; the status is only logged.
      logProviderHttpFailure("yahoo", response.status, url);
      return null;
    }

    if (!response.body) {
      return null;
    }

    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      controller.abort();
      return null;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      receivedBytes += value.byteLength;
      if (receivedBytes > maxBytes) {
        controller.abort();
        return null;
      }

      chunks.push(value);
    }

    const body = new Uint8Array(receivedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return JSON.parse(new TextDecoder().decode(body)) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
};

const firstNonNull = async <T,>(promises: Array<Promise<T | null>>) => {
  if (promises.length === 0) {
    return null;
  }

  return new Promise<T | null>((resolve) => {
    let pendingCount = promises.length;
    let isResolved = false;

    const settleEmpty = () => {
      pendingCount -= 1;

      if (pendingCount === 0 && !isResolved) {
        isResolved = true;
        resolve(null);
      }
    };

    promises.forEach((promise) => {
      promise
        .then((result) => {
          if (isResolved) {
            return;
          }

          if (result) {
            isResolved = true;
            resolve(result);
            return;
          }

          settleEmpty();
        })
        .catch(settleEmpty);
    });
  });
};

const getPositiveNumber = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

const buildYahooQuote = ({
  requestedSymbol,
  providerId,
  rawPrice,
  rawPreviousClose,
  rawCurrency,
  fallbackCurrency,
  marketTimestamp,
  name,
  rawInstrumentType,
}: {
  requestedSymbol: string;
  providerId: string;
  rawPrice: number;
  rawPreviousClose?: number;
  rawCurrency?: string;
  fallbackCurrency: CurrencyCode;
  marketTimestamp?: string;
  name?: string;
  rawInstrumentType?: string;
}): AssetQuote => {
  const moneyUnit = normalizeYahooMoneyUnit(rawCurrency, fallbackCurrency);

  return {
    symbol: normalizeSymbol(requestedSymbol),
    price: round(rawPrice * moneyUnit.priceScale, 4),
    marketCurrency: moneyUnit.currency,
    provider: "yahoo",
    instrumentType: normalizeProviderInstrumentType(rawInstrumentType),
    providerId: normalizeSymbol(providerId),
    // Provider time and local fetch time are deliberately distinct: a market
    // may be closed while the response is fetched moments ago.
    fetchedAt: new Date().toISOString(),
    marketTimestamp,
    priceDate: marketTimestamp?.slice(0, 10),
    name: name?.trim() || undefined,
    priceScale: moneyUnit.priceScale === 1 ? undefined : moneyUnit.priceScale,
    previousClose:
      typeof rawPreviousClose === "number"
        ? round(rawPreviousClose * moneyUnit.priceScale, 4)
        : undefined,
  };
};

const toYahooSummaryQuote = (
  item: NonNullable<
    NonNullable<YahooQuoteSummaryResponse["quoteResponse"]>["result"]
  >[number],
  requestedSymbol: string,
  fallbackCurrency: CurrencyCode
) => {
  const rawPrice =
    getPositiveNumber(item.regularMarketPrice) ??
    getPositiveNumber(item.regularMarketPreviousClose);

  if (rawPrice === null || !item.symbol) {
    return null;
  }

  return buildYahooQuote({
    requestedSymbol,
    providerId: item.symbol,
    rawPrice,
    rawPreviousClose: getPositiveNumber(item.regularMarketPreviousClose) ?? undefined,
    rawCurrency: item.currency,
    fallbackCurrency,
    marketTimestamp:
      typeof item.regularMarketTime === "number" && item.regularMarketTime > 0
        ? new Date(item.regularMarketTime * 1_000).toISOString()
        : undefined,
    name: item.longName?.trim() || item.shortName?.trim(),
    rawInstrumentType: item.quoteType,
  });
};

const toYahooChartQuote = (
  result: YahooChartResult,
  requestedSymbol: string,
  fallbackCurrency: CurrencyCode,
  candidate: string
) => {
  const meta = result.meta;

  if (!meta) {
    return null;
  }

  const rawPrice = getPositiveNumber(meta.regularMarketPrice) ?? getLatestClose(result);

  if (rawPrice === null) {
    return null;
  }

  const rawPreviousClose = getPreviousSessionClose(result);

  return buildYahooQuote({
    requestedSymbol,
    providerId: meta.symbol ?? candidate,
    rawPrice,
    rawPreviousClose: rawPreviousClose ?? undefined,
    rawCurrency: meta.currency,
    fallbackCurrency,
    marketTimestamp:
      typeof meta.regularMarketTime === "number" && meta.regularMarketTime > 0
        ? new Date(meta.regularMarketTime * 1_000).toISOString()
        : undefined,
    name: meta.longName?.trim() || meta.shortName?.trim(),
    rawInstrumentType: meta.instrumentType,
  });
};

const fetchYahooQuoteSummary = async (
  candidates: string[],
  requestedSymbol: string,
  fallbackCurrency: CurrencyCode
) => {
  const payload = await safeFetchJson<YahooQuoteSummaryResponse>(
    `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(
      candidates.join(",")
    )}`,
    YAHOO_QUOTE_TIMEOUT_MS
  );

  const quoteResults = payload?.quoteResponse?.result ?? [];
  const quoteBySymbol = new Map(
    quoteResults.map((item) => [normalizeSymbol(item.symbol ?? ""), item])
  );

  for (const candidate of candidates) {
    const summaryQuote = quoteBySymbol.get(candidate);

    if (!summaryQuote) {
      continue;
    }

    const quote = toYahooSummaryQuote(summaryQuote, requestedSymbol, fallbackCurrency);

    if (quote) {
      return quote;
    }
  }

  return null;
};

const fetchYahooChartQuote = async (
  candidate: string,
  requestedSymbol: string,
  fallbackCurrency: CurrencyCode
) => {
  const payload = await safeFetchJson<YahooChartResponse>(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      candidate
    )}?range=5d&interval=1d&includePrePost=false&events=div%2Csplits`,
    YAHOO_QUOTE_TIMEOUT_MS
  );
  const result = payload?.chart?.result?.[0];

  return result ? toYahooChartQuote(result, requestedSymbol, fallbackCurrency, candidate) : null;
};

const fetchYahooQuoteUncached = async ({
  candidates,
  requestedSymbol,
  fallbackCurrency,
}: {
  candidates: string[];
  requestedSymbol: string;
  fallbackCurrency: CurrencyCode;
}) => {
  // The listing asked for comes first; the other spellings are asked only when it has no quote,
  // so the fastest answer cannot put another instrument in its place.
  const [preferred, ...others] = candidates;
  let quote = preferred
    ? await firstNonNull([
        fetchYahooQuoteSummary([preferred], requestedSymbol, fallbackCurrency),
        fetchYahooChartQuote(preferred, requestedSymbol, fallbackCurrency),
      ])
    : null;

  for (const other of others) {
    if (quote) break;
    quote = await firstNonNull([fetchYahooChartQuote(other, requestedSymbol, fallbackCurrency)]);
  }

  if (!quote) {
    return null;
  }

  // A caller that passes the "unknown currency" sentinel wants Yahoo's own
  // currency or nothing. A quote that fell back to the sentinel is neither
  // cached (the cache is shared with callers that use a real fallback) nor
  // returned.
  if (quote.marketCurrency === YAHOO_UNKNOWN_CURRENCY) {
    return null;
  }

  candidates.forEach((candidate) => setCachedQuote(candidate, quote));
  setCachedQuote(quote.providerId ?? requestedSymbol, quote);

  return quote;
};

const getQuoteInFlightKey = (candidates: string[], fallbackCurrency: CurrencyCode) =>
  `${fallbackCurrency}:${candidates.join("|")}`;

const getSearchMatchScore = (query: string, result: AssetSearchResult) => {
  const normalizedQuerySymbol = normalizeSymbol(query);
  const normalizedQueryText = normalizeText(query);
  const normalizedSymbol = normalizeSymbol(result.symbol);
  const normalizedName = normalizeText(result.name);

  if (normalizedSymbol === normalizedQuerySymbol) return 0;
  if (normalizedName === normalizedQueryText) return 1;
  if (normalizedName.startsWith(normalizedQueryText)) return 2;
  if (normalizedName.includes(normalizedQueryText)) return 3;
  if (normalizedSymbol.startsWith(normalizedQuerySymbol)) return 4;
  return 5;
};

const getExchangePriority = (result: AssetSearchResult) => {
  const subtitle = result.subtitle?.toUpperCase() ?? "";

  if (/\b(OTC|PINK)\b/.test(subtitle)) return 4;
  if (
    /\b(NYSE|NASDAQ|TOKYO|XETRA|LONDON|EURONEXT|SIX|TORONTO|HONG KONG|MILAN|MADRID|PARIS)\b/.test(
      subtitle
    )
  ) {
    return 0;
  }
  if (/\b(FRANKFURT|STUTTGART|HANOVER|SWISS|AMSTERDAM)\b/.test(subtitle)) return 1;
  return 2;
};

export const searchYahooStocks = async (query: string): Promise<AssetSearchResult[]> => {
  const trimmedQuery = query.trim();

  if (!trimmedQuery) {
    return [];
  }

  const cacheKey = normalizeText(trimmedQuery);
  const cachedEntry = searchCache.get(cacheKey);

  if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return cachedEntry.results;
  }

  const payload = await safeFetchJson<YahooSearchResponse>(
    `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
      trimmedQuery
    )}&quotesCount=24&newsCount=0`,
    YAHOO_SEARCH_TIMEOUT_MS
  );

  const results = uniqueBy(
    (payload?.quotes ?? [])
      .filter((item) => item.symbol && normalizeSymbol(item.quoteType ?? "") === "EQUITY")
      .map((item) => {
        const symbol = normalizeSymbol(item.symbol ?? "");
        const moneyUnit = normalizeYahooMoneyUnit(
          item.currency,
          inferCurrencyFromSymbol(symbol, "USD")
        );

        return {
          symbol,
          name: item.longname?.trim() || item.shortname?.trim() || symbol,
          kind: "stock" as const,
          marketCurrency: moneyUnit.currency,
          provider: "yahoo" as const,
          providerId: symbol,
          subtitle: [item.exchDisp || item.exchange, "Yahoo"].filter(Boolean).join(" / "),
          source: "api" as const,
          priceScale: moneyUnit.priceScale === 1 ? undefined : moneyUnit.priceScale,
        };
      }),
    (item) => item.symbol
  )
    .sort(
      (left, right) =>
        getSearchMatchScore(trimmedQuery, left) - getSearchMatchScore(trimmedQuery, right) ||
        getExchangePriority(left) - getExchangePriority(right) ||
        left.name.localeCompare(right.name, "pl")
    )
    .slice(0, 16);

  searchCache.set(cacheKey, {
    results,
    expiresAt: Date.now() + YAHOO_SEARCH_CACHE_TTL_MS,
  });

  return results;
};

const getCachedQuote = (providerId: string) => {
  const cachedEntry = quoteCache.get(normalizeSymbol(providerId));

  if (!cachedEntry) {
    return null;
  }

  if (cachedEntry.expiresAt <= Date.now()) {
    quoteCache.delete(normalizeSymbol(providerId));
    return null;
  }

  return cachedEntry.quote;
};

const setCachedQuote = (providerId: string, quote: AssetQuote) => {
  quoteCache.set(normalizeSymbol(providerId), {
    quote,
    expiresAt: Date.now() + YAHOO_QUOTE_CACHE_TTL_MS,
  });
};

/**
 * The close of the session before the one the price belongs to, from the chart's daily candles.
 * `chartPreviousClose` is the close before the chart's range: with range=5d it lay about five
 * sessions back (XTB on 3.12.2026: 112.18 from 27.11 instead of 123.12 from 2.12), so the daily
 * change compared today with last week. Without candles there is no previous close.
 */
export const getPreviousSessionClose = (result: YahooChartResult) => {
  const timestamps = result.timestamp ?? [];
  // The traded close, as a quote's previous close is: an adjusted one would hide a dividend's drop.
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  const offset = typeof result.meta?.gmtoffset === "number" && Number.isFinite(result.meta.gmtoffset) ? result.meta.gmtoffset : 0;
  const localDay = (seconds: number) => new Date((seconds + offset) * 1_000).toISOString().slice(0, 10);
  const sessions = timestamps.flatMap((timestamp, index) => {
    const close = closes[index];
    return typeof timestamp === "number" && typeof close === "number" && Number.isFinite(close) && close > 0
      ? [{ day: localDay(timestamp), close }]
      : [];
  });
  const marketTime = result.meta?.regularMarketTime;
  if (typeof marketTime === "number" && marketTime > 0) {
    const priceDay = localDay(marketTime);
    return sessions.filter((session) => session.day < priceDay).at(-1)?.close ?? null;
  }
  // Without the price's time, the last candle is taken for the price's own session.
  return sessions.length > 1 ? sessions.at(-2)!.close : null;
};

const getLatestClose = (result: YahooChartResult) => {
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  const adjustedCloses = result.indicators?.adjclose?.[0]?.adjclose ?? [];
  const candidateCloses = adjustedCloses.length > 0 ? adjustedCloses : closes;

  for (let index = candidateCloses.length - 1; index >= 0; index -= 1) {
    const close = candidateCloses[index];

    if (typeof close === "number" && Number.isFinite(close) && close > 0) {
      return close;
    }
  }

  return null;
};

export const fetchYahooQuote = async ({
  symbol,
  providerId,
  fallbackCurrency,
}: {
  symbol: string;
  providerId?: string;
  fallbackCurrency: CurrencyCode;
}): Promise<AssetQuote | null> => {
  // To Yahoo the letters alone mean a US listing.
  const candidates = withoutBareTickers(
    uniqueBy(
      [providerId, symbol].filter((item): item is string => Boolean(item?.trim())).map(normalizeSymbol),
      (item) => item
    ),
    providerId,
    ["US"]
  );

  for (const candidate of candidates) {
    const cachedQuote = getCachedQuote(candidate);

    if (cachedQuote) {
      return {
        ...cachedQuote,
        symbol: normalizeSymbol(symbol),
      };
    }
  }

  const inFlightKey = getQuoteInFlightKey(candidates, fallbackCurrency);
  const inFlightQuote = quoteInFlight.get(inFlightKey);

  if (inFlightQuote) {
    const quote = await inFlightQuote;
    return quote ? { ...quote, symbol: normalizeSymbol(symbol) } : null;
  }

  const quotePromise = fetchYahooQuoteUncached({
    candidates,
    requestedSymbol: symbol,
    fallbackCurrency,
  }).finally(() => {
    quoteInFlight.delete(inFlightKey);
  });

  quoteInFlight.set(inFlightKey, quotePromise);

  const quote = await quotePromise;
  return quote ? { ...quote, symbol: normalizeSymbol(symbol) } : null;
};

/**
 * Where Yahoo says a ticker is listed, e.g. "NMS" (NASDAQ) or "NYQ" (NYSE), with the currency it
 * quotes in. `null` means the request failed or Yahoo does not know the ticker.
 */
export const fetchYahooListingExchange = async (symbol: string) => {
  const payload = await safeFetchJson<YahooChartResponse>(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`,
    YAHOO_QUOTE_TIMEOUT_MS
  );
  const meta = payload?.chart?.result?.[0]?.meta;
  return meta ? { exchangeName: meta.exchangeName, currency: meta.currency } : null;
};

export type YahooEtfSearchItem = {
  symbol: string;
  name: string;
  exchange?: string;
  exchangeDisplay?: string;
};

const etfSearchCache = new Map<string, { items: YahooEtfSearchItem[]; expiresAt: number }>();

/**
 * ETF-only counterpart of `searchYahooStocks`, which keeps EQUITY results only.
 * A failed request returns `[]` and is not cached, so a throttled response
 * never hides ETFs for the next minute.
 */
export const searchYahooEtfs = async (query: string): Promise<YahooEtfSearchItem[]> => {
  const trimmedQuery = query.trim();

  if (!trimmedQuery) {
    return [];
  }

  const cacheKey = normalizeText(trimmedQuery);
  const cachedEntry = etfSearchCache.get(cacheKey);

  if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return cachedEntry.items;
  }

  const payload = await safeFetchJson<YahooSearchResponse>(
    `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
      trimmedQuery
    )}&quotesCount=24&newsCount=0`,
    YAHOO_SEARCH_TIMEOUT_MS
  );

  if (!payload) {
    return [];
  }

  const items = uniqueBy(
    (payload.quotes ?? [])
      .filter((item) => item.symbol && normalizeSymbol(item.quoteType ?? "") === "ETF")
      .map((item) => {
        const symbol = normalizeSymbol(item.symbol ?? "");

        return {
          symbol,
          name: item.longname?.trim() || item.shortname?.trim() || symbol,
          exchange: item.exchange?.trim() || undefined,
          exchangeDisplay: item.exchDisp?.trim() || undefined,
        };
      }),
    (item) => item.symbol
  ).slice(0, 16);

  etfSearchCache.set(cacheKey, {
    items,
    expiresAt: Date.now() + YAHOO_SEARCH_CACHE_TTL_MS,
  });

  return items;
};

export type YahooDailyHistory = {
  points: Array<{ date: string; close: number }>;
  /** The same days with open, high and low, in Yahoo's own money unit. */
  candles?: Candle[];
  currency?: string;
  instrumentType?: string;
  /** Yahoo's own name for the symbol, e.g. "Chainlink USD". */
  name?: string;
};

export type IntradaySpan = "1D" | "7D";

export type YahooIntraday = {
  /** Bars in time order; `t` is the bar's start in milliseconds (UTC). */
  bars: Array<{ t: number; open: number; high: number; low: number; close: number }>;
  /** 1D only: the close of the session before the one drawn. */
  previousClose?: number;
  currency?: string;
  instrumentType?: string;
  name?: string;
};

/**
 * Prices through the day for the short chart ranges: the latest session in five-minute bars (1D),
 * or the last seven days in half-hour bars (7D). `null` means the request failed.
 */
export const fetchYahooIntraday = async ({ symbol, span, now = Date.now() }: { symbol: string; span: IntradaySpan; now?: number }): Promise<YahooIntraday | null> => {
  const period2 = Math.floor(now / 1_000);
  const query = span === "1D"
    ? "range=1d&interval=5m"
    : `period1=${period2 - 7 * 86_400}&period2=${period2}&interval=30m`;
  const payload = await safeFetchJson<YahooChartResponse>(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${query}&includePrePost=false`,
    YAHOO_HISTORY_TIMEOUT_MS
  );
  const result = payload?.chart?.result?.[0];
  if (!result) return null;
  const quote = result.indicators?.quote?.[0];
  const positive = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
  const bars = (result.timestamp ?? []).flatMap((timestamp, index) => {
    const close = positive(quote?.close?.[index]);
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || close === null) return [];
    const open = positive(quote?.open?.[index]) ?? close;
    return [{
      t: timestamp * 1_000,
      open,
      high: Math.max(positive(quote?.high?.[index]) ?? close, open, close),
      low: Math.min(positive(quote?.low?.[index]) ?? close, open, close),
      close,
    }];
  });
  // With range=1d the chart's previous close is the session before the one drawn; a longer range's is not.
  const previousClose = span === "1D" ? positive(result.meta?.chartPreviousClose) ?? positive(result.meta?.previousClose) ?? undefined : undefined;
  return {
    bars,
    previousClose,
    currency: result.meta?.currency,
    instrumentType: result.meta?.instrumentType,
    name: result.meta?.longName?.trim() || result.meta?.shortName?.trim() || undefined,
  };
};

/**
 * Daily closes for one Yahoo symbol. It deliberately returns the raw `close`,
 * not `adjclose`: Stooq, the other benchmark source, is not dividend-adjusted.
 * `null` means the request failed; an empty `points` array means no data.
 */
export const fetchYahooDailyHistory = async ({
  symbol,
  startDate,
  endDate,
}: {
  symbol: string;
  startDate: string;
  endDate: string;
}): Promise<YahooDailyHistory | null> => {
  const period1 = Math.floor(Date.parse(`${startDate}T00:00:00.000Z`) / 1_000);
  const period2 = Math.floor(Date.parse(`${endDate}T23:59:59.000Z`) / 1_000);

  if (!Number.isFinite(period1) || !Number.isFinite(period2) || period2 < period1) {
    return null;
  }

  const payload = await safeFetchJson<YahooChartResponse>(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      symbol
    )}?period1=${period1}&period2=${period2}&interval=1d&includePrePost=false&events=div%2Csplits`,
    YAHOO_HISTORY_TIMEOUT_MS,
    MAX_YAHOO_HISTORY_BYTES
  );
  const result = payload?.chart?.result?.[0];

  if (!result) {
    return null;
  }

  const timestamps = result.timestamp ?? [];
  const quote = result.indicators?.quote?.[0];
  const closes = quote?.close ?? [];
  const closeByDate = new Map<string, number>();
  const candleByDate = new Map<string, Candle>();
  const positive = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

  timestamps.forEach((timestamp, index) => {
    const close = positive(closes[index]);

    if (typeof timestamp === "number" && Number.isFinite(timestamp) && close !== null) {
      const date = new Date(timestamp * 1_000).toISOString().slice(0, 10);
      closeByDate.set(date, close);
      // A session without an open, high or low is drawn flat at its close.
      const open = positive(quote?.open?.[index]) ?? close;
      candleByDate.set(date, {
        date,
        open,
        high: Math.max(positive(quote?.high?.[index]) ?? close, open, close),
        low: Math.min(positive(quote?.low?.[index]) ?? close, open, close),
        close,
      });
    }
  });

  const byDate = (left: { date: string }, right: { date: string }) => left.date.localeCompare(right.date);

  return {
    points: Array.from(closeByDate, ([date, close]) => ({ date, close })).sort(byDate),
    candles: Array.from(candleByDate.values()).sort(byDate),
    currency: result.meta?.currency,
    instrumentType: result.meta?.instrumentType,
    name: result.meta?.longName?.trim() || result.meta?.shortName?.trim() || undefined,
  };
};
