import type { UiPreferences } from "@/lib/ui-preferences";
import type { AccountSecuritySettings } from "@/lib/security-settings";

export type AssetKind = "stock" | "etf" | "crypto" | "bond";

export type InstrumentType =
  | "STOCK"
  | "ETF"
  | "BOND"
  | "CRYPTO"
  | "CFD"
  | "ETC"
  | "ETN"
  | "FUND"
  | "TERM_DEPOSIT"
  | "CASH"
  | "OTHER";

export type OperationType =
  | "BUY"
  | "SELL"
  | "DEPOSIT"
  | "WITHDRAW"
  | "TRANSFER"
  | "DIVIDEND"
  | "COUPON"
  | "INTEREST"
  | "FEE"
  | "TAX"
  | "CONVERSION"
  | "SPLIT"
  | "REVERSE_SPLIT"
  | "BONUS"
  | "CUSTOM";

export type AccountKind = "investment" | "cash" | "currency";

/** Provenance for issuer-country metadata. Exchange-country fields must never be marked as issuer data. */
export type IssuerCountrySource =
  | "catalog"
  | "issuer-profile"
  | "broker-confirmed"
  | "gleif-isin";

export type BrokerCode =
  | "XTB"
  | "IBKR"
  | "DEGIRO"
  | "TRADING212"
  | "REVOLUT"
  | "MBANK"
  | "BOS"
  | "SANTANDER"
  | "BINANCE"
  | "BYBIT"
  | "KRAKEN"
  | "CASH"
  | "CURRENCY"
  | "OTHER";

export type TagTargetType = "portfolio" | "instrument" | "operation";

export type PortfolioSchemaVersion = 2;

export type PortfolioAccountType = "STANDARD" | "IKE" | "IKZE" | "OKI";

export type IkzeLimitVariant = "STANDARD" | "BUSINESS";

export type IkzeTaxEstimateRate = 0.12 | 0.19 | 0.32;

export type PortfolioAccountConfiguration = {
  ikzeLimitVariant?: IkzeLimitVariant;
  /** Optional PIT rate used only for the clearly labelled IKZE estimate. */
  ikzeTaxEstimateRate?: IkzeTaxEstimateRate;
};

export type AccountFlowKind =
  | "CONTRIBUTION"
  | "ORDINARY_WITHDRAWAL"
  | "QUALIFIED_WITHDRAWAL"
  | "EARLY_RETURN"
  | "PARTIAL_RETURN"
  | "TRANSFER_IN"
  | "TRANSFER_OUT";

export type AssetSearchMode =
  | "stock-global"
  | "stock-gpw"
  | "stock-international"
  | "etf"
  | "crypto";

/**
 * A tab of the add-transaction form. ETC has a tab of its own but is searched like an ETF; bonds
 * are entered on their own page in Majątek.
 */
export type AssetEntryMode = AssetSearchMode | "etc" | "bond";

export type CurrencyCode = string;

export type InvestorExperience = "beginner" | "intermediate" | "advanced";
export type SubscriptionPlan = "free" | "basic" | "standard" | "pro" | "expert";
export type SubscriptionStatus = "active" | "trialing" | "past_due" | "canceled" | "expired";
export type UserRole = "user" | "admin";

export type QuoteProvider =
  | "binance"
  | "finnhub"
  | "stooq"
  | "yahoo"
  | "eodhd"
  | "coingecko"
  | "catalog"
  | "obligacjeskarbowe"
  /** Benchmarks Mexo computes itself: inflation, an overnight deposit, a weighted mix. */
  | "mexo";

/** The quote can be personal to one portfolio when the instrument has no
 * trustworthy automatic market feed. This never changes a global quote. */
export type PortfolioPriceSource = "AUTOMATIC" | "MANUAL";

export type SearchSource = "api" | "catalog" | "fallback";

export type TreasuryBondType = "EDO" | "COI" | "ROS";

export type TreasuryBondCouponMode = "capitalized" | "paid-out";

export type BondTransactionKind = "sale" | "bond-redemption" | "bond-swap";

export type PositionDirection = "LONG" | "SHORT";

export type TreasuryBondSourceLinks = {
  offerPageUrl?: string;
  interestTableUrl?: string;
  letterUrl?: string;
};

