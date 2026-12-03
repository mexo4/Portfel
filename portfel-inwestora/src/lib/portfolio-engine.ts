import { getCashMode, getLedgerOperations } from "@/lib/cash-mode";
import { BASE_CURRENCY, FALLBACK_FX_RATES } from "@/lib/constants";
import { calculateCashBalances, ensurePortfolioCoreModel } from "@/lib/operation-engine";
import type { VenueId } from "@/lib/listing-venue";
import { getPortfolioAssetGroupKey } from "@/lib/ticker";
import { round } from "@/lib/utils";
import type {
  AccountValuation,
  CashBalance,
  CurrencyCode,
  FxRates,
  InvestmentPortfolio,
  PortfolioAsset,
  PortfolioEngineSnapshot,
  PortfolioPosition,
  PortfolioRealizedAdjustment,
  PortfolioSale,
  PortfolioSummary,
} from "@/types/portfolio";

export type PortfolioAssetGroup = {
  key: string;
  name: string;
  symbol: string;
  kind: PortfolioAsset["kind"];
  instrumentType?: PortfolioAsset["instrumentType"];
  positionDirection: NonNullable<PortfolioAsset["positionDirection"]>;
  contractMultiplier: number;
  quantity: number;
  purchaseCurrency: CurrencyCode;
  averagePurchasePrice: number;
  averagePurchasePriceCurrency: CurrencyCode;
  marketCurrency: CurrencyCode;
  /** Current market quote for one unit, never the total position value. */
  currentUnitPrice?: number;
  /** quantity × currentUnitPrice in the instrument quote currency. */
  marketValueQuote?: number;
  /** Position valuation in the portfolio's selected base currency. */
  marketValueBase: number;
  /** Purchase cost including fees in the portfolio's selected base currency. */
  costBasisBase: number;
  /** marketValueBase − costBasisBase. */
  profitLossBase: number;
  /** Open P/L relative to the same cost basis used for profitLossBase. */
  profitLossPercent: number;
  latestUnitPrice?: number;
  previousClose?: number;
  hasLivePrice: boolean;
  /** Every open lot has a usable quote (prevents partial lots looking like a complete value). */
  hasCompleteQuote: boolean;
  /** Every lot has both a quote and known FX conversions for base-currency P/L. */
  hasBaseValuation: boolean;
  hasDailyChange: boolean;
  /** Today's change of a held position's value in the portfolio currency (a CFD's or a short's: its price move). */
  dailyChangePercent?: number;
  /** Today's move of the price in its own currency. */
  priceChangePercent?: number;
  /** Price currency → portfolio currency now (1 when they are the same). */
  conversionRate?: number;
  /** Today's move of that conversion rate, in percent (0 when the previous rate is not known). */
  fxChangePercent?: number;
  /** Today's position-value movement in the selected portfolio currency. */
  dailyChangeBase?: number;
  /**
   * A CFD's return on its deposit in the portfolio currency: the deposit at the rate of the day it was
   * opened against deposit and result today, so a currency move shows.
   */
  marginReturnPercent?: number;
  /**
   * A held position's result since purchase split in the portfolio currency: the price's move at the
   * purchase day's rate, the currency's move on today's value, and the fees. They add up to
   * profitLossBase. Missing for CFDs, shorts and lots priced in another currency than they are quoted.
   */
  resultSplit?: { price: number; currency: number; fees: number };
  totalInvestedPln: number;
  totalValuePln: number;
  totalProfitLossPln: number;
  baseCurrency: CurrencyCode;
  totalInvested: number;
  totalValue: number;
  totalProfitLoss: number;
  lastUpdatedAt?: string;
  latestPriceDate?: string;
  latestPriceMarketTimestamp?: string;
  latestPriceFetchedAt?: string;
  groupOrder: number;
  lotsCount: number;
  lots: PortfolioAsset[];
  /** The exchange looked up for a ticker whose saved data names none. Never persisted. */
  listingVenue?: VenueId;
  /** Present only in the virtual all-portfolios read model. Never persisted. */
  portfolioId?: string;
  portfolioName?: string;
};

export type PortfolioEngineCache = {
  get: (key: string) => PortfolioEngineSnapshot | undefined;
  set: (key: string, snapshot: PortfolioEngineSnapshot) => void;
  clear: () => void;
};

const getAssetSortTime = (asset: PortfolioAsset) => {
  const sourceDate = asset.purchaseDate || asset.createdAt;
  return new Date(sourceDate).getTime();
};

export const createPortfolioEngineCache = (): PortfolioEngineCache => {
  const cache = new Map<string, PortfolioEngineSnapshot>();

  return {
    get: (key) => cache.get(key),
    set: (key, snapshot) => {
      cache.set(key, snapshot);
    },
    clear: () => {
      cache.clear();
    },
  };
};

const hasPositiveNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

/** Only the usable rates of a partial table, so a missing or broken one falls back to today's. */
const withPositiveRates = (rates: Partial<FxRates>) =>
  Object.fromEntries(Object.entries(rates).filter(([, rate]) => hasPositiveNumber(rate))) as FxRates;

const getRateToPln = (currency: CurrencyCode, fxRates: FxRates) => {
  if (currency === BASE_CURRENCY) {
    return 1;
  }

  const fallbackRates: FxRates = FALLBACK_FX_RATES;
  const rate = fxRates[currency] ?? fallbackRates[currency];

  return hasPositiveNumber(rate) ? rate : 0;
};

