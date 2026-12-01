import { getCfdTicker, readClosedCfdTrade, type CfdReference, type ClosedCfdTrade } from "@/lib/cfd";
import { getPortfolioAssetGroupKey } from "@/lib/ticker";
import { resolveTickerIdentity } from "@/lib/ticker-normalizer";
import { round } from "@/lib/utils";
import type { AssetKind, CurrencyCode, InvestmentPortfolio, PortfolioSale, QuoteProvider } from "@/types/portfolio";

/**
 * The instrument chart: the price of one holding with every purchase and sale on it, the average
 * purchase price of what was held at each moment and the highest and lowest price in view.
 *
 * Purchases come from the lots: a lot that is still open, plus the part of it already sold, or a
 * lot sold in full, known only from the sale allocations. The average purchase price follows the
 * first-in first-out allocations stored with each sale, so it changes exactly as the cost of the
 * remaining position did.
 */

export type ChartInstrument = {
  key: string;
  name: string;
  symbol: string;
  kind: AssetKind;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  providerId?: string;
  priceScale?: number;
  /** A CFD is charted only from its own quote source, never by its ticker. */
  isCfd?: boolean;
  /** The prices the holder traded a CFD at, oldest first; its quote source must fit them. */
  cfdReferences?: CfdReference[];
  quantity: number;
  isOpen: boolean;
  portfolioNames: string[];
  firstTradeDate: string;
};

/** The same instrument, whether a GPW ticker carries its suffix or not. */
const comparisonIdentity = (item: Pick<ChartInstrument, "symbol" | "kind" | "marketCurrency">) =>
  `${item.kind}|${item.marketCurrency}|${item.symbol.trim().toUpperCase().replace(/\.(PL|WA)$/, "")}`;

/** An instrument added to the comparison by search: it is not held, so it has no trades. */
export const toComparedInstrument = (
  result: { name: string; symbol: string; kind: AssetKind; marketCurrency: CurrencyCode; provider: QuoteProvider; providerId?: string; priceScale?: number }
): ChartInstrument => ({
  key: `search:${result.kind}:${result.provider}:${result.providerId ?? result.symbol}:${result.marketCurrency}`,
  name: result.name,
  symbol: result.symbol,
  kind: result.kind,
  marketCurrency: result.marketCurrency,
  provider: result.provider,
  ...(result.providerId ? { providerId: result.providerId } : {}),
  ...(result.priceScale ? { priceScale: result.priceScale } : {}),
  quantity: 0,
  isOpen: false,
  portfolioNames: [],
  firstTradeDate: "",
});

/** The instrument already listed that a search result stands for, if there is one. A CFD is another thing. */
export const findComparedInstrument = (instruments: ChartInstrument[], wanted: ChartInstrument) =>
  instruments.find((item) => item.key === wanted.key) ??
  instruments.find((item) => !item.isCfd && comparisonIdentity(item) === comparisonIdentity(wanted));

/** Short names for the legend; two listings with one ticker are told apart by their currency. */
export const getComparisonLabels = (instruments: ChartInstrument[]) => {
  const short = (item: ChartInstrument) => item.symbol.replace(/\.(PL|WA)$/i, "");
  return new Map(instruments.map((item) => [
    item.key,
    instruments.some((other) => other.key !== item.key && short(other) === short(item)) ? `${short(item)} (${item.isCfd ? "CFD" : item.marketCurrency})` : short(item),
  ]));
};

export type InstrumentTrade = {
  id: string;
  side: "buy" | "sell";
  date: string;
  quantity: number;
  price: number;
  currency: CurrencyCode;
  /** price × quantity (× contract multiplier) in the price currency. */
  amount: number;
  portfolioName: string;
};

export type AveragePriceStep = { date: string; averagePrice: number | null };

export type InstrumentTimeline = {
  instrument: ChartInstrument;
  /** Trades priced in the instrument's quote currency, drawn on the chart, oldest first. */
  trades: InstrumentTrade[];
  /** Trades priced in another currency than the quote, left off the chart. */
  skippedTrades: number;
  averagePriceSteps: AveragePriceStep[];
};

/**
 * The instrument key of a holding group. In the all-portfolios view a group key is
 * `portfolioId:groupKey`, so the same instrument in two portfolios has two group keys.
 */
