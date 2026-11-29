import {
  getAssetInvestedPln,
  getAssetPurchaseValuePln,
  type PortfolioAssetGroup,
  convertToPln,
} from "@/lib/pricing";
import {
  createFallbackTreasuryBondSeries,
  getTreasuryBondCouponPaymentDates,
  normalizeTreasuryBondCode,
} from "@/lib/treasury-bonds";
import { ensurePortfolioCoreModel } from "@/lib/operation-engine";
import {
  getDomesticInvestmentIncomeTaxTreatment,
  normalizePortfolioAccountConfiguration,
  normalizePortfolioAccountType,
} from "@/lib/portfolio-account-rules";
import { resolveTickerIdentity } from "@/lib/ticker-aliases";
import {
  getDefaultProviderForKind,
  getPortfolioAssetGroupKey,
} from "@/lib/ticker";
import { getTodayDateInputValue, round, toCurrencyCode, toDateInputValue } from "@/lib/utils";
import { normalizeProviderInstrumentType } from "@/lib/instrument-classification";
import type {
  AssetKind,
  BenchmarkInvestment,
  BondTransactionKind,
  FxRates,
  InstrumentType,
  InstrumentIdentity,
  IssuerCountrySource,
  InvestmentPortfolio,
  PortfolioBook,
  PortfolioAccountType,
  PortfolioAsset,
  PortfolioRealizedAdjustment,
  PortfolioSale,
  PortfolioSaleAllocation,
  PositionDirection,
  PortfolioState,
  QuoteProvider,
  RealizedAdjustmentDraft,
  SellAssetDraft,
  TreasuryBondRateEntry,
  TreasuryBondSeries,
} from "@/types/portfolio";

const SUPPORTED_ASSET_KINDS = new Set<AssetKind>(["stock", "etf", "crypto", "bond"]);
const SUPPORTED_QUOTE_PROVIDERS = new Set<QuoteProvider>([
  "binance",
  "catalog",
  "coingecko",
  "eodhd",
  "finnhub",
  "obligacjeskarbowe",
  "stooq",
  "yahoo",
]);

const hasFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isMarketPriceDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

const isMarketTimestamp = (value: unknown): value is string =>
  typeof value === "string" && Boolean(value) && Number.isFinite(Date.parse(value));

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const cleanIdentityText = (value: unknown, maxLength = 160) =>
  typeof value === "string" ? value.trim().slice(0, maxLength) : "";

const normalizeIsin = (value: unknown) => {
  const normalized = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(normalized) ? normalized : undefined;
};

const normalizeIssuerCountrySource = (value: unknown): IssuerCountrySource | undefined =>
  value === "catalog" ||
  value === "issuer-profile" ||
  value === "broker-confirmed" ||
  value === "gleif-isin"
    ? value
    : undefined;

const normalizeEtfInstrumentIdentity = (
  value: unknown,
  fallback: { symbol: string; name: string; marketCurrency: string }
): InstrumentIdentity | undefined => {
  const source = asRecord(value);

  if (!source) {
    return undefined;
  }

  const ticker = normalizePortfolioSymbol(
    cleanIdentityText(source.ticker) || fallback.symbol,
    "etf"
  );
  const name = cleanIdentityText(source.name, 240) || fallback.name;

  if (!ticker || !name) {
    return undefined;
  }

  const normalizedCode = (raw: unknown) => {
    const value = cleanIdentityText(raw);
    return value ? normalizePortfolioSymbol(value, "etf") : undefined;
  };

  return {
    figi: normalizedCode(source.figi),
    compositeFigi: normalizedCode(source.compositeFigi),
    shareClassFigi: normalizedCode(source.shareClassFigi),
    ticker,
    name,
    instrumentType: "ETF",
    exchange: cleanIdentityText(source.exchange) || undefined,
    exchangeCode: normalizedCode(source.exchangeCode),
    mic: normalizedCode(source.mic),
    currency: toCurrencyCode(cleanIdentityText(source.currency) || undefined, fallback.marketCurrency),
    securityType: cleanIdentityText(source.securityType) || undefined,
    securityType2: cleanIdentityText(source.securityType2) || undefined,
    providerPriceSymbol: cleanIdentityText(source.providerPriceSymbol) || undefined,
  };
};

const convertFromPln = (
  amountPln: number,
  currency: string,
  fxRates: FxRates
) => {
  const normalizedCurrency = toCurrencyCode(currency, "PLN");

  if (normalizedCurrency === "PLN") {
    return round(amountPln, 6);
  }

  const rate = fxRates[normalizedCurrency];

  if (!hasFiniteNumber(rate) || rate <= 0) {
    return null;
  }

  return round(amountPln / rate, 6);
};

const getSafeQuoteProvider = (value: unknown, kind: AssetKind): QuoteProvider =>
  typeof value === "string" && SUPPORTED_QUOTE_PROVIDERS.has(value as QuoteProvider)
    ? (value as QuoteProvider)
    : getDefaultProviderForKind(kind);

const isSupportedAssetKind = (value: unknown): value is AssetKind =>
  typeof value === "string" && SUPPORTED_ASSET_KINDS.has(value as AssetKind);

const normalizeImportedInstrumentType = (value: unknown): InstrumentType | undefined => {
  return normalizeProviderInstrumentType(value);
};

const normalizePositionDirection = (value: unknown): PositionDirection =>
  value === "SHORT" ? "SHORT" : "LONG";

const normalizeContractMultiplier = (value: unknown) =>
  hasFiniteNumber(value) && value > 0 ? round(value, 8) : undefined;

const isBondTransactionKind = (value: unknown): value is BondTransactionKind =>
  value === "sale" || value === "bond-redemption" || value === "bond-swap";

const normalizePortfolioSymbol = (value: string, kind?: AssetKind) => {
  const normalized = resolveTickerIdentity({
    symbol: value,
    kind,
  }).symbol;

  if (kind === "etf" && normalized.endsWith(".WAR")) {
    return `${normalized.slice(0, -4)}.PL`;
  }

  return normalized;
};

const normalizePortfolioProviderId = (value: unknown, kind?: AssetKind) => {
  if (typeof value !== "string" || !value) {
    return undefined;
  }

  if (kind === "crypto") {
    return value.trim().toLowerCase();
  }

  return normalizePortfolioSymbol(value, kind);
};

const getFallbackProviderId = (
  kind: AssetKind,
  provider: QuoteProvider,
  symbol: string
) => {
  if (kind === "etf" && provider === "eodhd") {
    return symbol;
  }

  if (kind === "stock" && provider === "yahoo") {
    return symbol;
  }

  return undefined;
};

const normalizeTreasuryBondRateEntry = (
  entry: Partial<TreasuryBondRateEntry>
): TreasuryBondRateEntry | null => {
  if (
    !hasFiniteNumber(entry.yearIndex) ||
    entry.yearIndex < 1 ||
    !hasFiniteNumber(entry.annualRate)
  ) {
    return null;
  }

  return {
    yearIndex: entry.yearIndex,
    annualRate: round(entry.annualRate, 6),
    referenceMonth:
      typeof entry.referenceMonth === "string" && entry.referenceMonth
        ? entry.referenceMonth
        : undefined,
    inflationRate: hasFiniteNumber(entry.inflationRate)
      ? round(entry.inflationRate, 6)
      : undefined,
    source:
      entry.source === "official" || entry.source === "inflation" || entry.source === "official-table"
        ? entry.source
        : "fallback",
  };
};

