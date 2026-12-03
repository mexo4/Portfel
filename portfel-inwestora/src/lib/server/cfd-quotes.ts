import { matchCfdScale, type CfdQuoteSource, type CfdReference } from "@/lib/cfd";
import type { Candle } from "@/lib/instrument-chart";
import { YAHOO_UNKNOWN_CURRENCY, fetchYahooDailyHistory, fetchYahooIntraday, fetchYahooQuote, normalizeYahooMoneyUnit, type IntradaySpan } from "@/lib/server/yahoo";
import type { AssetQuote, CurrencyCode, QuoteProvider } from "@/types/portfolio";

const shiftDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REFERENCES = 24;

/** The holder's trade prices a request names, newest last; anything malformed is left out. */
export const readCfdReferences = (values: ReadonlyArray<unknown>): CfdReference[] =>
  values.flatMap((value): CfdReference[] => {
    const { date, price } = (value ?? {}) as Partial<CfdReference>;
    return typeof date === "string" && DATE.test(date) && date >= "2000-01-01" && typeof price === "number" && Number.isFinite(price) && price > 0
      ? [{ date, price }]
      : [];
  }).sort((left, right) => left.date.localeCompare(right.date)).slice(-MAX_REFERENCES);

/** The source's days in its own unit (pence turned into pounds), or null when it answers otherwise. */
const readCfdDays = async (source: CfdQuoteSource, startDate: string, endDate: string, fetchHistory: typeof fetchYahooDailyHistory) => {
  const history = await fetchHistory({ symbol: source.yahooSymbol, startDate, endDate }).catch(() => null);
  if (!history) return null;
  const unit = normalizeYahooMoneyUnit(history.currency, YAHOO_UNKNOWN_CURRENCY);
  if (unit.currency !== source.sourceCurrency) return null;
  const candles: Candle[] = history.candles?.length
    ? history.candles
    : history.points.map((point) => ({ date: point.date, open: point.close, high: point.close, low: point.close, close: point.close }));
  return candles.map((candle) => ({
    date: candle.date,
    open: candle.open * unit.priceScale,
    high: candle.high * unit.priceScale,
    low: candle.low * unit.priceScale,
    close: candle.close * unit.priceScale,
  }));
};

export type CfdHistory =
  | { status: "ok"; candles: Candle[] }
  /** The source's prices are not those the holder traded at. */
  | { status: "mismatch" }
  | { status: "unavailable" };

/** A CFD's daily prices from its public source, in the broker's unit. */
export const fetchCfdHistory = async (
  source: CfdQuoteSource,
  references: readonly CfdReference[],
  startDate: string,
  endDate: string,
  fetchHistory: typeof fetchYahooDailyHistory = fetchYahooDailyHistory
): Promise<CfdHistory> => {
  // A checked source is read from before the oldest trade, so that every price can be compared.
  const oldest = references[0]?.date;
  const from = source.tolerance !== null && oldest && shiftDays(oldest, -7) < startDate ? shiftDays(oldest, -7) : startDate;
  const days = await readCfdDays(source, from, endDate, fetchHistory);
  if (!days || days.length === 0) return { status: "unavailable" };
  const scale = matchCfdScale(source, references, days);
  if (scale === null) return { status: "mismatch" };
  return {
    status: "ok",
    candles: days.filter((day) => day.date >= startDate && day.date <= endDate)
      .map((day) => ({ date: day.date, open: day.open * scale, high: day.high * scale, low: day.low * scale, close: day.close * scale })),
  };
};

const SCALE_CACHE_MS = 6 * 3_600_000;
const scaleCache = new Map<string, { scale: number | null; expiresAt: number }>();