export const getCurrencyConversionRate = (
  sourceCurrency: CurrencyCode,
  targetCurrency: CurrencyCode,
  fxRates: FxRates
) => {
  if (sourceCurrency === targetCurrency) {
    return 1;
  }

  const sourceRate = getRateToPln(sourceCurrency, fxRates);
  const targetRate = getRateToPln(targetCurrency, fxRates);

  return sourceRate > 0 && targetRate > 0 ? sourceRate / targetRate : 0;
};

export const convertCurrency = (
  amount: number,
  sourceCurrency: CurrencyCode,
  targetCurrency: CurrencyCode,
  fxRates: FxRates,
  precision = 6
) => round(amount * getCurrencyConversionRate(sourceCurrency, targetCurrency, fxRates), precision);

export const convertToPln = (
  amount: number,
  currency: CurrencyCode,
  fxRates: FxRates
) => convertCurrency(amount, currency, BASE_CURRENCY, fxRates);

export const convertFromPln = (
  amount: number,
  currency: CurrencyCode,
  fxRates: FxRates
) => convertCurrency(amount, BASE_CURRENCY, currency, fxRates);

type PurchasePriceSource = {
  purchaseCurrency: CurrencyCode;
  purchasePriceCurrency?: CurrencyCode;
  marketCurrency?: CurrencyCode;
  purchaseFxRateToPln?: number;
  contractMultiplier?: number;
};

const getContractMultiplier = (asset: { contractMultiplier?: number }) =>
  hasPositiveNumber(asset.contractMultiplier) ? asset.contractMultiplier : 1;

const getPositionDirection = (asset: { positionDirection?: PortfolioAsset["positionDirection"] }) =>
  asset.positionDirection === "SHORT" ? "SHORT" : "LONG";

export const getAssetPurchasePriceCurrency = (asset: PurchasePriceSource) =>
  asset.purchasePriceCurrency ?? asset.purchaseCurrency ?? asset.marketCurrency ?? BASE_CURRENCY;

export const getAssetPurchaseFxRateToPln = (
  asset: PurchasePriceSource,
  fxRates: FxRates
) => {
  if (hasPositiveNumber(asset.purchaseFxRateToPln)) {
    return asset.purchaseFxRateToPln;
  }

  return getRateToPln(getAssetPurchasePriceCurrency(asset), fxRates);
};

export const getAssetPurchaseValuePln = (
  asset: PurchasePriceSource & {
    purchasePrice: number;
    quantity: number;
  },
  fxRates: FxRates
) => round(
  asset.purchasePrice *
    asset.quantity *
    getContractMultiplier(asset) *
    getAssetPurchaseFxRateToPln(asset, fxRates)
);

export const getAssetPurchaseUnitValuePln = (
  asset: PurchasePriceSource & {
    purchasePrice: number;
  },
  fxRates: FxRates
) => round(asset.purchasePrice * getAssetPurchaseFxRateToPln(asset, fxRates), 6);

export const hasAssetLivePrice = (asset: PortfolioAsset) =>
  typeof asset.latestPrice === "number" && asset.latestPrice > 0;

export const hasAssetBaseCurrencyValuation = (asset: PortfolioAsset, fxRates: FxRates) =>
  hasAssetLivePrice(asset) &&
  getCurrencyConversionRate(asset.marketCurrency, BASE_CURRENCY, fxRates) > 0 &&
  getAssetPurchaseFxRateToPln(asset, fxRates) > 0;

export const getAssetLatestUnitPrice = (asset: PortfolioAsset) =>
  hasAssetLivePrice(asset) ? asset.latestPrice : undefined;

export const getAssetPreviousClose = (asset: PortfolioAsset) =>
  typeof asset.previousClose === "number" &&
  Number.isFinite(asset.previousClose) &&
  asset.previousClose > 0
    ? asset.previousClose
    : undefined;

export const getAssetDailyChangePercent = (asset: PortfolioAsset) => {
  const latestUnitPrice = getAssetLatestUnitPrice(asset);
  const previousClose = getAssetPreviousClose(asset);

  if (latestUnitPrice === undefined || previousClose === undefined) {
    return undefined;
  }

  return round(((latestUnitPrice - previousClose) / previousClose) * 100, 2);
};

export const getAssetInvestedPln = (asset: PortfolioAsset, fxRates: FxRates) =>
  round(getAssetPurchaseValuePln(asset, fxRates) + asset.feePln);

export const getAssetMarketValuePln = (asset: PortfolioAsset, fxRates: FxRates) => {
  if (!hasAssetLivePrice(asset) || getCurrencyConversionRate(asset.marketCurrency, BASE_CURRENCY, fxRates) <= 0) {
    return 0;
  }
  if (
    getPositionDirection(asset) === "SHORT" &&
    getAssetPurchaseFxRateToPln(asset, fxRates) <= 0
  ) {
    return 0;
  }

  const isNonCashPosition =
    asset.instrumentType === "CFD" || getPositionDirection(asset) === "SHORT";

  // CFDs and shorts do not transfer the underlying notional into the cash
  // ledger. Their contribution to portfolio equity is therefore the marked
  // P/L, not an imaginary ownership of the full underlying notional. Exposure
  // remains available separately through marketValueQuote.
  if (isNonCashPosition) {
    const direction = getPositionDirection(asset) === "SHORT" ? -1 : 1;
    return convertToPln(
      ((asset.latestPrice ?? 0) - asset.purchasePrice) *
        asset.quantity *
        getContractMultiplier(asset) *
        direction,
      asset.marketCurrency,
      fxRates
    );
  }

  return convertToPln(
    (asset.latestPrice ?? 0) * asset.quantity * getContractMultiplier(asset),
    asset.marketCurrency,
    fxRates
  );
};