const normalizeTreasuryBondSeries = (
  series: Partial<TreasuryBondSeries> | undefined
): TreasuryBondSeries | undefined => {
  if (!series || typeof series.code !== "string" || !series.code) {
    return undefined;
  }

  let fallback: TreasuryBondSeries;

  try {
    fallback = createFallbackTreasuryBondSeries(series.code);
  } catch {
    return undefined;
  }

  return {
    ...fallback,
    code: normalizeTreasuryBondCode(series.code),
    nominalValue:
      hasFiniteNumber(series.nominalValue) && series.nominalValue > 0
        ? round(series.nominalValue, 6)
        : fallback.nominalValue,
    salePrice:
      hasFiniteNumber(series.salePrice) && series.salePrice > 0
        ? round(series.salePrice, 6)
        : fallback.salePrice,
    swapPrice:
      hasFiniteNumber(series.swapPrice) && series.swapPrice > 0
        ? round(series.swapPrice, 6)
        : fallback.swapPrice,
    firstYearRate:
      hasFiniteNumber(series.firstYearRate) && series.firstYearRate >= 0
        ? round(series.firstYearRate, 6)
        : fallback.firstYearRate,
    marginRate:
      hasFiniteNumber(series.marginRate) && series.marginRate >= 0
        ? round(series.marginRate, 6)
        : fallback.marginRate,
    earlyRedemptionFee:
      hasFiniteNumber(series.earlyRedemptionFee) && series.earlyRedemptionFee >= 0
        ? round(series.earlyRedemptionFee, 6)
        : fallback.earlyRedemptionFee,
    interestPaymentDescription:
      typeof series.interestPaymentDescription === "string" &&
      series.interestPaymentDescription.trim()
        ? series.interestPaymentDescription.trim()
        : fallback.interestPaymentDescription,
    isFamilyOnly:
      typeof series.isFamilyOnly === "boolean" ? series.isFamilyOnly : fallback.isFamilyOnly,
    sourceLinks:
      series.sourceLinks && typeof series.sourceLinks === "object"
        ? {
            offerPageUrl:
              typeof series.sourceLinks.offerPageUrl === "string"
                ? series.sourceLinks.offerPageUrl
                : fallback.sourceLinks?.offerPageUrl,
            interestTableUrl:
              typeof series.sourceLinks.interestTableUrl === "string"
                ? series.sourceLinks.interestTableUrl
                : fallback.sourceLinks?.interestTableUrl,
            letterUrl:
              typeof series.sourceLinks.letterUrl === "string"
                ? series.sourceLinks.letterUrl
                : fallback.sourceLinks?.letterUrl,
          }
        : fallback.sourceLinks,
    rateSchedule: Array.isArray(series.rateSchedule)
      ? series.rateSchedule
          .map((entry) => normalizeTreasuryBondRateEntry(entry))
          .filter((entry): entry is TreasuryBondRateEntry => Boolean(entry))
      : fallback.rateSchedule,
    ratesIncomplete: series.ratesIncomplete === true ? true : undefined,
    resolvedAt:
      typeof series.resolvedAt === "string" && series.resolvedAt
        ? series.resolvedAt
        : fallback.resolvedAt,
  };
};

const getAssetSortTime = (asset: Pick<PortfolioAsset, "purchaseDate" | "createdAt">) =>
  new Date(asset.purchaseDate || asset.createdAt).getTime();
const getPortfolioSaleSortTime = (sale: Pick<PortfolioSale, "saleDate" | "createdAt">) =>
  new Date(sale.saleDate || sale.createdAt).getTime();