/** The factor a checked source may be used with now; null when it does not fit or cannot be told. */
const findCfdScale = async (source: CfdQuoteSource, references: readonly CfdReference[], fetchHistory: typeof fetchYahooDailyHistory) => {
  if (source.tolerance === null) return source.scales[0] ?? 1;
  if (references.length === 0) return null;
  const key = `${source.yahooSymbol}|${references.map((item) => `${item.date}@${item.price}`).join(",")}`;
  const cached = fetchHistory === fetchYahooDailyHistory ? scaleCache.get(key) : undefined;
  if (cached && cached.expiresAt > Date.now()) return cached.scale;
  const today = new Date().toISOString().slice(0, 10);
  const last = shiftDays(references.at(-1)!.date, 2);
  const days = await readCfdDays(source, shiftDays(references[0]!.date, -7), last < today ? last : today, fetchHistory);
  // A request that failed is asked again; only an answer that was compared is remembered.
  if (!days || days.length === 0) return null;
  const scale = matchCfdScale(source, references, days);
  if (fetchHistory === fetchYahooDailyHistory) {
    if (scaleCache.size > 500) scaleCache.clear();
    scaleCache.set(key, { scale, expiresAt: Date.now() + SCALE_CACHE_MS });
  }
  return scale;
};

/**
 * The current quote of a CFD from its public source. The position keeps its own identity; only the
 * price and its times come from the source. An answer in another currency than the source's is
 * refused, and so is a checked source the holder's trade prices do not fit.
 */
export const fetchCfdQuoteServer = async (
  source: CfdQuoteSource,
  position: { symbol: string; marketCurrency: CurrencyCode; provider: QuoteProvider; providerId?: string },
  fetchers: { quote: typeof fetchYahooQuote; history: typeof fetchYahooDailyHistory } = { quote: fetchYahooQuote, history: fetchYahooDailyHistory },
  references: readonly CfdReference[] = []
): Promise<AssetQuote | null> => {
  const scale = await findCfdScale(source, references, fetchers.history);
  if (scale === null) return null;
  const quote = await fetchers.quote({ symbol: source.yahooSymbol, fallbackCurrency: YAHOO_UNKNOWN_CURRENCY });
  if (!quote || quote.marketCurrency !== source.sourceCurrency || !(quote.price > 0)) return null;
  const day = quote.priceDate ?? quote.fetchedAt.slice(0, 10);
  // The close of the session before, for today's change. Without it the change is left empty.
  const history = await fetchers.history({ symbol: source.yahooSymbol, startDate: shiftDays(day, -10), endDate: day }).catch(() => null);
  const unit = history?.currency ? normalizeYahooMoneyUnit(history.currency, YAHOO_UNKNOWN_CURRENCY) : null;
  const previousClose = !unit || unit.currency === source.sourceCurrency
    ? history?.points.filter((point) => point.date < day).at(-1)?.close
    : undefined;
  return {
    symbol: position.symbol,
    price: quote.price * scale,
    marketCurrency: position.marketCurrency,
    provider: position.provider,
    providerId: position.providerId,
    instrumentType: "CFD",
    fetchedAt: quote.fetchedAt,
    priceDate: day,
    marketTimestamp: quote.marketTimestamp,
    previousClose: previousClose === undefined ? undefined : previousClose * (unit?.priceScale ?? 1) * scale,
  };
};

/**
 * A CFD's bars through the day (1D, 7D) from its public source, in the broker's unit: only when the
 * source fits the holder's trade prices, as for its daily chart. Empty otherwise.
 */
export const fetchCfdIntraday = async (
  source: CfdQuoteSource,
  references: readonly CfdReference[],
  span: IntradaySpan,
  { fetchIntraday = fetchYahooIntraday, fetchHistory = fetchYahooDailyHistory }: { fetchIntraday?: typeof fetchYahooIntraday; fetchHistory?: typeof fetchYahooDailyHistory } = {}
) => {
  const scale = await findCfdScale(source, references, fetchHistory);
  if (scale === null) return { bars: [] };
  const result = await fetchIntraday({ symbol: source.yahooSymbol, span }).catch(() => null);
  if (!result?.bars.length) return { bars: [] };
  const unit = normalizeYahooMoneyUnit(result.currency, YAHOO_UNKNOWN_CURRENCY);
  if (unit.currency !== source.sourceCurrency) return { bars: [] };
  const factor = unit.priceScale * scale;
  return {
    bars: result.bars.map((bar) => ({ t: bar.t, open: bar.open * factor, high: bar.high * factor, low: bar.low * factor, close: bar.close * factor })),
    previousClose: result.previousClose === undefined ? undefined : result.previousClose * factor,
  };
};