export const getAssetProfitLossPln = (asset: PortfolioAsset, fxRates: FxRates) =>
  hasAssetBaseCurrencyValuation(asset, fxRates)
    ? asset.instrumentType === "CFD" || getPositionDirection(asset) === "SHORT"
      ? round(
          getAssetMarketValuePln(asset, fxRates) - asset.feePln
        )
      : round(getAssetMarketValuePln(asset, fxRates) - getAssetInvestedPln(asset, fxRates))
    : 0;

/**
 * The złoty price of one unit of the portfolio currency on a day (the NBP fixing in force then), or
 * undefined when it is not known (yet).
 */
export type BaseRateLookup = (date: string) => number | undefined;

/**
 * The portfolio currency's złoty rate on the day a lot was bought, so its cost in that currency is
 * what it cost then: a purchase priced in the portfolio currency uses the rate recorded with it, any
 * other the NBP rate of that day. Without one, today's rate (the cost then moves with the currency).
 */
export const getAssetBaseRateAtPurchase = (
  asset: PortfolioAsset,
  baseCurrency: CurrencyCode,
  fxRates: FxRates,
  baseRateAt?: BaseRateLookup
) => {
  if (baseCurrency === BASE_CURRENCY) return 1;
  if (getAssetPurchasePriceCurrency(asset) === baseCurrency && hasPositiveNumber(asset.purchaseFxRateToPln)) {
    return asset.purchaseFxRateToPln;
  }
  const historical = baseRateAt?.(asset.purchaseDate.slice(0, 10));
  return hasPositiveNumber(historical) ? historical : getRateToPln(baseCurrency, fxRates);
};

/** Purchase cost with fees in the portfolio currency at the rate of the purchase day. */
export const getAssetInvestedAtCostBase = (
  asset: PortfolioAsset,
  fxRates: FxRates,
  baseCurrency: CurrencyCode,
  baseRateAt?: BaseRateLookup
) => {
  if (baseCurrency === BASE_CURRENCY) return getAssetInvestedPln(asset, fxRates);
  const rate = getAssetBaseRateAtPurchase(asset, baseCurrency, fxRates, baseRateAt);
  return rate > 0 ? round(getAssetInvestedPln(asset, fxRates) / rate, 6) : 0;
};

/**
 * Open result in the portfolio currency: today's value at today's rate less the cost at the purchase
 * day's rate (a CFD's or a short's: its marked result less the fees paid then).
 */
export const getAssetProfitLossAtCostBase = (
  asset: PortfolioAsset,
  fxRates: FxRates,
  baseCurrency: CurrencyCode,
  baseRateAt?: BaseRateLookup
) => {
  if (baseCurrency === BASE_CURRENCY) return getAssetProfitLossPln(asset, fxRates);
  if (!hasAssetBaseCurrencyValuation(asset, fxRates)) return 0;
  const valueBase = convertFromPln(getAssetMarketValuePln(asset, fxRates), baseCurrency, fxRates);
  if (asset.instrumentType === "CFD" || getPositionDirection(asset) === "SHORT") {
    const rate = getAssetBaseRateAtPurchase(asset, baseCurrency, fxRates, baseRateAt);
    return round(valueBase - (rate > 0 ? asset.feePln / rate : 0), 6);
  }
  return round(valueBase - getAssetInvestedAtCostBase(asset, fxRates, baseCurrency, baseRateAt), 6);
};

/** Cost and open result of positions in the portfolio currency, each lot at its purchase day's rate. */
export const getOpenTotalsAtCostBase = (
  assets: PortfolioAsset[],
  fxRates: FxRates,
  baseCurrency: CurrencyCode,
  baseRateAt?: BaseRateLookup
) => ({
  invested: round(assets.reduce((total, asset) => total + getAssetInvestedAtCostBase(asset, fxRates, baseCurrency, baseRateAt), 0)),
  profitLoss: round(assets.reduce((total, asset) => total + getAssetProfitLossAtCostBase(asset, fxRates, baseCurrency, baseRateAt), 0)),
});

export const getAssetInvestedValue = (
  asset: PortfolioAsset,
  fxRates: FxRates,
  baseCurrency: CurrencyCode = BASE_CURRENCY
) => convertFromPln(getAssetInvestedPln(asset, fxRates), baseCurrency, fxRates);

export const getAssetMarketValue = (
  asset: PortfolioAsset,
  fxRates: FxRates,
  baseCurrency: CurrencyCode = BASE_CURRENCY
) => convertFromPln(getAssetMarketValuePln(asset, fxRates), baseCurrency, fxRates);

export const getAssetProfitLoss = (
  asset: PortfolioAsset,
  fxRates: FxRates,
  baseCurrency: CurrencyCode = BASE_CURRENCY
) => convertFromPln(getAssetProfitLossPln(asset, fxRates), baseCurrency, fxRates);

/** Return on the cost basis of only the units included in the realized result. */
export const getRealizedProfitLossPercent = (profit: number, invested: number) =>
  Number.isFinite(profit) && Number.isFinite(invested) && invested > 0
    ? round((profit / invested) * 100, 2)
    : undefined;

/**
 * Explicit valuation model for consumers that render a position. Keeping
 * unit price, quote-currency value and portfolio-currency value separate
 * prevents a position value from ever being mistaken for a market quote.
 */