export const instrumentKeyOf = (group: { key: string; portfolioId?: string }) =>
  group.portfolioId && group.key.startsWith(`${group.portfolioId}:`) ? group.key.slice(group.portfolioId.length + 1) : group.key;

const saleKey = (sale: PortfolioSale) => sale.assetKey || getPortfolioAssetGroupKey(sale);

type Direction = "LONG" | "SHORT";
const directionOf = (record: { positionDirection?: string }): Direction => (record.positionDirection === "SHORT" ? "SHORT" : "LONG");

/** A closed CFD of a portfolio, with the ticker as Mexo saves it for that account. */
type ClosedCfd = ClosedCfdTrade & { symbol: string };

/**
 * CFDs the broker's file shows as closed. They are kept on the rows that paid them out, so a newer
 * file, which no longer lists them as open, does not take them off the chart. A closing that a saved
 * sale already shows (entered by hand, say) is left out, so it is drawn once.
 */
export const listClosedCfdTrades = (portfolio: InvestmentPortfolio): ClosedCfd[] => {
  const lotsByPosition = new Map<string, Set<string>>();
  for (const operation of portfolio.operations ?? []) {
    const { cfdPositionKey, lotId } = operation.metadata ?? {};
    if (typeof cfdPositionKey !== "string" || typeof lotId !== "string") continue;
    const positionId = cfdPositionKey.slice(cfdPositionKey.lastIndexOf(":") + 1);
    lotsByPosition.set(positionId, (lotsByPosition.get(positionId) ?? new Set()).add(lotId));
  }
  const cfdSales = (portfolio.sales ?? []).filter((sale) => sale.instrumentType === "CFD");
  const seen = new Set<string>();
  return (portfolio.operations ?? []).flatMap((operation) => {
    const trade = readClosedCfdTrade(operation.metadata?.cfdTrade);
    if (!trade) return [];
    const symbol = getCfdTicker(resolveTickerIdentity({ symbol: trade.ticker, kind: "stock", marketCurrency: trade.currency }).symbol);
    const identity = `${trade.positionId}|${trade.closeDate}|${trade.volume}|${trade.closePrice}`;
    const lotIds = lotsByPosition.get(trade.positionId);
    const isShownBySale = cfdSales.some((sale) => getCfdTicker(sale.symbol) === symbol && (
      (sale.allocations ?? []).some((allocation) => lotIds?.has(allocation.lotId)) ||
      (sale.saleDate === trade.closeDate && Math.abs(sale.quantity - trade.volume) < 1e-9 && Math.abs(sale.salePrice - trade.closePrice) < 1e-6)
    ));
    if (isShownBySale || seen.has(identity)) return [];
    seen.add(identity);
    return [{ ...trade, symbol }];
  });
};