export type TreasuryBondRateEntry = {
  yearIndex: number;
  annualRate: number;
  referenceMonth?: string;
  inflationRate?: number;
  /** "official-table": the period's own official interest table; "fallback": that table could not be read. */
  source: "official-table" | "official" | "inflation" | "fallback";
};

export type TreasuryBondSeries = {
  code: string;
  type: TreasuryBondType;
  yearsToMaturity: number;
  issueMonth: number;
  issueYear: number;
  redemptionMonth: number;
  redemptionYear: number;
  nominalValue: number;
  salePrice: number;
  swapPrice?: number;
  firstYearRate: number;
  marginRate: number;
  earlyRedemptionFee: number;
  couponMode: TreasuryBondCouponMode;
  interestPaymentDescription: string;
  isFamilyOnly: boolean;
  rateSchedule?: TreasuryBondRateEntry[];
  /** Some period that has started has no rate read from its table yet. */
  ratesIncomplete?: boolean;
  sourceLinks?: TreasuryBondSourceLinks;
  resolvedAt: string;
};

export type AssetTableSortMode =
  | "manual"
  | "value-desc"
  | "value-asc"
  | "profit-desc"
  | "loss-asc"
  | "profit-percent-desc"
  | "profit-percent-asc"
  | "daily-gain-desc"
  | "daily-loss-asc";

export type AssetCatalogItem = {
  symbol: string;
  name: string;
  kind: AssetKind;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  searchTerms: string[];
  subtitle?: string;
  providerId?: string;
  isin?: string;
  priceScale?: number;
  /** Provider/catalog-confirmed issuer country; never inferred from a suffix. */
  issuerCountry?: string;
  issuerCountrySource?: IssuerCountrySource;
};

export type AssetSearchResult = {
  symbol: string;
  name: string;
  kind: AssetKind;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  source: SearchSource;
  providerId?: string;
  subtitle?: string;
  isin?: string;
  priceScale?: number;
  issuerCountry?: string;
  issuerCountrySource?: IssuerCountrySource;
  instrumentIdentity?: InstrumentIdentity;
};

/**
 * Stable identity returned by an instrument-discovery provider.  A ticker is a
 * display value only: it can be reused on another exchange, so an ETF listing
 * keeps its FIGI identifiers and venue alongside it.
 */
export type InstrumentIdentity = {
  figi?: string;
  compositeFigi?: string;
  shareClassFigi?: string;
  ticker: string;
  name: string;
  instrumentType: "ETF";
  exchange?: string;
  exchangeCode?: string;
  mic?: string;
  currency?: CurrencyCode;
  securityType?: string;
  securityType2?: string;
  providerPriceSymbol?: string;
};

export type EtfPriceStatus = "available" | "unavailable" | "unchecked";

export type EtfListing = AssetSearchResult & {
  kind: "etf";
  listingId: string;
  exchange?: string;
  exchangeCode?: string;
  mic?: string;
  securityType?: string;
  providerPriceSymbol?: string;
  priceStatus: EtfPriceStatus;
  instrumentIdentity: InstrumentIdentity;
};

export type EtfSearchGroup = {
  id: string;
  name: string;
  instrumentType: "ETF";
  identity: Pick<
    InstrumentIdentity,
    "compositeFigi" | "shareClassFigi" | "name" | "instrumentType"
  >;
  listings: EtfListing[];
};

export type AssetQuote = {
  symbol: string;
  /**
   * Current quote for one unit of the instrument. It is never a position
   * value and must be multiplied by quantity before converting currencies.
   */
  price: number;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  /** Normalized security type supplied by a quote/catalog provider, when available. */
  instrumentType?: InstrumentType;
  /** When Mexo received the provider response. */
  fetchedAt: string;
  /** Date of the market session that produced this price (YYYY-MM-DD). */
  priceDate?: string;
  /**
   * Timestamp of the market quote supplied by the provider. This is the
   * price timestamp, not the time at which Mexo received the response.
   */
  marketTimestamp?: string;
  providerId?: string;
  name?: string;
  priceScale?: number;
  previousClose?: number;
  bondMeta?: TreasuryBondSeries;
  /**
   * Set when a backup provider supplied this price because the instrument's own
   * provider had no data or had hit its limit. The quote then describes the
   * price only: `provider`, `providerId`, `marketCurrency`, `priceScale` and
   * `symbol` repeat the stored mapping that was requested, and `name` and
   * `instrumentType` are left out. The client copies those fields into the
   * saved asset, so a temporary outage must not rewrite its identity.
   */
  backupSource?: QuoteProvider;
};