export const getAssetValuation = (
  asset: PortfolioAsset,
  fxRates: FxRates,
  baseCurrency: CurrencyCode = BASE_CURRENCY
) => {
  const currentUnitPrice = getAssetLatestUnitPrice(asset);
  const marketValueQuote =
    currentUnitPrice === undefined
      ? undefined
      : round(currentUnitPrice * asset.quantity * getContractMultiplier(asset), 8);
  const marketValueBase = getAssetMarketValue(asset, fxRates, baseCurrency);
  const costBasisBase = getAssetInvestedValue(asset, fxRates, baseCurrency);
  const profitLossBase = getAssetProfitLoss(asset, fxRates, baseCurrency);

  return {
    currentUnitPrice,
    quantity: asset.quantity,
    quoteCurrency: asset.marketCurrency,
    marketValueQuote,
    marketValueBase,
    costBasisBase,
    profitLossBase,
  };
};

/**
 * `previousFxRates`: the currencies' rates at the previous session. With them today's change is the
 * change of the position's value in the portfolio currency, the currency's move included (a fund up
 * 5% in dollars while the dollar fell 25% lost money in złoty); without them only the price moves.
 */
export const getGroupedPortfolioAssets = (
  assets: PortfolioAsset[],
  fxRates: FxRates,
  baseCurrency: CurrencyCode = BASE_CURRENCY,
  previousFxRates?: Partial<FxRates>,
  /** The portfolio currency's past złoty rates, for the cost at each purchase day's rate. */
  baseRateAt?: BaseRateLookup
): PortfolioAssetGroup[] => {
  const groups = new Map<string, PortfolioAsset[]>();

  assets.forEach((asset) => {
    const key = getPortfolioAssetGroupKey(asset);
    const currentGroup = groups.get(key) ?? [];
    currentGroup.push(asset);
    groups.set(key, currentGroup);
  });

  return Array.from(groups.entries()).map(([key, lots]) => {
    const sortedLots = [...lots].sort(
      (left, right) => getAssetSortTime(right) - getAssetSortTime(left)
    );
    const representativeLot = sortedLots.find((lot) => hasAssetLivePrice(lot)) ?? sortedLots[0];
    const positionDirection = getPositionDirection(representativeLot);
    const contractMultiplier = getContractMultiplier(representativeLot);
    const hasLivePrice = sortedLots.some(hasAssetLivePrice);
    const hasCompleteQuote = sortedLots.every(hasAssetLivePrice);
    const hasBaseValuation = sortedLots.every((lot) => hasAssetBaseCurrencyValuation(lot, fxRates));
    const quantity = round(
      sortedLots.reduce((total, lot) => total + lot.quantity, 0),
      6
    );
    const weightedLatestUnitPrice = hasCompleteQuote
      ? round(
          sortedLots.reduce((total, lot) => {
            const latestUnitPrice = getAssetLatestUnitPrice(lot);
            return total + (latestUnitPrice ?? 0) * lot.quantity;
          // Quantity may legitimately be fractional (for example 0.03 LPP
          // shares or 0.002 BTC). Dividing by 1 turned the displayed unit
          // quote into the whole position's market value.
          }, 0) / (quantity > 0 ? quantity : 1),
          8
        )
      : undefined;
    const previousCloseLots = sortedLots.filter(
      (lot) => getAssetPreviousClose(lot) !== undefined
    );
    const previousClose =
      previousCloseLots.length > 0
        ? round(
            previousCloseLots.reduce((total, lot) => {
              const lotPreviousClose = getAssetPreviousClose(lot) ?? 0;
              return total + lotPreviousClose * lot.quantity;
            }, 0) /
              Math.max(
              previousCloseLots.reduce((total, lot) => total + lot.quantity, 0),
                Number.EPSILON
              ),
            8
          )
        : undefined;
    const priceChangePercent =
      weightedLatestUnitPrice !== undefined && previousClose !== undefined && previousClose > 0
        ? round(((weightedLatestUnitPrice - previousClose) / previousClose) * 100, 2)
        : undefined;
    const dailyChangeConversionRate = getCurrencyConversionRate(
      representativeLot.marketCurrency,
      baseCurrency,
      fxRates
    );
    // A currency without a known previous rate keeps today's: it adds no move of its own.
    const previousConversionRate = previousFxRates
      ? getCurrencyConversionRate(representativeLot.marketCurrency, baseCurrency, { ...fxRates, ...withPositiveRates(previousFxRates) })
      : dailyChangeConversionRate;
    const fxChangePercent = dailyChangeConversionRate > 0 && previousConversionRate > 0
      ? round((dailyChangeConversionRate / previousConversionRate - 1) * 100, 4)
      : undefined;
    const isNonCashGroup = representativeLot.instrumentType === "CFD" || positionDirection === "SHORT";
    const size = quantity * contractMultiplier;
    // A CFD or a short adds its marked result to the portfolio, so its change is the change of that result.
    const entryValueQuote = isNonCashGroup
      ? sortedLots.reduce((total, lot) => total + lot.purchasePrice * lot.quantity * contractMultiplier, 0)
      : 0;
    const direction = positionDirection === "SHORT" ? -1 : 1;
    const dailyChangeBase =
      weightedLatestUnitPrice !== undefined &&
      previousClose !== undefined &&
      dailyChangeConversionRate > 0 &&
      previousConversionRate > 0
        ? round(
            isNonCashGroup
              ? direction * ((weightedLatestUnitPrice * size - entryValueQuote) * dailyChangeConversionRate -
                (previousClose * size - entryValueQuote) * previousConversionRate)
              : weightedLatestUnitPrice * size * dailyChangeConversionRate - previousClose * size * previousConversionRate
          )
        : undefined;
    // A held position moves with its value in the portfolio currency, the currency's move included.
    // A CFD or a short holds only its result, so the currency moves just that: its percent is the
    // change of the result in the portfolio currency against the size of the contract yesterday (in
    // the price's currency, the price move). Like the price move it is told from the side of what it
    // follows, so the list turns it round for a short.
    const previousExposureBase = previousClose !== undefined ? previousClose * size * previousConversionRate : 0;
    const dailyChangePercent =
      priceChangePercent === undefined
        ? undefined
        : !(previousConversionRate > 0) || !(dailyChangeConversionRate > 0)
          ? priceChangePercent
          : isNonCashGroup
            ? dailyChangeBase !== undefined && previousExposureBase > 0
              ? round(((direction * dailyChangeBase) / previousExposureBase) * 100, 2)
              : priceChangePercent
            : round(((weightedLatestUnitPrice! * dailyChangeConversionRate) / (previousClose! * previousConversionRate) - 1) * 100, 2);
    const purchaseCurrencies = new Set(sortedLots.map(getAssetPurchasePriceCurrency));
    const averagePurchasePriceCurrency =
      purchaseCurrencies.size === 1
        ? getAssetPurchasePriceCurrency(sortedLots[0])
        : BASE_CURRENCY;
    const purchaseValue = sortedLots.reduce(
      (total, lot) => total + lot.purchasePrice * lot.quantity,
      0
    );
    const purchaseValuePln = sortedLots.reduce(
      (total, lot) => total + getAssetPurchaseValuePln(lot, fxRates),
      0
    );
    const totalInvestedPln = round(
      sortedLots.reduce((total, lot) => total + getAssetInvestedPln(lot, fxRates), 0)
    );
    const totalValuePln = round(
      sortedLots.reduce((total, lot) => total + getAssetMarketValuePln(lot, fxRates), 0)
    );
    const groupOrderCandidates = sortedLots
      .map((lot) => lot.groupOrder)
      .filter((value): value is number => Number.isFinite(value))
      .sort((left, right) => left - right);
    const lastUpdatedAt = sortedLots
      .map((lot) => lot.lastUpdatedAt)
      .filter((value): value is string => Boolean(value))
      .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0];

    const totalProfitLossPln = round(
      sortedLots.reduce((total, lot) => total + getAssetProfitLossPln(lot, fxRates), 0)
    );
    const totalValue = convertFromPln(totalValuePln, baseCurrency, fxRates);
    // In another currency than złoty the cost stays what it was on the purchase day; only the value
    // moves with today's rate, so the result and its percent differ between currencies.
    const { invested: totalInvested, profitLoss: totalProfitLoss } = getOpenTotalsAtCostBase(sortedLots, fxRates, baseCurrency, baseRateAt);
    const profitLossPercent =
      totalInvested > 0 ? round((totalProfitLoss / totalInvested) * 100, 2) : 0;
    // A CFD with a known leverage is held as deposit + result. Both are in its price currency, so in
    // the portfolio currency they move with that currency: the deposit was worth less or more on the
    // day it was opened, and yesterday's rate differs from today's.
    const lotMargins = isNonCashGroup && sortedLots.every((lot) => hasPositiveNumber(lot.leverage))
      ? sortedLots.map((lot) => (lot.purchasePrice * lot.quantity * getContractMultiplier(lot)) / lot.leverage!)
      : null;
    const marginQuote = lotMargins ? lotMargins.reduce((total, margin) => total + margin, 0) : 0;
    const heldValueBase = lotMargins && hasBaseValuation && dailyChangeConversionRate > 0
      ? round(marginQuote * dailyChangeConversionRate + totalProfitLoss, 6)
      : undefined;
    const marginOpenBase = lotMargins
      ? sortedLots.reduce((total, lot, index) => {
          const baseRate = getAssetBaseRateAtPurchase(lot, baseCurrency, fxRates, baseRateAt);
          const quoteRate = getAssetPurchaseFxRateToPln(lot, fxRates);
          return total + (baseRate > 0 && quoteRate > 0 ? lotMargins[index]! * (quoteRate / baseRate) : 0);
        }, 0)
      : 0;
    const marginReturnPercent = heldValueBase !== undefined && marginOpenBase > 0
      ? round(((heldValueBase - marginOpenBase) / marginOpenBase) * 100, 2)
      : undefined;
    // value − cost = P1·q·r1 − (P0·q·r0 + fees) = (P1 − P0)·q·r0 + P1·q·(r1 − r0) − fees, where r0 is
    // the price currency's rate in the portfolio currency on the purchase day and r1 today's.
    const canSplit = !isNonCashGroup && hasBaseValuation && dailyChangeConversionRate > 0 &&
      sortedLots.every((lot) => getAssetPurchasePriceCurrency(lot) === lot.marketCurrency && hasAssetLivePrice(lot));
    const resultSplit = canSplit
      ? sortedLots.reduce((split, lot) => {
          const baseRate = getAssetBaseRateAtPurchase(lot, baseCurrency, fxRates, baseRateAt);
          const purchaseRate = baseRate > 0 ? getAssetPurchaseFxRateToPln(lot, fxRates) / baseRate : 0;
          const units = lot.quantity * getContractMultiplier(lot);
          const price = lot.latestPrice ?? 0;
          return {
            price: split.price + (price - lot.purchasePrice) * units * purchaseRate,
            currency: split.currency + price * units * (dailyChangeConversionRate - purchaseRate),
            fees: split.fees - (baseRate > 0 ? lot.feePln / baseRate : 0),
          };
        }, { price: 0, currency: 0, fees: 0 })
      : undefined;
    const marketValueQuote =
      weightedLatestUnitPrice === undefined
        ? undefined
        : round(weightedLatestUnitPrice * quantity * contractMultiplier, 8);
    const latestPriceDate = sortedLots
      .map((lot) => lot.latestPriceDate)
      .filter((value): value is string => Boolean(value))
      .sort((left, right) => right.localeCompare(left))[0];
    const latestPriceMarketTimestamp = sortedLots
      .map((lot) => lot.latestPriceMarketTimestamp)
      .filter((value): value is string => Boolean(value))
      .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0];
    const latestPriceFetchedAt = sortedLots
      .map((lot) => lot.latestPriceFetchedAt ?? lot.lastUpdatedAt)
      .filter((value): value is string => Boolean(value))
      .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0];

    return {
      key,
      name: representativeLot.name,
      symbol: representativeLot.symbol,
      kind: representativeLot.kind,
      instrumentType: representativeLot.instrumentType,
      positionDirection,
      contractMultiplier,
      quantity,
      purchaseCurrency: representativeLot.purchaseCurrency,
      averagePurchasePrice: round(
        quantity === 0
          ? 0
          : averagePurchasePriceCurrency === BASE_CURRENCY
            ? purchaseValuePln / quantity
            : purchaseValue / quantity
      ),
      averagePurchasePriceCurrency,
      marketCurrency: representativeLot.marketCurrency,
      currentUnitPrice: weightedLatestUnitPrice,
      marketValueQuote,
      marketValueBase: totalValue,
      costBasisBase: totalInvested,
      profitLossBase: totalProfitLoss,
      profitLossPercent,
      latestUnitPrice: weightedLatestUnitPrice,
      previousClose,
      hasLivePrice,
      hasCompleteQuote,
      hasBaseValuation,
      hasDailyChange: dailyChangePercent !== undefined,
      dailyChangePercent,
      priceChangePercent,
      conversionRate: dailyChangeConversionRate > 0 ? round(dailyChangeConversionRate, 8) : undefined,
      fxChangePercent,
      dailyChangeBase,
      marginReturnPercent,
      resultSplit: resultSplit
        ? { price: round(resultSplit.price), currency: round(resultSplit.currency), fees: round(resultSplit.fees) }
        : undefined,
      totalInvestedPln,
      totalValuePln,
      totalProfitLossPln,
      baseCurrency,
      totalInvested,
      totalValue,
      totalProfitLoss,
      lastUpdatedAt: latestPriceFetchedAt ?? lastUpdatedAt,
      latestPriceDate,
      latestPriceMarketTimestamp,
      latestPriceFetchedAt,
      groupOrder: groupOrderCandidates[0] ?? Number.MAX_SAFE_INTEGER,
      lotsCount: sortedLots.length,
      lots: sortedLots,
    } satisfies PortfolioAssetGroup;
  });
};

