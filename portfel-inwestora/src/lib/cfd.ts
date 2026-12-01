import { createNumberFormat } from "@/lib/regional-format";
import { formatCurrency } from "@/lib/utils";
import type { CurrencyCode, PortfolioAsset } from "@/types/portfolio";

/** A public quote that follows a broker's CFD closely enough to value and chart it. */
export type CfdQuoteSource = {
  yahooSymbol: string;
  label: string;
  /** The currency the CFD is quoted in; its prices are shown in it. */
  quoteCurrency: CurrencyCode;
  /** The unit the source answers in ("USX": US cents); an answer in another one is refused. */
  sourceCurrency: string;
  /** Factors from the source's unit to the broker's, tried in this order. */
  scales: readonly number[];
  /**
   * How far outside the source's range of the day a broker's own price may be. The source is used
   * only when the holder's trade prices fit it; null for a source that needs no such check.
   */
  tolerance: number | null;
};

/*
 * A CFD's ticker alone says nothing about its price (XTB's "GOLD" is not the share Yahoo calls
 * GOLD), so every source below except two kinds is used only when the prices of the holder's own
 * trades fit it, in one of its units. Otherwise the CFD keeps the price from the imported file.
 * Without the check: US100, compared before (the NQ future stayed within 20 points of XTB), and
 * currency pairs, where "USDPLN" names one thing everywhere, the price of one dollar in złoty.
 */
const MARKET_TOLERANCE = 0.02;
/** A share CFD follows the share itself, so it must fit more closely. */
const SHARE_TOLERANCE = 0.0075;

const market = (yahooSymbol: string, label: string, quoteCurrency: CurrencyCode = "USD", tolerance: number | null = MARKET_TOLERANCE): CfdQuoteSource =>
  ({ yahooSymbol, label, quoteCurrency, sourceCurrency: quoteCurrency, scales: [1], tolerance });
/** Quoted by the source in US cents; the broker may count cents, dollars or tonnes. */
const cents = (yahooSymbol: string, label: string, ...otherScales: number[]): CfdQuoteSource =>
  ({ yahooSymbol, label, quoteCurrency: "USD", sourceCurrency: "USX", scales: [1, 0.01, ...otherScales], tolerance: MARKET_TOLERANCE });
/** Pounds of weight in a tonne. */
const POUNDS_PER_TONNE = 2204.62262;

const CFD_QUOTE_SOURCES: Readonly<Record<string, CfdQuoteSource>> = {
  // Stock indices, from the future where XTB's CFD follows it, else from the index itself.
  US100: market("NQ=F", "kontraktu NQ na Nasdaq 100", "USD", null),
  US500: market("ES=F", "kontraktu ES na S&P 500"),
  US30: market("YM=F", "kontraktu YM na Dow Jones"),
  US2000: market("RTY=F", "kontraktu RTY na Russell 2000"),
  DE40: market("^GDAXI", "indeksu DAX", "EUR"),
  DE30: market("^GDAXI", "indeksu DAX", "EUR"),
  UK100: market("^FTSE", "indeksu FTSE 100", "GBP"),
  FRA40: market("^FCHI", "indeksu CAC 40", "EUR"),
  EU50: market("^STOXX50E", "indeksu EURO STOXX 50", "EUR"),
  SPA35: market("^IBEX", "indeksu IBEX 35", "EUR"),
  ITA40: market("FTSEMIB.MI", "indeksu FTSE MIB", "EUR"),
  SUI20: market("^SSMI", "indeksu SMI", "CHF"),
  NED25: market("^AEX", "indeksu AEX", "EUR"),
  AUT20: market("^ATX", "indeksu ATX", "EUR"),
  JP225: market("^N225", "indeksu Nikkei 225", "JPY"),
  JAP225: market("^N225", "indeksu Nikkei 225", "JPY"),
  AUS200: market("^AXJO", "indeksu S&P/ASX 200", "AUD"),
  HKCOMP: market("^HSI", "indeksu Hang Seng", "HKD"),
  "HK.CASH": market("^HSI", "indeksu Hang Seng", "HKD"),
  W20: market("WIG20.WA", "indeksu WIG20", "PLN"),
  VIX: market("^VIX", "indeksu VIX"),
  USDIDX: market("DX-Y.NYB", "indeksu dolara"),
  TNOTE: market("ZN=F", "kontraktu na 10-letnie obligacje USA"),
  // Commodities and metals.
  GOLD: market("GC=F", "kontraktu na złoto"),
  XAUUSD: market("GC=F", "kontraktu na złoto"),
  SILVER: market("SI=F", "kontraktu na srebro"),
  XAGUSD: market("SI=F", "kontraktu na srebro"),
  PLATINUM: market("PL=F", "kontraktu na platynę"),
  PALLADIUM: market("PA=F", "kontraktu na pallad"),
  OIL: market("BZ=F", "kontraktu na ropę Brent"),
  "OIL.WTI": market("CL=F", "kontraktu na ropę WTI"),
  NATGAS: market("NG=F", "kontraktu na gaz ziemny"),
  COPPER: { ...market("HG=F", "kontraktu na miedź"), scales: [POUNDS_PER_TONNE, 1, 100] },
  COCOA: market("CC=F", "kontraktu na kakao"),
  COFFEE: cents("KC=F", "kontraktu na kawę", POUNDS_PER_TONNE / 100),
  SUGAR: cents("SB=F", "kontraktu na cukier", POUNDS_PER_TONNE / 100),
  CORN: cents("ZC=F", "kontraktu na kukurydzę"),
  WHEAT: cents("ZW=F", "kontraktu na pszenicę"),
  SOYBEAN: cents("ZS=F", "kontraktu na soję"),
  COTTON: cents("CT=F", "kontraktu na bawełnę"),
  // Crypto, under the broker's names.
  BITCOIN: market("BTC-USD", "rynkowego kursu bitcoina"),
  ETHEREUM: market("ETH-USD", "rynkowego kursu etheru"),
  RIPPLE: market("XRP-USD", "rynkowego kursu XRP"),
  LITECOIN: market("LTC-USD", "rynkowego kursu litecoina"),
  DOGECOIN: market("DOGE-USD", "rynkowego kursu dogecoina"),
  CARDANO: market("ADA-USD", "rynkowego kursu cardano"),
  SOLANA: market("SOL-USD", "rynkowego kursu solany"),
  POLKADOT: market("DOT-USD", "rynkowego kursu polkadot"),
  CHAINLINK: market("LINK-USD", "rynkowego kursu chainlink"),
  BITCOINCASH: market("BCH-USD", "rynkowego kursu bitcoin cash"),
};