/** Holdings that have a market price (bonds have none), open ones first, then by name. */
export const listChartInstruments = (portfolios: InvestmentPortfolio[]): ChartInstrument[] => {
  const instruments = new Map<string, ChartInstrument>();
  const touch = (key: string, base: Omit<ChartInstrument, "quantity" | "isOpen" | "portfolioNames" | "firstTradeDate">, portfolioName: string, date: string) => {
    const current = instruments.get(key) ?? { ...base, quantity: 0, isOpen: false, portfolioNames: [], firstTradeDate: date };
    if (!current.portfolioNames.includes(portfolioName)) current.portfolioNames.push(portfolioName);
    if (date && date < current.firstTradeDate) current.firstTradeDate = date;
    instruments.set(key, current);
    return current;
  };
  // The prices the holder traded a CFD at; its quote source is used only if they fit it.
  const references = new Map<string, Map<string, CfdReference>>();
  const addReference = (symbol: string, date: string, price: number) => {
    const ticker = getCfdTicker(symbol);
    if (date && price > 0) references.set(ticker, (references.get(ticker) ?? new Map()).set(`${date}@${price}`, { date, price }));
  };

  for (const portfolio of portfolios) {
    for (const asset of portfolio.assets ?? []) {
      if (asset.kind === "bond") continue;
      const instrument = touch(getPortfolioAssetGroupKey(asset), {
        key: getPortfolioAssetGroupKey(asset),
        name: asset.name,
        symbol: asset.symbol,
        kind: asset.kind,
        marketCurrency: asset.marketCurrency,
        provider: asset.provider,
        ...(asset.providerId ? { providerId: asset.providerId } : {}),
        ...(asset.priceScale ? { priceScale: asset.priceScale } : {}),
        ...(asset.instrumentType === "CFD" ? { isCfd: true } : {}),
      }, portfolio.name, asset.purchaseDate);
      instrument.quantity = round(instrument.quantity + asset.quantity, 8);
      instrument.isOpen = instrument.quantity > 0;
      if (asset.instrumentType === "CFD") addReference(asset.symbol, asset.purchaseDate, asset.purchasePrice);
    }
    for (const sale of portfolio.sales ?? []) {
      if (sale.kind === "bond" || sale.transactionKind === "bond-redemption" || sale.transactionKind === "bond-swap") continue;
      const firstBuy = (sale.allocations ?? []).map((allocation) => allocation.purchaseDate).filter(Boolean).sort()[0] ?? sale.saleDate;
      touch(saleKey(sale), {
        key: saleKey(sale),
        name: sale.name,
        symbol: sale.symbol,
        kind: sale.kind,
        marketCurrency: sale.marketCurrency,
        provider: sale.provider,
        ...(sale.providerId ? { providerId: sale.providerId } : {}),
        ...(sale.priceScale ? { priceScale: sale.priceScale } : {}),
        ...(sale.instrumentType === "CFD" ? { isCfd: true } : {}),
      }, portfolio.name, firstBuy);
      if (sale.instrumentType === "CFD") {
        for (const allocation of sale.allocations ?? []) addReference(sale.symbol, allocation.purchaseDate, allocation.purchasePrice);
        addReference(sale.symbol, sale.saleDate, sale.salePrice);
      }
    }
  }

  // A CFD closed in full is known only from the broker's closing rows.
  for (const portfolio of portfolios) {
    for (const trade of listClosedCfdTrades(portfolio)) {
      addReference(trade.symbol, trade.openDate, trade.openPrice);
      addReference(trade.symbol, trade.closeDate, trade.closePrice);
      const same = [...instruments.values()].filter((item) => item.isCfd && getCfdTicker(item.symbol) === trade.symbol);
      if (same.length > 0) {
        for (const item of same) {
          if (!item.portfolioNames.includes(portfolio.name)) item.portfolioNames.push(portfolio.name);
          if (trade.openDate < item.firstTradeDate) item.firstTradeDate = trade.openDate;
        }
        continue;
      }
      const shape = { kind: "stock" as const, symbol: trade.symbol, instrumentType: "CFD" as const, positionDirection: trade.side === "SELL" ? "SHORT" as const : "LONG" as const };
      const key = getPortfolioAssetGroupKey(shape);
      touch(key, { key, name: trade.name || trade.symbol, symbol: trade.symbol, kind: "stock", marketCurrency: trade.currency, provider: "catalog", isCfd: true }, portfolio.name, trade.openDate);
    }
  }

  for (const instrument of instruments.values()) {
    const own = instrument.isCfd ? references.get(getCfdTicker(instrument.symbol)) : undefined;
    if (own) instrument.cfdReferences = [...own.values()].sort((left, right) => left.date.localeCompare(right.date));
  }

  return [...instruments.values()].sort((left, right) => Number(right.isOpen) - Number(left.isOpen) || left.name.localeCompare(right.name, "pl"));
};

type LotState = { id: string; date: string; quantity: number; price: number; currency: CurrencyCode; multiplier: number; portfolioName: string; direction: Direction };