export const getPortfolioSummary = (
  assets: PortfolioAsset[],
  sales: PortfolioSale[],
  realizedAdjustments: PortfolioRealizedAdjustment[],
  fxRates: FxRates,
  baseCurrency: CurrencyCode = BASE_CURRENCY,
  cashBalances: CashBalance[] = [],
  /** The portfolio currency's past złoty rates, for the cost at each purchase day's rate. */
  baseRateAt?: BaseRateLookup
): PortfolioSummary => {
  const openAtCost = getOpenTotalsAtCostBase(assets, fxRates, baseCurrency, baseRateAt);
  const openTotals = assets.reduce(
    (acc, asset) => {
      acc.totalValuePln += getAssetMarketValuePln(asset, fxRates);
      acc.totalInvestedPln += getAssetInvestedPln(asset, fxRates);
      acc.totalProfitLossPln += getAssetProfitLossPln(asset, fxRates);
      return acc;
    },
    {
      totalValuePln: 0,
      totalInvestedPln: 0,
      totalProfitLossPln: 0,
    }
  );
  const realizedProfitLossByCurrency = sales.reduce<Record<CurrencyCode, number>>(
    (totals, sale) => {
      const isBondSettlement =
        sale.transactionKind === "bond-redemption" || sale.transactionKind === "bond-swap";
      const currency = sale.realizedValueCurrency ?? BASE_CURRENCY;
      const value = isBondSettlement
        ? sale.grossProfitLossValue ??
          sale.grossProfitLossPln ??
          sale.realizedProfitLossValue ??
          sale.realizedProfitLossPln
        : sale.realizedProfitLossValue ?? sale.realizedProfitLossPln;

      totals[currency] = round((totals[currency] ?? 0) + value, currency === BASE_CURRENCY ? 2 : 6);
      return totals;
    },
    {}
  );
  const realizedProfitLossByCurrencyWithAdjustments = realizedAdjustments.reduce<
    Record<CurrencyCode, number>
  >((totals, adjustment) => {
    totals[adjustment.currency] = round(
      (totals[adjustment.currency] ?? 0) + adjustment.amount,
      adjustment.currency === BASE_CURRENCY ? 2 : 6
    );
    return totals;
  }, realizedProfitLossByCurrency);
  const realizedProfitLossBasePln = round(
    sales.reduce((total, sale) => {
      const isBondSettlement =
        sale.transactionKind === "bond-redemption" || sale.transactionKind === "bond-swap";
      return (
        total +
        (isBondSettlement
          ? sale.grossProfitLossPln ?? sale.realizedProfitLossPln
          : sale.realizedProfitLossPln)
      );
    }, 0) +
      realizedAdjustments.reduce((total, adjustment) => total + adjustment.amountPlnSnapshot, 0)
  );
  const realizedProfitLossPln = realizedProfitLossBasePln;
  const openProfitLossPln = round(openTotals.totalProfitLossPln);
  const combinedProfitLossPln = round(openProfitLossPln + realizedProfitLossBasePln);
  const marketValuePln = round(openTotals.totalValuePln);
  const cashValuePln = getCashValuePln(cashBalances, fxRates);
  const totalInvestedPln = round(openTotals.totalInvestedPln);
  const portfolioValuePln = round(marketValuePln + cashValuePln);

  return {
    currency: baseCurrency,
    totalValue: convertFromPln(portfolioValuePln, baseCurrency, fxRates),
    marketValue: convertFromPln(marketValuePln, baseCurrency, fxRates),
    cashValue: convertFromPln(cashValuePln, baseCurrency, fxRates),
    // The open cost and result at each purchase day's rate; the realized result is still converted
    // at today's rate.
    totalInvested: openAtCost.invested,
    totalProfitLoss: openAtCost.profitLoss,
    openProfitLoss: openAtCost.profitLoss,
    realizedProfitLoss: convertFromPln(realizedProfitLossPln, baseCurrency, fxRates),
    combinedProfitLoss: round(openAtCost.profitLoss + convertFromPln(realizedProfitLossPln, baseCurrency, fxRates)),
    totalValuePln: portfolioValuePln,
    marketValuePln,
    cashValuePln,
    totalInvestedPln,
    totalProfitLossPln: openProfitLossPln,
    openProfitLossPln,
    realizedProfitLossPln,
    realizedProfitLossByCurrency: realizedProfitLossByCurrencyWithAdjustments,
    combinedProfitLossPln,
    positionsCount: assets.length,
    assetsCount: new Set(assets.map((asset) => getPortfolioAssetGroupKey(asset))).size,
    salesCount: sales.length,
    unpricedPositionsCount: getGroupedPortfolioAssets(assets, fxRates, baseCurrency)
      .filter((group) => !group.hasBaseValuation).length,
  };
};