/** The currencies a six-letter CFD ticker may be made of. Metals and crypto are not among them. */
export const FOREX_CURRENCIES: readonly CurrencyCode[] = [
  "USD", "EUR", "GBP", "PLN", "CHF", "JPY", "CZK", "HUF", "NOK", "SEK", "DKK", "AUD", "NZD", "CAD", "TRY", "ZAR", "MXN", "CNH", "HKD", "SGD", "RON",
  "BGN", "ISK", "ILS", "INR", "KRW", "BRL", "THB", "IDR", "PHP", "MYR", "CLP", "COP", "AED", "SAR", "UAH", "RUB",
];

/** The market a share CFD's suffix names, with Yahoo's suffix for it. */
const SHARE_VENUES: Readonly<Record<string, { yahooSuffix: string; currency: CurrencyCode }>> = {
  US: { yahooSuffix: "", currency: "USD" },
  UK: { yahooSuffix: ".L", currency: "GBP" },
  DE: { yahooSuffix: ".DE", currency: "EUR" },
  PL: { yahooSuffix: ".WA", currency: "PLN" },
  WA: { yahooSuffix: ".WA", currency: "PLN" },
  FR: { yahooSuffix: ".PA", currency: "EUR" },
  ES: { yahooSuffix: ".MC", currency: "EUR" },
  NL: { yahooSuffix: ".AS", currency: "EUR" },
  IT: { yahooSuffix: ".MI", currency: "EUR" },
  BE: { yahooSuffix: ".BR", currency: "EUR" },
  PT: { yahooSuffix: ".LS", currency: "EUR" },
  FI: { yahooSuffix: ".HE", currency: "EUR" },
  CH: { yahooSuffix: ".SW", currency: "CHF" },
  SE: { yahooSuffix: ".ST", currency: "SEK" },
  NO: { yahooSuffix: ".OL", currency: "NOK" },
  DK: { yahooSuffix: ".CO", currency: "DKK" },
  CZ: { yahooSuffix: ".PR", currency: "CZK" },
};

/**
 * A CFD's ticker without the ".WA" the import adds to every ticker without a suffix on a złoty
 * account: "US500.WA" and "USDPLN.WA" are the broker's "US500" and "USDPLN".
 */
export const getCfdTicker = (symbol: string) => {
  const key = symbol.trim().toUpperCase();
  if (!key.endsWith(".WA")) return key;
  const base = key.slice(0, -3);
  return Object.hasOwn(CFD_QUOTE_SOURCES, base) || isForexTicker(base) ? base : key;
};

const isForexTicker = (key: string) => {
  if (!/^[A-Z]{6}$/.test(key)) return false;
  const [base, quote] = [key.slice(0, 3), key.slice(3)];
  return base !== quote && FOREX_CURRENCIES.includes(base) && FOREX_CURRENCIES.includes(quote);
};