export type TreasuryBondQuote = AssetQuote & {
  code: string;
  type: TreasuryBondType;
  maturityDate: string;
  grossValue: number;
  grossInterest: number;
  currentPeriodInterest: number;
  annualRate: number;
  couponPaymentDate?: string;
  bondMeta: TreasuryBondSeries;
};

export type PortfolioAsset = {
  id: string;
  name: string;
  symbol: string;
  kind: AssetKind;
  /** Imported instruments can be CFDs or legacy assets while retaining the
   * existing asset-kind compatibility used by quote/search code. */
  instrumentType?: InstrumentType;
  positionDirection?: PositionDirection;
  contractMultiplier?: number;
  /** CFD leverage, from the broker's margin deposit. */
  leverage?: number;
  purchaseDate: string;
  quantity: number;
  purchasePrice: number;
  purchaseCurrency: CurrencyCode;
  purchasePriceCurrency?: CurrencyCode;
  purchaseFxRateToPln?: number;
  purchaseSettlementFxRateToPln?: number;
  feePln: number;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  providerId?: string;
  /** Stable instrument identifier supplied by a broker/catalog, if available. */
  isin?: string;
  priceScale?: number;
  /** Persisted only when a trusted discovery source supplied the issuer country. */
  issuerCountry?: string;
  issuerCountrySource?: IssuerCountrySource;
  instrumentIdentity?: InstrumentIdentity;
  latestPrice?: number;
  priceSource?: PortfolioPriceSource;
  latestPriceDate?: string;
  /** Provider market timestamp for latestPrice, when the provider supplies one. */
  latestPriceMarketTimestamp?: string;
  /** When Mexo last successfully fetched latestPrice. */
  latestPriceFetchedAt?: string;
  previousClose?: number;
  lastUpdatedAt?: string;
  groupOrder?: number;
  bondMeta?: TreasuryBondSeries;
  createdAt: string;
};

export type AssetDraft = {
  /** For an exchange-traded listing: a fund (ETF) or a commodity certificate (ETC). */
  fundType?: "ETF" | "ETC";
  kind: AssetKind;
  /** Optional explicit derivative classification for a manually entered underlying. */
  instrumentType?: InstrumentType;
  positionDirection?: PositionDirection;
  contractMultiplierInput?: string;
  contractMultiplier?: number;
  query: string;
  name: string;
  symbol: string;
  purchaseDate: string;
  quantity: number;
  quantityInput: string;
  purchasePrice: number;
  purchasePriceInput: string;
  purchaseCurrency: CurrencyCode;
  feePln: number;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  providerId?: string;
  isin?: string;
  priceScale?: number;
  issuerCountry?: string;
  issuerCountrySource?: IssuerCountrySource;
  instrumentIdentity?: InstrumentIdentity;
  marketCurrencyConfirmed?: boolean;
  latestPrice?: number;
  priceSource?: PortfolioPriceSource;
  latestPriceDate?: string;
  latestPriceMarketTimestamp?: string;
  latestPriceFetchedAt?: string;
  previousClose?: number;
};

export type TreasuryBondDraft = {
  code: string;
  quantity: number;
  quantityInput: string;
  purchaseDate: string;
  purchasePrice: number;
  purchasePriceInput: string;
  swapTargetCode: string;
  swapTargetQuantity: number;
  swapTargetQuantityInput: string;
};

export type PortfolioSaleAllocation = {
  lotId: string;
  quantity: number;
  purchaseDate: string;
  purchasePrice: number;
  purchaseCurrency: CurrencyCode;
  purchasePriceCurrency?: CurrencyCode;
  purchaseFxRateToPln?: number;
  allocatedBuyFeePln: number;
  investedPln: number;
  name?: string;
  symbol?: string;
  kind?: AssetKind;
  instrumentType?: InstrumentType;
  positionDirection?: PositionDirection;
  contractMultiplier?: number;
  marketCurrency?: CurrencyCode;
  provider?: QuoteProvider;
  providerId?: string;
  isin?: string;
  priceScale?: number;
  instrumentIdentity?: InstrumentIdentity;
  latestPrice?: number;
  latestPriceDate?: string;
  latestPriceMarketTimestamp?: string;
  latestPriceFetchedAt?: string;
  previousClose?: number;
  lastUpdatedAt?: string;
  groupOrder?: number;
  bondMeta?: TreasuryBondSeries;
  createdAt?: string;
};