const createSaleId = () =>
  `sale-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createRealizedAdjustmentId = () =>
  `realized-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createPortfolioId = () =>
  `portfolio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const getManualOrderKeys = (assets: PortfolioAsset[]) => {
  const groupedAssets = new Map<
    string,
    {
      order: number;
      index: number;
    }
  >();

  assets.forEach((asset) => {
    const key = getPortfolioAssetGroupKey(asset);
    const assetOrder =
      typeof asset.groupOrder === "number" && Number.isFinite(asset.groupOrder)
        ? asset.groupOrder
        : Number.MAX_SAFE_INTEGER;
    const existingGroup = groupedAssets.get(key);

    if (!existingGroup) {
      groupedAssets.set(key, {
        order: assetOrder,
        index: groupedAssets.size,
      });
      return;
    }

    existingGroup.order = Math.min(existingGroup.order, assetOrder);
  });

  return Array.from(groupedAssets.entries())
    .sort(
      (left, right) =>
        left[1].order - right[1].order || left[1].index - right[1].index
    )
    .map(([key]) => key);
};

export const normalizeStoredPortfolioAssets = (assets: PortfolioAsset[]) => {
  const normalizedAssets = assets
    .filter(
      (asset) =>
        isSupportedAssetKind(asset.kind) &&
        hasFiniteNumber(asset.quantity) &&
        asset.quantity > 0
    )
    .map((asset) => {
      const symbol = normalizePortfolioSymbol(asset.symbol, asset.kind);
      const provider = getSafeQuoteProvider(asset.provider, asset.kind);
      const marketCurrency = toCurrencyCode(
        asset.marketCurrency,
        asset.kind === "stock" || asset.kind === "bond" ? "PLN" : "USD"
      );
      const issuerCountry =
        typeof asset.issuerCountry === "string" && asset.issuerCountry.trim()
          ? asset.issuerCountry.trim().slice(0, 80)
          : undefined;
      const instrumentIdentity =
        asset.instrumentIdentity?.instrumentType === "ETF"
          ? normalizeEtfInstrumentIdentity(asset.instrumentIdentity, {
              symbol,
              name: asset.name || symbol,
              marketCurrency,
            })
          : undefined;

      return {
        ...asset,
        symbol,
        instrumentType: normalizeImportedInstrumentType(asset.instrumentType),
        positionDirection: normalizePositionDirection(asset.positionDirection),
        contractMultiplier: normalizeContractMultiplier(asset.contractMultiplier),
        marketCurrency,
        provider,
        providerId:
          normalizePortfolioProviderId(asset.providerId, asset.kind) ??
          (instrumentIdentity ? undefined : getFallbackProviderId(asset.kind, provider, symbol)),
        isin: normalizeIsin(asset.isin),
        instrumentIdentity,
        issuerCountry,
        issuerCountrySource: normalizeIssuerCountrySource(asset.issuerCountrySource),
        quantity: round(asset.quantity, 6),
        feePln: hasFiniteNumber(asset.feePln) ? round(asset.feePln, 6) : 0,
        purchaseDate: toDateInputValue(asset.purchaseDate, getTodayDateInputValue()),
        createdAt:
          typeof asset.createdAt === "string" && asset.createdAt
            ? asset.createdAt
            : new Date().toISOString(),
        groupOrder:
          typeof asset.groupOrder === "number" && Number.isFinite(asset.groupOrder)
            ? asset.groupOrder
            : undefined,
      };
    });
  const orderedKeys = getManualOrderKeys(normalizedAssets);
  const groupOrderByKey = new Map(
    orderedKeys.map((groupKey, index) => [groupKey, index] as const)
  );

  return normalizedAssets.map((asset) => ({
    ...asset,
    groupOrder: groupOrderByKey.get(getPortfolioAssetGroupKey(asset)) ?? 0,
  }));
};

const normalizePortfolioSaleAllocation = (
  allocation: Partial<PortfolioSaleAllocation>,
  fallbackKind?: AssetKind
): PortfolioSaleAllocation | null => {
  if (
    typeof allocation.lotId !== "string" ||
    !allocation.lotId ||
    !hasFiniteNumber(allocation.quantity) ||
    allocation.quantity <= 0
  ) {
    return null;
  }

  const kind = isSupportedAssetKind(allocation.kind) ? allocation.kind : fallbackKind;

  return {
    lotId: allocation.lotId,
    quantity: round(allocation.quantity, 6),
    purchaseDate: toDateInputValue(allocation.purchaseDate, getTodayDateInputValue()),
    purchasePrice: hasFiniteNumber(allocation.purchasePrice)
      ? round(allocation.purchasePrice, 6)
      : 0,
    purchaseCurrency: toCurrencyCode(allocation.purchaseCurrency, "PLN"),
    purchasePriceCurrency:
      typeof allocation.purchasePriceCurrency === "string" && allocation.purchasePriceCurrency
        ? toCurrencyCode(allocation.purchasePriceCurrency)
        : undefined,
    purchaseFxRateToPln:
      hasFiniteNumber(allocation.purchaseFxRateToPln) && allocation.purchaseFxRateToPln > 0
        ? round(allocation.purchaseFxRateToPln, 8)
        : undefined,
    allocatedBuyFeePln: hasFiniteNumber(allocation.allocatedBuyFeePln)
      ? round(allocation.allocatedBuyFeePln, 6)
      : 0,
    investedPln: hasFiniteNumber(allocation.investedPln)
      ? round(allocation.investedPln)
      : 0,
    name: typeof allocation.name === "string" && allocation.name ? allocation.name : undefined,
    symbol:
      typeof allocation.symbol === "string" && allocation.symbol
        ? normalizePortfolioSymbol(allocation.symbol, kind)
        : undefined,
    kind,
    instrumentType: normalizeImportedInstrumentType(allocation.instrumentType),
    positionDirection: normalizePositionDirection(allocation.positionDirection),
    contractMultiplier: normalizeContractMultiplier(allocation.contractMultiplier),
    marketCurrency:
      typeof allocation.marketCurrency === "string" && allocation.marketCurrency
        ? toCurrencyCode(allocation.marketCurrency)
        : undefined,
    provider:
      kind && allocation.provider
        ? getSafeQuoteProvider(allocation.provider, kind)
        : undefined,
    providerId:
      typeof allocation.providerId === "string" && allocation.providerId
        ? normalizePortfolioProviderId(allocation.providerId, kind)
        : undefined,
    isin: normalizeIsin(allocation.isin),
    priceScale:
      hasFiniteNumber(allocation.priceScale) && allocation.priceScale > 0
        ? allocation.priceScale
        : undefined,
    instrumentIdentity:
      allocation.instrumentIdentity?.instrumentType === "ETF"
        ? normalizeEtfInstrumentIdentity(allocation.instrumentIdentity, {
            symbol: typeof allocation.symbol === "string" ? allocation.symbol : "",
            name: typeof allocation.name === "string" ? allocation.name : "",
            marketCurrency:
              typeof allocation.marketCurrency === "string" ? allocation.marketCurrency : "USD",
          })
        : undefined,
    latestPrice:
      hasFiniteNumber(allocation.latestPrice) && allocation.latestPrice > 0
        ? round(allocation.latestPrice, 8)
        : undefined,
    latestPriceDate: isMarketPriceDate(allocation.latestPriceDate)
      ? allocation.latestPriceDate
      : undefined,
    latestPriceMarketTimestamp: isMarketTimestamp(allocation.latestPriceMarketTimestamp)
      ? allocation.latestPriceMarketTimestamp
      : undefined,
    latestPriceFetchedAt: isMarketTimestamp(allocation.latestPriceFetchedAt)
      ? allocation.latestPriceFetchedAt
      : isMarketTimestamp(allocation.lastUpdatedAt)
        ? allocation.lastUpdatedAt
        : undefined,
    previousClose:
      hasFiniteNumber(allocation.previousClose) && allocation.previousClose > 0
        ? round(allocation.previousClose, 8)
        : undefined,
    lastUpdatedAt:
      typeof allocation.lastUpdatedAt === "string" && allocation.lastUpdatedAt
        ? allocation.lastUpdatedAt
        : undefined,
    groupOrder:
      hasFiniteNumber(allocation.groupOrder) ? allocation.groupOrder : undefined,
    bondMeta: normalizeTreasuryBondSeries(allocation.bondMeta),
    createdAt:
      typeof allocation.createdAt === "string" && allocation.createdAt
        ? allocation.createdAt
        : undefined,
  };
};

const normalizePortfolioSale = (
  sale: Partial<PortfolioSale>
): PortfolioSale | null => {
  if (
    typeof sale.id !== "string" ||
    !sale.id ||
    typeof sale.symbol !== "string" ||
    !sale.symbol ||
    !isSupportedAssetKind(sale.kind) ||
    !hasFiniteNumber(sale.quantity) ||
    sale.quantity <= 0 ||
    !hasFiniteNumber(sale.salePrice) ||
    sale.salePrice <= 0
  ) {
    return null;
  }

  const kind = sale.kind;
  const symbol = normalizePortfolioSymbol(sale.symbol, kind);
  const provider = getSafeQuoteProvider(sale.provider, kind);
  const marketCurrency = toCurrencyCode(
    sale.marketCurrency,
    kind === "stock" || kind === "bond" ? "PLN" : "USD"
  );
  const name = typeof sale.name === "string" && sale.name ? sale.name : symbol;
  const instrumentIdentity =
    sale.instrumentIdentity?.instrumentType === "ETF"
      ? normalizeEtfInstrumentIdentity(sale.instrumentIdentity, {
          symbol,
          name,
          marketCurrency,
        })
      : undefined;
  const instrumentType = normalizeImportedInstrumentType(sale.instrumentType);
  const positionDirection = normalizePositionDirection(sale.positionDirection);
  const contractMultiplier = normalizeContractMultiplier(sale.contractMultiplier);
  const assetKey = getPortfolioAssetGroupKey({
    kind,
    symbol,
    instrumentIdentity,
    instrumentType,
    positionDirection,
  });

  return {
    id: sale.id,
    assetKey,
    name,
    symbol,
    kind,
    instrumentType,
    positionDirection,
    contractMultiplier,
    transactionKind: isBondTransactionKind(sale.transactionKind)
      ? sale.transactionKind
      : "sale",
    quantity: round(sale.quantity, 6),
    salePrice: round(sale.salePrice, 6),
    saleDate: toDateInputValue(sale.saleDate, getTodayDateInputValue()),
    settlementDate:
      typeof sale.settlementDate === "string" && sale.settlementDate
        ? toDateInputValue(sale.settlementDate, sale.saleDate ?? getTodayDateInputValue())
        : undefined,
    feePln: hasFiniteNumber(sale.feePln) ? round(sale.feePln, 6) : 0,
    marketCurrency,
    provider,
    providerId:
      normalizePortfolioProviderId(sale.providerId, kind) ??
      getFallbackProviderId(kind, provider, symbol),
    isin: normalizeIsin(sale.isin),
    priceScale:
      hasFiniteNumber(sale.priceScale) && sale.priceScale > 0
        ? sale.priceScale
        : undefined,
    instrumentIdentity,
    bondMeta: normalizeTreasuryBondSeries(sale.bondMeta),
    realizedInvestedPln: hasFiniteNumber(sale.realizedInvestedPln)
      ? round(sale.realizedInvestedPln)
      : 0,
    realizedProceedsPln: hasFiniteNumber(sale.realizedProceedsPln)
      ? round(sale.realizedProceedsPln)
      : 0,
    realizedProfitLossPln: hasFiniteNumber(sale.realizedProfitLossPln)
      ? round(sale.realizedProfitLossPln)
      : 0,
    realizedInvestedValue: hasFiniteNumber(sale.realizedInvestedValue)
      ? round(sale.realizedInvestedValue, 6)
      : undefined,
    realizedProceedsValue: hasFiniteNumber(sale.realizedProceedsValue)
      ? round(sale.realizedProceedsValue, 6)
      : undefined,
    realizedProfitLossValue: hasFiniteNumber(sale.realizedProfitLossValue)
      ? round(sale.realizedProfitLossValue, 6)
      : undefined,
    realizedValueCurrency:
      typeof sale.realizedValueCurrency === "string" && sale.realizedValueCurrency
        ? toCurrencyCode(sale.realizedValueCurrency)
        : undefined,
    grossProceedsPln: hasFiniteNumber(sale.grossProceedsPln)
      ? round(sale.grossProceedsPln)
      : undefined,
    grossProfitLossPln: hasFiniteNumber(sale.grossProfitLossPln)
      ? round(sale.grossProfitLossPln)
      : undefined,
    grossProceedsValue: hasFiniteNumber(sale.grossProceedsValue)
      ? round(sale.grossProceedsValue, 6)
      : undefined,
    grossProfitLossValue: hasFiniteNumber(sale.grossProfitLossValue)
      ? round(sale.grossProfitLossValue, 6)
      : undefined,
    taxTotalPln: hasFiniteNumber(sale.taxTotalPln) ? round(sale.taxTotalPln) : undefined,
    redemptionFeeTotalPln: hasFiniteNumber(sale.redemptionFeeTotalPln)
      ? round(sale.redemptionFeeTotalPln)
      : undefined,
    swapTargetCode:
      typeof sale.swapTargetCode === "string" && sale.swapTargetCode
        ? normalizeTreasuryBondCode(sale.swapTargetCode)
        : undefined,
    swapTargetQuantity: hasFiniteNumber(sale.swapTargetQuantity)
      ? round(sale.swapTargetQuantity, 6)
      : undefined,
    swapPricePerUnit: hasFiniteNumber(sale.swapPricePerUnit)
      ? round(sale.swapPricePerUnit, 6)
      : undefined,
    swapResidualCashPln: hasFiniteNumber(sale.swapResidualCashPln)
      ? round(sale.swapResidualCashPln)
      : undefined,
    swapTargetAssetId:
      typeof sale.swapTargetAssetId === "string" && sale.swapTargetAssetId
        ? sale.swapTargetAssetId
        : undefined,
    allocations: Array.isArray(sale.allocations)
      ? sale.allocations
          .map((allocation) => normalizePortfolioSaleAllocation(allocation, kind))
          .filter((allocation): allocation is PortfolioSaleAllocation => Boolean(allocation))
      : [],
    createdAt:
      typeof sale.createdAt === "string" && sale.createdAt
        ? sale.createdAt
        : new Date().toISOString(),
  };
};

const normalizePortfolioAsset = (
  asset: Partial<PortfolioAsset>
): PortfolioAsset | null => {
  if (
    typeof asset.id !== "string" ||
    !asset.id ||
    typeof asset.symbol !== "string" ||
    !asset.symbol ||
    !isSupportedAssetKind(asset.kind) ||
    !hasFiniteNumber(asset.quantity) ||
    asset.quantity <= 0 ||
    !hasFiniteNumber(asset.purchasePrice) ||
    asset.purchasePrice <= 0
  ) {
    return null;
  }

  const kind = asset.kind;
  const symbol = normalizePortfolioSymbol(asset.symbol, kind);
  const provider = getSafeQuoteProvider(asset.provider, kind);
  const marketCurrency = toCurrencyCode(
    asset.marketCurrency,
    kind === "stock" || kind === "bond" ? "PLN" : "USD"
  );
  const name = typeof asset.name === "string" && asset.name ? asset.name : symbol;
  const issuerCountry =
    typeof asset.issuerCountry === "string" && asset.issuerCountry.trim()
      ? asset.issuerCountry.trim().slice(0, 80)
      : undefined;
  const instrumentIdentity =
    asset.instrumentIdentity?.instrumentType === "ETF"
      ? normalizeEtfInstrumentIdentity(asset.instrumentIdentity, {
          symbol,
          name,
          marketCurrency,
        })
      : undefined;

  return {
    id: asset.id,
    name,
    symbol,
    kind,
    instrumentType: normalizeImportedInstrumentType(asset.instrumentType),
    positionDirection: normalizePositionDirection(asset.positionDirection),
    contractMultiplier: normalizeContractMultiplier(asset.contractMultiplier),
    leverage: hasFiniteNumber(asset.leverage) && asset.leverage > 0 ? round(asset.leverage, 2) : undefined,
    purchaseDate: toDateInputValue(asset.purchaseDate, getTodayDateInputValue()),
    quantity: round(asset.quantity, 6),
    purchasePrice: round(asset.purchasePrice, 6),
    purchaseCurrency: toCurrencyCode(
      asset.purchaseCurrency,
      kind === "stock" || kind === "bond" ? "PLN" : "USD"
    ),
    purchasePriceCurrency:
      typeof asset.purchasePriceCurrency === "string" && asset.purchasePriceCurrency
        ? toCurrencyCode(asset.purchasePriceCurrency)
        : undefined,
    purchaseFxRateToPln:
      hasFiniteNumber(asset.purchaseFxRateToPln) && asset.purchaseFxRateToPln > 0
        ? round(asset.purchaseFxRateToPln, 8)
        : undefined,
    purchaseSettlementFxRateToPln:
      hasFiniteNumber(asset.purchaseSettlementFxRateToPln) &&
      asset.purchaseSettlementFxRateToPln > 0
        ? round(asset.purchaseSettlementFxRateToPln, 8)
        : undefined,
    feePln: hasFiniteNumber(asset.feePln) ? round(asset.feePln, 6) : 0,
    marketCurrency,
    provider,
    providerId:
      normalizePortfolioProviderId(asset.providerId, kind) ??
      (instrumentIdentity ? undefined : getFallbackProviderId(kind, provider, symbol)),
    isin: normalizeIsin(asset.isin),
    priceScale:
      hasFiniteNumber(asset.priceScale) && asset.priceScale > 0
        ? asset.priceScale
        : undefined,
    issuerCountry,
    issuerCountrySource: normalizeIssuerCountrySource(asset.issuerCountrySource),
    instrumentIdentity,
    latestPrice:
      hasFiniteNumber(asset.latestPrice) && asset.latestPrice > 0
        ? round(asset.latestPrice, 8)
        : undefined,
    latestPriceDate: isMarketPriceDate(asset.latestPriceDate)
      ? asset.latestPriceDate
      : undefined,
    latestPriceMarketTimestamp: isMarketTimestamp(asset.latestPriceMarketTimestamp)
      ? asset.latestPriceMarketTimestamp
      : undefined,
    latestPriceFetchedAt: isMarketTimestamp(asset.latestPriceFetchedAt)
      ? asset.latestPriceFetchedAt
      : isMarketTimestamp(asset.lastUpdatedAt)
        ? asset.lastUpdatedAt
        : undefined,
    previousClose:
      hasFiniteNumber(asset.previousClose) && asset.previousClose > 0
        ? round(asset.previousClose, 8)
        : undefined,
    // Keep the legacy field in sync while older persisted portfolios are still
    // being read. New callers should use latestPriceFetchedAt explicitly.
    lastUpdatedAt: isMarketTimestamp(asset.latestPriceFetchedAt)
      ? asset.latestPriceFetchedAt
      : isMarketTimestamp(asset.lastUpdatedAt)
        ? asset.lastUpdatedAt
        : undefined,
    groupOrder:
      hasFiniteNumber(asset.groupOrder) ? asset.groupOrder : undefined,
    bondMeta: normalizeTreasuryBondSeries(asset.bondMeta),
    createdAt:
      typeof asset.createdAt === "string" && asset.createdAt
        ? asset.createdAt
        : new Date().toISOString(),
  };
};

const normalizePortfolioRealizedAdjustment = (
  adjustment: Partial<PortfolioRealizedAdjustment>
): PortfolioRealizedAdjustment | null => {
  if (
    typeof adjustment.id !== "string" ||
    !adjustment.id ||
    !hasFiniteNumber(adjustment.amount) ||
    adjustment.amount === 0 ||
    !hasFiniteNumber(adjustment.amountPlnSnapshot) ||
    adjustment.amountPlnSnapshot === 0
  ) {
    return null;
  }

  return {
    id: adjustment.id,
    amount: round(adjustment.amount, 6),
    currency: toCurrencyCode(adjustment.currency, "PLN"),
    amountPlnSnapshot: round(adjustment.amountPlnSnapshot),
    date: toDateInputValue(adjustment.date, getTodayDateInputValue()),
    source:
      adjustment.source === "bond-coupon"
        ? "bond-coupon"
        : adjustment.source === "broker-import"
          ? "broker-import"
          : "manual",
    importKey:
      typeof adjustment.importKey === "string" && adjustment.importKey.trim()
        ? adjustment.importKey.trim()
        : undefined,
    bondCode:
      typeof adjustment.bondCode === "string" && adjustment.bondCode
        ? normalizeTreasuryBondCode(adjustment.bondCode)
        : undefined,
    note:
      typeof adjustment.note === "string" && adjustment.note.trim()
        ? adjustment.note.trim()
        : undefined,
    createdAt:
      typeof adjustment.createdAt === "string" && adjustment.createdAt
        ? adjustment.createdAt
        : new Date().toISOString(),
  };
};

const isPortfolioBookLike = (value: unknown): value is { portfolios?: unknown[] } => {
  if (value === null || typeof value !== "object") {
    return false;
  }

  return (
    "portfolios" in value &&
    Array.isArray((value as { portfolios?: unknown[] }).portfolios)
  );
};

export const normalizePortfolioState = (value: unknown): PortfolioState => {
  if (isPortfolioBookLike(value)) {
    const book = normalizePortfolioBook(value);

    return normalizePortfolioState({
      assets: book.portfolios.flatMap((portfolio) => portfolio.assets),
      sales: book.portfolios.flatMap((portfolio) => portfolio.sales),
      realizedAdjustments: book.portfolios.flatMap(
        (portfolio) => portfolio.realizedAdjustments
      ),
    });
  }

  const rawState: {
    assets?: unknown[];
    sales?: unknown[];
    realizedAdjustments?: unknown[];
  } =
    Array.isArray(value) || !value || typeof value !== "object"
      ? { assets: Array.isArray(value) ? value : [], sales: [], realizedAdjustments: [] }
      : (value as {
          assets?: unknown[];
          sales?: unknown[];
          realizedAdjustments?: unknown[];
        });

  const assets = Array.isArray(rawState.assets)
    ? rawState.assets
        .map((asset) => normalizePortfolioAsset(asset as Partial<PortfolioAsset>))
        .filter((asset): asset is PortfolioAsset => Boolean(asset))
    : [];
  const sales = Array.isArray(rawState.sales)
    ? rawState.sales
        .map((sale) => normalizePortfolioSale(sale as Partial<PortfolioSale>))
        .filter((sale): sale is PortfolioSale => Boolean(sale))
    : [];
  const realizedAdjustments = Array.isArray(rawState.realizedAdjustments)
    ? rawState.realizedAdjustments
        .map((adjustment) =>
          normalizePortfolioRealizedAdjustment(
            adjustment as Partial<PortfolioRealizedAdjustment>
          )
        )
        .filter(
          (adjustment): adjustment is PortfolioRealizedAdjustment => Boolean(adjustment)
        )
    : [];

  return {
    assets: normalizeStoredPortfolioAssets(assets),
    sales: sales.sort(
      (left, right) =>
        new Date(right.saleDate || right.createdAt).getTime() -
          new Date(left.saleDate || left.createdAt).getTime() ||
        new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
    ),
    realizedAdjustments: realizedAdjustments.sort(
      (left, right) =>
        new Date(right.date || right.createdAt).getTime() -
          new Date(left.date || left.createdAt).getTime() ||
        new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
    ),
  };
};

const normalizePortfolioName = (value: unknown, fallback: string) => {
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmedValue = value.trim();
  return trimmedValue ? trimmedValue.slice(0, 64) : fallback;
};

/**
 * Portfolio names are user-facing labels, not identifiers.  This key is used
 * exclusively to prevent confusing duplicate labels inside one account.
 */
export const getPortfolioNameComparisonKey = (value: string) =>
  value.trim().toLocaleLowerCase("pl-PL");

export const getDuplicatePortfolioName = (
  portfolios: ReadonlyArray<Pick<InvestmentPortfolio, "id" | "name">>,
  candidate: string,
  excludePortfolioId?: string
) => {
  const comparisonKey = getPortfolioNameComparisonKey(candidate);

  if (!comparisonKey) {
    return null;
  }

  return (
    portfolios.find(
      (portfolio) =>
        portfolio.id !== excludePortfolioId &&
        getPortfolioNameComparisonKey(portfolio.name) === comparisonKey
    ) ?? null
  );
};

export const assertUniquePortfolioNames = (
  portfolios: ReadonlyArray<Pick<InvestmentPortfolio, "id" | "name">>
) => {
  const seenNames = new Set<string>();

  for (const portfolio of portfolios) {
    const comparisonKey = getPortfolioNameComparisonKey(portfolio.name);

    if (!comparisonKey || seenNames.has(comparisonKey)) {
      throw new Error("Masz już portfel o tej nazwie. Wybierz inną nazwę.");
    }

    seenNames.add(comparisonKey);
  }
};

export const createInvestmentPortfolio = (
  name = "Nowy portfel",
  state: PortfolioState = createEmptyPortfolioState(),
  accountOptions?: Pick<
    InvestmentPortfolio,
    "accountType" | "accountConfiguration"
  >
): InvestmentPortfolio => {
  const now = new Date().toISOString();
  const normalizedState = normalizePortfolioState(state);
  const accountType = normalizePortfolioAccountType(accountOptions?.accountType);

  return ensurePortfolioCoreModel({
    id: createPortfolioId(),
    name: normalizePortfolioName(name, "Nowy portfel"),
    accountType,
    accountConfiguration: normalizePortfolioAccountConfiguration(
      accountOptions?.accountConfiguration,
      accountType
    ),
    assets: normalizedState.assets,
    sales: normalizedState.sales,
    realizedAdjustments: normalizedState.realizedAdjustments,
    schemaVersion: 2,
    baseCurrency: "PLN",
    subPortfolios: [],
    accounts: [],
    instruments: [],
    operations: [],
    tags: [],
    tagAssignments: [],
    benchmarks: [],
    metadata: {},
    createdAt: now,
    updatedAt: now,
  });
};

const normalizeInvestmentPortfolio = (
  value: unknown,
  index: number
): InvestmentPortfolio | null => {
  if (!value || typeof value !== "object") {
    return null;
  }

  const rawPortfolio = value as Partial<InvestmentPortfolio>;
  const normalizedState = normalizePortfolioState(rawPortfolio);
  const now = new Date().toISOString();
  const createdAt =
    typeof rawPortfolio.createdAt === "string" && rawPortfolio.createdAt
      ? rawPortfolio.createdAt
      : now;
  const updatedAt =
    typeof rawPortfolio.updatedAt === "string" && rawPortfolio.updatedAt
      ? rawPortfolio.updatedAt
      : createdAt;
  const accountType = normalizePortfolioAccountType(rawPortfolio.accountType);

  return ensurePortfolioCoreModel({
    id:
      typeof rawPortfolio.id === "string" && rawPortfolio.id
        ? rawPortfolio.id
        : createPortfolioId(),
    name: normalizePortfolioName(rawPortfolio.name, index === 0 ? "Portfel 1" : `Portfel ${index + 1}`),
    accountType,
    accountConfiguration: normalizePortfolioAccountConfiguration(
      rawPortfolio.accountConfiguration,
      accountType
    ),
    assets: normalizedState.assets,
    sales: normalizedState.sales,
    realizedAdjustments: normalizedState.realizedAdjustments,
    schemaVersion: 2,
    baseCurrency:
      typeof rawPortfolio.baseCurrency === "string" && rawPortfolio.baseCurrency
        ? rawPortfolio.baseCurrency
        : "PLN",
    subPortfolios: rawPortfolio.subPortfolios,
    accounts: rawPortfolio.accounts,
    instruments: rawPortfolio.instruments,
    operations: rawPortfolio.operations,
    tags: rawPortfolio.tags,
    tagAssignments: rawPortfolio.tagAssignments,
    benchmarks: rawPortfolio.benchmarks,
    metadata: rawPortfolio.metadata,
    createdAt,
    updatedAt,
  });
};

export const normalizePortfolioBook = (value: unknown): PortfolioBook => {
  if (isPortfolioBookLike(value)) {
    const rawBook = value as {
      portfolios?: unknown[];
      activePortfolioId?: unknown;
      migratedAt?: unknown;
    };
    const portfolios = (rawBook.portfolios ?? [])
      .map((portfolio, index) => normalizeInvestmentPortfolio(portfolio, index))
      .filter((portfolio): portfolio is InvestmentPortfolio => Boolean(portfolio));
    const fallbackPortfolio = portfolios[0] ?? createInvestmentPortfolio("Portfel 1");
    const activePortfolioId =
      typeof rawBook.activePortfolioId === "string" &&
      portfolios.some((portfolio) => portfolio.id === rawBook.activePortfolioId)
        ? rawBook.activePortfolioId
        : fallbackPortfolio.id;

    return {
      schemaVersion: 2,
      portfolios: portfolios.length > 0 ? portfolios : [fallbackPortfolio],
      activePortfolioId,
      migratedAt:
        typeof rawBook.migratedAt === "string" && rawBook.migratedAt
          ? rawBook.migratedAt
          : new Date().toISOString(),
    };
  }

  const legacyState = normalizePortfolioState(value);
  const defaultPortfolio = createInvestmentPortfolio("Portfel 1", legacyState);

  return {
    schemaVersion: 2,
    portfolios: [defaultPortfolio],
    activePortfolioId: defaultPortfolio.id,
    migratedAt: new Date().toISOString(),
  };
};

export const createSellAssetDraft = (group: PortfolioAssetGroup): SellAssetDraft => ({
  groupKey: group.key,
  name: group.name,
  symbol: group.symbol,
  kind: group.kind,
  purchaseCurrency: group.purchaseCurrency,
  marketCurrency: group.marketCurrency,
  provider: group.lots[0]?.provider ?? getDefaultProviderForKind(group.kind),
  providerId: group.lots[0]?.providerId,
  priceScale: group.lots[0]?.priceScale,
  maxQuantity: group.quantity,
  quantity: group.quantity,
  quantityInput: String(group.quantity),
  salePrice: group.latestUnitPrice ?? 0,
  salePriceInput: group.latestUnitPrice ? String(group.latestUnitPrice) : "",
  saleDate: getTodayDateInputValue(),
  feePln: 0,
});

export const getNextGroupOrder = (assets: PortfolioAsset[]) =>
  assets.reduce((highestOrder, asset) => {
    const currentOrder =
      typeof asset.groupOrder === "number" && Number.isFinite(asset.groupOrder)
        ? asset.groupOrder
        : -1;
    return Math.max(highestOrder, currentOrder);
  }, -1) + 1;

export const getSortedPortfolioSales = (sales: PortfolioSale[]) =>
  [...sales].sort(
    (left, right) =>
      getPortfolioSaleSortTime(right) - getPortfolioSaleSortTime(left) ||
      new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
  );

export const getSortedPortfolioRealizedAdjustments = (
  adjustments: PortfolioRealizedAdjustment[]
) =>
  [...adjustments].sort(
    (left, right) =>
      new Date(right.date || right.createdAt).getTime() -
        new Date(left.date || left.createdAt).getTime() ||
      new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
  );

export const createEmptyRealizedAdjustmentDraft = (): RealizedAdjustmentDraft => ({
  amount: 0,
  amountInput: "",
  currency: "PLN",
  date: getTodayDateInputValue(),
  note: "",
});

export const createPortfolioRealizedAdjustment = ({
  amount,
  currency,
  amountPlnSnapshot,
  date,
  note,
}: {
  amount: number;
  currency: string;
  amountPlnSnapshot: number;
  date: string;
  note?: string;
}): PortfolioRealizedAdjustment => ({
  id: createRealizedAdjustmentId(),
  amount: round(amount, 6),
  currency: toCurrencyCode(currency, "PLN"),
  amountPlnSnapshot: round(amountPlnSnapshot),
  date: toDateInputValue(date, getTodayDateInputValue()),
  source: "manual",
  note: note?.trim() ? note.trim() : undefined,
  createdAt: new Date().toISOString(),
});

export const buildPortfolioBenchmarkInvestments = (
  assets: PortfolioAsset[],
  sales: PortfolioSale[],
  fxRates: FxRates
): BenchmarkInvestment[] =>
  [
    ...assets.map((asset) => ({
      date: asset.purchaseDate || toDateInputValue(asset.createdAt),
      amountPln: getAssetInvestedPln(asset, fxRates),
    })),
    ...sales.flatMap((sale) =>
      sale.allocations.map((allocation) => ({
        date: allocation.purchaseDate,
        amountPln: allocation.investedPln,
      }))
    ),
    ...sales.map((sale) => ({
      date: sale.saleDate || toDateInputValue(sale.createdAt),
      amountPln: -round(sale.realizedInvestedPln),
    })),
  ]
    .filter(
      (investment) =>
        Number.isFinite(investment.amountPln) &&
        investment.amountPln !== 0 &&
        Boolean(investment.date)
    )
    .sort((left, right) => left.date.localeCompare(right.date));

const getBondAnnualRateForYear = (bondMeta: TreasuryBondSeries, yearIndex: number) =>
  bondMeta.rateSchedule?.find((entry) => entry.yearIndex === yearIndex)?.annualRate ??
  bondMeta.rateSchedule?.filter((entry) => entry.yearIndex < yearIndex).at(-1)?.annualRate ??
  bondMeta.firstYearRate;

export const buildAutomaticBondCouponAdjustments = (
  assets: PortfolioAsset[],
  sales: PortfolioSale[],
  accountType: PortfolioAccountType = "STANDARD",
  asOfDate: string = getTodayDateInputValue()
) => {
  const normalizedAccountType = normalizePortfolioAccountType(accountType);
  const bondCouponSegments = [
    ...assets
      .filter((asset) => asset.kind === "bond" && asset.bondMeta?.couponMode === "paid-out")
      .map((asset) => ({
        segmentId: asset.id,
        quantity: asset.quantity,
        purchaseDate: asset.purchaseDate,
        endDate: undefined as string | undefined,
        bondMeta: asset.bondMeta!,
      })),
    ...sales.flatMap((sale) =>
      sale.allocations
        .filter(
          (allocation) =>
            allocation.kind === "bond" &&
            (allocation.bondMeta ?? sale.bondMeta)?.couponMode === "paid-out"
        )
        .map((allocation) => ({
          segmentId: `${sale.id}:${allocation.lotId}`,
          quantity: allocation.quantity,
          purchaseDate: allocation.purchaseDate,
          endDate: sale.settlementDate ?? sale.saleDate,
          bondMeta: allocation.bondMeta ?? sale.bondMeta!,
        }))
    ),
  ];

  return getSortedPortfolioRealizedAdjustments(
    bondCouponSegments.flatMap((segment) => {
      const couponDates = getTreasuryBondCouponPaymentDates(
        segment.purchaseDate,
        segment.bondMeta
      );

      return couponDates
        .filter((paymentDate) => paymentDate <= asOfDate && (!segment.endDate || paymentDate <= segment.endDate))
        .map((paymentDate, index) => {
          const grossCoupon = round(
            segment.quantity *
              segment.bondMeta.nominalValue *
              (getBondAnnualRateForYear(segment.bondMeta, index + 1) / 100),
            6
          );
          const taxTreatment = getDomesticInvestmentIncomeTaxTreatment({
            accountType: normalizedAccountType,
            paymentDate,
          });
          const netCoupon = round(grossCoupon * (1 - taxTreatment.rate), 6);

          return {
            id: `bond-coupon-${segment.segmentId}-${paymentDate}`,
            amount: netCoupon,
            currency: "PLN",
            amountPlnSnapshot: round(netCoupon),
            date: paymentDate,
            source: "bond-coupon" as const,
            bondCode: segment.bondMeta.code,
            note: `Kupon COI ${segment.bondMeta.code} (${normalizedAccountType})`,
            createdAt: new Date(`${paymentDate}T00:00:00.000Z`).toISOString(),
          } satisfies PortfolioRealizedAdjustment;
        });
    })
  );
};

export const applySaleToPortfolio = ({
  assets,
  group,
  draft,
  fxRates,
}: {
  assets: PortfolioAsset[];
  group: PortfolioAssetGroup;
  draft: SellAssetDraft;
  fxRates: FxRates;
}) => {
  const saleQuantity = round(draft.quantity, 6);
  const salePrice = round(draft.salePrice, 6);
  const saleDate = toDateInputValue(draft.saleDate, getTodayDateInputValue());
  const saleFeePln = hasFiniteNumber(draft.feePln) ? round(draft.feePln, 6) : 0;
  const saleCurrency = toCurrencyCode(draft.marketCurrency, group.marketCurrency);

  if (saleQuantity <= 0) {
    throw new Error("Podaj ilość do sprzedaży.");
  }

  if (saleQuantity > group.quantity) {
    throw new Error("Nie można sprzedać więcej niż posiadasz.");
  }

  if (salePrice <= 0) {
    throw new Error("Podaj poprawną cenę sprzedaży.");
  }

  const sortedLots = [...group.lots].sort((left, right) => {
    const leftTime = getAssetSortTime(left);
    const rightTime = getAssetSortTime(right);

    return leftTime - rightTime || left.createdAt.localeCompare(right.createdAt);
  });
  const nextAssetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const allocations: PortfolioSaleAllocation[] = [];
  let remainingQuantity = saleQuantity;

  for (const lot of sortedLots) {
    if (remainingQuantity <= 0) {
      break;
    }

    if (saleDate < lot.purchaseDate) {
      throw new Error("Data sprzedaży nie może być wcześniejsza niż data zakupu.");
    }

    const availableQuantity = round(lot.quantity, 6);
    const allocatedQuantity = round(Math.min(remainingQuantity, availableQuantity), 6);
    const allocatedBuyFeePln = round(lot.feePln * (allocatedQuantity / availableQuantity), 6);
    const investedPln = round(
      getAssetPurchaseValuePln(
        {
          ...lot,
          quantity: allocatedQuantity,
        },
        fxRates
      ) + allocatedBuyFeePln
    );
    const nextQuantity = round(availableQuantity - allocatedQuantity, 6);
    const nextFeePln = round(lot.feePln - allocatedBuyFeePln, 6);

    allocations.push({
      lotId: lot.id,
      quantity: allocatedQuantity,
      purchaseDate: lot.purchaseDate,
      purchasePrice: lot.purchasePrice,
      purchaseCurrency: lot.purchaseCurrency,
      purchasePriceCurrency: lot.purchasePriceCurrency,
      purchaseFxRateToPln: lot.purchaseFxRateToPln,
      allocatedBuyFeePln,
      investedPln,
      name: lot.name,
      symbol: lot.symbol,
      kind: lot.kind,
      instrumentType: lot.instrumentType,
      positionDirection: lot.positionDirection,
      contractMultiplier: lot.contractMultiplier,
      marketCurrency: lot.marketCurrency,
      provider: lot.provider,
      providerId: lot.providerId,
      isin: lot.isin,
      priceScale: lot.priceScale,
      instrumentIdentity: lot.instrumentIdentity,
      latestPrice: lot.latestPrice,
      latestPriceDate: lot.latestPriceDate,
      latestPriceMarketTimestamp: lot.latestPriceMarketTimestamp,
      latestPriceFetchedAt: lot.latestPriceFetchedAt,
      previousClose: lot.previousClose,
      lastUpdatedAt: lot.lastUpdatedAt,
      groupOrder: lot.groupOrder,
      bondMeta: lot.bondMeta,
      createdAt: lot.createdAt,
    });

    if (nextQuantity <= 0) {
      nextAssetsById.delete(lot.id);
    } else {
      nextAssetsById.set(lot.id, {
        ...lot,
        quantity: nextQuantity,
        feePln: Math.max(0, nextFeePln),
      });
    }

    remainingQuantity = round(remainingQuantity - allocatedQuantity, 6);
  }

  if (remainingQuantity > 0) {
    throw new Error("Brakuje wystarczającej ilości do sprzedaży.");
  }

  const realizedInvestedPln = round(
    allocations.reduce((total, allocation) => total + allocation.investedPln, 0)
  );
  const positionDirection = group.lots[0]?.positionDirection === "SHORT" ? "SHORT" : "LONG";
  const contractMultiplier =
    group.lots[0]?.contractMultiplier && group.lots[0].contractMultiplier > 0
      ? group.lots[0].contractMultiplier
      : 1;
  const realizedEntryNotionalPln = round(
    allocations.reduce(
      (total, allocation) => total + allocation.investedPln - allocation.allocatedBuyFeePln,
      0
    )
  );
  const realizedProceedsPln =
    positionDirection === "SHORT"
      ? round(
          realizedEntryNotionalPln +
            convertToPln(
              allocations.reduce(
                (total, allocation) =>
                  total +
                  (allocation.purchasePrice - salePrice) *
                    allocation.quantity *
                    (allocation.contractMultiplier ?? contractMultiplier),
                0
              ),
              saleCurrency,
              fxRates
            ) -
            saleFeePln
        )
      : round(
          convertToPln(
            saleQuantity * salePrice * contractMultiplier,
            saleCurrency,
            fxRates
          ) - saleFeePln
        );

  const isCashSettledPosition =
    group.lots[0]?.instrumentType === "CFD" || positionDirection === "SHORT";

  if (realizedProceedsPln < 0 && !isCashSettledPosition) {
    throw new Error("Prowizja nie może być wyższa niż wartość sprzedaży.");
  }

  const nativeResultCurrency = toCurrencyCode(
    draft.purchaseCurrency,
    allocations[0]?.purchaseCurrency ?? saleCurrency
  );
  let realizedInvestedValue: number | undefined;
  let realizedProceedsValue: number | undefined;
  let realizedProfitLossValue: number | undefined;
  let realizedValueCurrency: string | undefined;

  if (nativeResultCurrency) {
    const convertedInvestedValue = convertFromPln(
      realizedInvestedPln,
      nativeResultCurrency,
      fxRates
    );
    const convertedProceedsValue = convertFromPln(
      realizedProceedsPln,
      nativeResultCurrency,
      fxRates
    );

    if (convertedInvestedValue !== null && convertedProceedsValue !== null) {
      realizedInvestedValue = round(convertedInvestedValue, 6);
      realizedProceedsValue = round(convertedProceedsValue, 6);
      realizedProfitLossValue = round(
        convertedProceedsValue - convertedInvestedValue,
        6
      );
      realizedValueCurrency = nativeResultCurrency;
    }
  }

  const sale: PortfolioSale = {
    id: createSaleId(),
    assetKey: group.key,
    name: group.name,
    symbol: group.symbol,
    kind: group.kind,
    instrumentType: group.lots[0]?.instrumentType,
    positionDirection,
    contractMultiplier,
    transactionKind: "sale",
    quantity: saleQuantity,
    salePrice,
    saleDate,
    feePln: saleFeePln,
    marketCurrency: saleCurrency,
    provider: draft.provider,
    providerId: draft.providerId,
    isin: group.lots[0]?.isin,
    priceScale: draft.priceScale,
    instrumentIdentity: group.lots[0]?.instrumentIdentity,
    bondMeta: group.lots[0]?.bondMeta,
    realizedInvestedPln,
    realizedProceedsPln,
    realizedProfitLossPln: round(realizedProceedsPln - realizedInvestedPln),
    realizedInvestedValue,
    realizedProceedsValue,
    realizedProfitLossValue,
    realizedValueCurrency,
    allocations,
    createdAt: new Date().toISOString(),
  };

  return {
    assets: normalizeStoredPortfolioAssets(Array.from(nextAssetsById.values())),
    sale,
  };
};

export const createEmptyPortfolioState = (): PortfolioState => ({
  assets: [],
  sales: [],
  realizedAdjustments: [],
});

const comparePortfolioSalesAscending = (left: PortfolioSale, right: PortfolioSale) =>
  getPortfolioSaleSortTime(left) - getPortfolioSaleSortTime(right) ||
  left.createdAt.localeCompare(right.createdAt) ||
  left.id.localeCompare(right.id);

export const canUndoPortfolioSale = (sales: PortfolioSale[], saleId: string) => {
  const targetSale = sales.find((sale) => sale.id === saleId);

  if (!targetSale) {
    return false;
  }

  const targetLotIds = new Set(targetSale.allocations.map((allocation) => allocation.lotId));

  const usesSourceLotsAgain = sales.some(
    (sale) =>
      sale.id !== saleId &&
      comparePortfolioSalesAscending(sale, targetSale) > 0 &&
      sale.allocations.some((allocation) => targetLotIds.has(allocation.lotId))
  );

  if (usesSourceLotsAgain) {
    return false;
  }

  if (!targetSale.swapTargetAssetId) {
    return true;
  }

  return !sales.some(
    (sale) =>
      sale.id !== saleId &&
      comparePortfolioSalesAscending(sale, targetSale) > 0 &&
      sale.allocations.some((allocation) => allocation.lotId === targetSale.swapTargetAssetId)
  );
};

const createRestoredAssetFromAllocation = ({
  allocation,
  sale,
  fallbackGroupOrder,
}: {
  allocation: PortfolioSaleAllocation;
  sale: PortfolioSale;
  fallbackGroupOrder?: number;
}): PortfolioAsset => ({
  id: allocation.lotId,
  name: allocation.name ?? sale.name,
  symbol: allocation.symbol ?? sale.symbol,
  kind: allocation.kind ?? sale.kind,
  instrumentType: allocation.instrumentType ?? sale.instrumentType,
  positionDirection: allocation.positionDirection ?? sale.positionDirection,
  contractMultiplier: allocation.contractMultiplier ?? sale.contractMultiplier,
  purchaseDate: allocation.purchaseDate,
  quantity: round(allocation.quantity, 6),
  purchasePrice: round(allocation.purchasePrice, 6),
  purchaseCurrency: allocation.purchaseCurrency,
  purchasePriceCurrency: allocation.purchasePriceCurrency,
  purchaseFxRateToPln: allocation.purchaseFxRateToPln,
  feePln: round(allocation.allocatedBuyFeePln, 6),
  marketCurrency: toCurrencyCode(allocation.marketCurrency, sale.marketCurrency),
  provider:
    allocation.kind && allocation.provider
      ? getSafeQuoteProvider(allocation.provider, allocation.kind)
      : sale.provider,
  providerId: allocation.providerId ?? sale.providerId,
  isin: allocation.isin ?? sale.isin,
  priceScale: allocation.priceScale ?? sale.priceScale,
  instrumentIdentity: allocation.instrumentIdentity ?? sale.instrumentIdentity,
  latestPrice: allocation.latestPrice,
  latestPriceDate: allocation.latestPriceDate,
  latestPriceMarketTimestamp: allocation.latestPriceMarketTimestamp,
  latestPriceFetchedAt: allocation.latestPriceFetchedAt,
  previousClose: allocation.previousClose,
  lastUpdatedAt: allocation.lastUpdatedAt,
  groupOrder: allocation.groupOrder ?? fallbackGroupOrder,
  bondMeta: allocation.bondMeta ?? sale.bondMeta,
  createdAt:
    allocation.createdAt ??
    new Date(`${allocation.purchaseDate}T00:00:00.000Z`).toISOString(),
});

export const undoPortfolioSale = ({
  assets,
  sales,
  saleId,
}: {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  saleId: string;
}) => {
  const sale = sales.find((item) => item.id === saleId);

  if (!sale) {
    throw new Error("Nie znaleziono wskazanej sprzedaży.");
  }

  if (!canUndoPortfolioSale(sales, saleId)) {
    throw new Error(
      "Nie można cofnąć tej sprzedaży, bo nowsza sprzedaż rozliczyła już te same zakupy."
    );
  }

  const existingGroupOrder = assets.find(
    (asset) => getPortfolioAssetGroupKey(asset) === sale.assetKey
  )?.groupOrder;
  const restoredGroupOrder =
    sale.allocations.find(
      (allocation) =>
        typeof allocation.groupOrder === "number" && Number.isFinite(allocation.groupOrder)
    )?.groupOrder ??
    existingGroupOrder ??
    getNextGroupOrder(assets);
  const nextAssetsById = new Map(assets.map((asset) => [asset.id, asset]));

  for (const allocation of sale.allocations) {
    const existingAsset = nextAssetsById.get(allocation.lotId);

    if (existingAsset) {
      nextAssetsById.set(allocation.lotId, {
        ...existingAsset,
        quantity: round(existingAsset.quantity + allocation.quantity, 6),
        feePln: round(existingAsset.feePln + allocation.allocatedBuyFeePln, 6),
      });
      continue;
    }

    nextAssetsById.set(
      allocation.lotId,
      createRestoredAssetFromAllocation({
        allocation,
        sale,
        fallbackGroupOrder: restoredGroupOrder,
      })
    );
  }

  if (sale.transactionKind === "bond-swap" && sale.swapTargetAssetId) {
    nextAssetsById.delete(sale.swapTargetAssetId);
  }

  return {
    assets: normalizeStoredPortfolioAssets(Array.from(nextAssetsById.values())),
    sales: getSortedPortfolioSales(sales.filter((item) => item.id !== saleId)),
  };
};