/**
 * The share behind a share CFD: "SAP.DE" names its market. A ticker with no suffix counts only on
 * a dollar position, where the import has taken ".US" off.
 */
const getShareSource = (ticker: string, marketCurrency?: string): CfdQuoteSource | null => {
  const suffixed = /^([A-Z0-9]{1,12})\.([A-Z]{2})$/.exec(ticker);
  const venue = suffixed ? SHARE_VENUES[suffixed[2]!] : marketCurrency === "USD" && /^[A-Z]{1,5}$/.test(ticker) ? SHARE_VENUES.US : undefined;
  if (!venue) return null;
  const share = suffixed ? suffixed[1]! : ticker;
  return market(`${share}${venue.yahooSuffix}`, `notowań akcji ${share}`, venue.currency, SHARE_TOLERANCE);
};

/** One standard lot of a currency pair: 100 000 units of its first currency. */
export const FOREX_LOT_SIZE = 100_000;

/** The pairs offered when a position is entered by hand; any other pair can still be typed. */
export const COMMON_FOREX_PAIRS: readonly string[] = [
  "EURUSD", "USDPLN", "EURPLN", "GBPPLN", "CHFPLN", "GBPUSD", "USDJPY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD", "EURGBP", "EURCHF", "EURJPY", "GBPJPY",
];

export type ForexPair = { symbol: string; base: CurrencyCode; quote: CurrencyCode };

export const getForexPair = (symbol: string): ForexPair | null => {
  const key = getCfdTicker(symbol);
  return isForexTicker(key) ? { symbol: key, base: key.slice(0, 3), quote: key.slice(3) } : null;
};

export const getCfdQuoteSource = ({ instrumentType, symbol, marketCurrency }: { instrumentType?: string; symbol: string; marketCurrency?: string }): CfdQuoteSource | null => {
  if (instrumentType !== "CFD") return null;
  const key = getCfdTicker(symbol);
  if (Object.hasOwn(CFD_QUOTE_SOURCES, key)) return CFD_QUOTE_SOURCES[key]!;
  const pair = getForexPair(key);
  if (pair) return market(`${pair.symbol}=X`, `rynkowego kursu ${pair.base}/${pair.quote}`, pair.quote, null);
  return getShareSource(key, marketCurrency);
};

/** True when a source is used without comparing it with the holder's trades. */
export const isUncheckedCfdSource = (source: CfdQuoteSource | null) => source !== null && source.tolerance === null;

/** A price the holder traded at, as the broker gave it. */
export type CfdReference = { date: string; price: number };

type DayRange = { date: string; low: number; high: number };

const dayDistance = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * The factor under which the holder's trade prices fit the source's daily ranges, or null when
 * they fit none: then the source is another instrument, or counts in another unit. A broker's day
 * and an exchange's session do not begin together, so a day's neighbours count with it. At least
 * four in five prices must fit.
 */
export const matchCfdScale = (source: Pick<CfdQuoteSource, "scales" | "tolerance">, references: readonly CfdReference[], days: readonly DayRange[]) => {
  if (source.tolerance === null) return source.scales[0] ?? 1;
  const tolerance = source.tolerance;
  const checkable = references.flatMap((reference) => {
    if (!(reference.price > 0)) return [];
    let near = days.filter((day) => Math.abs(dayDistance(day.date, reference.date)) <= 1);
    if (near.length === 0) {
      near = days.filter((day) => day.date < reference.date && dayDistance(day.date, reference.date) <= 4).slice(-1);
    }
    if (near.length === 0) return [];
    return [{ price: reference.price, low: Math.min(...near.map((day) => day.low)), high: Math.max(...near.map((day) => day.high)) }];
  });
  if (checkable.length === 0) return null;
  return source.scales.find((scale) => {
    const fitting = checkable.filter((item) => item.price >= item.low * scale * (1 - tolerance) && item.price <= item.high * scale * (1 + tolerance)).length;
    return fitting / checkable.length >= 0.8;
  }) ?? null;
};

type PricedPosition = { instrumentType?: string; symbol: string };

/** Decimal places of a rate: four, or two for pairs quoted in yen. Null for anything but a currency pair. */
export const getRateDigits = (position: PricedPosition) => {
  const pair = position.instrumentType === "CFD" ? getForexPair(position.symbol) : null;
  return pair ? (pair.quote === "JPY" ? 2 : 4) : null;
};

/**
 * A price of one unit. A CFD's price is in its own quote currency, whatever currency the broker
 * counts the position in: XTB states a USD/PLN position's size in the account's currency, while its
 * price stays złoty per dollar, and a DAX CFD on a złoty account is priced in euro points.
 */