export const buildInstrumentTimeline = (portfolios: InvestmentPortfolio[], instrument: ChartInstrument): InstrumentTimeline => {
  // A CFD's chart shows every trade of its ticker, long and short; their prices are in one unit
  // whatever currency each account counts in. Other instruments are matched by their key.
  const ticker = instrument.isCfd ? getCfdTicker(instrument.symbol) : null;
  const direction: Direction = instrument.key.endsWith(":SHORT") ? "SHORT" : "LONG";
  const isSameCfd = (record: { instrumentType?: string; symbol: string }) => record.instrumentType === "CFD" && getCfdTicker(record.symbol) === ticker;
  // Lots by `portfolioId|lotId`: open lots with the part already sold added back, and lots sold in
  // full, known only from the allocations of their sales.
  const lots = new Map<string, LotState>();
  const sales: Array<{ sale: PortfolioSale; portfolioId: string; portfolioName: string }> = [];

  for (const portfolio of portfolios) {
    const portfolioSales = (portfolio.sales ?? []).filter((sale) => (ticker ? isSameCfd(sale) : saleKey(sale) === instrument.key));
    const soldByLot = new Map<string, number>();
    for (const sale of portfolioSales) {
      sales.push({ sale, portfolioId: portfolio.id, portfolioName: portfolio.name });
      for (const allocation of sale.allocations ?? []) soldByLot.set(allocation.lotId, (soldByLot.get(allocation.lotId) ?? 0) + allocation.quantity);
    }
    const openLotIds = new Set<string>();
    for (const asset of portfolio.assets ?? []) {
      if (ticker ? !isSameCfd(asset) : getPortfolioAssetGroupKey(asset) !== instrument.key) continue;
      openLotIds.add(asset.id);
      lots.set(`${portfolio.id}|${asset.id}`, {
        id: `${portfolio.id}|${asset.id}`,
        date: asset.purchaseDate,
        quantity: round(asset.quantity + (soldByLot.get(asset.id) ?? 0), 8),
        price: asset.purchasePrice,
        currency: asset.purchasePriceCurrency ?? asset.purchaseCurrency,
        multiplier: asset.contractMultiplier && asset.contractMultiplier > 0 ? asset.contractMultiplier : 1,
        portfolioName: portfolio.name,
        direction: directionOf(asset),
      });
    }
    for (const sale of portfolioSales) {
      for (const allocation of sale.allocations ?? []) {
        if (openLotIds.has(allocation.lotId)) continue;
        const id = `${portfolio.id}|${allocation.lotId}`;
        const existing = lots.get(id);
        if (existing) {
          existing.quantity = round(existing.quantity + allocation.quantity, 8);
          continue;
        }
        lots.set(id, {
          id,
          date: allocation.purchaseDate,
          quantity: allocation.quantity,
          price: allocation.purchasePrice,
          currency: allocation.purchasePriceCurrency ?? allocation.purchaseCurrency,
          multiplier: allocation.contractMultiplier && allocation.contractMultiplier > 0 ? allocation.contractMultiplier : 1,
          portfolioName: portfolio.name,
          direction: directionOf(sale),
        });
      }
    }
  }

  // A short position opens with a sale and closes with a purchase.
  const openingSide = (of: Direction) => (of === "SHORT" ? "sell" as const : "buy" as const);
  const closingSide = (of: Direction) => (of === "SHORT" ? "buy" as const : "sell" as const);
  const closings: InstrumentTrade[] = [];
  let skippedTrades = 0;
  // A broker may fill one order in parts, and each part is saved as its own lot (XTB writes
  // "OPEN BUY 3/5 @ 100.00"). Lots of one portfolio bought on one day at one price are shown as
  // one purchase; the lots themselves stay apart, because sales are matched against them.
  const openings = new Map<string, InstrumentTrade>();
  const addOpening = (portfolioKey: string, trade: InstrumentTrade, multiplier: number) => {
    const key = [portfolioKey, trade.side, trade.date, round(trade.price, 6), multiplier].join("|");
    const opening = openings.get(key);
    if (opening) {
      opening.quantity = round(opening.quantity + trade.quantity, 8);
      opening.amount = round(opening.amount + trade.amount, 2);
    } else {
      openings.set(key, trade);
    }
  };
  for (const lot of lots.values()) {
    if (!ticker && lot.currency !== instrument.marketCurrency) { skippedTrades += 1; continue; }
    const side = openingSide(lot.direction);
    addOpening(lot.id.slice(0, lot.id.indexOf("|")), { id: `${side}:${lot.id}`, side, date: lot.date, quantity: lot.quantity, price: lot.price, currency: ticker ? instrument.marketCurrency : lot.currency, amount: round(lot.price * lot.quantity * lot.multiplier, 2), portfolioName: lot.portfolioName }, lot.multiplier);
  }
  for (const { sale, portfolioName } of sales) {
    if (!ticker && sale.marketCurrency !== instrument.marketCurrency) { skippedTrades += 1; continue; }
    const multiplier = sale.contractMultiplier && sale.contractMultiplier > 0 ? sale.contractMultiplier : 1;
    const side = closingSide(directionOf(sale));
    closings.push({ id: `${side}:${sale.id}`, side, date: sale.saleDate, quantity: sale.quantity, price: sale.salePrice, currency: ticker ? instrument.marketCurrency : sale.marketCurrency, amount: round(sale.salePrice * sale.quantity * multiplier, 2), portfolioName });
  }
  for (const portfolio of ticker ? portfolios : []) {
    for (const trade of listClosedCfdTrades(portfolio)) {
      if (trade.symbol !== ticker) continue;
      const of: Direction = trade.side === "SELL" ? "SHORT" : "LONG";
      const base = { quantity: trade.volume, currency: instrument.marketCurrency, portfolioName: portfolio.name };
      const id = `cfd:${portfolio.id}:${trade.positionId}:${trade.closeDate}:${trade.volume}:${trade.closePrice}`;
      addOpening(portfolio.id, { ...base, id: `${id}:open`, side: openingSide(of), date: trade.openDate, price: trade.openPrice, amount: round(trade.openPrice * trade.volume * trade.contractMultiplier, 2) }, trade.contractMultiplier);
      closings.push({ ...base, id: `${id}:close`, side: closingSide(of), date: trade.closeDate, price: trade.closePrice, amount: round(trade.closePrice * trade.volume * trade.contractMultiplier, 2) });
    }
  }
  // On the same day the openings come first, as a trade can only close what was opened.
  const trades = [...openings.values(), ...closings].sort((left, right) => left.date.localeCompare(right.date));

  // The average purchase price of what is held, after every buy and sale.
  const remaining = new Map<string, number>();
  const average = () => {
    let quantity = 0;
    let cost = 0;
    for (const [id, left] of remaining) {
      const lot = lots.get(id)!;
      // A CFD's average counts only the lots of the direction whose chart this is.
      if (left <= 1e-9 || (ticker ? lot.direction !== direction : lot.currency !== instrument.marketCurrency)) continue;
      quantity += left;
      cost += left * lot.price;
    }
    return quantity > 1e-9 ? round(cost / quantity, 6) : null;
  };
  const events = [
    ...[...lots.values()].map((lot) => ({ date: lot.date, order: 0, apply: () => remaining.set(lot.id, lot.quantity) })),
    ...sales.map(({ sale, portfolioId }) => ({
      date: sale.saleDate,
      order: 1,
      apply: () => {
        for (const allocation of sale.allocations ?? []) {
          const id = `${portfolioId}|${allocation.lotId}`;
          if (lots.has(id)) remaining.set(id, round((remaining.get(id) ?? lots.get(id)!.quantity) - allocation.quantity, 8));
        }
      },
    })),
  ].sort((left, right) => left.date.localeCompare(right.date) || left.order - right.order);
  const steps: AveragePriceStep[] = [];
  for (const event of events) {
    event.apply();
    const value = average();
    if (steps.at(-1)?.date === event.date) steps[steps.length - 1] = { date: event.date, averagePrice: value };
    else steps.push({ date: event.date, averagePrice: value });
  }

  return { instrument, trades, skippedTrades, averagePriceSteps: steps };
};