/**
 * Read-only aggregate for the virtual "Wszystkie portfele" workspace.
 * Each concrete portfolio has already been valued with its own currency and
 * operation context; only its normalized PLN totals are combined here.
 */
export const aggregatePortfolioSummaries = (
  summaries: PortfolioSummary[],
  fxRates: FxRates,
  displayCurrency: CurrencyCode = BASE_CURRENCY,
  /** The open positions' cost and result in the display currency at each purchase day's rate. */
  openAtCost?: { invested: number; profitLoss: number }
): PortfolioSummary => {
  const totals = summaries.reduce(
    (aggregate, summary) => {
      aggregate.totalValuePln += summary.totalValuePln;
      aggregate.marketValuePln += summary.marketValuePln;
      aggregate.cashValuePln += summary.cashValuePln;
      aggregate.totalInvestedPln += summary.totalInvestedPln;
      aggregate.totalProfitLossPln += summary.totalProfitLossPln;
      aggregate.openProfitLossPln += summary.openProfitLossPln;
      aggregate.realizedProfitLossPln += summary.realizedProfitLossPln;
      aggregate.combinedProfitLossPln += summary.combinedProfitLossPln;
      aggregate.positionsCount += summary.positionsCount;
      aggregate.assetsCount += summary.assetsCount;
      aggregate.salesCount += summary.salesCount;
      aggregate.unpricedPositionsCount += summary.unpricedPositionsCount;

      for (const [currency, amount] of Object.entries(summary.realizedProfitLossByCurrency)) {
        aggregate.realizedProfitLossByCurrency[currency] = round(
          (aggregate.realizedProfitLossByCurrency[currency] ?? 0) + amount,
          currency === BASE_CURRENCY ? 2 : 6
        );
      }

      return aggregate;
    },
    {
      totalValuePln: 0,
      marketValuePln: 0,
      cashValuePln: 0,
      totalInvestedPln: 0,
      totalProfitLossPln: 0,
      openProfitLossPln: 0,
      realizedProfitLossPln: 0,
      combinedProfitLossPln: 0,
      positionsCount: 0,
      assetsCount: 0,
      salesCount: 0,
      unpricedPositionsCount: 0,
      realizedProfitLossByCurrency: {} as Record<CurrencyCode, number>,
    }
  );

  return {
    currency: displayCurrency,
    totalValue: convertFromPln(totals.totalValuePln, displayCurrency, fxRates),
    marketValue: convertFromPln(totals.marketValuePln, displayCurrency, fxRates),
    cashValue: convertFromPln(totals.cashValuePln, displayCurrency, fxRates),
    totalInvested: openAtCost?.invested ?? convertFromPln(totals.totalInvestedPln, displayCurrency, fxRates),
    totalProfitLoss: openAtCost?.profitLoss ?? convertFromPln(totals.totalProfitLossPln, displayCurrency, fxRates),
    openProfitLoss: openAtCost?.profitLoss ?? convertFromPln(totals.openProfitLossPln, displayCurrency, fxRates),
    realizedProfitLoss: convertFromPln(totals.realizedProfitLossPln, displayCurrency, fxRates),
    combinedProfitLoss: openAtCost
      ? round(openAtCost.profitLoss + convertFromPln(totals.realizedProfitLossPln, displayCurrency, fxRates))
      : convertFromPln(totals.combinedProfitLossPln, displayCurrency, fxRates),
    ...totals,
  };
};

