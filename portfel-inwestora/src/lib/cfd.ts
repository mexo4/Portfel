import { createNumberFormat } from "@/lib/regional-format";
import { formatCurrency } from "@/lib/utils";
import type { CurrencyCode, PortfolioAsset } from "@/types/portfolio";

/** A public quote that follows a broker's CFD closely enough to value and chart it. */
export type CfdQuoteSource = {
  yahooSymbol: string;
  label: string;
  /** The currency the source quotes in; an answer in another one is refused. */
  quoteCurrency: CurrencyCode;
};

/*
 * Only sources that were compared with the broker's own prices belong here; a CFD's ticker alone
 * says nothing (XTB's "GOLD" is not the share Yahoo calls GOLD). Without a source a CFD keeps
 * the price from the last imported file.
 * US100: the NQ future stayed within 20 points (0.08%) of XTB's US100 prices.
 * Currency pairs need no comparison: "USDPLN" names one thing everywhere, the price of one
 * dollar in złoty.
 */
const CFD_QUOTE_SOURCES: Readonly<Record<string, CfdQuoteSource>> = {
  US100: { yahooSymbol: "NQ=F", label: "kontraktu NQ na Nasdaq 100", quoteCurrency: "USD" },
};

/** The currencies a six-letter CFD ticker may be made of. Metals and crypto are not among them. */
export const FOREX_CURRENCIES: readonly CurrencyCode[] = [
  "USD", "EUR", "GBP", "PLN", "CHF", "JPY", "CZK", "HUF", "NOK", "SEK", "DKK", "AUD", "NZD", "CAD", "TRY", "ZAR", "MXN", "CNH", "HKD", "SGD", "RON",
];

/** One standard lot of a currency pair: 100 000 units of its first currency. */
export const FOREX_LOT_SIZE = 100_000;

/** The pairs offered when a position is entered by hand; any other pair can still be typed. */
export const COMMON_FOREX_PAIRS: readonly string[] = [
  "EURUSD", "USDPLN", "EURPLN", "GBPPLN", "CHFPLN", "GBPUSD", "USDJPY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD", "EURGBP", "EURCHF", "EURJPY", "GBPJPY",
];

export type ForexPair = { symbol: string; base: CurrencyCode; quote: CurrencyCode };

export const getForexPair = (symbol: string): ForexPair | null => {
  const key = symbol.trim().toUpperCase();
  if (!/^[A-Z]{6}$/.test(key)) return null;
  const base = key.slice(0, 3);
  const quote = key.slice(3);
  return base !== quote && FOREX_CURRENCIES.includes(base) && FOREX_CURRENCIES.includes(quote) ? { symbol: key, base, quote } : null;
};

export const getCfdQuoteSource = ({ instrumentType, symbol }: { instrumentType?: string; symbol: string }): CfdQuoteSource | null => {
  if (instrumentType !== "CFD") return null;
  const key = symbol.trim().toUpperCase();
  if (Object.hasOwn(CFD_QUOTE_SOURCES, key)) return CFD_QUOTE_SOURCES[key]!;
  const pair = getForexPair(key);
  return pair ? { yahooSymbol: `${pair.symbol}=X`, label: `rynkowego kursu ${pair.base}/${pair.quote}`, quoteCurrency: pair.quote } : null;
};

type PricedPosition = { instrumentType?: string; symbol: string };

/** Decimal places of a rate: four, or two for pairs quoted in yen. Null for anything but a currency pair. */
export const getRateDigits = (position: PricedPosition) => {
  const pair = position.instrumentType === "CFD" ? getForexPair(position.symbol) : null;
  return pair ? (pair.quote === "JPY" ? 2 : 4) : null;
};

/**
 * A price of one unit. For a currency pair it is a rate in the pair's second currency, whatever
 * currency the broker counts the position in: XTB states a USD/PLN position's size in the
 * account's currency, while its price stays złoty per dollar.
 */
export const formatUnitPrice = (value: number, currency: CurrencyCode, position: PricedPosition) => {
  const digits = getRateDigits(position);
  if (digits === null) return formatCurrency(value, currency);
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