/**
 * A purchase and a sale at about the same price on the same day would sit on top of each other and
 * one would hide the other. Where both sides share a place on the time axis, purchases move left
 * (-1) and sales right (1).
 */
export const separateOpposingTrades = <T extends InstrumentTrade>(markers: T[], placeOf: (marker: T) => string): Array<T & { nudge: -1 | 0 | 1 }> => {
  const sides = new Map<string, Set<InstrumentTrade["side"]>>();
  for (const marker of markers) sides.set(placeOf(marker), (sides.get(placeOf(marker)) ?? new Set()).add(marker.side));
  return markers.map((marker) => ({ ...marker, nudge: sides.get(placeOf(marker))!.size > 1 ? (marker.side === "buy" ? -1 : 1) : 0 }));
};

/** The average purchase price in force on a date (null before the first buy and after selling all). */
export const averagePriceOn = (steps: AveragePriceStep[], date: string) => {
  let value: number | null = null;
  for (const step of steps) {
    if (step.date > date) break;
    value = step.averagePrice;
  }
  return value;
};

export type PricePoint = { date: string; close: number };

/** One session as the exchange printed it: not adjusted for dividends, so trades sit on it. */
export type Candle = { date: string; open: number; high: number; low: number; close: number };

export type CandleInterval = "D" | "W" | "M";