/** Keeps identical instrument symbols separate in the virtual aggregate view. */
export const getAllPortfolioScopedGroups = (
  portfolios: InvestmentPortfolio[],
  fxRates: FxRates,
  displayCurrency: CurrencyCode,
  previousFxRates?: Partial<FxRates>,
  baseRateAt?: BaseRateLookup
) =>
  portfolios.flatMap((portfolio) =>
    getGroupedPortfolioAssets(portfolio.assets, fxRates, displayCurrency, previousFxRates, baseRateAt).map((group) => ({
      ...group,
      key: `${portfolio.id}:${group.key}`,
      portfolioId: portfolio.id,
      portfolioName: portfolio.name,
    }))
  );

const getCashValuePln = (balances: CashBalance[], fxRates: FxRates) =>
  round(
    balances.reduce(
      (total, balance) => total + convertToPln(balance.amount, balance.currency, fxRates),
      0
    )
  );

const buildAccountValuations = (
  portfolio: InvestmentPortfolio,
  cashBalances: CashBalance[],
  fxRates: FxRates
): AccountValuation[] => {
  const accounts = portfolio.accounts ?? [];
  const defaultInvestmentAccount = accounts.find((account) => account.kind === "investment");
  const groupedBalances = new Map<string, CashBalance[]>();

  cashBalances.forEach((balance) => {
    const currentBalances = groupedBalances.get(balance.accountId) ?? [];
    currentBalances.push(balance);
    groupedBalances.set(balance.accountId, currentBalances);
  });

  return accounts.map((account) => {
    const accountBalances = groupedBalances.get(account.id) ?? [];
    const isDefaultInvestmentAccount = account.id === defaultInvestmentAccount?.id;
    const accountAssets = isDefaultInvestmentAccount ? portfolio.assets : [];
    const accountSales = isDefaultInvestmentAccount ? portfolio.sales : [];
    const accountAdjustments = isDefaultInvestmentAccount ? portfolio.realizedAdjustments : [];
    const summary = getPortfolioSummary(accountAssets, accountSales, accountAdjustments, fxRates);
    const cashValuePln = getCashValuePln(accountBalances, fxRates);

    return {
      accountId: account.id,
      accountName: account.name,
      kind: account.kind,
      currency: account.currency,
      cashBalances: accountBalances,
      marketValuePln: summary.marketValuePln,
      investedPln: summary.totalInvestedPln,
      realizedProfitLossPln: summary.realizedProfitLossPln,
      unrealizedProfitLossPln: summary.openProfitLossPln,
      totalValuePln: round(summary.totalValuePln + cashValuePln),
    } satisfies AccountValuation;
  });
};