export type PortfolioSale = {
  id: string;
  assetKey: string;
  name: string;
  symbol: string;
  kind: AssetKind;
  instrumentType?: InstrumentType;
  positionDirection?: PositionDirection;
  contractMultiplier?: number;
  transactionKind: BondTransactionKind;
  quantity: number;
  salePrice: number;
  saleDate: string;
  settlementDate?: string;
  feePln: number;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  providerId?: string;
  isin?: string;
  priceScale?: number;
  instrumentIdentity?: InstrumentIdentity;
  bondMeta?: TreasuryBondSeries;
  realizedInvestedPln: number;
  realizedProceedsPln: number;
  realizedProfitLossPln: number;
  realizedInvestedValue?: number;
  realizedProceedsValue?: number;
  realizedProfitLossValue?: number;
  realizedValueCurrency?: CurrencyCode;
  grossProceedsPln?: number;
  grossProfitLossPln?: number;
  grossProceedsValue?: number;
  grossProfitLossValue?: number;
  taxTotalPln?: number;
  redemptionFeeTotalPln?: number;
  swapTargetCode?: string;
  swapTargetQuantity?: number;
  swapPricePerUnit?: number;
  swapResidualCashPln?: number;
  swapTargetAssetId?: string;
  allocations: PortfolioSaleAllocation[];
  createdAt: string;
};

export type PortfolioRealizedAdjustment = {
  id: string;
  amount: number;
  currency: CurrencyCode;
  amountPlnSnapshot: number;
  date: string;
  source: "manual" | "bond-coupon" | "broker-import";
  importKey?: string;
  bondCode?: string;
  note?: string;
  createdAt: string;
};

export type RealizedAdjustmentDraft = {
  amount: number;
  amountInput: string;
  currency: CurrencyCode;
  date: string;
  note: string;
};

export type SellAssetDraft = {
  groupKey: string;
  name: string;
  symbol: string;
  kind: AssetKind;
  purchaseCurrency: CurrencyCode;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  providerId?: string;
  priceScale?: number;
  maxQuantity: number;
  quantity: number;
  quantityInput: string;
  salePrice: number;
  salePriceInput: string;
  saleDate: string;
  feePln: number;
};

export type BondRedemptionQuote = {
  code: string;
  quantity: number;
  requestDate: string;
  settlementDate: string;
  maturityDate: string;
  grossValuePerUnit: number;
  grossValueTotal: number;
  grossInterestPerUnit: number;
  grossInterestTotal: number;
  annualRate: number;
  feePerUnit: number;
  feeTotal: number;
  taxableInterestPerUnit: number;
  taxableInterestTotal: number;
  taxPerUnit: number;
  taxTotal: number;
  domesticTaxTreatment?: "RULE_BASED_STANDARD" | "RULE_BASED_EXEMPT" | "OKI_NOT_EFFECTIVE";
  domesticTaxNote?: string;
  netValuePerUnit: number;
  netValueTotal: number;
  marketCurrency: CurrencyCode;
  transactionKind: "bond-redemption";
};

export type BondSwapQuote = {
  sourceCode: string;
  targetCode: string;
  sourceQuantity: number;
  targetQuantity: number;
  requestDate: string;
  settlementDate: string;
  sourceRedemption: BondRedemptionQuote;
  targetSeries: TreasuryBondSeries;
  targetQuote: TreasuryBondQuote;
  swapPricePerUnit: number;
  swapPurchaseTotal: number;
  residualCashPln: number;
  marketCurrency: CurrencyCode;
  transactionKind: "bond-swap";
};

export type PortfolioState = {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
};