/** A drawn candle: one session, or a week or month of sessions joined into one. */
export type CandleBar = Candle & {
  /** First and last session inside the bar. */
  from: string;
  to: string;
};

/** The shortest interval that still leaves candles wide enough to tell apart. */
export const pickCandleInterval = (sessions: number, maxBars: number): CandleInterval =>
  sessions <= maxBars ? "D" : sessions / 5 <= maxBars ? "W" : "M";

/** The Monday of a date's week, or its month. */
const bucketOf = (date: string, interval: CandleInterval) => {
  if (interval === "D") return date;
  if (interval === "M") return date.slice(0, 7);
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() - ((value.getUTCDay() + 6) % 7));
  return value.toISOString().slice(0, 10);
};

/** Opens with the first session, closes with the last, keeps the highest and lowest price. */
export const aggregateCandles = (candles: Candle[], interval: CandleInterval): CandleBar[] => {
  const bars: CandleBar[] = [];
  let bucket = "";
  for (const candle of candles) {
    const next = bucketOf(candle.date, interval);
    const current = bars.at(-1);
    if (current && next === bucket) {
      current.high = Math.max(current.high, candle.high);
      current.low = Math.min(current.low, candle.low);
      current.close = candle.close;
      current.date = candle.date;
      current.to = candle.date;
    } else {
      bucket = next;
      bars.push({ ...candle, from: candle.date, to: candle.date });
    }
  }
  return bars;
};

/**
 * The bar a trade belongs to: the last one that starts on or before the trade's day, so a trade
 * booked on a day without a session joins the session before it. `null` before the first bar.
 */
export const findCandleBar = (bars: CandleBar[], date: string) => {
  let found: CandleBar | null = null;
  for (const bar of bars) {
    if (bar.from > date) break;
    found = bar;
  }
  return found;
};

/** Highest and lowest close in a range, with their dates. */
export const priceExtremes = (points: PricePoint[]) => {
  if (points.length === 0) return null;
  let max = points[0]!;
  let min = points[0]!;
  for (const point of points) {
    if (point.close > max.close) max = point;
    if (point.close < min.close) min = point;
  }
  return { max, min, last: points.at(-1)! };
};

/**
 * Several instruments on one scale: each line is the change in percent since the first date on
 * which every selected instrument has a price, so they start together at 0%.
 */
export const buildComparisonRows = (series: Array<{ key: string; points: PricePoint[] }>, startDate: string) => {
  const usable = series.filter((item) => item.points.some((point) => point.date >= startDate));
  if (usable.length === 0) return { rows: [] as Array<Record<string, number | string | null>>, baseDate: null as string | null };
  const firstDates = usable.map((item) => item.points.find((point) => point.date >= startDate)!.date);
  const baseDate = firstDates.sort().at(-1)!;
  const bases = new Map<string, number>();
  for (const item of usable) {
    // The close on the base date or the last one before it.
    const base = [...item.points].reverse().find((point) => point.date <= baseDate) ?? item.points.find((point) => point.date >= baseDate);
    if (base && base.close > 0) bases.set(item.key, base.close);
  }
  const dates = Array.from(new Set(usable.flatMap((item) => item.points.filter((point) => point.date >= baseDate).map((point) => point.date)))).sort();
  const cursors = new Map(usable.map((item) => [item.key, { index: 0, last: null as number | null }]));
  const rows = dates.map((date) => {
    const row: Record<string, number | string | null> = { date };
    for (const item of usable) {
      const cursor = cursors.get(item.key)!;
      while (cursor.index < item.points.length && item.points[cursor.index]!.date <= date) {
        cursor.last = item.points[cursor.index]!.close;
        cursor.index += 1;
      }
      const base = bases.get(item.key);
      row[item.key] = base && cursor.last !== null ? round((cursor.last / base - 1) * 100, 2) : null;
    }
    return row;
  });
  return { rows, baseDate };
};