export const formatUnitPrice = (value: number, currency: CurrencyCode, position: PricedPosition) => {
  const digits = getRateDigits(position);
  if (digits === null) {
    const source = getCfdQuoteSource({ ...position, marketCurrency: currency });
    return formatCurrency(value, source?.quoteCurrency ?? currency);
  }
  const number = createNumberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits + 1 }).format(value);
  return `${number} ${getForexPair(position.symbol)!.quote}`;
};

/** The Polish unit of a held or traded quantity: a CFD's volume is in lots, as the broker names it. */
export const getQuantityUnit = (quantity: number, isCfd?: boolean) => {
  if (!isCfd) return "szt.";
  if (!Number.isInteger(quantity)) return "lota";
  if (quantity === 1) return "lot";
  const [last, lastTwo] = [quantity % 10, quantity % 100];
  return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? "loty" : "lotów";
};

/** The leverage behind a margin deposit. Brokers offer whole steps, and the margin is rounded to cents. */
export const getCfdLeverage = (notional: number, margin: number) => {
  if (!(notional > 0) || !(margin > 0)) return undefined;
  const exact = notional / margin;
  const whole = Math.round(exact);
  return whole >= 1 && Math.abs(exact - whole) / exact < 0.01 ? whole : Math.round(exact * 100) / 100;
};

/**
 * A closed CFD as the broker describes it. It adds no money: the result is booked once, from the
 * broker's "Close trade" cash row, which carries these details.
 */
export type ClosedCfdTrade = {
  positionId: string;
  ticker: string;
  name: string;
  side: "BUY" | "SELL";
  volume: number;
  openDate: string;
  openPrice: number;
  closeDate: string;
  closePrice: number;
  contractMultiplier: number;
  leverage?: number;
  /** The result before swaps, in the account currency: the amount of the cash row. */
  grossResult: number;
  currency: string;
};

export const readClosedCfdTrade = (value: unknown): ClosedCfdTrade | null => {
  if (!value || typeof value !== "object") return null;
  const trade = value as Partial<ClosedCfdTrade>;
  const positive = (number: unknown) => typeof number === "number" && Number.isFinite(number) && number > 0;
  return typeof trade.positionId === "string" && typeof trade.ticker === "string" && typeof trade.openDate === "string" &&
    typeof trade.closeDate === "string" && typeof trade.currency === "string" && (trade.side === "BUY" || trade.side === "SELL") &&
    positive(trade.volume) && positive(trade.openPrice) && positive(trade.closePrice) && positive(trade.contractMultiplier) &&
    typeof trade.grossResult === "number" && Number.isFinite(trade.grossResult)
    ? (trade as ClosedCfdTrade)
    : null;
};

export type CfdFigures = {
  /** Contract value now: quote × volume × contract size, in the instrument's currency. */
  exposure: number | null;
  /** How far the price has moved in the position's favour, in percent of the opening price. */
  priceMovePercent: number | null;
  /** The leverage, when every lot has the same one. */
  leverage: number | null;
  /** Margin deposit of the open lots in the instrument's currency, when every lot has a leverage. */
  margin: number | null;
  /** Result in percent of the margin, as brokers show it. */
  returnOnMarginPercent: number | null;
};

export const getCfdFigures = (lots: PortfolioAsset[]): CfdFigures => {
  let openValue = 0;
  let currentValue = 0;
  let result = 0;
  let margin = 0;
  let priced = lots.length > 0;
  let leveraged = lots.length > 0;
  const leverages = new Set<number>();
  for (const lot of lots) {
    const size = lot.quantity * (lot.contractMultiplier && lot.contractMultiplier > 0 ? lot.contractMultiplier : 1);
    const opened = lot.purchasePrice * size;
    openValue += opened;
    if (lot.latestPrice && lot.latestPrice > 0) {
      currentValue += lot.latestPrice * size;
      result += (lot.latestPrice - lot.purchasePrice) * size * (lot.positionDirection === "SHORT" ? -1 : 1);
    } else {
      priced = false;
    }
    if (lot.leverage && lot.leverage > 0) {
      leverages.add(lot.leverage);
      margin += opened / lot.leverage;
    } else {
      leveraged = false;
    }
  }
  return {
    exposure: priced ? currentValue : null,
    priceMovePercent: priced && openValue > 0 ? (result / openValue) * 100 : null,
    leverage: leveraged && leverages.size === 1 ? [...leverages][0]! : null,
    margin: leveraged ? margin : null,
    returnOnMarginPercent: priced && leveraged && margin > 0 ? (result / margin) * 100 : null,
  };
};