export type InvestmentPortfolio = PortfolioState & {
  id: string;
  name: string;
  /** Missing legacy values are normalized to STANDARD without touching ledger data. */
  accountType?: PortfolioAccountType;
  accountConfiguration?: PortfolioAccountConfiguration;
  schemaVersion?: PortfolioSchemaVersion;
  baseCurrency?: CurrencyCode;
  subPortfolios?: PortfolioSubPortfolio[];
  accounts?: PortfolioAccount[];
  instruments?: PortfolioInstrument[];
  operations?: PortfolioOperation[];
  tags?: PortfolioTag[];
  tagAssignments?: PortfolioTagAssignment[];
  benchmarks?: PortfolioBenchmarkDefinition[];
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type PortfolioBook = {
  schemaVersion?: PortfolioSchemaVersion;
  portfolios: InvestmentPortfolio[];
  activePortfolioId: string;
  migratedAt?: string;
};

export type FxRates = Record<CurrencyCode, number>;

export type PortfolioSummary = {
  currency: CurrencyCode;
  totalValue: number;
  marketValue: number;
  cashValue: number;
  totalInvested: number;
  totalProfitLoss: number;
  openProfitLoss: number;
  realizedProfitLoss: number;
  combinedProfitLoss: number;
  totalValuePln: number;
  marketValuePln: number;
  cashValuePln: number;
  totalInvestedPln: number;
  totalProfitLossPln: number;
  openProfitLossPln: number;
  realizedProfitLossPln: number;
  realizedProfitLossByCurrency: Record<CurrencyCode, number>;
  combinedProfitLossPln: number;
  positionsCount: number;
  assetsCount: number;
  salesCount: number;
  /** Open positions without a complete quote/FX valuation; totals are partial. */
  unpricedPositionsCount: number;
};

export type BenchmarkInvestment = {
  date: string;
  amountPln: number;
};

export type BenchmarkComparison = {
  id: string;
  label: string;
  currentValuePln: number;
  investedPln: number;
  profitLossPln: number;
  returnPercent: number;
};

export type PortfolioHistoryPoint = {
  date: string;
  portfolioValuePln: number;
  netInvestedPln: number;
  profitLossPln: number;
  timeWeightedReturnPercent: number | null;
  /** Precise cash-flow-neutral return for this interval, before cumulative rounding. */
  dailyTimeWeightedReturnDecimal?: number | null;
  /** The money that return is a share of: value at the start plus money paid in during the day. */
  dailyReturnBasePln?: number | null;
  /** Cash the history spends but never received (deposits are missing); zero when absent. */
  cashShortfallPln?: number;
  /** Values converted with the historical FX rate for the request's presentation currency. */
  presentationPortfolioValue?: number | null;
  presentationNetInvested?: number | null;
  presentationProfitLoss?: number | null;
  presentationTimeWeightedReturnPercent?: number | null;
  presentationDailyTimeWeightedReturnDecimal?: number | null;
  presentationDailyReturnBase?: number | null;
  presentationCashShortfall?: number | null;
};

/**
 * A verified external cash movement expressed from the portfolio's point of
 * view: deposits are positive and withdrawals are negative. Trades, internal
 * transfers, dividends and fees are deliberately excluded so money-weighted
 * return never counts an internal event twice.
 */
export type PortfolioExternalCashFlow = {
  date: string;
  amountPln: number;
  /** Historical conversion to the requested presentation currency, if known. */
  presentationAmount?: number | null;
  /** Keeps gross capital totals separate from analytical scope adjustments. */
  kind?: "DEPOSIT" | "WITHDRAW" | "BALANCE_ADJUSTMENT" | "ARCHIVE_ADJUSTMENT";
};

/**
 * A concrete portfolio payload used exclusively to build a virtual
 * all-portfolios history. The virtual "all" selection is never persisted and
 * must not collapse identically named/tickered positions into one portfolio.
 */
export type PortfolioHistoryScope = {
  portfolioId: string;
  portfolioName?: string;
  accountType?: PortfolioAccountType;
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
  operations?: PortfolioOperation[];
  accounts?: PortfolioAccount[];
  /** Set by the server from the stored portfolio; a client's value is ignored. */
  cashMode?: "tracked" | "off" | "unset";
};

export type PortfolioAssetHistorySeriesPoint = {
  date: string;
  valuePln: number;
  valuePresentation?: number | null;
};

export type PortfolioAssetHistorySeries = {
  groupKey: string;
  label: string;
  symbol: string;
  kind: AssetKind;
  points: PortfolioAssetHistorySeriesPoint[];
};

export type PortfolioBenchmarkHistoryPoint = {
  date: string;
  price: number;
  pricePln: number;
  pricePresentation?: number | null;
  presentationReturnPercent?: number | null;
  returnPercent: number | null;
};

export type PortfolioBenchmarkHistorySeries = {
  id: string;
  label: string;
  points: PortfolioBenchmarkHistoryPoint[];
};

export type PortfolioBenchmarkDefinition = {
  id: string;
  name: string;
  symbol: string;
  kind: AssetKind;
  marketCurrency: CurrencyCode;
  provider: QuoteProvider;
  providerId?: string;
  priceScale?: number;
  /** Parts of a weighted mix (weights in percent, adding up to 100), rebalanced daily. */
  components?: Array<{ benchmark: PortfolioBenchmarkDefinition; weight: number }>;
};

export type PortfolioAccount = {
  id: string;
  portfolioId: string;
  parentAccountId?: string;
  name: string;
  kind: AccountKind;
  broker?: BrokerCode;
  currency: CurrencyCode;
  isDefault: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type PortfolioInstrument = {
  id: string;
  portfolioId: string;
  type: InstrumentType;
  assetKind?: AssetKind;
  symbol: string;
  name: string;
  marketCurrency: CurrencyCode;
  provider?: QuoteProvider;
  providerId?: string;
  isin?: string;
  priceScale?: number;
  instrumentIdentity?: InstrumentIdentity;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type PortfolioOperation = {
  id: string;
  portfolioId: string;
  accountId: string;
  assetId: string | null;
  operationType: OperationType;
  quantity: number | null;
  price: number | null;
  currency: CurrencyCode;
  exchangeRate: number | null;
  fee: number;
  tax: number;
  amount: number;
  date: string;
  notes: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type PortfolioDividend = {
  id: string;
  portfolioId: string;
  accountId: string;
  accountName: string;
  instrumentId: string;
  instrumentName: string;
  symbol: string;
  quantity: number;
  dividendPerShare: number;
  grossAmount: number;
  withholdingTax: number;
  domesticTax: number;
  netAmount: number;
  currency: CurrencyCode;
  exchangeRate: number | null;
  grossAmountPln: number;
  netAmountPln: number;
  hasReliablePlnAnchor: boolean;
  exDividendDate: string;
  recordDate: string;
  paymentDate: string;
  country: string;
  notes: string;
  isAutomatic: boolean;
  corporateEventId?: string;
  sourceUrl?: string;
  operationId: string;
  createdAt: string;
  updatedAt: string;
};

export type DividendReportBucket =
  | "monthly"
  | "quarterly"
  | "yearly"
  | "company"
  | "portfolio"
  | "currency"
  | "country";

export type DividendReportRow = {
  key: string;
  label: string;
  grossAmountPln: number;
  netAmountPln: number;
  taxPln: number;
  paymentsCount: number;
};

export type DividendCalendarBucket =
  | "today"
  | "week"
  | "month"
  | "upcoming"
  | "history";

export type DividendCalendarGroup = {
  bucket: DividendCalendarBucket;
  label: string;
  dividends: PortfolioDividend[];
  grossAmountPln: number;
  netAmountPln: number;
};

export type DividendForecast = {
  monthlyIncomePln: number;
  annualIncomePln: number;
  nextPayment: PortfolioDividend | null;
  message: string | null;
};

export type CashHistoryEntry = {
  id: string;
  operationId: string;
  date: string;
  operationType: OperationType;
  accountId: string;
  accountName: string;
  amount: number;
  currency: CurrencyCode;
  balanceAfter: number;
  notes: string;
};

export type PortfolioTag = {
  id: string;
  portfolioId: string;
  name: string;
  color: string;
  createdAt: string;
  updatedAt: string;
};

export type PortfolioTagAssignment = {
  id: string;
  portfolioId: string;
  tagId: string;
  targetType: TagTargetType;
  targetId: string;
  createdAt: string;
};

export type PortfolioSubPortfolio = {
  id: string;
  portfolioId: string;
  name: string;
  currency: CurrencyCode;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type CashBalance = {
  accountId: string;
  currency: CurrencyCode;
  amount: number;
};

export type AccountValuation = {
  accountId: string;
  accountName: string;
  kind: AccountKind;
  currency: CurrencyCode;
  cashBalances: CashBalance[];
  marketValuePln: number;
  investedPln: number;
  realizedProfitLossPln: number;
  unrealizedProfitLossPln: number;
  totalValuePln: number;
};

export type PortfolioPosition = {
  instrumentId: string;
  key: string;
  symbol: string;
  name: string;
  type: InstrumentType;
  quantity: number;
  averagePrice: number;
  averagePriceCurrency: CurrencyCode;
  costBasisPln: number;
  marketValuePln: number;
  realizedProfitLossPln: number;
  unrealizedProfitLossPln: number;
  returnPercent: number;
};

export type PortfolioEngineSnapshot = {
  portfolioId: string;
  generatedAt: string;
  summary: PortfolioSummary;
  accounts: AccountValuation[];
  positions: PortfolioPosition[];
  cashBalances: CashBalance[];
  operationsCount: number;
  cacheKey: string;
};

export type PortfolioHistoryResponse = {
  points: PortfolioHistoryPoint[];
  warnings: string[];
  presentationCurrency?: CurrencyCode;
  /** Whether the historic inputs are complete enough to present a TWR value. */
  twrStatus?: "complete" | "incomplete" | "unavailable";
  twrStatusReason?: string;
  presentationTwrStatus?: "complete" | "incomplete" | "unavailable";
  presentationTwrStatusReason?: string;
  /** First day the cash ledger falls below zero by more than rounding: deposits are missing. */
  cashShortfallSince?: string;
  /** Sales the cash ledger knows nothing about: the history counts their proceeds as taken out. */
  salesWithoutCashRecord?: number;
  /** External cash movements needed for money-weighted return (XIRR). */
  externalCashFlows?: PortfolioExternalCashFlow[];
  /** Each day's value in named parts; only built when asked for (the OKI simulation). */
  dailyBuckets?: Array<{ date: string; values: Record<string, number> }>;
  assetSeries: PortfolioAssetHistorySeries[];
  benchmarkSeries: PortfolioBenchmarkHistorySeries[];
};

export type AuthenticatedUser = {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  emailVerifiedAt: string | null;
  subscriptionPlan: SubscriptionPlan;
  subscriptionStatus: SubscriptionStatus;
  subscriptionActivatedAt: string | null;
  subscriptionExpiresAt: string | null;
  subscriptionGrantSource: string | null;
  subscriptionUpdatedAt: string | null;
  role: UserRole;
  testerAccess: boolean;
  espiAccess: boolean;
  hasPassword: boolean;
  security?: AccountSecuritySettings;
};

export type WealthItemKind = "asset" | "liability";

export type WealthAssetCategory =
  | "house"
  | "apartment"
  | "land"
  | "car"
  | "motorcycle"
  | "gold"
  | "art"
  | "collection"
  | "deposit"
  | "other";

export type WealthLiabilityCategory =
  | "mortgage"
  | "car-loan"
  | "loan"
  | "other-liability";

export type WealthCategory = WealthAssetCategory | WealthLiabilityCategory;

export type WealthItem = {
  id: string;
  kind: WealthItemKind;
  name: string;
  category: WealthCategory;
  value: number;
  currency: CurrencyCode;
  addedAt: string;
  description: string;
  annualChangePercent: number;
  /** A bank deposit: its value is the principal plus the interest accrued so far. */
  deposit?: WealthDeposit;
  /** A loan with a repayment schedule: its value is the balance left after the installments due so far. */
  loan?: WealthLoan;
  /** Earlier typed-in values with the day each took effect; the wealth history is drawn from them. */
  valueHistory?: Array<{ date: string; value: number }>;
  createdAt: string;
  updatedAt: string;
};

export type WealthDeposit = {
  principal: number;
  startDate: string;
  termMonths: number;
  annualRatePercent: number;
  capitalization: "maturity" | "monthly" | "quarterly";
  /** Whether the 19% capital gains tax is withheld from the interest. */
  taxed: boolean;
};

export type WealthLoan = {
  principal: number;
  startDate: string;
  termMonths: number;
  annualRatePercent: number;
  installment: "equal" | "decreasing";
};

export type UserProfile = {
  displayName: string;
  email: string;
  country: string;
  preferredBroker: string;
  experienceLevel: InvestorExperience;
  monthlyContributionPln: number;
  investmentGoal: string;
  wealthItems: WealthItem[];
  /** The currency split of ETFs the user entered from the funds' factsheets. */
  etfCurrencyProfiles?: EtfCurrencyProfile[];
  /** Text size, menu icons, quick action buttons and the avatar. */
  uiPreferences?: UiPreferences;
  createdAt: string;
  updatedAt: string;
};

export type EtfCurrencyWeight = { currency: string; percent: number };

export type EtfCurrencyProfile = {
  /** The instrument key of the ETF, as used on the Pozycje list. */
  key: string;
  weights: EtfCurrencyWeight[];
  updatedAt: string;
};