const buildPositions = (
  portfolio: InvestmentPortfolio,
  groups: PortfolioAssetGroup[]
): PortfolioPosition[] => {
  const realizedByKey = portfolio.sales.reduce<Record<string, number>>((totals, sale) => {
    totals[sale.assetKey] = round((totals[sale.assetKey] ?? 0) + sale.realizedProfitLossPln);
    return totals;
  }, {});

  return groups.map((group) => {
    const instrument = portfolio.instruments?.find(
      (item) => item.id === `${portfolio.id}:instrument:${group.key}`
    );
    const realizedProfitLossPln = realizedByKey[group.key] ?? 0;
    const returnPercent =
      group.totalInvestedPln > 0
        ? round((group.totalProfitLossPln / group.totalInvestedPln) * 100, 2)
        : 0;

    return {
      instrumentId: instrument?.id ?? `${portfolio.id}:instrument:${group.key}`,
      key: group.key,
      symbol: group.symbol,
      name: group.name,
      type: instrument?.type ?? "OTHER",
      quantity: group.quantity,
      averagePrice: group.averagePurchasePrice,
      averagePriceCurrency: group.averagePurchasePriceCurrency,
      costBasisPln: group.totalInvestedPln,
      marketValuePln: group.totalValuePln,
      realizedProfitLossPln,
      unrealizedProfitLossPln: group.totalProfitLossPln,
      returnPercent,
    } satisfies PortfolioPosition;
  });
};

const getPortfolioEngineCacheKey = (
  portfolio: InvestmentPortfolio,
  fxRates: FxRates
) =>
  [
    portfolio.id,
    portfolio.updatedAt,
    portfolio.assets.length,
    portfolio.sales.length,
    portfolio.realizedAdjustments.length,
    portfolio.operations?.length ?? 0,
    getCashMode(portfolio),
    Object.entries(fxRates)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([currency, rate]) => `${currency}:${rate}`)
      .join(","),
  ].join("|");

export const calculatePortfolioSnapshot = ({
  portfolio,
  fxRates,
  cache,
}: {
  portfolio: InvestmentPortfolio;
  fxRates: FxRates;
  cache?: PortfolioEngineCache;
}): PortfolioEngineSnapshot => {
  const corePortfolio = ensurePortfolioCoreModel(portfolio);
  const cacheKey = getPortfolioEngineCacheKey(corePortfolio, fxRates);
  const cachedSnapshot = cache?.get(cacheKey);

  if (cachedSnapshot) {
    return cachedSnapshot;
  }

  const baseCurrency = corePortfolio.baseCurrency ?? BASE_CURRENCY;
  const groups = getGroupedPortfolioAssets(corePortfolio.assets, fxRates, baseCurrency);
  const cashBalances = calculateCashBalances(
    getLedgerOperations(corePortfolio),
    corePortfolio.accounts ?? []
  );
  const summary = getPortfolioSummary(
    corePortfolio.assets,
    corePortfolio.sales,
    corePortfolio.realizedAdjustments,
    fxRates,
    baseCurrency,
    cashBalances
  );
  const snapshot = {
    portfolioId: corePortfolio.id,
    generatedAt: new Date().toISOString(),
    summary,
    accounts: buildAccountValuations(corePortfolio, cashBalances, fxRates),
    positions: buildPositions(corePortfolio, groups),
    cashBalances,
    operationsCount: corePortfolio.operations?.length ?? 0,
    cacheKey,
  } satisfies PortfolioEngineSnapshot;

  cache?.set(cacheKey, snapshot);
  return snapshot;
};

export const getBaseCurrency = () => BASE_CURRENCY;
