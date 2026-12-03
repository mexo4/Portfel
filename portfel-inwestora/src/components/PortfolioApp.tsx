"use client";

import { keepChosenInstrumentType, suggestExchangeProductType } from "@/lib/instrument-classification";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type ComponentProps } from "react";
import AppWorkspaceShell from "@/components/AppWorkspaceShell";
import AssetModeSelector from "@/components/AssetModeSelector";
import CashModePanel from "@/components/CashModePanel";
import CashShortfallDialog, { type CashQuestion } from "@/components/CashShortfallDialog";
import { addDeposits, CashDeclinedError, findCashShortfalls, findHistoricalShortfalls, getCashMode, getLedgerOperations, getOtherCashBalances, isOnlyRemoval, withCashMode } from "@/lib/cash-mode";
import { FOREX_LOT_SIZE, getCfdQuoteSource, getForexPair } from "@/lib/cfd";
import { useListingVenues } from "@/components/useListingVenues";
import TradeNoticeToast from "@/components/TradeNoticeToast";
import { describeTrade, getUnsavedTradeNotice, type TradeNotice } from "@/lib/trade-notice";
import { attachClosedCfdDetails, getOpenCfdLotPrice, getOpenCfdMetadata, reconcileXtbOpenCfds } from "@/lib/xtb-open-cfd";
import { PortfolioWorkspaceProvider, type PortfolioWorkspaceValue } from "@/components/PortfolioWorkspaceContext";
import {
  AUTO_REFRESH_INTERVAL_MS,
  CRYPTO_AUTO_REFRESH_INTERVAL_MS,
  CRYPTO_UI_ENABLED,
  FALLBACK_FX_RATES,
  FREE_PLAN_ASSET_LIMIT,
  getEntryModeFundType,
  isAssetEntryModeEnabled,
  SEARCH_DEBOUNCE_MS,
  toAssetSearchMode,
} from "@/lib/constants";
import { canAddAsset, canCreatePortfolio, resolveEffectiveEntitlements } from "@/lib/entitlements";
import { parsePortfolioBackup } from "@/lib/portfolio-export";
import { createBaseRateLookup, getBaseRateHistoryFrom, type BaseRateHistory } from "@/lib/base-rate-history";
import {
  ApiError,
  addWatchlistItem,
  applyRefreshedPortfolioAssetSnapshot,
  countAssetsWithoutUsableQuote,
  fetchWatchlist,
  fetchBaseRateHistory,
  fetchFxRates,
  type FxRatesResponse,
  fetchQuotePreview,
  fetchTreasuryBondRedemption,
  fetchTreasuryBondSeries,
  fetchTreasuryBondSwap,
  logoutUser,
  clearManualPortfolioQuote,
  refreshPortfolioQuotesWithProgress,
  removeWatchlistItem,
  requestEmailVerification,
  resolveEtfListingPrice,
  savePortfolioQuoteSnapshots,
  savePortfolioState,
  saveUserProfile,
  searchAssets,
  searchEtfInstruments,
  setManualPortfolioQuote,
} from "@/lib/api";
import {
  applySaleToPortfolio,
  buildAutomaticBondCouponAdjustments,
  canUndoPortfolioSale,
  createInvestmentPortfolio,
  createEmptyRealizedAdjustmentDraft,
  createPortfolioRealizedAdjustment,
  getDuplicatePortfolioName,
  getManualOrderKeys,
  getNextGroupOrder,
  getSortedPortfolioRealizedAdjustments,
  getSortedPortfolioSales,
  normalizePortfolioBook,
  normalizeStoredPortfolioAssets,
  undoPortfolioSale,
} from "@/lib/portfolio-state";
import {
  aggregatePortfolioSummaries,
  convertFromPln,
  getAllPortfolioScopedGroups,
  getOpenTotalsAtCostBase,
  getGroupedPortfolioAssets,
  getPortfolioSummary,
  type PortfolioAssetGroup,
} from "@/lib/pricing";
import { buildCashOperation } from "@/lib/cash-engine";
import {
  clearPortfolioHistoryRequestCache,
  createPortfolioHistoryRequestDescriptor,
  getPortfolioHistoryCached,
  hasPortfolioHistoryInputs,
  type PortfolioHistoryRequest,
} from "@/lib/portfolio-history-client-cache";
import {
  buildCashImpactBuyOperation,
  buildCashImpactSellOperation,
  calculateCashBalances,
  ensurePortfolioCashAccount,
  ensurePortfolioCoreModel,
  getInstrumentTypeForAssetKind,
  getPortfolioInstrumentId,
  setExchangeProductType,
} from "@/lib/operation-engine";
import {
  buildDividendForecast,
  getPortfolioDividends,
  summarizeDividendTotals,
} from "@/lib/dividend-engine";
import {
  getMinimumSearchLength,
  getModeConfig,
  pickBestSearchResult,
} from "@/lib/search";
import { getVerifiedHistoricalFxRate } from "@/lib/fx-quality";
import {
  createAssetId,
  createEmptyDraft,
  getGpwSymbolKey,
  getPortfolioAssetGroupKey,
  normalizeGpwSymbol,
  normalizeSymbol,
} from "@/lib/ticker";
import { getGpwWatchlistCanonicalKey, type WatchlistItem } from "@/lib/watchlist";
import {
  ALL_PORTFOLIOS_ID,
  CUSTOM_PORTFOLIOS_ID,
  arePortfolioScopesEqual,
  getPortfolioScopeSyncAction,
  getPreferredActivePortfolioId,
  getPortfolioScopeIds,
  getPortfolioScopeLabel,
  getWorkspaceReadHref,
  normalizePortfolioScope,
  parsePortfolioScope,
  type PortfolioScopeSelection,
} from "@/lib/portfolio-selection";
import { normalizePortfolioAccountType } from "@/lib/portfolio-account-rules";
import {
  getDefaultOperationTarget,
  isPortfolioOperationTargetCurrent,
  resolvePortfolioOperationTarget,
} from "@/lib/portfolio-operation-target";
import {
  compareImportedBrokerOperations,
  getImportedCommissionMetadata,
  getImportedStatementAccount,
  getImportedStandaloneExpense,
  findImportedInOtherPortfolios,
  getImportedElsewhereMessage,
  getStoredImportedOperationKeys,
  prepareXtbImportOperations,
  requireImportedHistoricalFxRate,
  resolveImportedTradeValuation,
} from "@/lib/xtb-import-valuation";
import {
  getTodayDateInputValue,
  normalizeText,
  round,
  toCurrencyCode,
  toDateInputValue,
} from "@/lib/utils";
import { getUserProfilePersistenceFingerprint } from "@/lib/profile";
import {
  createEmptyTreasuryBondDraft,
  describeTreasuryBondSaleMonth,
  getTreasuryBondDisplayName,
  getTreasuryBondMaturityDate,
  isTreasuryBondCode,
  isTreasuryBondPurchaseDateInIssueWindow,
  normalizeTreasuryBondCode,
} from "@/lib/treasury-bonds";
import { applyEntryVariant, getAssetEntryMode, getHeldInstrumentDraftFields, type AssetEntrySide, type EntryVariant } from "@/lib/asset-entry-prefill";
import type {
  AssetEntryMode,
  AssetDraft,
  AssetQuote,
  AssetSearchMode,
  AssetSearchResult,
  AssetTableSortMode,
  AuthenticatedUser,
  BondRedemptionQuote,
  BondSwapQuote,
  BrokerCode,
  CurrencyCode,
  EtfListing,
  EtfSearchGroup,
  FxRates,
  InvestmentPortfolio,
  InstrumentIdentity,
  PortfolioAsset,
  PortfolioAccount,
  PortfolioBook,
  PortfolioInstrument,
  PortfolioOperation,
  PortfolioAccountConfiguration,
  PortfolioAccountType,
  PortfolioRealizedAdjustment,
  PortfolioSale,
  RealizedAdjustmentDraft,
  TreasuryBondDraft,
  TreasuryBondQuote,
  TreasuryBondSeries,
  UserProfile,
  WealthItem,
} from "@/types/portfolio";

// Route-specific workspaces (broker parsers, profile tools, bond forms and
// dividend views) do not belong in the dashboard's first client chunk.
const AddAssetForm = dynamic<ComponentProps<typeof import("@/components/AddAssetForm").default>>(() => import("@/components/AddAssetForm"));
const BrokerImportPanel = dynamic(() => import("@/components/BrokerImportPanel"));
const PortfolioChooser = dynamic<ComponentProps<typeof import("@/components/PortfolioChooser").default>>(() => import("@/components/PortfolioChooser"));
const SecuritySettingsPanel = dynamic(() => import("@/components/SecuritySettingsPanel"));
const ChangePasswordPanel = dynamic(() => import("@/components/ChangePasswordPanel"));
const PortfolioIncomeWorkspace = dynamic(
  () => import("@/components/PortfolioIncomeWorkspace")
);
const DividendCashWorkspace = dynamic<ComponentProps<typeof import("@/components/DividendCashWorkspace").default>>(
  () => import("@/components/DividendCashWorkspace")
);
const PortfolioAccountManagement = dynamic<ComponentProps<typeof import("@/components/PortfolioAccountManagement").default>>(
  () => import("@/components/PortfolioAccountManagement")
);
const AccountPreferencesPanel = dynamic<ComponentProps<typeof import("@/components/AccountPreferencesPanel").default>>(() => import("@/components/AccountPreferencesPanel"));
const SettingsSectionNav = dynamic(() => import("@/components/SettingsSectionNav"));
const RealizedAdjustmentsPanel = dynamic<ComponentProps<typeof import("@/components/RealizedAdjustmentsPanel").default>>(
  () => import("@/components/RealizedAdjustmentsPanel")
);
const PortfolioSummary = dynamic(() => import("@/components/PortfolioSummary"));
const OperationsHistory = dynamic<ComponentProps<typeof import("@/components/OperationsHistory").default>>(() => import("@/components/OperationsHistory"));
const TreasuryBondForm = dynamic<ComponentProps<typeof import("@/components/TreasuryBondForm").default>>(() => import("@/components/TreasuryBondForm"));
const UserProfilePanel = dynamic<ComponentProps<typeof import("@/components/UserProfilePanel").default>>(() => import("@/components/UserProfilePanel"));
const PrivacyDataPanel = dynamic<ComponentProps<typeof import("@/components/PrivacyDataPanel").default>>(() => import("@/components/PrivacyDataPanel"));
const WealthWorkspace = dynamic(() => import("@/components/WealthWorkspace"));
import type { ImportedBrokerOperation } from "@/lib/import-operations";
import { createDateFormat } from "@/lib/regional-format";
import useRegionalSettings from "@/components/useRegionalSettings";
import { DEFAULT_SECURITY_SETTINGS, type AccountSecuritySettings } from "@/lib/security-settings";
import IdleLogout from "@/components/IdleLogout";

type PortfolioAppProps = {
  account: AuthenticatedUser;
  isAdmin?: boolean;
  initialAssets: PortfolioAsset[];
  initialSales: PortfolioSale[];
  initialRealizedAdjustments: PortfolioRealizedAdjustment[];
  initialPortfolios?: InvestmentPortfolio[];
  initialActivePortfolioId?: string;
  initialPortfolioRevision: number;
  initialProfile: UserProfile;
  children?: ReactNode;
};

type PortfolioWorkspaceState = {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
};

type PendingPortfolioSave = {
  book: PortfolioBook;
  fingerprint: string;
};

const SAVE_DEBOUNCE_MS = 250;
const ASSET_SORT_MODE_STORAGE_KEY = "portfolio.assetTableSortMode";
const ASSET_SORT_MODE_EVENT = "mexo:asset-sort-mode-change";
let assetSortModeMemory: AssetTableSortMode = "manual";
const subscribeAssetSortMode = (listener: () => void) => {
  window.addEventListener("storage", listener);
  window.addEventListener(ASSET_SORT_MODE_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(ASSET_SORT_MODE_EVENT, listener);
  };
};
const getAssetSortModeSnapshot = (): AssetTableSortMode => {
  try {
    const stored = window.localStorage.getItem(ASSET_SORT_MODE_STORAGE_KEY);
    if (isAssetTableSortMode(stored)) assetSortModeMemory = stored;
  } catch {
    // Storage can be disabled in private/restricted browser contexts.
  }
  return assetSortModeMemory;
};
const getAssetSortModeServerSnapshot = (): AssetTableSortMode => "manual";
const getPortfolioSaveFingerprint = (book: PortfolioBook) =>
  JSON.stringify(book, (key, value) => (key === "updatedAt" ? undefined : value));

const getQuoteSnapshotPayload = (
  portfolios: InvestmentPortfolio[],
  refreshedAssetIds?: ReadonlySet<string>
) =>
  portfolios.flatMap((portfolio) =>
    portfolio.assets
      .filter(
        (asset) =>
          asset.priceSource !== "MANUAL" &&
          (!refreshedAssetIds || refreshedAssetIds.has(asset.id)) &&
          typeof asset.latestPrice === "number" &&
          Number.isFinite(asset.latestPrice) &&
          asset.latestPrice > 0
      )
      .map((asset) => ({
        portfolioId: portfolio.id,
        assetId: asset.id,
        latestPrice: asset.latestPrice!,
        latestPriceDate: asset.latestPriceDate,
        latestPriceMarketTimestamp: asset.latestPriceMarketTimestamp,
        latestPriceFetchedAt: asset.latestPriceFetchedAt,
        previousClose: asset.previousClose,
        lastUpdatedAt: asset.lastUpdatedAt,
        marketCurrency: asset.marketCurrency,
        provider: asset.provider,
        providerId: asset.providerId,
        priceScale: asset.priceScale,
        instrumentType: asset.instrumentType,
      }))
  );

const createDraftFromMode = (mode: AssetSearchMode): AssetDraft => {
  const config = getModeConfig(mode);
  const baseDraft = createEmptyDraft(config.kind);

  return {
    ...baseDraft,
    kind: config.kind,
    purchaseDate: getTodayDateInputValue(),
    provider: config.provider,
    purchaseCurrency: config.purchaseCurrency,
    marketCurrency: config.marketCurrency,
    positionDirection: "LONG",
    contractMultiplierInput: "",
  };
};

const createCashDepositId = () => `cash-shortfall-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const toErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const formatBondUnitPriceInput = (value: number) => String(round(value, 2));
const isGpwMode = (mode: AssetSearchMode) => mode === "stock-gpw";
const normalizeSymbolForMode = (symbol: string, mode: AssetSearchMode) => {
  if (!isGpwMode(mode)) {
    return normalizeSymbol(symbol);
  }

  return normalizeGpwSymbol(symbol);
};
const getComparableSymbolForMode = (symbol: string, mode: AssetSearchMode) => {
  if (!isGpwMode(mode)) {
    return normalizeSymbol(symbol);
  }

  return getGpwSymbolKey(symbol);
};
const getResolvedResultSymbolForMode = (
  currentSymbol: string,
  resultSymbol: string,
  mode: AssetSearchMode
) => {
  const normalizedResultSymbol = normalizeSymbolForMode(resultSymbol, mode);

  if (!isGpwMode(mode)) {
    return normalizedResultSymbol;
  }

  const normalizedCurrentSymbol = normalizeSymbolForMode(currentSymbol, mode);

  if (
    normalizedCurrentSymbol &&
    getComparableSymbolForMode(normalizedCurrentSymbol, mode) ===
      getComparableSymbolForMode(normalizedResultSymbol, mode)
  ) {
    return normalizedCurrentSymbol;
  }

  return normalizedResultSymbol;
};
const shouldRetryQuoteRequest = (mode: AssetSearchMode) => !isGpwMode(mode);
const doesQuoteProviderRequireProviderId = (kind: AssetDraft["kind"]) => kind === "etf";

/**
 * ETF discovery and quote resolution are deliberately independent. A selected
 * listing may be safe to save even when EODHD has no current quote yet, but a
 * hand-entered bare ticker must not be promoted to an ETF identity.
 */
const hasStableEtfListingIdentity = (
  identity: InstrumentIdentity | undefined,
  marketCurrencyConfirmed: boolean | undefined
) => {
  if (!identity?.ticker || !identity.name || identity.instrumentType !== "ETF") {
    return false;
  }

  if (identity.figi) {
    return true;
  }

  const hasVenue = Boolean(identity.exchangeCode || identity.exchange || identity.mic);
  return hasVenue && Boolean(identity.currency || marketCurrencyConfirmed);
};

const getDraftQuotePreviewRequest = (draft: AssetDraft, mode: AssetSearchMode) => {
  const normalizedSymbol = normalizeSymbolForMode(draft.symbol, mode);
  const trimmedName = draft.name.trim();

  if (!normalizedSymbol || !trimmedName || !draft.provider) {
    return null;
  }

  // A CFD is quoted only from its own source, never as a share with the same letters.
  const instrumentType = draft.instrumentType === "CFD" ? ("CFD" as const) : undefined;
  if (instrumentType && !getCfdQuoteSource({ instrumentType, symbol: normalizedSymbol })) {
    return null;
  }

  if (doesQuoteProviderRequireProviderId(draft.kind) && !draft.providerId) {
    return null;
  }

  return {
    symbol: normalizedSymbol,
    kind: draft.kind,
    marketCurrency: draft.marketCurrency,
    provider: draft.provider,
    providerId: draft.providerId,
    priceScale: draft.priceScale,
    instrumentType,
    requestKey: [
      instrumentType ?? "",
      normalizedSymbol,
      draft.kind,
      draft.marketCurrency,
      draft.provider,
      draft.providerId ?? "",
      draft.priceScale ?? "",
    ].join("|"),
  };
};
const isAssetTableSortMode = (value: string | null): value is AssetTableSortMode =>
  value === "manual" ||
  value === "value-desc" ||
  value === "value-asc" ||
  value === "profit-desc" ||
  value === "loss-asc" ||
  value === "profit-percent-desc" ||
  value === "profit-percent-asc" ||
  value === "daily-gain-desc" ||
  value === "daily-loss-asc";

const getTrackedCurrencies = (
  assets: PortfolioAsset[],
  portfolios: InvestmentPortfolio[],
  draft: AssetDraft,
  realizedAdjustmentDraft: RealizedAdjustmentDraft,
  wealthItems: WealthItem[],
  presentationCurrency: CurrencyCode
) =>
  Array.from(
    new Set(
      [
        "PLN",
        presentationCurrency,
        draft.purchaseCurrency,
        draft.marketCurrency,
        realizedAdjustmentDraft.currency,
        ...assets.flatMap((asset) => [
          asset.purchaseCurrency,
          asset.purchasePriceCurrency,
          asset.marketCurrency,
        ]),
        ...portfolios.flatMap((portfolio) =>
          portfolio.assets.flatMap((asset) => [
            asset.purchaseCurrency,
            asset.purchasePriceCurrency,
            asset.marketCurrency,
          ])
        ),
        ...portfolios.flatMap((portfolio) => [
          portfolio.baseCurrency,
          ...(portfolio.accounts ?? []).map((account) => account.currency),
          ...(portfolio.operations ?? []).flatMap((operation) => [
            operation.currency,
            typeof operation.metadata.targetCurrency === "string"
              ? operation.metadata.targetCurrency
              : undefined,
          ]),
        ]),
        ...portfolios.flatMap((portfolio) =>
          portfolio.realizedAdjustments.map((adjustment) => adjustment.currency)
        ),
        ...wealthItems.map((item) => item.currency),
      ]
        .map((code) => toCurrencyCode(code))
        .filter(Boolean)
    )
  ).sort();

const getFxRateToPlnSnapshot = (
  currency: CurrencyCode,
  rates: FxRates
): number | undefined => {
  const normalizedCurrency = toCurrencyCode(currency, "PLN");

  if (normalizedCurrency === "PLN") {
    return 1;
  }

  const fallbackRates: FxRates = FALLBACK_FX_RATES;
  const rate = rates[normalizedCurrency] ?? fallbackRates[normalizedCurrency];

  return typeof rate === "number" && Number.isFinite(rate) && rate > 0
    ? rate
    : undefined;
};

const fetchHistoricalFxRates = async (
  codes: Array<string | undefined>,
  date: string
): Promise<FxRatesResponse> => {
  const normalizedCodes = Array.from(
    new Set(codes.map((code) => toCurrencyCode(code, "PLN")).filter(Boolean))
  );

  if (normalizedCodes.every((code) => code === "PLN")) {
    return { rates: { PLN: 1 }, quality: { PLN: { status: "confirmed", source: "nbp", asOf: date } }, fetchedAt: new Date().toISOString() };
  }

  try {
    return await fetchFxRates(normalizedCodes, date, true);
  } catch {
    const quality = Object.fromEntries(
      normalizedCodes.map((code) => [code, { status: "unavailable" as const, source: "unavailable", asOf: null }])
    );
    return { rates: { PLN: 1 }, quality, fetchedAt: new Date().toISOString() };
  }
};

const getImportedOperationType = (
  operation: ImportedBrokerOperation
): PortfolioOperation["operationType"] =>
  operation.operationType ?? (operation.side === "buy" ? "BUY" : operation.side === "sell" ? "SELL" : "CUSTOM");

const getImportedPositionDirection = (operation: ImportedBrokerOperation) =>
  operation.positionDirection === "SHORT" ? "SHORT" : "LONG";

const getImportedPositionEffect = (operation: ImportedBrokerOperation) => {
  if (operation.positionEffect) return operation.positionEffect;
  return getImportedOperationType(operation) === "SELL" ? "CLOSE" : "OPEN";
};

const sanitizeImportIdPart = (value: string) =>
  normalizeSymbol(value).replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96);

const getStableImportKeyHash = (value: string) => {
  let hash = 2166136261;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return (hash >>> 0).toString(36);
};

const getImportedOperationId = (
  portfolioId: string,
  operation: ImportedBrokerOperation
) => {
  const key =
    operation.importKey ||
    operation.brokerOperationId ||
    [
      operation.rawTime,
      operation.rawType,
      operation.accountNumber,
      operation.symbol,
      operation.amount,
      operation.rowNumber,
    ]
      .filter(Boolean)
      .join(":");

  const sourceKey = key || String(operation.rowNumber);
  const readableKey = sanitizeImportIdPart(sourceKey).slice(0, 48) || "row";

  return `${portfolioId}:operation:import:${readableKey}-${getStableImportKeyHash(sourceKey)}`;
};

const normalizeImportedBroker = (broker: string | undefined): BrokerCode => {
  const normalizedBroker = normalizeSymbol(broker ?? "").replace(/[^A-Z0-9]/g, "");

  if (normalizedBroker === "XTB") return "XTB";
  if (normalizedBroker === "IBKR" || normalizedBroker === "INTERACTIVEBROKERS") return "IBKR";
  if (normalizedBroker === "DEGIRO") return "DEGIRO";
  if (normalizedBroker === "TRADING212") return "TRADING212";
  if (normalizedBroker === "REVOLUT") return "REVOLUT";
  if (normalizedBroker === "MBANK") return "MBANK";
  if (normalizedBroker === "BOS" || normalizedBroker === "BOSSA") return "BOS";
  if (normalizedBroker === "SANTANDER") return "SANTANDER";
  if (normalizedBroker === "BINANCE") return "BINANCE";
  if (normalizedBroker === "BYBIT") return "BYBIT";
  if (normalizedBroker === "KRAKEN") return "KRAKEN";

  return "OTHER";
};

const getImportedBrokerLabel = (broker: BrokerCode) =>
  broker === "OTHER" ? "Broker" : broker;

const getImportedAccountId = (
  portfolioId: string,
  broker: BrokerCode,
  accountNumber: string | undefined,
  currency: string | undefined
) => {
  const normalizedCurrency = toCurrencyCode(currency, "PLN");
  const normalizedAccountNumber = accountNumber?.trim() || normalizedCurrency;

  return `${portfolioId}:account:${broker.toLowerCase()}:${sanitizeImportIdPart(normalizedAccountNumber)}:${normalizedCurrency}`;
};

const createImportedAccount = ({
  portfolioId,
  broker,
  accountNumber,
  currency,
  now,
}: {
  portfolioId: string;
  broker: BrokerCode;
  accountNumber?: string;
  currency: string;
  now: string;
}): PortfolioAccount => {
  const normalizedCurrency = toCurrencyCode(currency, "PLN");
  const normalizedAccountNumber = accountNumber?.trim();

  return {
    id: getImportedAccountId(
      portfolioId,
      broker,
      normalizedAccountNumber,
      normalizedCurrency
    ),
    portfolioId,
    name: normalizedAccountNumber
      ? `${getImportedBrokerLabel(broker)} ${normalizedCurrency} ${normalizedAccountNumber}`
      : `${getImportedBrokerLabel(broker)} ${normalizedCurrency}`,
    kind: "cash",
    broker,
    currency: normalizedCurrency,
    isDefault: false,
    metadata: {
      broker,
      accountNumber: normalizedAccountNumber,
      imported: true,
    },
    createdAt: now,
    updatedAt: now,
  };
};

const upsertImportedAccount = (
  accounts: PortfolioAccount[],
  portfolioId: string,
  broker: BrokerCode,
  accountNumber: string | undefined,
  currency: string | undefined,
  now: string
) => {
  const normalizedCurrency = toCurrencyCode(currency, "PLN");
  const id = getImportedAccountId(portfolioId, broker, accountNumber, normalizedCurrency);

  if (accounts.some((account) => account.id === id)) {
    return accounts;
  }

  return [
    ...accounts,
    createImportedAccount({
      portfolioId,
      broker,
      accountNumber,
      currency: normalizedCurrency,
      now,
    }),
  ];
};

const isImportedOperationDuplicate = (
  operation: ImportedBrokerOperation,
  operationId: string,
  existingOperationIds: Set<string>,
  existingImportKeys: Set<string>
) => {
  if (existingOperationIds.has(operationId)) {
    return true;
  }

  return [operation.importKey, ...(operation.legacyImportKeys ?? [])]
    .filter((key): key is string => Boolean(key?.trim()))
    .some((key) => existingImportKeys.has(key));
};

const upsertImportedInstrument = (
  instruments: PortfolioInstrument[],
  portfolioId: string,
  operation: ImportedBrokerOperation,
  now: string
) => {
  const marketCurrency = toCurrencyCode(operation.marketCurrency ?? operation.currency, "PLN");

  if (!operation.symbol) {
    return {
      instruments,
      instrumentId: null,
    };
  }

  const instrumentId = getPortfolioInstrumentId(portfolioId, {
    kind: operation.kind,
    symbol: operation.symbol,
    instrumentType: operation.instrumentType,
    positionDirection: operation.positionDirection,
  });

  if (instruments.some((instrument) => instrument.id === instrumentId)) {
    return {
      instruments,
      instrumentId,
    };
  }

  return {
    instruments: [
      ...instruments,
      {
        id: instrumentId,
        portfolioId,
        type: operation.instrumentType ?? getInstrumentTypeForAssetKind(operation.kind),
        assetKind: operation.kind,
        symbol: operation.symbol,
        name: operation.name || operation.symbol,
        marketCurrency,
        provider: operation.provider,
        providerId: operation.providerId,
        isin: operation.isin,
        priceScale: operation.priceScale,
        metadata: {
          imported: true,
          importSource: operation.broker ?? "broker",
          brokerSymbol: operation.rawSymbol,
          positionDirection: getImportedPositionDirection(operation),
          contractMultiplier: operation.contractMultiplier,
        },
        createdAt: now,
        updatedAt: now,
      } satisfies PortfolioInstrument,
    ],
    instrumentId,
  };
};

const getImportedOperationMetadata = (
  operation: ImportedBrokerOperation,
  targetAccountId?: string
) => {
  const operationType = getImportedOperationType(operation);
  const isDividend = operationType === "DIVIDEND";

  return {
    kind: isDividend ? "dividend" : "cash",
    cashImpact: true,
    importSource: operation.broker ?? "broker",
    importKey: operation.importKey,
    brokerOperationId: operation.brokerOperationId,
    brokerOperationType: operation.rawType,
    brokerRawTime: operation.rawTime,
    brokerSymbol: operation.rawSymbol,
    marketCurrency: operation.marketCurrency,
    cashCurrency: operation.cashCurrency,
    cashAmount: operation.cashAmount,
    marketAmount: operation.marketAmount,
    declaredCurrency: operation.declaredCurrency,
    autoFxConversion: operation.autoFxConversion,
    brokerFxSpreadRate: operation.brokerFxSpreadRate,
    accountNumber: operation.accountNumber,
    sourceAccountNumber: operation.sourceAccountNumber,
    targetAccountNumber: operation.targetAccountNumber,
    sourceCurrency: operation.sourceCurrency,
    targetCurrency: operation.targetCurrency,
    targetAmount: operation.targetAmount,
    targetAccountId,
    grossAmount: operation.grossAmount,
    netAmount: operation.netAmount ?? operation.amount,
    dividendPerShare: operation.dividendPerShare,
    withholdingTax: isDividend ? operation.tax ?? 0 : undefined,
    domesticTax: 0,
    exDividendDate: isDividend ? operation.date : undefined,
    recordDate: isDividend ? operation.date : undefined,
    paymentDate: isDividend ? operation.date : undefined,
    country: isDividend ? (operation.cashCurrency === "PLN" ? "PL" : "Nie ustawiono") : undefined,
    legacyImportKeys: operation.legacyImportKeys,
    consumedSourceImportKeys: operation.consumedSourceImportKeys,
    ...getImportedCommissionMetadata(operation),
    instrumentType: operation.instrumentType,
    positionDirection: getImportedPositionDirection(operation),
    positionEffect: getImportedPositionEffect(operation),
    contractMultiplier: operation.contractMultiplier,
    financing: operation.financing,
    counterpartyAccountNumber: operation.counterpartyAccountNumber,
  };
};

const buildImportedPortfolioOperation = ({
  portfolioId,
  accountId,
  targetAccountId,
  instrumentId,
  operation,
  now,
}: {
  portfolioId: string;
  accountId: string;
  targetAccountId?: string;
  instrumentId: string | null;
  operation: ImportedBrokerOperation;
  now: string;
}): PortfolioOperation => {
  const operationType = getImportedOperationType(operation);
  const isTrade = operationType === "BUY" || operationType === "SELL";
  const marketCurrency = toCurrencyCode(operation.marketCurrency ?? operation.currency, "PLN");
  const cashCurrency = toCurrencyCode(
    operation.cashCurrency ?? operation.accountCurrency ?? operation.currency,
    "PLN"
  );
  const marketAmount =
    operation.marketAmount ??
    (operation.quantity > 0 && operation.price > 0 ? operation.quantity * operation.price : 0);
  const cashAmount = operation.cashAmount ?? operation.amount ?? operation.transactionValue ?? 0;
  const hasAutomaticBrokerConversion =
    isTrade &&
    operation.positionDirection !== "SHORT" &&
    operation.instrumentType !== "CFD" &&
    operation.autoFxConversion === true &&
    marketCurrency !== cashCurrency &&
    marketAmount > 0 &&
    cashAmount > 0;
  const operationCurrency = toCurrencyCode(
    hasAutomaticBrokerConversion
      ? marketCurrency
      : isTrade || operationType === "DIVIDEND"
        ? operation.cashCurrency ?? operation.accountCurrency ?? operation.currency
      : operation.currency,
    "PLN"
  );
  const amount =
    operationType === "DIVIDEND"
      ? operation.grossAmount ?? operation.amount ?? 0
      : hasAutomaticBrokerConversion
        ? marketAmount
        : isTrade
          ? cashAmount
      : operation.amount ?? operation.transactionValue ?? 0;
  const createdAt = new Date(
    Date.parse(now) + Math.max(0, operation.rowNumber) * 10
  ).toISOString();

  return {
    id: getImportedOperationId(portfolioId, operation),
    portfolioId,
    accountId,
    assetId: instrumentId,
    operationType,
    quantity: operation.quantity > 0 ? operation.quantity : null,
    price: operation.price > 0 ? operation.price : null,
    currency: operationCurrency,
    exchangeRate:
      typeof operation.exchangeRate === "number" && Number.isFinite(operation.exchangeRate)
        ? operation.exchangeRate
        : null,
    fee: operation.fee ?? 0,
    tax: operation.tax ?? 0,
    amount: round(amount, 6),
    date: toDateInputValue(operation.date),
    notes: operation.rawType
      ? `Import ${getImportedBrokerLabel(normalizeImportedBroker(operation.broker))}: ${operation.rawType}`
      : "Import brokera",
    metadata: {
      ...getImportedOperationMetadata(operation, targetAccountId),
      autoFxTradeNormalized: hasAutomaticBrokerConversion,
      cashImpact:
        operation.instrumentType === "CFD" || operation.positionDirection === "SHORT"
          ? false
          : true,
    },
    createdAt,
    updatedAt: createdAt,
  };
};

const buildAutomaticBrokerConversionOperation = (
  tradeOperation: PortfolioOperation,
  sourceOperation: ImportedBrokerOperation
): PortfolioOperation | null => {
  if (
    (tradeOperation.operationType !== "BUY" && tradeOperation.operationType !== "SELL") ||
    sourceOperation.autoFxConversion !== true ||
    sourceOperation.instrumentType === "CFD" ||
    sourceOperation.positionDirection === "SHORT"
  ) {
    return null;
  }

  const marketCurrency = toCurrencyCode(
    sourceOperation.marketCurrency ?? sourceOperation.currency,
    "PLN"
  );
  const cashCurrency = toCurrencyCode(
    sourceOperation.cashCurrency ?? sourceOperation.accountCurrency ?? sourceOperation.currency,
    "PLN"
  );
  const marketAmount =
    sourceOperation.marketAmount ??
    (sourceOperation.quantity > 0 && sourceOperation.price > 0
      ? sourceOperation.quantity * sourceOperation.price
      : 0);
  const cashAmount =
    sourceOperation.cashAmount ?? sourceOperation.amount ?? sourceOperation.transactionValue ?? 0;

  if (marketCurrency === cashCurrency || marketAmount <= 0 || cashAmount <= 0) {
    return null;
  }

  const isBuy = tradeOperation.operationType === "BUY";
  const sourceCurrency = isBuy ? cashCurrency : marketCurrency;
  const sourceAmount = isBuy ? cashAmount : marketAmount;
  const targetCurrency = isBuy ? marketCurrency : cashCurrency;
  const targetAmount = isBuy ? marketAmount : cashAmount;
  const createdAt = new Date(
    Date.parse(tradeOperation.createdAt) + (isBuy ? -1 : 1)
  ).toISOString();

  return {
    id: `${tradeOperation.id}:auto-fx`,
    portfolioId: tradeOperation.portfolioId,
    accountId: tradeOperation.accountId,
    assetId: null,
    operationType: "CONVERSION",
    quantity: null,
    price: null,
    currency: sourceCurrency,
    exchangeRate: null,
    fee: 0,
    tax: 0,
    amount: round(sourceAmount, 6),
    date: tradeOperation.date,
    notes: "Automatyczne przewalutowanie brokera",
    metadata: {
      kind: "cash",
      cashImpact: true,
      importSource: sourceOperation.broker ?? "broker",
      autoFxConversion: true,
      autoFxForOperationId: tradeOperation.id,
      brokerFxSpreadRate: sourceOperation.brokerFxSpreadRate,
      targetAccountId: tradeOperation.accountId,
      targetCurrency,
      targetAmount: round(targetAmount, 6),
      accountNumber: sourceOperation.accountNumber,
    },
    createdAt,
    updatedAt: createdAt,
  };
};

const applyBrokerRealizedResult = (
  sale: PortfolioSale,
  operation: ImportedBrokerOperation
): PortfolioSale => {
  if (typeof operation.realizedProfitLoss !== "number" || !Number.isFinite(operation.realizedProfitLoss)) {
    return sale;
  }

  const resultCurrency = toCurrencyCode(operation.accountCurrency ?? operation.currency, sale.realizedValueCurrency ?? "PLN");

  return {
    ...sale,
    realizedInvestedValue:
      typeof operation.purchaseValue === "number" && Number.isFinite(operation.purchaseValue)
        ? round(operation.purchaseValue, 6)
        : sale.realizedInvestedValue,
    realizedProceedsValue:
      typeof operation.saleValue === "number" && Number.isFinite(operation.saleValue)
        ? round(operation.saleValue, 6)
        : sale.realizedProceedsValue,
    realizedProfitLossValue: round(operation.realizedProfitLoss, 6),
    realizedValueCurrency: resultCurrency,
    realizedInvestedPln:
      resultCurrency === "PLN" &&
      typeof operation.purchaseValue === "number" &&
      Number.isFinite(operation.purchaseValue)
        ? round(operation.purchaseValue)
        : sale.realizedInvestedPln,
    realizedProceedsPln:
      resultCurrency === "PLN" &&
      typeof operation.saleValue === "number" &&
      Number.isFinite(operation.saleValue)
        ? round(operation.saleValue)
        : sale.realizedProceedsPln,
    realizedProfitLossPln:
      resultCurrency === "PLN" ? round(operation.realizedProfitLoss) : sale.realizedProfitLossPln,
  };
};

const buildInitialPortfolioBook = ({
  initialAssets,
  initialSales,
  initialRealizedAdjustments,
  initialPortfolios,
  initialActivePortfolioId,
}: Pick<
  PortfolioAppProps,
  | "initialAssets"
  | "initialSales"
  | "initialRealizedAdjustments"
  | "initialPortfolios"
  | "initialActivePortfolioId"
>) =>
  normalizePortfolioBook(
    initialPortfolios && initialPortfolios.length > 0
      ? {
          portfolios: initialPortfolios,
          activePortfolioId: initialActivePortfolioId,
        }
      : {
          assets: initialAssets,
          sales: initialSales,
          realizedAdjustments: initialRealizedAdjustments,
        }
  );

export default function PortfolioApp({
  account,
  isAdmin = false,
  initialAssets,
  initialSales,
  initialRealizedAdjustments,
  initialPortfolios,
  initialActivePortfolioId,
  initialPortfolioRevision,
  initialProfile,
  children,
}: PortfolioAppProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const initialPortfolioBook = useMemo(
    () =>
      buildInitialPortfolioBook({
        initialAssets,
        initialSales,
        initialRealizedAdjustments,
        initialPortfolios,
        initialActivePortfolioId,
      }),
    [
      initialActivePortfolioId,
      initialAssets,
      initialPortfolios,
      initialRealizedAdjustments,
      initialSales,
    ]
  );
  const initialActivePortfolio =
    initialPortfolioBook.portfolios.find(
      (portfolio) => portfolio.id === initialPortfolioBook.activePortfolioId
    ) ?? initialPortfolioBook.portfolios[0];
  const portfoliosRef = useRef<InvestmentPortfolio[]>(initialPortfolioBook.portfolios);
  const activePortfolioIdRef = useRef(initialPortfolioBook.activePortfolioId);
  const portfolioRevisionRef = useRef(initialPortfolioRevision);
  const lastPersistedPortfolioBookRef = useRef<PortfolioBook>(initialPortfolioBook);
  const lastPersistedPortfolioRevisionRef = useRef(initialPortfolioRevision);
  const fxRatesRef = useRef<FxRates>(FALLBACK_FX_RATES);
  const workspaceRef = useRef<PortfolioWorkspaceState>({
    assets: normalizeStoredPortfolioAssets(initialActivePortfolio.assets),
    sales: getSortedPortfolioSales(initialActivePortfolio.sales),
    realizedAdjustments: getSortedPortfolioRealizedAdjustments(
      initialActivePortfolio.realizedAdjustments
    ),
  });
  const isSwitchingPortfolioRef = useRef(false);
  const portfolioSaveTimerRef = useRef<number | null>(null);
  const pendingPortfolioSaveRef = useRef<PendingPortfolioSave | null>(null);
  const portfolioSavePromiseRef = useRef<Promise<void> | null>(null);
  const inFlightPortfolioSaveFingerprintRef = useRef<string | null>(null);
  // The server-rendered book is already durable. Without this initial
  // fingerprint, the first client mount schedules a needless full PUT of the
  // complete portfolio even when the user has changed nothing.
  const lastSavedPortfolioFingerprintRef = useRef<string | null>(
    getPortfolioSaveFingerprint(initialPortfolioBook)
  );
  const ignoredPortfolioSaveFingerprintRef = useRef<string | null>(null);
  const quoteOnlyPortfolioFingerprintRef = useRef<string | null>(null);
  const initialWorkspaceFingerprintRef = useRef<string | null>(null);
  const hasCommittedInitialWorkspaceRef = useRef(false);
  const hasInitializedPortfolioPersistenceRef = useRef(false);
  const lastPersistedProfileFingerprintRef = useRef(
    getUserProfilePersistenceFingerprint(initialProfile)
  );
  const quoteRefreshSeqRef = useRef({ all: 0, crypto: 0 });
  const quoteRefreshPendingRef = useRef(0);
  const quoteRefreshInFlightRef = useRef<Promise<void> | null>(null);
  const quoteRequestSeqRef = useRef(0);
  const manualPriceMutationRef = useRef(false);
  const lastPreviewRequestKeyRef = useRef("");
  const isManualSymbolRef = useRef(false);
  const assetAddInFlightRef = useRef(false);
  const lastAutoBondPriceRef = useRef(100);
  const [portfolios, setPortfolios] = useState<InvestmentPortfolio[]>(
    () => initialPortfolioBook.portfolios
  );
  // Kept here: the server's account data does not change while the app moves between pages.
  const [security, setSecurity] = useState<AccountSecuritySettings>(() => account.security ?? DEFAULT_SECURITY_SETTINGS);
  const [profile, setProfile] = useState<UserProfile>(() => initialProfile);
  const { displayCurrency, isReady: isRegionalFormatReady } = useRegionalSettings(profile.uiPreferences);
  const [activePortfolioId, setActivePortfolioId] = useState(
    initialPortfolioBook.activePortfolioId
  );
  const [assets, setAssets] = useState<PortfolioAsset[]>(() =>
    normalizeStoredPortfolioAssets(initialActivePortfolio.assets)
  );
  const [sales, setSales] = useState<PortfolioSale[]>(() =>
    getSortedPortfolioSales(initialActivePortfolio.sales)
  );
  const [entryMode, setEntryMode] = useState<AssetEntryMode>("stock-global");
  const [searchMode, setSearchMode] = useState<AssetSearchMode>("stock-global");
  const [draft, setDraft] = useState<AssetDraft>(() => createDraftFromMode("stock-global"));
  // Which of the three transaction forms is open; it survives the reset after a saved transaction.
  const [entryVariant, setEntryVariant] = useState<EntryVariant>("asset");
  const entryVariantRef = useRef<EntryVariant>("asset");
  // The open question about missing cash, with the way to answer it.
  const [cashQuestion, setCashQuestion] = useState<(CashQuestion & { answer: (addDeposit: boolean) => void }) | null>(null);
  const [bondDraft, setBondDraft] = useState<TreasuryBondDraft>(() =>
    createEmptyTreasuryBondDraft()
  );
  const [bondSeries, setBondSeries] = useState<TreasuryBondSeries | null>(null);
  const [bondQuote, setBondQuote] = useState<TreasuryBondQuote | null>(null);
  const [bondRedemptionPreview, setBondRedemptionPreview] =
    useState<BondRedemptionQuote | null>(null);
  const [bondSwapPreview, setBondSwapPreview] = useState<BondSwapQuote | null>(null);
  const [results, setResults] = useState<AssetSearchResult[]>([]);
  const [etfResultGroups, setEtfResultGroups] = useState<EtfSearchGroup[]>([]);
  const [lastAddedResult, setLastAddedResult] = useState<AssetSearchResult | null>(null);
  const [watchlistItems, setWatchlistItems] = useState<WatchlistItem[]>([]);
  const [filter, setFilter] = useState("");
  const assetSortMode = useSyncExternalStore(
    subscribeAssetSortMode,
    getAssetSortModeSnapshot,
    getAssetSortModeServerSnapshot
  );
  const setAssetSortMode = useCallback((nextMode: AssetTableSortMode) => {
    assetSortModeMemory = nextMode;
    try {
      window.localStorage.setItem(ASSET_SORT_MODE_STORAGE_KEY, nextMode);
    } catch {
      // Keep the selection for this page session even if persistent storage is unavailable.
    }
    window.dispatchEvent(new Event(ASSET_SORT_MODE_EVENT));
  }, []);
  const [fxRates, setFxRates] = useState<FxRates>(FALLBACK_FX_RATES);
  // The rates at the previous session, for today's change of holdings in another currency.
  const [previousFxRates, setPreviousFxRates] = useState<Partial<FxRates>>({});
  const [verifiedFxCurrencies, setVerifiedFxCurrencies] = useState<CurrencyCode[]>(["PLN"]);
  const [fxQualityNote, setFxQualityNote] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSavingPortfolio, setIsSavingPortfolio] = useState(false);
  const [isPortfolioMutationPending, setIsPortfolioMutationPending] = useState(false);
  const operationTargetPortfolioIdRef = useRef("");
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isSendingVerification, setIsSendingVerification] = useState(false);
  const [isQuoteLoading, setIsQuoteLoading] = useState(false);
  const [isManualPricePending, setIsManualPricePending] = useState(false);
  const [manualPriceError, setManualPriceError] = useState<string | null>(null);
  const [isAssetAddPending, setIsAssetAddPending] = useState(false);
  const [isWatchlistTogglePending, setIsWatchlistTogglePending] = useState(false);
  const [isWatchlistLoading, setIsWatchlistLoading] = useState(true);
  const [watchlistReadError, setWatchlistReadError] = useState(false);
  const [isBondLoading, setIsBondLoading] = useState(false);
  const [isBondRedemptionLoading, setIsBondRedemptionLoading] = useState(false);
  const [isBondSwapLoading, setIsBondSwapLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [assetSuccess, setAssetSuccess] = useState<string | null>(null);
  // An instrument taken from a holding keeps its identity: while the form still shows it, the
  // search must not replace it with its own best match.
  const [prefilledInstrument, setPrefilledInstrument] = useState<{ query: string; symbol: string } | null>(null);
  const isPrefilledDraft = prefilledInstrument !== null && draft.query === prefilledInstrument.query && draft.symbol === prefilledInstrument.symbol;
  const [assetSearchFocusKey, setAssetSearchFocusKey] = useState(0);
  const assetSearchFocusSeqRef = useRef(0);
  const appliedAssetEntryRef = useRef("");
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [watchlistError, setWatchlistError] = useState<string | null>(null);
  const [bondError, setBondError] = useState<string | null>(null);
  const [bondSuccess, setBondSuccess] = useState<string | null>(null);
  const [tradeNotice, setTradeNotice] = useState<TradeNotice | null>(null);
  const closeTradeNotice = useCallback(() => setTradeNotice(null), []);
  /** Called after the trade has been saved. */
  const announceTrade = useCallback((trade: Parameters<typeof describeTrade>[0]) => {
    setTradeNotice({ ...describeTrade(trade), id: Date.now() });
  }, []);
  const tradeCommitInFlightRef = useRef(false);
  const [bondRedemptionError, setBondRedemptionError] = useState<string | null>(null);
  const [bondSwapError, setBondSwapError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [fxError, setFxError] = useState<string | null>(null);
  const [verificationMessage, setVerificationMessage] = useState<string | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [verificationPreviewUrl, setVerificationPreviewUrl] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<string>();
  const [fxUpdatedAt, setFxUpdatedAt] = useState<string>();
  const [refreshRevision, setRefreshRevision] = useState(0);
  const watchlistKeys = useMemo(
    () => new Set(watchlistItems.map((item) => item.canonicalKey)),
    [watchlistItems]
  );
  const [realizedAdjustments, setRealizedAdjustments] = useState<PortfolioRealizedAdjustment[]>(
    () => getSortedPortfolioRealizedAdjustments(initialActivePortfolio.realizedAdjustments)
  );
  const [realizedAdjustmentDraft, setRealizedAdjustmentDraft] =
    useState<RealizedAdjustmentDraft>(() => createEmptyRealizedAdjustmentDraft());
  const [realizedAdjustmentError, setRealizedAdjustmentError] = useState<string | null>(null);
  const activePortfolio =
    portfolios.find((portfolio) => portfolio.id === activePortfolioId) ?? portfolios[0];
  // `portfolio=all` is URL state only.  It is deliberately never copied into
  // activePortfolioId or into a saved portfolio book.
  const portfolioIds = useMemo(() => portfolios.map(({ id }) => id), [portfolios]);
  const portfolioScope = useMemo(
    () => parsePortfolioScope(searchParams, portfolioIds),
    [portfolioIds, searchParams]
  );
  const pendingPortfolioScopeRef = useRef<PortfolioScopeSelection | null>(null);
  const lastObservedPortfolioScopeRef = useRef(portfolioScope);
  const currentPortfolioScopeRef = useRef(portfolioScope);
  const currentPathnameRef = useRef(pathname);
  const currentSearchParamsRef = useRef(searchParams);
  const currentRouteKey = `${pathname}?${searchParams.toString()}`;
  const currentRouteKeyRef = useRef(currentRouteKey);
  const lastObservedRouteKeyRef = useRef(currentRouteKey);
  const expectedRouteKeyRef = useRef<string | null>(null);
  const portfolioNavigationGenerationRef = useRef(0);
  // Update these before browser events or async callbacks can observe a newly
  // committed route, so a delayed portfolio save never navigates from a stale
  // render closure.
  useLayoutEffect(() => {
    currentPathnameRef.current = pathname;
    currentSearchParamsRef.current = searchParams;
    currentRouteKeyRef.current = currentRouteKey;
    currentPortfolioScopeRef.current = portfolioScope;
  }, [currentRouteKey, pathname, portfolioScope, searchParams]);
  const selectedPortfolioIds = useMemo(
    () => getPortfolioScopeIds(portfolioScope, portfolioIds),
    [portfolioIds, portfolioScope]
  );
  const selectedPortfolios = useMemo(() => {
    const selectedIds = new Set(selectedPortfolioIds);
    return portfolios.filter(({ id }) => selectedIds.has(id));
  }, [portfolios, selectedPortfolioIds]);
  const operationScopeKey = `${portfolioScope.mode}:${selectedPortfolioIds.join(",")}`;
  const [operationTargetSelection, setOperationTargetSelection] = useState({
    scopeKey: "",
    portfolioId: "",
  });
  // With a single portfolio in the scope there is nothing to choose: it is the target.
  const operationTargetPortfolioId = operationTargetSelection.scopeKey === operationScopeKey && operationTargetSelection.portfolioId
    ? operationTargetSelection.portfolioId
    : getDefaultOperationTarget(selectedPortfolioIds);
  const selectedPortfolioIdsRef = useRef(selectedPortfolioIds);
  const operationScopeKeyRef = useRef(operationScopeKey);
  useLayoutEffect(() => {
    selectedPortfolioIdsRef.current = selectedPortfolioIds;
    operationScopeKeyRef.current = operationScopeKey;
    operationTargetPortfolioIdRef.current = operationTargetPortfolioId;
  }, [operationScopeKey, operationTargetPortfolioId, selectedPortfolioIds]);
  const handleOperationTargetChange = useCallback((portfolioId: string) => {
    const isAllowed = selectedPortfolioIdsRef.current.includes(portfolioId);
    const nextId = isAllowed ? portfolioId : "";
    operationTargetPortfolioIdRef.current = nextId;
    setOperationTargetSelection({
      scopeKey: operationScopeKeyRef.current,
      portfolioId: nextId,
    });
    setSyncError(null);
  }, []);
  const portfolioScopeLabel = useMemo(
    () => getPortfolioScopeLabel(portfolioScope, portfolios),
    [portfolioScope, portfolios]
  );
  // Backward-compatible aggregate flag used by existing read-only analytics.
  const isAllPortfoliosSelected = portfolioScope.mode !== "SINGLE";
  const isAllRealPortfoliosSelected = portfolioScope.mode === "ALL";
  const activePortfolioBaseCurrency = toCurrencyCode(activePortfolio?.baseCurrency, "PLN");
  const presentationCurrency = toCurrencyCode(
    searchParams.get("currency") ?? (displayCurrency === "portfolio" ? undefined : displayCurrency),
    activePortfolioBaseCurrency
  );
  // Backward-compatible alias: consumers use this for display only. Writes
  // and transaction defaults use activePortfolioBaseCurrency instead.
  const activeBaseCurrency = presentationCurrency;
  const selectedPortfolioId = portfolioScope.mode === "ALL"
    ? ALL_PORTFOLIOS_ID
    : portfolioScope.mode === "CUSTOM"
      ? CUSTOM_PORTFOLIOS_ID
      : portfolioScope.portfolioId;
  const replacePortfolioContextQuery = useCallback(
    (
      nextSelection: PortfolioScopeSelection,
      nextCurrency = activeBaseCurrency,
      navigation: "push" | "replace" = "replace"
    ) => {
      const nextParams = new URLSearchParams(currentSearchParamsRef.current.toString());
      nextParams.delete("portfolios");

      const normalizedSelection = normalizePortfolioScope(nextSelection, portfolioIds);

      if (normalizedSelection.mode === "ALL") {
        nextParams.set("portfolio", "all");
        nextParams.set("currency", toCurrencyCode(nextCurrency, activePortfolioBaseCurrency));
      } else if (normalizedSelection.mode === "SINGLE") {
        nextParams.set("portfolio", normalizedSelection.portfolioId);
        nextParams.set("currency", toCurrencyCode(nextCurrency, activePortfolioBaseCurrency));
      } else {
        nextParams.set("portfolio", "custom");
        nextParams.set("portfolios", normalizedSelection.portfolioIds.join(","));
        nextParams.set("currency", toCurrencyCode(nextCurrency, activePortfolioBaseCurrency));
      }

      const query = nextParams.toString();
      const nextPathname = currentPathnameRef.current;
      const href = query ? `${nextPathname}?${query}` : nextPathname;
      const currentHref = currentRouteKeyRef.current;

      pendingPortfolioScopeRef.current = arePortfolioScopesEqual(
        normalizedSelection,
        currentPortfolioScopeRef.current,
        portfolioIds
      ) ? null : normalizedSelection;

      if (href === currentHref) {
        if (expectedRouteKeyRef.current) {
          expectedRouteKeyRef.current = null;
          portfolioNavigationGenerationRef.current += 1;
        }
        return;
      }

      // A later explicit route update supersedes any async selection intent
      // that has not yet completed. The expected URL distinguishes this
      // navigation from browser back/forward or a link the user clicked.
      portfolioNavigationGenerationRef.current += 1;
      expectedRouteKeyRef.current = href;
      router[navigation](href, { scroll: false });
    },
    [activeBaseCurrency, activePortfolioBaseCurrency, portfolioIds, router]
  );

  useEffect(() => {
    const handlePopState = () => {
      portfolioNavigationGenerationRef.current += 1;
      pendingPortfolioScopeRef.current = null;
      expectedRouteKeyRef.current = null;
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (lastObservedRouteKeyRef.current === currentRouteKey) return;

    lastObservedRouteKeyRef.current = currentRouteKey;
    if (expectedRouteKeyRef.current === currentRouteKey) {
      expectedRouteKeyRef.current = null;
      return;
    }

    const pendingScope = pendingPortfolioScopeRef.current;
    const currentScope = currentPortfolioScopeRef.current;
    if (
      pendingScope &&
      arePortfolioScopesEqual(currentScope, pendingScope, portfolioIds)
    ) {
      // The scope has landed; a concurrent tab/path transition should not
      // invalidate a selection that is already reflected in the URL.
      pendingPortfolioScopeRef.current = null;
      expectedRouteKeyRef.current = null;
      return;
    }
    if (
      pendingScope &&
      arePortfolioScopesEqual(
        currentScope,
        lastObservedPortfolioScopeRef.current,
        portfolioIds
      )
    ) {
      // Workspace-tab navigation preserves the current URL scope. Keep a
      // pending portfolio selection alive so it can complete on the new path.
      return;
    }

    // A different route than the one we initiated is a real navigation (link,
    // back/forward, or another app action), so older async selection work must
    // not later replace it.
    expectedRouteKeyRef.current = null;
    pendingPortfolioScopeRef.current = null;
    portfolioNavigationGenerationRef.current += 1;
  }, [currentRouteKey, portfolioIds]);
  const allPortfolioAssets = useMemo(
    () => selectedPortfolios.flatMap((portfolio) => portfolio.assets),
    [selectedPortfolios]
  );
  const allPortfolioSales = useMemo(
    () => selectedPortfolios.flatMap((portfolio) => portfolio.sales),
    [selectedPortfolios]
  );
  const allPortfolioRealizedAdjustments = useMemo(
    () => selectedPortfolios.flatMap((portfolio) => portfolio.realizedAdjustments),
    [selectedPortfolios]
  );
  const displayedAssets = isAllPortfoliosSelected ? allPortfolioAssets : assets;
  const displayedSales = isAllPortfoliosSelected ? allPortfolioSales : sales;
  const displayedRealizedAdjustments = isAllPortfoliosSelected
    ? allPortfolioRealizedAdjustments
    : realizedAdjustments;
  const trackedCurrencies = useMemo(
    () =>
      getTrackedCurrencies(
        displayedAssets,
        selectedPortfolios,
        draft,
        realizedAdjustmentDraft,
        profile.wealthItems,
        presentationCurrency
      ),
    [displayedAssets, draft, presentationCurrency, profile.wealthItems, realizedAdjustmentDraft, selectedPortfolios]
  );
  const trackedCurrenciesKey = trackedCurrencies.join("|");
  const trackedCurrenciesForRefresh = useMemo(
    () => (trackedCurrenciesKey ? trackedCurrenciesKey.split("|") : []),
    [trackedCurrenciesKey]
  );
  const draftQuotePreviewRequest = useMemo(
    () => getDraftQuotePreviewRequest(draft, searchMode),
    [draft, searchMode]
  );
  // In a view in another currency than złoty each purchase is costed at that currency's rate of its
  // own day, so the past rates from the earliest purchase are loaded.
  const viewedAssets = useMemo(
    () => (isAllPortfoliosSelected ? selectedPortfolios.flatMap((portfolio) => portfolio.assets) : assets),
    [assets, isAllPortfoliosSelected, selectedPortfolios]
  );
  const baseRateHistoryFrom = activeBaseCurrency !== "PLN" ? getBaseRateHistoryFrom(viewedAssets) : null;
  const [baseRateHistory, setBaseRateHistory] = useState<BaseRateHistory | null>(null);
  useEffect(() => {
    if (!baseRateHistoryFrom) return;
    let cancelled = false;
    fetchBaseRateHistory(activeBaseCurrency, baseRateHistoryFrom)
      .then((response) => { if (!cancelled) setBaseRateHistory({ code: activeBaseCurrency, from: baseRateHistoryFrom, points: response.points }); })
      // Without them the cost falls back to today's rate, as before.
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activeBaseCurrency, baseRateHistoryFrom]);
  const baseRateAt = useMemo(
    () => (baseRateHistory && baseRateHistory.code === activeBaseCurrency ? createBaseRateLookup(baseRateHistory.points) : undefined),
    [activeBaseCurrency, baseRateHistory]
  );
  const valuedGroups = useMemo(() => {
    if (!isAllPortfoliosSelected) {
      return getGroupedPortfolioAssets(assets, fxRates, activeBaseCurrency, previousFxRates, baseRateAt);
    }

    // Deliberately group each portfolio independently. A bare ticker is not a
    // global identity and a shared ticker must stay attributable to its owner.
    return getAllPortfolioScopedGroups(selectedPortfolios, fxRates, activeBaseCurrency, previousFxRates, baseRateAt);
  }, [activeBaseCurrency, assets, baseRateAt, fxRates, isAllPortfoliosSelected, previousFxRates, selectedPortfolios]);
  const groupedAssets = useListingVenues(valuedGroups);
  const effectiveRealizedAdjustments = useMemo(() => {
    const automaticBondCoupons = isAllPortfoliosSelected
      ? selectedPortfolios.flatMap((portfolio) => {
          const corePortfolio = ensurePortfolioCoreModel(portfolio);
          return buildAutomaticBondCouponAdjustments(
            corePortfolio.assets,
            corePortfolio.sales,
            corePortfolio.accountType
          );
        })
      : buildAutomaticBondCouponAdjustments(
          displayedAssets,
          displayedSales,
          activePortfolio?.accountType
        );

    return getSortedPortfolioRealizedAdjustments([
      ...displayedRealizedAdjustments,
      ...automaticBondCoupons,
    ]);
  }, [
    activePortfolio?.accountType,
    displayedAssets,
    displayedRealizedAdjustments,
    displayedSales,
    isAllPortfoliosSelected,
    selectedPortfolios,
  ]);
  const portfolioHistoryPrefetchDescriptor = useMemo(() => {
    const payload: PortfolioHistoryRequest = isAllPortfoliosSelected
      ? {
          assets: displayedAssets,
          sales: displayedSales,
          realizedAdjustments: effectiveRealizedAdjustments,
          operations: [],
          accounts: [],
          benchmarks: [],
          portfolioScopes: selectedPortfolios.map((portfolio) => ({
            portfolioId: portfolio.id,
            accountType: portfolio.accountType,
            assets: portfolio.assets,
            sales: portfolio.sales,
            realizedAdjustments: portfolio.realizedAdjustments,
            operations: portfolio.operations ?? [],
            accounts: portfolio.accounts ?? [],
          })),
          presentationCurrency: activeBaseCurrency,
        }
      : {
          assets: displayedAssets,
          sales: displayedSales,
          realizedAdjustments: effectiveRealizedAdjustments,
          operations: activePortfolio?.operations ?? [],
          accounts: activePortfolio?.accounts ?? [],
          accountType: activePortfolio?.accountType,
          benchmarks: activePortfolio?.benchmarks ?? [],
          presentationCurrency: activeBaseCurrency,
        };

    return createPortfolioHistoryRequestDescriptor({
      userId: account.id,
      refreshRevision,
      payload,
    });
  }, [
    account.id,
    activeBaseCurrency,
    activePortfolio?.accountType,
    activePortfolio?.accounts,
    activePortfolio?.benchmarks,
    activePortfolio?.operations,
    displayedAssets,
    displayedSales,
    effectiveRealizedAdjustments,
    isAllPortfoliosSelected,
    refreshRevision,
    selectedPortfolios,
  ]);
  useEffect(() => {
    if (!hasPortfolioHistoryInputs(portfolioHistoryPrefetchDescriptor.payload)) return;

    let cancelled = false;
    let idleCallbackId: number | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const runPrefetch = () => {
      if (cancelled) return;
      void getPortfolioHistoryCached(portfolioHistoryPrefetchDescriptor).catch(() => {
        // Prefetch is opportunistic; the visible chart owns its normal error UI.
      });
    };
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

    if (idleWindow.requestIdleCallback) {
      // Warm the shared chart-history cache shortly after the workspace paints,
      // so opening Wykresy cannot beat a long idle-only prefetch on busy devices.
      idleCallbackId = idleWindow.requestIdleCallback(runPrefetch, { timeout: 100 });
    } else {
      timeoutId = setTimeout(runPrefetch, 80);
    }

    return () => {
      cancelled = true;
      if (idleCallbackId !== null) idleWindow.cancelIdleCallback?.(idleCallbackId);
      if (timeoutId !== null) clearTimeout(timeoutId);
    };
  }, [portfolioHistoryPrefetchDescriptor]);
  const getFreePlanAssetLimitError = (
    nextAssetGroups = new Set(assets.map(getPortfolioAssetGroupKey)).size + 1
  ) => {
    const currentAssetGroups = new Set(assets.map(getPortfolioAssetGroupKey)).size;
    return nextAssetGroups > currentAssetGroups && !canAddAsset(account, currentAssetGroups)
      ? `Obecny limit planu wynosi ${FREE_PLAN_ASSET_LIMIT} pozycji na portfel. Twoje zapisane dane pozostają dostępne.`
      : null;
  };
  const activePortfolioForEngine = useMemo(
    () =>
      activePortfolio
        ? ensurePortfolioCoreModel({
            ...activePortfolio,
            assets,
            sales,
            realizedAdjustments,
          })
        : null,
    [activePortfolio, assets, realizedAdjustments, sales]
  );
  const resolveCurrentOperationTarget = useCallback(() => {
    const resolution = resolvePortfolioOperationTarget({
      portfolios: portfoliosRef.current,
      selectedPortfolioIds: selectedPortfolioIdsRef.current,
      isAggregate: currentPortfolioScopeRef.current.mode !== "SINGLE",
      targetPortfolioId: operationTargetPortfolioIdRef.current,
      activePortfolioId: activePortfolioIdRef.current,
    });
    if (!resolution.ok) {
      setSyncError(
        resolution.reason === "TARGET_REQUIRED"
          ? "Wybierz portfel docelowy przed zapisaniem operacji."
          : "Wybrany portfel nie należy już do aktualnego zakresu. Wybierz go ponownie."
      );
      return null;
    }
    if (
      currentPortfolioScopeRef.current.mode === "SINGLE" &&
      activePortfolioForEngine?.id === resolution.portfolio.id
    ) {
      return activePortfolioForEngine;
    }
    return ensurePortfolioCoreModel(resolution.portfolio);
  }, [activePortfolioForEngine]);
  const getCurrentOperationTarget = useCallback(
    (targetPortfolioId: string, expectedScopeKey: string) => {
      const isAggregate = currentPortfolioScopeRef.current.mode !== "SINGLE";
      const currentTargetId = isAggregate
        ? operationTargetPortfolioIdRef.current
        : activePortfolioIdRef.current;
      if (
        !isPortfolioOperationTargetCurrent({
          targetPortfolioId,
          currentTargetPortfolioId: currentTargetId,
          targetPortfolioIds: selectedPortfolioIdsRef.current,
          originalScopeKey: expectedScopeKey,
          currentScopeKey: operationScopeKeyRef.current,
        })
      ) {
        throw new Error(
          "Zakres lub portfel docelowy zmienił się przed zapisem. Sprawdź formularz i spróbuj ponownie."
        );
      }
      const portfolio = portfoliosRef.current.find(
        (candidate) => candidate.id === targetPortfolioId
      );
      if (!portfolio) throw new Error("Portfel docelowy nie jest już dostępny.");
      if (!isAggregate && activePortfolioForEngine?.id === targetPortfolioId) {
        return activePortfolioForEngine;
      }
      return ensurePortfolioCoreModel(portfolio);
    },
    [activePortfolioForEngine]
  );
  const activePortfolioDividends = useMemo(
    () => {
      if (isAllPortfoliosSelected) {
        return selectedPortfolios.flatMap((portfolio) =>
          getPortfolioDividends(ensurePortfolioCoreModel(portfolio), fxRates)
        );
      }

      return activePortfolioForEngine
        ? getPortfolioDividends(activePortfolioForEngine, fxRates)
        : [];
    },
    [activePortfolioForEngine, fxRates, isAllPortfoliosSelected, selectedPortfolios]
  );
  const activeDividendForecast = useMemo(
    () => buildDividendForecast(activePortfolioDividends),
    [activePortfolioDividends]
  );
  const activeDividendTotals = useMemo(
    () => summarizeDividendTotals(activePortfolioDividends, activeBaseCurrency, fxRates),
    [activeBaseCurrency, activePortfolioDividends, fxRates]
  );
  const activeDividendYtd = useMemo(() => {
    const year = getTodayDateInputValue().slice(0, 4);

    return convertFromPln(
      activePortfolioDividends
        .filter((dividend) => dividend.paymentDate.slice(0, 4) === year)
        .reduce((total, dividend) => total + dividend.netAmountPln, 0),
      activeBaseCurrency,
      fxRates
    );
  }, [activeBaseCurrency, activePortfolioDividends, fxRates]);
  const activeDividendMonth = useMemo(() => {
    const month = getTodayDateInputValue().slice(0, 7);

    return convertFromPln(
      activePortfolioDividends
        .filter((dividend) => dividend.paymentDate.slice(0, 7) === month)
        .reduce((total, dividend) => total + dividend.netAmountPln, 0),
      activeBaseCurrency,
      fxRates
    );
  }, [activeBaseCurrency, activePortfolioDividends, fxRates]);
  const activeDividendAnnualIncome = useMemo(
    () =>
      convertFromPln(
        activeDividendForecast.annualIncomePln,
        activeBaseCurrency,
        fxRates
      ),
    [activeBaseCurrency, activeDividendForecast.annualIncomePln, fxRates]
  );

  const requireConcretePortfolioSelection = useCallback(() => {
    if (!isAllPortfoliosSelected) {
      return true;
    }

    setSyncError("Wybierz konkretny portfel przed dodaniem lub zmianą danych.");
    return false;
  }, [isAllPortfoliosSelected]);

  const handlePortfolioCoreModelChange = useCallback(
    (nextPortfolio: InvestmentPortfolio) => {
      if (!portfoliosRef.current.some((portfolio) => portfolio.id === nextPortfolio.id)) {
        setSyncError("Nie znaleziono portfela docelowego dla operacji gotówkowej.");
        return;
      }
      const now = new Date().toISOString();
      setSyncError(null);
      const nextPortfolios = portfoliosRef.current.map((portfolio) =>
          portfolio.id === nextPortfolio.id
            ? {
                ...portfolio,
                accounts: nextPortfolio.accounts,
                instruments: nextPortfolio.instruments,
                operations: nextPortfolio.operations,
                updatedAt: now,
            }
            : portfolio
      );
      portfoliosRef.current = nextPortfolios;
      setPortfolios(nextPortfolios);
    },
    []
  );

  const applyPortfolioBook = useCallback(
    (nextPortfolios: InvestmentPortfolio[], nextActivePortfolioId: string) => {
      portfoliosRef.current = nextPortfolios;
      activePortfolioIdRef.current = nextActivePortfolioId;
      setPortfolios(nextPortfolios);
      setActivePortfolioId(nextActivePortfolioId);
    },
    []
  );

  const replaceWorkspace = useCallback((nextWorkspace: PortfolioWorkspaceState) => {
    const normalizedWorkspace: PortfolioWorkspaceState = {
      assets: normalizeStoredPortfolioAssets(nextWorkspace.assets),
      sales: getSortedPortfolioSales(nextWorkspace.sales),
      realizedAdjustments: getSortedPortfolioRealizedAdjustments(
        nextWorkspace.realizedAdjustments
      ),
    };

    // Persistence and background refreshes read this ref before React commits state.
    workspaceRef.current = normalizedWorkspace;
    setAssets(normalizedWorkspace.assets);
    setSales(normalizedWorkspace.sales);
    setRealizedAdjustments(normalizedWorkspace.realizedAdjustments);

    return normalizedWorkspace;
  }, []);

  const updateWorkspaceAssets = useCallback(
    (updater: (currentAssets: PortfolioAsset[]) => PortfolioAsset[]) =>
      replaceWorkspace({
        ...workspaceRef.current,
        assets: updater(workspaceRef.current.assets),
      }),
    [replaceWorkspace]
  );

  const applyManualQuoteToPortfolio = useCallback(
    (
      portfolioId: string,
      assetIds: ReadonlySet<string>,
      update: (asset: PortfolioAsset) => PortfolioAsset
    ) => {
      const nextPortfolios = portfoliosRef.current.map((portfolio) =>
        portfolio.id === portfolioId
          ? {
              ...portfolio,
              assets: portfolio.assets.map((asset) =>
                assetIds.has(asset.id) ? update(asset) : asset
              ),
            }
          : portfolio
      );
      portfoliosRef.current = nextPortfolios;
      setPortfolios(nextPortfolios);

      const nextBook: PortfolioBook = {
        schemaVersion: 2,
        portfolios: nextPortfolios,
        activePortfolioId: activePortfolioIdRef.current,
      };
      // Quote snapshots are persisted separately from source-of-truth
      // portfolio state. Suppress a full portfolio write for this cache-only
      // mutation, just as for provider quote refreshes.
      quoteOnlyPortfolioFingerprintRef.current = getPortfolioSaveFingerprint(nextBook);
      if (activePortfolioIdRef.current === portfolioId) {
        const updatedPortfolio = nextPortfolios.find((portfolio) => portfolio.id === portfolioId);
        if (updatedPortfolio) {
          replaceWorkspace({ ...workspaceRef.current, assets: updatedPortfolio.assets });
        }
      }
    },
    [replaceWorkspace]
  );

  const handleUpdateManualPrice = useCallback(
    async (group: PortfolioAssetGroup, price: number, currency: CurrencyCode) => {
      const portfolioId = activePortfolioIdRef.current;
      if (isAllPortfoliosSelected) {
        throw new Error("Wybierz konkretny portfel, aby ustawić własną wycenę.");
      }
      if (manualPriceMutationRef.current) {
        throw new Error("Trwa już aktualizacja ceny tej pozycji.");
      }
      const assetIds = group.lots.map((lot) => lot.id);
      if (assetIds.length === 0) throw new Error("Nie znaleziono zakupów tej pozycji.");

      manualPriceMutationRef.current = true;
      setIsManualPricePending(true);
      setManualPriceError(null);
      try {
        const response = await setManualPortfolioQuote({ portfolioId, assetIds, price, currency });
        const assetIdSet = new Set(assetIds);
        applyManualQuoteToPortfolio(portfolioId, assetIdSet, (asset) => ({
          ...asset,
          latestPrice: price,
          latestPriceDate: response.priceDate,
          latestPriceFetchedAt: response.updatedAt,
          latestPriceMarketTimestamp: undefined,
          previousClose: undefined,
          lastUpdatedAt: response.updatedAt,
          marketCurrency: currency,
          priceSource: "MANUAL",
        }));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Nie udało się zapisać ręcznej ceny.";
        setManualPriceError(message);
        throw error;
      } finally {
        manualPriceMutationRef.current = false;
        setIsManualPricePending(false);
      }
    },
    [applyManualQuoteToPortfolio, isAllPortfoliosSelected]
  );

  const handleClearManualPrice = useCallback(
    async (group: PortfolioAssetGroup) => {
      const portfolioId = activePortfolioIdRef.current;
      if (isAllPortfoliosSelected) {
        throw new Error("Wybierz konkretny portfel, aby usunąć ręczną wycenę.");
      }
      if (manualPriceMutationRef.current) {
        throw new Error("Trwa już aktualizacja ceny tej pozycji.");
      }
      const assetIds = group.lots.map((lot) => lot.id);
      if (assetIds.length === 0) throw new Error("Nie znaleziono zakupów tej pozycji.");

      manualPriceMutationRef.current = true;
      setIsManualPricePending(true);
      setManualPriceError(null);
      try {
        const response = await clearManualPortfolioQuote({ portfolioId, assetIds });
        const assetIdSet = new Set(assetIds);
        const fallbackByAssetId = new Map(
          response.restoredSnapshots.map((item) => [item.assetId, item.snapshot])
        );
        applyManualQuoteToPortfolio(portfolioId, assetIdSet, (asset) => {
          const fallback = fallbackByAssetId.get(asset.id);
          return {
            ...asset,
            latestPrice: fallback?.latestPrice,
            latestPriceDate: fallback?.latestPriceDate,
            latestPriceMarketTimestamp: fallback?.latestPriceMarketTimestamp,
            latestPriceFetchedAt: fallback?.latestPriceFetchedAt,
            previousClose: fallback?.previousClose,
            lastUpdatedAt: fallback?.lastUpdatedAt,
            marketCurrency: fallback?.marketCurrency ?? asset.marketCurrency,
            provider: fallback?.provider ?? asset.provider,
            providerId: fallback?.providerId ?? asset.providerId,
            priceScale: fallback?.priceScale ?? asset.priceScale,
            instrumentType: keepChosenInstrumentType(asset.instrumentType, fallback?.instrumentType),
            priceSource: "AUTOMATIC",
          };
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Nie udało się usunąć ręcznej ceny.";
        setManualPriceError(message);
        throw error;
      } finally {
        manualPriceMutationRef.current = false;
        setIsManualPricePending(false);
      }
    },
    [applyManualQuoteToPortfolio, isAllPortfoliosSelected]
  );

  const updateWorkspaceSales = useCallback(
    (updater: (currentSales: PortfolioSale[]) => PortfolioSale[]) =>
      replaceWorkspace({
        ...workspaceRef.current,
        sales: updater(workspaceRef.current.sales),
      }),
    [replaceWorkspace]
  );

  const updateWorkspaceRealizedAdjustments = useCallback(
    (updater: (
      currentAdjustments: PortfolioRealizedAdjustment[]
    ) => PortfolioRealizedAdjustment[]) =>
      replaceWorkspace({
        ...workspaceRef.current,
        realizedAdjustments: updater(workspaceRef.current.realizedAdjustments),
      }),
    [replaceWorkspace]
  );

  const applyPersistedPortfolioBook = useCallback(
    (
      portfolioBook: PortfolioBook,
      portfolioRevision: number,
      preferredActivePortfolioId?: string
    ) => {
      const normalizedBook = normalizePortfolioBook(portfolioBook);
      const nextActivePortfolioId = getPreferredActivePortfolioId(
        portfolioScope,
        preferredActivePortfolioId ?? normalizedBook.activePortfolioId,
        normalizedBook.portfolios.map(({ id }) => id)
      );
      const nextActivePortfolio = normalizedBook.portfolios.find(
        (portfolio) => portfolio.id === nextActivePortfolioId
      ) ?? normalizedBook.portfolios[0];
      const nextWorkspace = {
        assets: normalizeStoredPortfolioAssets(nextActivePortfolio.assets),
        sales: getSortedPortfolioSales(nextActivePortfolio.sales),
        realizedAdjustments: getSortedPortfolioRealizedAdjustments(
          nextActivePortfolio.realizedAdjustments
        ),
      };

      portfolioRevisionRef.current = portfolioRevision;
      lastPersistedPortfolioBookRef.current = normalizedBook;
      lastPersistedPortfolioRevisionRef.current = portfolioRevision;
      applyPortfolioBook(normalizedBook.portfolios, nextActivePortfolio.id);
      replaceWorkspace(nextWorkspace);
    },
    [applyPortfolioBook, portfolioScope, replaceWorkspace]
  );

  const commitActivePortfolioSnapshot = useCallback(
    (portfolioList: InvestmentPortfolio[]) => {
      const now = new Date().toISOString();
      const workspace = workspaceRef.current;
      return portfolioList.map((portfolio) =>
        portfolio.id === activePortfolioIdRef.current
          ? {
              ...portfolio,
              assets: normalizeStoredPortfolioAssets(workspace.assets),
              sales: getSortedPortfolioSales(workspace.sales),
              realizedAdjustments: getSortedPortfolioRealizedAdjustments(
                workspace.realizedAdjustments
              ),
              updatedAt: now,
            }
          : portfolio
      );
    },
    []
  );

  const portfolioSummaries = useMemo(
    () =>
      portfolios.map((portfolio) => {
        const corePortfolio = ensurePortfolioCoreModel(portfolio);
        const portfolioEffectiveAdjustments = getSortedPortfolioRealizedAdjustments([
          ...corePortfolio.realizedAdjustments,
          ...buildAutomaticBondCouponAdjustments(
            corePortfolio.assets,
            corePortfolio.sales,
            corePortfolio.accountType
          ),
        ]);
        return {
          portfolio,
          summary: getPortfolioSummary(
            corePortfolio.assets,
            corePortfolio.sales,
            portfolioEffectiveAdjustments,
            fxRates,
            toCurrencyCode(corePortfolio.baseCurrency, "PLN"),
            calculateCashBalances(
              getLedgerOperations(corePortfolio),
              corePortfolio.accounts ?? []
            )
          ),
        };
      }),
    [fxRates, portfolios]
  );
  const selectedPortfolioSummaries = useMemo(() => {
    const selectedIds = new Set(selectedPortfolioIds);
    return portfolioSummaries.filter(({ portfolio }) => selectedIds.has(portfolio.id));
  }, [portfolioSummaries, selectedPortfolioIds]);

  const flushPortfolioSave = useCallback(async () => {
    if (portfolioSavePromiseRef.current) {
      return portfolioSavePromiseRef.current;
    }

    const savePromise = (async () => {
      setIsSavingPortfolio(true);

      try {
        while (pendingPortfolioSaveRef.current) {
          const nextSave = pendingPortfolioSaveRef.current;
          pendingPortfolioSaveRef.current = null;
          inFlightPortfolioSaveFingerprintRef.current = nextSave.fingerprint;

          try {
            const savedPortfolio = await savePortfolioState({
              portfolios: nextSave.book.portfolios,
              activePortfolioId: nextSave.book.activePortfolioId,
              portfolioRevision: portfolioRevisionRef.current,
            });
            const savedBook: PortfolioBook = {
              schemaVersion: 2,
              portfolios: savedPortfolio.portfolios,
              activePortfolioId: savedPortfolio.activePortfolioId,
            };
            portfolioRevisionRef.current = savedPortfolio.portfolioRevision;
            lastPersistedPortfolioBookRef.current = normalizePortfolioBook(savedBook);
            lastPersistedPortfolioRevisionRef.current = savedPortfolio.portfolioRevision;
            lastSavedPortfolioFingerprintRef.current = nextSave.fingerprint;
          } catch (error) {
            let restoredFromConflict = false;

            if (error instanceof ApiError && error.status === 409) {
              const payload = error.payload;

              if (
                payload &&
                typeof payload === "object" &&
                Array.isArray((payload as { portfolios?: unknown }).portfolios) &&
                typeof (payload as { activePortfolioId?: unknown }).activePortfolioId === "string" &&
                typeof (payload as { portfolioRevision?: unknown }).portfolioRevision === "number"
              ) {
                const conflictPayload = payload as {
                  portfolios: InvestmentPortfolio[];
                  activePortfolioId: string;
                  portfolioRevision: number;
                };
                const serverBook: PortfolioBook = {
                  schemaVersion: 2,
                  portfolios: conflictPayload.portfolios,
                  activePortfolioId: conflictPayload.activePortfolioId,
                };
                const preferredActivePortfolioId = getPreferredActivePortfolioId(
                  portfolioScope,
                  activePortfolioIdRef.current,
                  serverBook.portfolios.map(({ id }) => id)
                );
                const reconciledUiBook: PortfolioBook = {
                  ...serverBook,
                  activePortfolioId: preferredActivePortfolioId,
                };

                pendingPortfolioSaveRef.current = null;
                // The server book is the conflict baseline. Ignore the
                // route-preserving local selection fingerprint once so the
                // persistence effect does not immediately retry the same
                // conflicting full-book write in a loop.
                ignoredPortfolioSaveFingerprintRef.current = getPortfolioSaveFingerprint(reconciledUiBook);
                lastSavedPortfolioFingerprintRef.current = getPortfolioSaveFingerprint(serverBook);
                applyPersistedPortfolioBook(
                  serverBook,
                  conflictPayload.portfolioRevision,
                  preferredActivePortfolioId
                );
                restoredFromConflict = true;
              }
            }

            if (!restoredFromConflict && !pendingPortfolioSaveRef.current) {
              pendingPortfolioSaveRef.current = nextSave;
            }
            throw error;
          } finally {
            inFlightPortfolioSaveFingerprintRef.current = null;
          }
        }

        setSyncError(null);
      } catch (error) {
        setSyncError(toErrorMessage(error, "Nie udało się zapisać portfela."));
        throw error;
      } finally {
        setIsSavingPortfolio(false);
        portfolioSavePromiseRef.current = null;
      }
    })();

    portfolioSavePromiseRef.current = savePromise;
    return savePromise;
  }, [applyPersistedPortfolioBook, portfolioScope]);

  // Closing or reloading while a change is still on its way would lose it. The waiting save is
  // sent at once and the browser asks before leaving.
  useEffect(() => {
    const keepUnsavedChanges = (event: BeforeUnloadEvent) => {
      if (!pendingPortfolioSaveRef.current && !portfolioSavePromiseRef.current) return;
      if (portfolioSaveTimerRef.current !== null) {
        window.clearTimeout(portfolioSaveTimerRef.current);
        portfolioSaveTimerRef.current = null;
      }
      void flushPortfolioSave().catch(() => undefined);
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", keepUnsavedChanges);
    return () => window.removeEventListener("beforeunload", keepUnsavedChanges);
  }, [flushPortfolioSave]);

  const queuePortfolioSave = useCallback(
    (nextBook: PortfolioBook, immediate = false) => {
      const fingerprint = getPortfolioSaveFingerprint(nextBook);
      const ignoredFingerprint = ignoredPortfolioSaveFingerprintRef.current;

      if (ignoredFingerprint === fingerprint) {
        return Promise.resolve();
      }

      if (ignoredFingerprint) {
        ignoredPortfolioSaveFingerprintRef.current = null;
      }

      const pendingSave = pendingPortfolioSaveRef.current;
      const isSamePendingSave = pendingSave?.fingerprint === fingerprint;
      const isSameInFlightSave =
        inFlightPortfolioSaveFingerprintRef.current === fingerprint;
      const canReuseLastSavedState =
        lastSavedPortfolioFingerprintRef.current === fingerprint &&
        !pendingSave &&
        !portfolioSavePromiseRef.current;

      if (portfolioSaveTimerRef.current !== null) {
        window.clearTimeout(portfolioSaveTimerRef.current);
        portfolioSaveTimerRef.current = null;
      }

      if (canReuseLastSavedState || isSameInFlightSave) {
        return immediate ? portfolioSavePromiseRef.current ?? Promise.resolve() : Promise.resolve();
      }

      if (!isSamePendingSave) {
        pendingPortfolioSaveRef.current = {
          book: nextBook,
          fingerprint,
        };
      }

      if (immediate) {
        return flushPortfolioSave();
      }

      portfolioSaveTimerRef.current = window.setTimeout(() => {
        portfolioSaveTimerRef.current = null;
        void flushPortfolioSave().catch(() => undefined);
      }, SAVE_DEBOUNCE_MS);

      return Promise.resolve();
    },
    [flushPortfolioSave]
  );

  const persistPortfolioCoreModelChange = useCallback(
    async (
      nextPortfolio: InvestmentPortfolio,
      options?: { includePortfolioSnapshots?: boolean }
    ) => {
      if (!portfoliosRef.current.some((portfolio) => portfolio.id === nextPortfolio.id)) {
        const message = "Nie znaleziono portfela docelowego dla operacji.";
        setSyncError(message);
        throw new Error(message);
      }

      const previousPortfolios = portfoliosRef.current;
      const now = new Date().toISOString();
      const nextPortfolios = previousPortfolios.map((portfolio) =>
        portfolio.id === nextPortfolio.id
          ? {
              ...portfolio,
              ...(options?.includePortfolioSnapshots
                ? {
                    assets: normalizeStoredPortfolioAssets(nextPortfolio.assets),
                    sales: getSortedPortfolioSales(nextPortfolio.sales),
                    realizedAdjustments: getSortedPortfolioRealizedAdjustments(
                      nextPortfolio.realizedAdjustments
                    ),
                  }
                : {}),
              accounts: nextPortfolio.accounts,
              instruments: nextPortfolio.instruments,
              operations: nextPortfolio.operations,
              benchmarks: nextPortfolio.benchmarks,
              metadata: nextPortfolio.metadata ?? portfolio.metadata,
              updatedAt: now,
            }
          : portfolio
      );

      portfoliosRef.current = nextPortfolios;
      setPortfolios(nextPortfolios);
      setSyncError(null);

      try {
        await queuePortfolioSave(
          {
            schemaVersion: 2,
            portfolios: nextPortfolios,
            activePortfolioId: activePortfolioIdRef.current,
          },
          true
        );
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 409)) {
          portfoliosRef.current = previousPortfolios;
          setPortfolios(previousPortfolios);
        }
        const message = toErrorMessage(
          error,
          "Nie udało się zapisać zmian w portfelu."
        );
        setSyncError(message);
        throw error instanceof Error ? error : new Error(message);
      }
    },
    [queuePortfolioSave]
  );

  const persistOperationTargetChange = useCallback(
    async (
      nextPortfolio: InvestmentPortfolio,
      expectedTargetPortfolioId: string,
      expectedScopeKey: string
    ) => {
      const isCurrent = isPortfolioOperationTargetCurrent({
        targetPortfolioId: expectedTargetPortfolioId,
        currentTargetPortfolioId:
          currentPortfolioScopeRef.current.mode === "SINGLE"
            ? activePortfolioIdRef.current
            : operationTargetPortfolioIdRef.current,
        targetPortfolioIds:
          currentPortfolioScopeRef.current.mode === "SINGLE"
            ? [activePortfolioIdRef.current]
            : selectedPortfolioIdsRef.current,
        originalScopeKey: expectedScopeKey,
        currentScopeKey: operationScopeKeyRef.current,
      });
      if (!isCurrent || nextPortfolio.id !== expectedTargetPortfolioId) {
        throw new Error(
          "Zakres lub portfel docelowy zmienił się przed zapisem. Sprawdź formularz i spróbuj ponownie."
        );
      }
      const currentTarget = portfoliosRef.current.find(
        (portfolio) => portfolio.id === expectedTargetPortfolioId
      );
      if (!currentTarget) {
        throw new Error("Portfel docelowy nie jest już dostępny.");
      }
      await persistPortfolioCoreModelChange({
        ...currentTarget,
        assets: nextPortfolio.assets,
        sales: nextPortfolio.sales,
        realizedAdjustments: nextPortfolio.realizedAdjustments,
        accounts: nextPortfolio.accounts,
        instruments: nextPortfolio.instruments,
        operations: nextPortfolio.operations,
        benchmarks: nextPortfolio.benchmarks,
        // Recurring operation definitions and other per-portfolio settings live here.
        metadata: nextPortfolio.metadata ?? currentTarget.metadata,
      }, { includePortfolioSnapshots: true });
    },
    [persistPortfolioCoreModelChange]
  );

  /**
   * The change as it may be saved. In a portfolio that tracks cash, one that would leave it short
   * is asked about first: the answer is the change with the missing deposits, or null.
   */
  const approveCash = useCallback((before: InvestmentPortfolio, next: InvestmentPortfolio): Promise<InvestmentPortfolio | null> => {
    if (getCashMode(before) !== "tracked") return Promise.resolve(next);
    const shortfalls = findCashShortfalls(before.operations ?? [], next.operations ?? []);
    if (shortfalls.length === 0) return Promise.resolve(next);
    const canDeposit = !isOnlyRemoval(before.operations ?? [], next.operations ?? []);
    return new Promise((resolve) => {
      setCashQuestion({
        portfolioName: before.name,
        shortfalls,
        canDeposit,
        otherBalances: getOtherCashBalances(before, shortfalls),
        answer: (addDeposit) => {
          setCashQuestion(null);
          resolve(addDeposit && canDeposit ? addDeposits(next, shortfalls, createCashDepositId) : null);
        },
      });
    });
  }, []);

  const persistPortfolioWithinCurrentScope = useCallback(
    async (nextPortfolio: InvestmentPortfolio, expectedScopeKey: string) => {
      const isAggregate = currentPortfolioScopeRef.current.mode !== "SINGLE";
      const allowedIds = isAggregate
        ? selectedPortfolioIdsRef.current
        : [activePortfolioIdRef.current];
      if (expectedScopeKey !== operationScopeKeyRef.current || !allowedIds.includes(nextPortfolio.id)) {
        throw new Error("Portfel nie należy do aktualnie wybranego zakresu.");
      }
      const currentTarget = portfoliosRef.current.find(
        (portfolio) => portfolio.id === nextPortfolio.id
      );
      if (!currentTarget) throw new Error("Nie znaleziono portfela docelowego.");
      const approved = await approveCash(currentTarget, { ...currentTarget, ...nextPortfolio });
      if (!approved) throw new CashDeclinedError();
      nextPortfolio = approved;
      await persistPortfolioCoreModelChange({
        ...currentTarget,
        assets: nextPortfolio.assets,
        sales: nextPortfolio.sales,
        realizedAdjustments: nextPortfolio.realizedAdjustments,
        accounts: nextPortfolio.accounts,
        instruments: nextPortfolio.instruments,
        operations: nextPortfolio.operations,
        benchmarks: nextPortfolio.benchmarks,
        // Recurring operation definitions and other per-portfolio settings live here.
        metadata: nextPortfolio.metadata ?? currentTarget.metadata,
      }, { includePortfolioSnapshots: true });
    },
    [approveCash, persistPortfolioCoreModelChange]
  );

  const commitOperationPortfolioSnapshot = useCallback(
    async (
      nextPortfolio: InvestmentPortfolio,
      targetPortfolioId: string,
      expectedScopeKey: string
    ) => {
      const latestTarget = getCurrentOperationTarget(targetPortfolioId, expectedScopeKey);
      if (nextPortfolio.id !== latestTarget.id) {
        throw new Error("Operacja nie należy do wskazanego portfela docelowego.");
      }
      // A second trade built while the first is being saved would count the first one twice.
      if (tradeCommitInFlightRef.current) {
        throw new Error("Poprzednia transakcja jeszcze się zapisuje. Poczekaj na potwierdzenie.");
      }
      tradeCommitInFlightRef.current = true;
      // With one portfolio open the form's own lists change together with the saved book. The
      // save starts at once and the form waits for it: nothing is left to a timer that closing
      // or reloading the page would cancel.
      const previousWorkspace = currentPortfolioScopeRef.current.mode === "SINGLE" ? workspaceRef.current : null;
      try {
        if (previousWorkspace) {
          updateWorkspaceAssets(() => normalizeStoredPortfolioAssets(nextPortfolio.assets));
          updateWorkspaceSales(() => getSortedPortfolioSales(nextPortfolio.sales));
          updateWorkspaceRealizedAdjustments(() =>
            getSortedPortfolioRealizedAdjustments(nextPortfolio.realizedAdjustments)
          );
        }
        await persistOperationTargetChange(nextPortfolio, targetPortfolioId, expectedScopeKey);
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          setTradeNotice(getUnsavedTradeNotice());
        } else if (previousWorkspace) {
          updateWorkspaceAssets(() => previousWorkspace.assets);
          updateWorkspaceSales(() => previousWorkspace.sales);
          updateWorkspaceRealizedAdjustments(() => previousWorkspace.realizedAdjustments);
        }
        throw error;
      } finally {
        tradeCommitInFlightRef.current = false;
      }
    },
    [
      getCurrentOperationTarget,
      persistOperationTargetChange,
      updateWorkspaceAssets,
      updateWorkspaceRealizedAdjustments,
      updateWorkspaceSales,
    ]
  );

  const restoreLastPersistedPortfolioBook = useCallback(() => {
    const persistedBook = lastPersistedPortfolioBookRef.current;
    const preferredActivePortfolioId = getPreferredActivePortfolioId(
      portfolioScope,
      activePortfolioIdRef.current,
      persistedBook.portfolios.map(({ id }) => id)
    );
    applyPersistedPortfolioBook(
      persistedBook,
      lastPersistedPortfolioRevisionRef.current,
      preferredActivePortfolioId
    );
  }, [applyPersistedPortfolioBook, portfolioScope]);

  const handleBaseCurrencyChange = async (value: string) => {
    if (isPortfolioMutationPending) {
      return;
    }

    const nextBaseCurrency = toCurrencyCode(value, activeBaseCurrency);

    if (nextBaseCurrency === activeBaseCurrency) {
      return;
    }

    // Presentation currency is URL-only in every scope. It must never mutate
    // the persisted portfolio base currency or transaction data.
    replacePortfolioContextQuery(portfolioScope, nextBaseCurrency);
  };

  useEffect(() => {
    if (isSwitchingPortfolioRef.current) {
      return;
    }

    const commit = (currentPortfolios: InvestmentPortfolio[]) =>
      commitActivePortfolioSnapshot(currentPortfolios);

    if (!hasCommittedInitialWorkspaceRef.current) {
      hasCommittedInitialWorkspaceRef.current = true;
      initialWorkspaceFingerprintRef.current = getPortfolioSaveFingerprint({
        schemaVersion: 2,
        portfolios: commit(portfoliosRef.current),
        activePortfolioId: activePortfolioIdRef.current,
      });
    }

    setPortfolios((currentPortfolios) => commit(currentPortfolios));
  }, [assets, commitActivePortfolioSnapshot, realizedAdjustments, sales]);

  useEffect(() => {
    portfoliosRef.current = portfolios;
  }, [portfolios]);

  useEffect(() => {
    activePortfolioIdRef.current = activePortfolioId;
  }, [activePortfolioId]);

  useEffect(() => {
    workspaceRef.current = {
      assets,
      sales,
      realizedAdjustments,
    };
  }, [assets, realizedAdjustments, sales]);

  useEffect(() => {
    const controller = new AbortController();

    void fetchWatchlist(controller.signal)
      .then(({ items }) => {
        if (!controller.signal.aborted) {
          setWatchlistItems(items);
        }
      })
      .catch(() => {
        // Search and portfolio work normally even when the optional watchlist
        // endpoint is temporarily unavailable. A mutation will show its own
        // actionable error below.
        if (!controller.signal.aborted) setWatchlistReadError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsWatchlistLoading(false);
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    const normalizedCode = normalizeTreasuryBondCode(bondDraft.code);

    if (!normalizedCode) {
      return;
    }

    if (normalizedCode.length < 7) {
      return;
    }

    let isCancelled = false;
    const timeoutId = window.setTimeout(async () => {
      setIsBondLoading(true);
      setBondError(null);

      try {
        const response = await fetchTreasuryBondSeries({
          code: normalizedCode,
          purchaseDate: bondDraft.purchaseDate,
        });

        if (isCancelled) {
          return;
        }

        setBondSeries(response.series);
        setBondQuote(response.quote);
        setBondError(null);
      } catch (error) {
        if (isCancelled) {
          return;
        }

        setBondSeries(null);
        setBondQuote(null);
        setBondError(toErrorMessage(error, "Nie udało się pobrać danych obligacji."));
      } finally {
        if (!isCancelled) {
          setIsBondLoading(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      isCancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [bondDraft.code, bondDraft.purchaseDate]);

  useEffect(() => {
    const nextPurchasePrice = round(bondSeries?.salePrice ?? 100, 2);
    const nextPurchasePriceInput = formatBondUnitPriceInput(nextPurchasePrice);

    setBondDraft((currentDraft) => {
      const shouldAutofillPrice =
        !currentDraft.purchasePriceInput.trim() ||
        currentDraft.purchasePrice <= 0 ||
        currentDraft.purchasePrice === lastAutoBondPriceRef.current;

      if (!shouldAutofillPrice) {
        return currentDraft;
      }

      if (
        currentDraft.purchasePrice === nextPurchasePrice &&
        currentDraft.purchasePriceInput === nextPurchasePriceInput
      ) {
        return currentDraft;
      }

      return {
        ...currentDraft,
        purchasePrice: nextPurchasePrice,
        purchasePriceInput: nextPurchasePriceInput,
      };
    });
    lastAutoBondPriceRef.current = nextPurchasePrice;
  }, [bondSeries?.code, bondSeries?.salePrice]);

  useEffect(() => {
    const trimmedQuery = draft.query.trim();
    const minimumSearchLength = getMinimumSearchLength(searchMode);

    if (trimmedQuery.length < minimumSearchLength || isPrefilledDraft) {
      return;
    }

    let isCancelled = false;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setIsSearching(true);
      setSearchError(null);

      try {
        if (searchMode === "etf") {
          const groups = await searchEtfInstruments({
            query: trimmedQuery,
            signal: controller.signal,
          });

          if (!isCancelled) {
            setEtfResultGroups(groups);
            setResults([]);
          }
          return;
        }

        const nextResults = await searchAssets({
          query: trimmedQuery,
          kind: draft.kind,
          mode: searchMode,
          signal: controller.signal,
        });

        if (!isCancelled) {
          setResults(nextResults);
          setEtfResultGroups([]);

          if (!isManualSymbolRef.current) {
            const autoResult = pickBestSearchResult(trimmedQuery, nextResults, {
              allowFirstItemFallback: true,
              mode: searchMode,
            });

            if (autoResult) {
              setDraft((currentDraft) => {
                if (normalizeText(currentDraft.query) !== normalizeText(trimmedQuery)) {
                  return currentDraft;
                }

                const normalizedCurrentSymbol = normalizeSymbolForMode(
                  currentDraft.symbol,
                  searchMode
                );
                const normalizedAutoSymbol = normalizeSymbolForMode(
                  autoResult.symbol,
                  searchMode
                );
                const hasSameAutoValues =
                  getComparableSymbolForMode(normalizedCurrentSymbol, searchMode) ===
                    getComparableSymbolForMode(normalizedAutoSymbol, searchMode) &&
                  currentDraft.provider === autoResult.provider &&
                  currentDraft.providerId === autoResult.providerId &&
                  currentDraft.marketCurrency === autoResult.marketCurrency &&
                  currentDraft.priceScale === autoResult.priceScale;

                if (hasSameAutoValues) {
                  return currentDraft;
                }

                return {
                  ...currentDraft,
                  name: autoResult.name,
                  symbol: getResolvedResultSymbolForMode(
                    currentDraft.symbol,
                    autoResult.symbol,
                    searchMode
                  ),
                  marketCurrency: autoResult.marketCurrency,
                  provider: autoResult.provider,
                  providerId: autoResult.providerId,
                  priceScale: autoResult.priceScale,
                  latestPrice: undefined,
                  latestPriceDate: undefined,
                  previousClose: undefined,
                };
              });
            }
          }
        }
      } catch (error) {
        if (isCancelled) return;

        setSearchError(toErrorMessage(error, "Nie udało się pobrać wyników."));
        setResults([]);
        setEtfResultGroups([]);
      } finally {
        if (!isCancelled) {
          setIsSearching(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      isCancelled = true;
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [draft.kind, draft.query, isPrefilledDraft, searchMode]);

  useEffect(() => {
    const trimmedSymbol = draft.symbol.trim();
    const minimumSearchLength = getMinimumSearchLength(searchMode);

    if (!isManualSymbolRef.current || trimmedSymbol.length < minimumSearchLength) {
      setIsSearching(false);
      return;
    }

    let isCancelled = false;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setIsSearching(true);
      setSearchError(null);

      try {
        if (searchMode === "etf") {
          const groups = await searchEtfInstruments({
            query: trimmedSymbol,
            signal: controller.signal,
          });

          if (!isCancelled) {
            setEtfResultGroups(groups);
            setResults([]);
          }
          return;
        }

        const nextResults = await searchAssets({
          query: trimmedSymbol,
          kind: draft.kind,
          mode: searchMode,
          signal: controller.signal,
        });

        if (isCancelled) {
          return;
        }

        const autoResult = pickBestSearchResult(trimmedSymbol, nextResults, {
          mode: searchMode,
          preferSymbol: true,
        });

        setDraft((currentDraft) => {
          if (
            !isManualSymbolRef.current ||
            getComparableSymbolForMode(currentDraft.symbol, searchMode) !==
              getComparableSymbolForMode(trimmedSymbol, searchMode)
          ) {
            return currentDraft;
          }

          if (!autoResult) {
            return {
              ...currentDraft,
              query: "",
              name: "",
              providerId: undefined,
              priceScale: undefined,
              latestPrice: undefined,
              latestPriceDate: undefined,
              previousClose: undefined,
            };
          }

          const hasSameResolvedValues =
            getComparableSymbolForMode(currentDraft.symbol, searchMode) ===
              getComparableSymbolForMode(autoResult.symbol, searchMode) &&
            normalizeText(currentDraft.query) === normalizeText(autoResult.name) &&
            normalizeText(currentDraft.name) === normalizeText(autoResult.name) &&
            currentDraft.provider === autoResult.provider &&
            currentDraft.providerId === autoResult.providerId &&
            currentDraft.marketCurrency === autoResult.marketCurrency &&
            currentDraft.priceScale === autoResult.priceScale;

          if (hasSameResolvedValues) {
            return currentDraft;
          }

          return {
            ...currentDraft,
            symbol: getResolvedResultSymbolForMode(
              currentDraft.symbol,
              autoResult.symbol,
              searchMode
            ),
            query: autoResult.name,
            name: autoResult.name,
            marketCurrency: autoResult.marketCurrency,
            provider: autoResult.provider,
            providerId: autoResult.providerId,
            priceScale: autoResult.priceScale,
            latestPrice: undefined,
            latestPriceDate: undefined,
            previousClose: undefined,
          };
        });
      } catch (error) {
        if (!isCancelled) {
          setSearchError(toErrorMessage(error, "Nie udało się pobrać wyników."));
          setEtfResultGroups([]);
        }
      } finally {
        if (!isCancelled) {
          setIsSearching(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      isCancelled = true;
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [draft.kind, draft.symbol, searchMode]);

  useEffect(() => {
    if (!hasInitializedPortfolioPersistenceRef.current) {
      hasInitializedPortfolioPersistenceRef.current = true;
      return;
    }

    if (isPortfolioMutationPending) {
      return;
    }

    const currentBook: PortfolioBook = {
      schemaVersion: 2,
      portfolios,
      activePortfolioId,
    };
    const fingerprint = getPortfolioSaveFingerprint(currentBook);

    // A background quote refresh persists only compact derived snapshots. Do
    // not turn it back into a complete portfolio_json/core-table rewrite.
    if (quoteOnlyPortfolioFingerprintRef.current === fingerprint) {
      return;
    }

    if (initialWorkspaceFingerprintRef.current === fingerprint) {
      initialWorkspaceFingerprintRef.current = null;
      lastSavedPortfolioFingerprintRef.current = fingerprint;
      return;
    }

    quoteOnlyPortfolioFingerprintRef.current = null;
    void queuePortfolioSave(currentBook, false);
  }, [activePortfolioId, isPortfolioMutationPending, portfolios, queuePortfolioSave]);

  useEffect(
    () => () => {
      if (portfolioSaveTimerRef.current !== null) {
        window.clearTimeout(portfolioSaveTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    const fingerprint = getUserProfilePersistenceFingerprint(profile);
    if (fingerprint === lastPersistedProfileFingerprintRef.current) return;

    let isCancelled = false;

    const timeoutId = window.setTimeout(async () => {
      try {
        await saveUserProfile(profile);
        lastPersistedProfileFingerprintRef.current = fingerprint;

        if (!isCancelled) {
          setSyncError(null);
        }
      } catch (error) {
        if (!isCancelled) {
          setSyncError(toErrorMessage(error, "Nie udało się zapisać profilu."));
        }
      }
    }, SAVE_DEBOUNCE_MS);

    return () => {
      isCancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [profile]);

  const syncFxRates = useCallback(async (codes: string[]) => {
    let nextRates: FxRates;

    try {
      const response = await fetchFxRates(codes);
      nextRates = {
        ...FALLBACK_FX_RATES,
        ...fxRatesRef.current,
        ...response.rates,
      };
      fxRatesRef.current = nextRates;
      setFxRates(nextRates);
      // Only together with today's rates of the same answer: an older previous rate would invent a move.
      setPreviousFxRates((current) => {
        const next = { ...current };
        for (const code of Object.keys(response.rates)) delete next[code as CurrencyCode];
        return { ...next, ...(response.previousRates ?? {}) };
      });
      setFxUpdatedAt(response.fetchedAt);
      const unverified = Object.entries(response.quality ?? {})
        .filter(([, detail]) => detail?.status === "fallback" || detail?.status === "stale" || detail?.status === "unavailable")
        .map(([currency]) => currency);
      setFxQualityNote(unverified.length > 0
        ? `Kursy ${unverified.join(", ")} mają status awaryjny, nieaktualny lub niedostępny. Wycena może być orientacyjna; historyczne wskaźniki nie używają tych wartości jako potwierdzonego FX.`
        : null);
      setVerifiedFxCurrencies(Array.from(new Set([
        "PLN",
        ...Object.entries(response.quality ?? {})
          .filter(([, detail]) => detail?.status === "confirmed" || detail?.status === "historically-carried")
          .map(([currency]) => currency as CurrencyCode),
      ])));
    } catch {
      nextRates = {
        ...FALLBACK_FX_RATES,
        ...fxRatesRef.current,
      };
      fxRatesRef.current = nextRates;
      setFxRates(nextRates);
      setVerifiedFxCurrencies(["PLN"]);
      setFxQualityNote("Nie udało się potwierdzić aktualnych kursów walut. Wykorzystane wartości zapasowe nie są traktowane jako wiarygodne FX.");
    }

    const missingCurrencies = Array.from(
      new Set(codes.map((code) => toCurrencyCode(code, "PLN")))
    ).filter((currency) => !getFxRateToPlnSnapshot(currency, nextRates));

    setFxError(
      missingCurrencies.length > 0
        ? `Brakuje kursu FX dla: ${missingCurrencies.join(", ")}. Wycena tych pozycji jest wstrzymana.`
        : null
    );

    return nextRates;
  }, []);

  const syncQuotes = useCallback(async (
    scope: "all" | "crypto" = "all",
    options: { excludeCrypto?: boolean; background?: boolean } = {}
  ) => {
    // Timers must not start a second refresh while provider calls from the
    // previous cycle are still pending. A manual refresh waits for it, then
    // performs its own complete pass; a scheduled refresh simply skips this
    // tick and keeps the existing last-known-good prices visible.
    const inFlightRefresh = quoteRefreshInFlightRef.current;
    if (inFlightRefresh) {
      if (options.background) {
        return;
      }

      await inFlightRefresh;
    }

    const refresh = (async () => {
      const now = new Date().toISOString();
      const activeWorkspace = workspaceRef.current;
      const activePortfolioId = activePortfolioIdRef.current;
      const currentPortfolios = portfoliosRef.current.map((portfolio) =>
        portfolio.id === activePortfolioId
          ? {
              ...portfolio,
              assets: activeWorkspace.assets,
              sales: activeWorkspace.sales,
              realizedAdjustments: activeWorkspace.realizedAdjustments,
            }
          : portfolio
      );
      // The background task updates only the currently visible portfolio.
      // Other portfolios keep their persisted last-known-good snapshots until
      // the user opens them. The virtual all-portfolios read model is the one
      // intentional exception, because it displays every position together.
      // Read through the ref: `selectedPortfolioIds` gets a new identity on every
      // `portfolios` change (each applied quote), and a dependency on it made
      // `syncQuotes` change identity too, which re-ran the refresh effect below
      // and started another full pass right after every pass that changed a price.
      const selectedIds = new Set(selectedPortfolioIdsRef.current);
      const visiblePortfolios = currentPortfolios.filter((portfolio) => selectedIds.has(portfolio.id));
      const visibleAssets = visiblePortfolios.flatMap((portfolio) => portfolio.assets);
      const assetsToRefresh =
        scope === "crypto"
          ? visibleAssets.filter((asset) => asset.kind === "crypto")
          : options.excludeCrypto
            ? visibleAssets.filter((asset) => asset.kind !== "crypto")
            : visibleAssets;

      if (assetsToRefresh.length === 0) return;

      const refreshSeq = ++quoteRefreshSeqRef.current[scope];
      quoteRefreshPendingRef.current += 1;
      setIsRefreshing(true);

      try {
        const quoteRefresh = await refreshPortfolioQuotesWithProgress(assetsToRefresh);
        const refreshedAssets = quoteRefresh.assets;

        if (refreshSeq !== quoteRefreshSeqRef.current[scope]) {
          return;
        }

        const refreshedById = new Map(refreshedAssets.map((asset) => [asset.id, asset]));
        const changedAssetIds = new Set<string>();
        const applyRefreshedAssets = (portfolioAssets: PortfolioAsset[]) => {
          let hasChanges = false;
          const nextAssets = portfolioAssets.map((asset) => {
            const refreshed = refreshedById.get(asset.id);
            if (!refreshed) return asset;

            const nextAsset = applyRefreshedPortfolioAssetSnapshot(asset, refreshed);
            if (nextAsset !== asset) {
              hasChanges = true;
              changedAssetIds.add(asset.id);
            }

            return nextAsset;
          });

          return hasChanges ? nextAssets : portfolioAssets;
        };

        const latestWorkspace = workspaceRef.current;
        const latestActivePortfolioId = activePortfolioIdRef.current;
        const latestPortfolios = portfoliosRef.current.map((portfolio) =>
          portfolio.id === latestActivePortfolioId
            ? {
                ...portfolio,
                assets: latestWorkspace.assets,
                sales: latestWorkspace.sales,
                realizedAdjustments: latestWorkspace.realizedAdjustments,
              }
            : portfolio
        );
        let hasQuoteChanges = false;
        const nextPortfolios = latestPortfolios.map((portfolio) => {
          const nextAssets = applyRefreshedAssets(portfolio.assets);
          if (nextAssets === portfolio.assets) {
            return portfolio;
          }

          hasQuoteChanges = true;
          return {
            ...portfolio,
            assets: nextAssets,
            updatedAt: now,
          };
        });

        if (hasQuoteChanges) {
          const refreshedActiveAssets =
            nextPortfolios.find((portfolio) => portfolio.id === latestActivePortfolioId)
              ?.assets ?? latestWorkspace.assets;
          const refreshedBook: PortfolioBook = {
            schemaVersion: 2,
            portfolios: nextPortfolios,
            activePortfolioId: latestActivePortfolioId,
          };
          portfoliosRef.current = nextPortfolios;
          replaceWorkspace({
            ...latestWorkspace,
            assets: refreshedActiveAssets,
          });
          setPortfolios(nextPortfolios);
          quoteOnlyPortfolioFingerprintRef.current = getPortfolioSaveFingerprint(refreshedBook);
          // Persist only market snapshots whose market quote actually changed.
          // This avoids a database write and a full React tree update for a
          // provider response that repeats the last valid quote.
          void savePortfolioQuoteSnapshots(
            getQuoteSnapshotPayload(nextPortfolios, changedAssetIds)
          ).catch(() => undefined);
        }

        if (refreshSeq === quoteRefreshSeqRef.current[scope]) {
          const missingWithoutFallback = countAssetsWithoutUsableQuote(quoteRefresh.assets);
          setLastSyncAt(new Date().toISOString());
          setSyncError(
            missingWithoutFallback > 0
              ? `Brakuje aktualnego kursu dla ${missingWithoutFallback} pozycji.`
              : null
          );
        }
      } catch (error) {
        if (refreshSeq === quoteRefreshSeqRef.current[scope]) {
          const missingWithoutFallback = countAssetsWithoutUsableQuote(assetsToRefresh);
          console.warn("[quotes] Odświeżenie nie powiodło się; zachowano ostatnie poprawne kursy.", {
            scope,
            positions: assetsToRefresh.length,
            missingWithoutFallback,
            error,
          });
          setSyncError(missingWithoutFallback > 0 ? `Brakuje aktualnego kursu dla ${missingWithoutFallback} pozycji.` : null);
        }
      } finally {
        quoteRefreshPendingRef.current = Math.max(0, quoteRefreshPendingRef.current - 1);
        if (quoteRefreshPendingRef.current === 0) {
          setIsRefreshing(false);
        }
      }
    })();

    quoteRefreshInFlightRef.current = refresh;
    try {
      await refresh;
    } finally {
      if (quoteRefreshInFlightRef.current === refresh) {
        quoteRefreshInFlightRef.current = null;
      }
    }
  }, [replaceWorkspace]);

  const handleRefreshPortfolioData = async () => {
    setIsRefreshing(true);

    try {
      await syncFxRates(trackedCurrencies);
      await syncQuotes();
      setLastSyncAt(new Date().toISOString());
      setRefreshRevision((currentRevision) => currentRevision + 1);
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    void syncFxRates(trackedCurrenciesForRefresh);
  }, [syncFxRates, trackedCurrenciesForRefresh]);

  useEffect(() => {
    fxRatesRef.current = fxRates;
  }, [fxRates]);

  useEffect(() => {
    if (assets.length === 0) return;

    // Crypto has its own, shorter refresh cadence below. Keeping scheduled
    // refreshes disjoint avoids fetching and persisting the same crypto quote
    // twice every 30 seconds while preserving a full manual refresh.
    void syncQuotes("all", { excludeCrypto: true, background: true });

    const intervalId = window.setInterval(() => {
      void syncQuotes("all", { excludeCrypto: true, background: true });
    }, AUTO_REFRESH_INTERVAL_MS);

    return () => window.clearInterval(intervalId);
    // `operationScopeKey` is a string of the selected portfolio ids, so a changed
    // selection still triggers a refresh while a price update does not.
  }, [activePortfolioId, assets.length, operationScopeKey, syncQuotes]);

  const hasCryptoAssets = useMemo(
    () =>
      selectedPortfolios.some((portfolio) => portfolio.assets.some((asset) => asset.kind === "crypto")),
    [selectedPortfolios]
  );

  useEffect(() => {
    if (!hasCryptoAssets) return;

    const intervalId = window.setInterval(() => {
      void syncQuotes("crypto", { background: true });
    }, CRYPTO_AUTO_REFRESH_INTERVAL_MS);

    return () => window.clearInterval(intervalId);
  }, [hasCryptoAssets, syncQuotes]);

  const applyQuoteToDraftIfCurrent = (
    targetSymbol: string,
    quote: AssetQuote | null,
    defaultMessage: string
  ) => {
    if (!quote) {
      setQuoteError(defaultMessage);
      return;
    }

    setDraft((currentDraft) => {
      if (
        getComparableSymbolForMode(currentDraft.symbol, searchMode) !==
        getComparableSymbolForMode(targetSymbol, searchMode)
      ) {
        return currentDraft;
      }

      return {
        ...currentDraft,
        latestPrice: quote.price,
        latestPriceDate: quote.priceDate,
        latestPriceMarketTimestamp: quote.marketTimestamp,
        latestPriceFetchedAt: quote.fetchedAt,
        previousClose: quote.previousClose ?? currentDraft.previousClose,
        marketCurrency: quote.marketCurrency,
        provider: quote.provider,
        providerId: quote.providerId ?? currentDraft.providerId,
        priceScale: quote.priceScale ?? currentDraft.priceScale,
      };
    });
    setQuoteError(null);
  };

  const handleSearchModeChange = (mode: AssetSearchMode) => {
    if (!isAssetEntryModeEnabled(mode)) {
      return;
    }

    quoteRequestSeqRef.current += 1;
    lastPreviewRequestKeyRef.current = "";
    isManualSymbolRef.current = false;
    setIsSearching(false);
    setIsQuoteLoading(false);
    setQuoteError(null);
    setSearchMode(mode);
    setDraft(applyEntryVariant(createDraftFromMode(mode), entryVariantRef.current));
    setPrefilledInstrument(null);
    setLastAddedResult(null);
    setResults([]);
    setEtfResultGroups([]);
    setSearchError(null);
  };

  const resetAssetEntryForm = useCallback((variant?: EntryVariant) => {
    if (variant) {
      entryVariantRef.current = variant;
      setEntryVariant(variant);
    }
    quoteRequestSeqRef.current += 1;
    lastPreviewRequestKeyRef.current = "";
    isManualSymbolRef.current = false;
    setEntryMode("stock-global");
    setSearchMode("stock-global");
    setDraft(applyEntryVariant(createDraftFromMode("stock-global"), entryVariantRef.current));
    setBondDraft(createEmptyTreasuryBondDraft());
    setBondSeries(null);
    setBondQuote(null);
    setBondRedemptionPreview(null);
    setBondSwapPreview(null);
    setResults([]);
    setEtfResultGroups([]);
    setLastAddedResult(null);
    setIsSearching(false);
    setIsQuoteLoading(false);
    setSearchError(null);
    setAssetSuccess(null);
    setQuoteError(null);
    setWatchlistError(null);
    setBondError(null);
    setBondSuccess(null);
    setBondRedemptionError(null);
    setBondSwapError(null);
    setPrefilledInstrument(null);
    setAssetSearchFocusKey(0);
    appliedAssetEntryRef.current = "";
  }, []);

  /**
   * Prepares a freshly opened form: with a holding ("Kup" / "Sprzedaj" on a Pozycje row) it starts
   * with that instrument, and in every case the cursor goes to the form's search field.
   */
  const prefillAssetEntry = useCallback(({ lotId, targetPortfolioId, side, again = false }: { lotId: string | null; targetPortfolioId: string | null; side: AssetEntrySide; again?: boolean }) => {
    // A click fills the open form at once and the new address asks for the same moments later;
    // the second request must not erase what has been typed in between.
    const request = `${lotId ?? ""}|${targetPortfolioId ?? ""}|${side}`;
    if (!again && appliedAssetEntryRef.current === request) return;
    appliedAssetEntryRef.current = request;
    if (targetPortfolioId) handleOperationTargetChange(targetPortfolioId);
    const lot = lotId
      ? portfoliosRef.current.flatMap((portfolio) => portfolio.assets).find((asset) => asset.id === lotId)
      : undefined;

    if (lot) {
      const mode = getAssetEntryMode(lot);
      if (mode === "bond") {
        // Bonds have their own page (Majątek → Obligacje Skarbowe) with only the bond form.
        setBondDraft({ ...createEmptyTreasuryBondDraft(), code: normalizeTreasuryBondCode(lot.symbol) });
      } else if (isAssetEntryModeEnabled(mode)) {
        const lotSearchMode = toAssetSearchMode(mode);
        quoteRequestSeqRef.current += 1;
        lastPreviewRequestKeyRef.current = "";
        isManualSymbolRef.current = false;
        // Buying an ETF needs a verified listing; without one the user picks it from the results.
        const needsListing = side === "buy" && lotSearchMode === "etf" &&
          !hasStableEtfListingIdentity(lot.instrumentIdentity, Boolean(lot.instrumentIdentity?.currency));
        const fields: Partial<AssetDraft> = needsListing ? { query: lot.symbol } : getHeldInstrumentDraftFields(lot);
        setEntryMode(mode);
        setSearchMode(lotSearchMode);
        setDraft(applyEntryVariant({ ...createDraftFromMode(lotSearchMode), fundType: getEntryModeFundType(mode), ...fields }, entryVariantRef.current));
        setPrefilledInstrument(needsListing ? null : { query: lot.name, symbol: lot.symbol });
        setResults([]);
        setEtfResultGroups([]);
        setIsSearching(false);
        setSearchError(null);
        setQuoteError(null);
      }
    }

    assetSearchFocusSeqRef.current += 1;
    setAssetSearchFocusKey(assetSearchFocusSeqRef.current);
  }, [handleOperationTargetChange]);

  const handleToggleWatchlist = async (result: AssetSearchResult) => {
    const canonicalKey = getGpwWatchlistCanonicalKey(result.symbol);
    if (!canonicalKey || isWatchlistTogglePending) return;

    setIsWatchlistTogglePending(true);
    setWatchlistError(null);

    try {
      if (watchlistKeys.has(canonicalKey)) {
        await removeWatchlistItem(canonicalKey);
        setWatchlistItems((current) => current.filter((item) => item.canonicalKey !== canonicalKey));
      } else {
        const { item } = await addWatchlistItem(result);
        setWatchlistItems((current) => [
          ...current.filter((existing) => existing.canonicalKey !== item.canonicalKey),
          item,
        ]);
      }
    } catch (error) {
      setWatchlistError(toErrorMessage(error, "Nie udało się zmienić obserwowanych."));
    } finally {
      setIsWatchlistTogglePending(false);
    }
  };

  const resetBondInteractionState = () => {
    setBondRedemptionPreview(null);
    setBondSwapPreview(null);
    setBondRedemptionError(null);
    setBondSwapError(null);
  };

  const clearBondDraftSelection = () => {
    setBondDraft(createEmptyTreasuryBondDraft());
    setBondSeries(null);
    setBondQuote(null);
  };

  const handleEntryModeChange = (mode: AssetEntryMode) => {
    if (!isAssetEntryModeEnabled(mode)) {
      return;
    }

    // Bonds are entered on their own page; the form's tabs no longer offer them.
    if (mode === "bond") return;

    const fundType = getEntryModeFundType(mode);
    // ETF and ETC search the same products: switching between them keeps what was found and
    // only changes what gets recorded.
    if (fundType && searchMode === "etf" && getEntryModeFundType(entryMode)) {
      setEntryMode(mode);
      setDraft((currentDraft) => ({ ...currentDraft, fundType }));
      return;
    }

    setEntryMode(mode);
    handleSearchModeChange(toAssetSearchMode(mode));
    if (fundType) setDraft((currentDraft) => ({ ...currentDraft, fundType }));
  };

  const getBondGroup = (
    code: string,
    portfolio: InvestmentPortfolio | null = activePortfolioForEngine
  ) => {
    if (!portfolio) return undefined;
    const normalizedCode = normalizeTreasuryBondCode(code);
    const groupKey = getPortfolioAssetGroupKey({
      kind: "bond",
      symbol: normalizedCode,
    });

    return getGroupedPortfolioAssets(
      portfolio.assets,
      fxRates,
      toCurrencyCode(portfolio.baseCurrency, "PLN")
    ).find((group) => group.key === groupKey);
  };

  const buildBondRedemptionPreview = async ({
    code,
    quantity,
    requestDate,
    portfolio,
  }: {
    code: string;
    quantity: number;
    requestDate: string;
    portfolio: InvestmentPortfolio;
  }) => {
    const targetGroup = getBondGroup(code, portfolio);

    if (!targetGroup) {
      throw new Error("Nie masz otwartej pozycji dla tej obligacji.");
    }

    if (quantity <= 0) {
      throw new Error("Podaj ilość obligacji do wykupu.");
    }

    if (quantity > targetGroup.quantity) {
      throw new Error("Nie można wykupić więcej obligacji niż posiadasz.");
    }

    const sortedLots = [...targetGroup.lots].sort(
      (left, right) =>
        new Date(left.purchaseDate || left.createdAt).getTime() -
          new Date(right.purchaseDate || right.createdAt).getTime() ||
        left.createdAt.localeCompare(right.createdAt)
    );
    const lotRequests: Array<{
      lot: PortfolioAsset;
      quantity: number;
    }> = [];
    let remainingQuantity = quantity;

    for (const lot of sortedLots) {
      if (remainingQuantity <= 0) {
        break;
      }

      const allocatedQuantity = Math.min(remainingQuantity, lot.quantity);

      if (allocatedQuantity <= 0) {
        continue;
      }

      lotRequests.push({
        lot,
        quantity: allocatedQuantity,
      });
      remainingQuantity = Math.max(0, round(remainingQuantity - allocatedQuantity, 6));
    }

    if (remainingQuantity > 0) {
      throw new Error("Brakuje wystarczającej ilości do wykupu.");
    }

    const redemptions = await Promise.all(
      lotRequests.map(async (request) => {
        const response = await fetchTreasuryBondRedemption({
          code: request.lot.symbol,
          purchaseDate: request.lot.purchaseDate,
          requestDate,
          quantity: request.quantity,
          accountType: normalizePortfolioAccountType(portfolio.accountType),
        });

        return response.redemption;
      })
    );

    const grossValueTotal = round(
      redemptions.reduce((total, item) => total + item.grossValueTotal, 0)
    );
    const grossInterestTotal = round(
      redemptions.reduce((total, item) => total + item.grossInterestTotal, 0)
    );
    const feeTotal = round(redemptions.reduce((total, item) => total + item.feeTotal, 0));
    const taxableInterestTotal = round(
      redemptions.reduce((total, item) => total + item.taxableInterestTotal, 0)
    );
    const taxTotal = round(redemptions.reduce((total, item) => total + item.taxTotal, 0));
    const netValueTotal = round(
      redemptions.reduce((total, item) => total + item.netValueTotal, 0)
    );
    const settlementDate = [...redemptions]
      .map((item) => item.settlementDate)
      .sort()
      .at(-1) ?? requestDate;
    const maturityDate = [...redemptions]
      .map((item) => item.maturityDate)
      .sort()
      .at(-1) ?? requestDate;

    return {
      code: normalizeTreasuryBondCode(code),
      quantity: round(quantity, 6),
      requestDate,
      settlementDate,
      maturityDate,
      grossValuePerUnit: round(grossValueTotal / quantity, 6),
      grossValueTotal,
      grossInterestPerUnit: round(grossInterestTotal / quantity, 6),
      grossInterestTotal,
      annualRate: round(
        redemptions.reduce((total, item) => total + item.annualRate * item.quantity, 0) /
          quantity,
        4
      ),
      feePerUnit: round(feeTotal / quantity, 6),
      feeTotal,
      taxableInterestPerUnit: round(taxableInterestTotal / quantity, 6),
      taxableInterestTotal,
      taxPerUnit: round(taxTotal / quantity, 6),
      taxTotal,
      domesticTaxTreatment: redemptions[0]?.domesticTaxTreatment,
      domesticTaxNote: redemptions[0]?.domesticTaxNote,
      netValuePerUnit: round(netValueTotal / quantity, 6),
      netValueTotal,
      marketCurrency: "PLN",
      transactionKind: "bond-redemption" as const,
    } satisfies BondRedemptionQuote;
  };

  const buildBondSwapPreview = async ({
    code,
    quantity,
    requestDate,
    targetCode,
    targetQuantity,
    portfolio,
  }: {
    code: string;
    quantity: number;
    requestDate: string;
    targetCode: string;
    targetQuantity: number;
    portfolio: InvestmentPortfolio;
  }) => {
    const sourceRedemption = await buildBondRedemptionPreview({
      code,
      quantity,
      requestDate,
      portfolio,
    });
    const response = await fetchTreasuryBondSwap({
      sourceRedemption,
      targetCode,
      targetQuantity,
    });

    return response.swap;
  };

  const fetchDraftQuoteWithRetry = async (
    request: {
      symbol: string;
      kind: AssetDraft["kind"];
      marketCurrency: AssetDraft["marketCurrency"];
      provider: AssetDraft["provider"];
      providerId?: string;
      priceScale?: number;
      instrumentType?: "CFD";
      cfdReferences?: Array<{ date: string; price: number }>;
    },
    options?: {
      allowRetry?: boolean;
    }
  ) => {
    const firstTry = await fetchQuotePreview(request);
    if (firstTry || options?.allowRetry === false) return firstTry;

    await wait(220);
    return fetchQuotePreview(request);
  };

  useEffect(() => {
    if (!draftQuotePreviewRequest) {
      lastPreviewRequestKeyRef.current = "";
      return;
    }

    if (lastPreviewRequestKeyRef.current === draftQuotePreviewRequest.requestKey) {
      return;
    }

    let isCancelled = false;
    const requestSeq = ++quoteRequestSeqRef.current;

    lastPreviewRequestKeyRef.current = draftQuotePreviewRequest.requestKey;
    setIsQuoteLoading(true);
    setQuoteError(null);

    void (async () => {
      try {
        const quote = await fetchDraftQuoteWithRetry(
          {
            symbol: draftQuotePreviewRequest.symbol,
            kind: draftQuotePreviewRequest.kind,
            marketCurrency: draftQuotePreviewRequest.marketCurrency,
            provider: draftQuotePreviewRequest.provider,
            providerId: draftQuotePreviewRequest.providerId,
            priceScale: draftQuotePreviewRequest.priceScale,
            instrumentType: draftQuotePreviewRequest.instrumentType,
          },
          { allowRetry: shouldRetryQuoteRequest(searchMode) }
        );

        if (isCancelled || requestSeq !== quoteRequestSeqRef.current) {
          return;
        }

        if (!quote) {
          setQuoteError(
            draftQuotePreviewRequest.kind === "etf"
              ? "Brak aktualnego kursu dla wybranego listingu. Możesz dodać ETF z ceną transakcji."
              : "Brak kursu dla wybranego aktywa. Wybierz inny wynik."
          );
          return;
        }

        setDraft((currentDraft) => {
          if (
            getComparableSymbolForMode(currentDraft.symbol, searchMode) !==
            getComparableSymbolForMode(draftQuotePreviewRequest.symbol, searchMode)
          ) {
            return currentDraft;
          }

          return {
            ...currentDraft,
            latestPrice: quote.price,
            latestPriceDate: quote.priceDate,
            latestPriceMarketTimestamp: quote.marketTimestamp,
            latestPriceFetchedAt: quote.fetchedAt,
            previousClose: quote.previousClose ?? currentDraft.previousClose,
            marketCurrency: quote.marketCurrency,
            provider: quote.provider,
            providerId: quote.providerId ?? currentDraft.providerId,
            priceScale: quote.priceScale ?? currentDraft.priceScale,
          };
        });
        setQuoteError(null);
      } catch {
        if (
          !isCancelled &&
          requestSeq === quoteRequestSeqRef.current &&
          draftQuotePreviewRequest.kind === "etf"
        ) {
          setQuoteError(
            "Nie udało się pobrać aktualnego kursu. Możesz dodać ETF z ceną transakcji."
          );
        }
      } finally {
        if (!isCancelled && requestSeq === quoteRequestSeqRef.current) {
          setIsQuoteLoading(false);
        }
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [
    draft.latestPrice,
    draftQuotePreviewRequest,
    searchMode,
  ]);

  /** A pair chosen from the list on the CFD page: its price currency and lot size are known. */
  const handlePickForexPair = (symbol: string) => {
    const pair = getForexPair(symbol);
    if (!pair) return;
    const name = `${pair.base}/${pair.quote}`;
    quoteRequestSeqRef.current += 1;
    lastPreviewRequestKeyRef.current = "";
    isManualSymbolRef.current = false;
    setIsSearching(false);
    setSearchError(null);
    setQuoteError(null);
    setResults([]);
    setEtfResultGroups([]);
    setAssetSuccess(null);
    // The search must not replace the pair with a share of a similar name.
    setPrefilledInstrument({ query: name, symbol: pair.symbol });
    setDraft((currentDraft) => ({
      ...currentDraft,
      kind: "stock",
      query: name,
      name,
      symbol: pair.symbol,
      marketCurrency: pair.quote,
      provider: "catalog",
      providerId: undefined,
      priceScale: undefined,
      isin: undefined,
      issuerCountry: undefined,
      instrumentIdentity: undefined,
      contractMultiplier: FOREX_LOT_SIZE,
      contractMultiplierInput: String(FOREX_LOT_SIZE),
      latestPrice: undefined,
      latestPriceDate: undefined,
      previousClose: undefined,
    }));
  };

  const handlePickResult = async (result: AssetSearchResult) => {
    const selectedEtf = result.kind === "etf" && "instrumentIdentity" in result
      ? (result as EtfListing)
      : null;
    const normalizedResultSymbol = normalizeSymbolForMode(result.symbol, searchMode);

    quoteRequestSeqRef.current += 1;
    lastPreviewRequestKeyRef.current = "";
    isManualSymbolRef.current = false;
    setIsSearching(false);
    setSearchError(null);
    setQuoteError(null);
    setIsQuoteLoading(Boolean(selectedEtf));
    setDraft((currentDraft) => ({
      ...currentDraft,
      query: result.name,
      name: result.name,
      symbol: normalizedResultSymbol,
      marketCurrency: result.marketCurrency,
      provider: result.provider,
      providerId: result.providerId,
      priceScale: result.priceScale,
      issuerCountry: result.issuerCountry,
      issuerCountrySource: result.issuerCountrySource,
      isin: result.isin,
      instrumentIdentity: selectedEtf?.instrumentIdentity,
      // The ETF or ETC tab decides; a draft from elsewhere falls back to a guess from the name.
      fundType: selectedEtf ? currentDraft.fundType ?? suggestExchangeProductType(result.name, selectedEtf.instrumentIdentity.securityType, selectedEtf.instrumentIdentity.securityType2) : undefined,
      marketCurrencyConfirmed: Boolean(selectedEtf?.instrumentIdentity.currency),
      latestPrice: undefined,
      latestPriceDate: undefined,
      previousClose: undefined,
    }));
    setResults([]);
    setEtfResultGroups([]);

    if (!selectedEtf) {
      return;
    }

    try {
      const resolvedListing = await resolveEtfListingPrice(selectedEtf);

      setDraft((currentDraft) => {
        if (
          currentDraft.kind !== "etf" ||
          normalizeSymbol(currentDraft.symbol) !== normalizedResultSymbol
        ) {
          return currentDraft;
        }

        return {
          ...currentDraft,
          marketCurrency: resolvedListing.marketCurrency,
          provider: resolvedListing.provider,
          providerId: resolvedListing.providerId,
          priceScale: resolvedListing.priceScale,
          instrumentIdentity: resolvedListing.instrumentIdentity,
          isin: resolvedListing.isin ?? currentDraft.isin,
          marketCurrencyConfirmed: Boolean(resolvedListing.instrumentIdentity.currency),
        };
      });
      setQuoteError(
        resolvedListing.priceStatus === "unavailable"
          ? "Brak aktualnego kursu dla wybranego listingu. Możesz dodać ETF z ceną transakcji."
          : null
      );
    } catch {
      setQuoteError(
        "Nie udało się sprawdzić aktualnego kursu. Możesz dodać ETF z ceną transakcji."
      );
    } finally {
      setIsQuoteLoading(false);
    }
  };

  const resolveDraftQuote = async (
    normalizedSymbol: string,
    options?: {
      allowRetry?: boolean;
    }
  ): Promise<AssetQuote | null> => {
    if (draft.latestPrice && draft.latestPrice > 0) {
      return {
        symbol: normalizedSymbol,
        price: draft.latestPrice,
        priceDate: draft.latestPriceDate,
        previousClose: draft.previousClose,
        marketCurrency: draft.marketCurrency,
        provider: draft.provider,
        providerId: draft.providerId,
        priceScale: draft.priceScale,
        fetchedAt: new Date().toISOString(),
      };
    }

    if (draft.instrumentType === "CFD" && !getCfdQuoteSource({ instrumentType: "CFD", symbol: normalizedSymbol })) {
      return null;
    }

    if (draft.kind === "etf" && !draft.providerId) {
      setQuoteError(
        "Brak aktualnego kursu dla wybranego listingu. Możesz dodać ETF z ceną transakcji."
      );
      return null;
    }

    const requestSeq = ++quoteRequestSeqRef.current;
    setIsQuoteLoading(true);
    setQuoteError(null);

    try {
      const quote = await fetchDraftQuoteWithRetry({
        symbol: normalizedSymbol,
        kind: draft.kind,
        marketCurrency: draft.marketCurrency,
        provider: draft.provider,
        providerId: draft.providerId,
        priceScale: draft.priceScale,
        instrumentType: draft.instrumentType === "CFD" ? "CFD" : undefined,
        // The price the user traded at is what a checked CFD source is compared with.
        cfdReferences: draft.instrumentType === "CFD" && draft.purchasePrice > 0 ? [{ date: draft.purchaseDate, price: draft.purchasePrice }] : undefined,
      }, options);

      if (requestSeq !== quoteRequestSeqRef.current) {
        return null;
      }

      applyQuoteToDraftIfCurrent(
        normalizedSymbol,
        quote,
        draft.kind === "etf"
          ? "Brak aktualnego kursu dla wybranego listingu. Możesz dodać ETF z ceną transakcji."
          : "Brak kursu dla tego tickera. Sprawdź symbol i spróbuj ponownie."
      );

      return quote;
    } catch (error) {
      // A verified ETF listing remains a valid historical transaction even
      // when its optional live-quote provider is temporarily unavailable.
      // Other asset kinds retain their existing strict quote failure path.
      if (draft.kind === "etf") {
        setQuoteError(
          "Nie udało się pobrać aktualnego kursu. Możesz dodać ETF z ceną transakcji."
        );
        return null;
      }

      throw error;
    } finally {
      if (requestSeq === quoteRequestSeqRef.current) {
        setIsQuoteLoading(false);
      }
    }
  };

  const buildBondSettlementSale = ({
    baseSale,
    representativeLot,
    preview,
    transactionKind,
    extra,
  }: {
    baseSale: PortfolioSale;
    representativeLot?: PortfolioAsset;
    preview: BondRedemptionQuote;
    transactionKind: "bond-redemption" | "bond-swap";
    extra?: Partial<PortfolioSale>;
  }): PortfolioSale => {
    const grossProfitLossPln = round(
      preview.grossValueTotal - baseSale.realizedInvestedPln
    );

    return {
      ...baseSale,
      transactionKind,
      settlementDate: preview.settlementDate,
      bondMeta: representativeLot?.bondMeta ?? baseSale.bondMeta,
      grossProceedsPln: preview.grossValueTotal,
      grossProfitLossPln,
      grossProceedsValue: preview.grossValueTotal,
      grossProfitLossValue: grossProfitLossPln,
      taxTotalPln: preview.taxTotal,
      redemptionFeeTotalPln: preview.feeTotal,
      ...extra,
    };
  };

  const handleAddBondAsset = async () => {
    const expectedScopeKey = operationScopeKeyRef.current;
    const targetPortfolio = resolveCurrentOperationTarget();
    if (!targetPortfolio) {
      setBondError("Wybierz portfel docelowy przed dodaniem obligacji.");
      return;
    }
    const normalizedCode = normalizeTreasuryBondCode(bondDraft.code);
    const purchaseDate = toDateInputValue(bondDraft.purchaseDate);

    resetBondInteractionState();
    setBondError(null);
    setSyncError(null);

    if (!normalizedCode || bondDraft.quantity <= 0 || bondDraft.purchasePrice <= 0) {
      setBondError("Podaj kod obligacji, ilość, datę operacji i cenę zakupu.");
      return;
    }

    // The maturity and every interest period are counted from the purchase date, so a date on which
    // the series was not sold would give a made-up value.
    if (isTreasuryBondCode(normalizedCode) && !isTreasuryBondPurchaseDateInIssueWindow(normalizedCode, purchaseDate)) {
      setBondError(`Serię ${normalizedCode} sprzedawano tylko ${describeTreasuryBondSaleMonth(normalizedCode)}. Ustaw datę zakupu z tego miesiąca.`);
      return;
    }

    const targetBondGroupKey = getPortfolioAssetGroupKey({
      kind: "bond",
      symbol: normalizedCode,
    });
    const targetBondGroups = new Set(targetPortfolio.assets.map(getPortfolioAssetGroupKey));
    const planLimitError = getFreePlanAssetLimitError(
      targetBondGroups.size + (targetBondGroups.has(targetBondGroupKey) ? 0 : 1)
    );

    if (planLimitError) {
      setBondError(planLimitError);
      return;
    }

    try {
      const response =
        bondSeries &&
        bondQuote &&
        bondSeries.code === normalizedCode &&
        bondQuote.maturityDate ===
          getTreasuryBondMaturityDate(purchaseDate, bondSeries.yearsToMaturity)
          ? { series: bondSeries, quote: bondQuote }
          : await fetchTreasuryBondSeries({
              code: normalizedCode,
              purchaseDate,
            });
      const currentTarget = getCurrentOperationTarget(
        targetPortfolio.id,
        expectedScopeKey
      );
      const currentBondGroups = new Set(currentTarget.assets.map(getPortfolioAssetGroupKey));
      const currentPlanLimitError = getFreePlanAssetLimitError(
        currentBondGroups.size + (currentBondGroups.has(targetBondGroupKey) ? 0 : 1)
      );
      if (currentPlanLimitError) {
        setBondError(currentPlanLimitError);
        return;
      }
      const nextAssetGroupKey = getPortfolioAssetGroupKey({
        kind: "bond",
        symbol: normalizedCode,
      });
      const existingGroupOrder = currentTarget.assets.find(
        (asset) => getPortfolioAssetGroupKey(asset) === nextAssetGroupKey
      )?.groupOrder;
      const nextAsset: PortfolioAsset = {
        id: createAssetId(),
        name: getTreasuryBondDisplayName(response.series),
        symbol: normalizedCode,
        kind: "bond",
        purchaseDate,
        quantity: bondDraft.quantity,
        purchasePrice: round(bondDraft.purchasePrice, 2),
        purchaseCurrency: "PLN",
        purchasePriceCurrency: "PLN",
        purchaseFxRateToPln: 1,
        purchaseSettlementFxRateToPln: 1,
        feePln: 0,
        marketCurrency: "PLN",
        provider: "obligacjeskarbowe",
        latestPrice: response.quote.grossValue,
        previousClose: response.quote.previousClose,
        latestPriceFetchedAt: response.quote.fetchedAt,
        lastUpdatedAt: response.quote.fetchedAt,
        bondMeta: response.series,
        groupOrder: existingGroupOrder ?? getNextGroupOrder(currentTarget.assets),
        createdAt: new Date().toISOString(),
      };
      const nextPortfolio = ensurePortfolioCoreModel({
        ...currentTarget,
        assets: normalizeStoredPortfolioAssets([nextAsset, ...currentTarget.assets]),
      });
      const approvedPortfolio = await approveCash(currentTarget, nextPortfolio);
      if (!approvedPortfolio) {
        setBondError(new CashDeclinedError().message);
        return;
      }
      await commitOperationPortfolioSnapshot(
        approvedPortfolio,
        targetPortfolio.id,
        expectedScopeKey
      );
      resetAssetEntryForm();
      // The bond page keeps its form open for the next series, with the confirmation in it.
      setBondSuccess(`Obligacja została dodana do portfela „${targetPortfolio.name}”.`);
      announceTrade({ action: "buy-bond", quantity: nextAsset.quantity, name: nextAsset.name, symbol: nextAsset.symbol, price: nextAsset.purchasePrice, currency: "PLN", portfolioName: targetPortfolio.name });
    } catch (error) {
      setBondError(toErrorMessage(error, "Nie udało się dodać obligacji."));
    }
  };

  const handleSellBondAsset = async () => {
    const expectedScopeKey = operationScopeKeyRef.current;
    const targetPortfolio = resolveCurrentOperationTarget();
    if (!targetPortfolio) {
      setBondError("Wybierz portfel docelowy przed zapisaniem sprzedaży obligacji.");
      return;
    }
    const normalizedCode = normalizeTreasuryBondCode(bondDraft.code);
    const saleDate = toDateInputValue(bondDraft.purchaseDate);

    setBondRedemptionError(null);
    setBondSwapError(null);
    setBondError(null);
    setSyncError(null);

    if (!normalizedCode || bondDraft.quantity <= 0 || bondDraft.purchasePrice <= 0) {
      setBondError("Podaj kod obligacji, ilość, datę sprzedaży i cenę sprzedaży.");
      return;
    }

    try {
      const currentTarget = getCurrentOperationTarget(
        targetPortfolio.id,
        expectedScopeKey
      );
      const targetGroup = getBondGroup(normalizedCode, currentTarget);

      if (!targetGroup) {
        throw new Error("Nie znaleziono pozycji do sprzedaży.");
      }

      const representativeLot = targetGroup.lots[0];
      const result = applySaleToPortfolio({
        assets: currentTarget.assets,
        group: targetGroup,
        draft: {
          groupKey: targetGroup.key,
          name: targetGroup.name,
          symbol: normalizedCode,
          kind: "bond",
          purchaseCurrency: "PLN",
          marketCurrency: "PLN",
          provider: representativeLot?.provider ?? "obligacjeskarbowe",
          providerId: representativeLot?.providerId,
          priceScale: representativeLot?.priceScale,
          maxQuantity: targetGroup.quantity,
          quantity: bondDraft.quantity,
          quantityInput: bondDraft.quantityInput,
          salePrice: bondDraft.purchasePrice,
          salePriceInput: bondDraft.purchasePriceInput,
          saleDate,
          feePln: 0,
        },
        fxRates,
      });

      const nextPortfolio = ensurePortfolioCoreModel({
        ...currentTarget,
        assets: result.assets,
        sales: getSortedPortfolioSales([result.sale, ...(currentTarget.sales ?? [])]),
      });
      await commitOperationPortfolioSnapshot(
        nextPortfolio,
        targetPortfolio.id,
        expectedScopeKey
      );
      setBondRedemptionPreview(null);
      setBondSwapPreview(null);
      clearBondDraftSelection();
      setBondSuccess(`Sprzedaż obligacji została zapisana w portfelu „${targetPortfolio.name}”.`);
      announceTrade({ action: "sell-bond", quantity: result.sale.quantity, name: result.sale.name, symbol: result.sale.symbol, price: result.sale.salePrice, currency: "PLN", portfolioName: targetPortfolio.name });
      setBondError(null);
    } catch (error) {
      setBondError(toErrorMessage(error, "Nie udało się zapisać sprzedaży obligacji."));
    }
  };

  const handleRedeemBondAsset = async () => {
    const expectedScopeKey = operationScopeKeyRef.current;
    const targetPortfolio = resolveCurrentOperationTarget();
    if (!targetPortfolio) {
      setBondRedemptionError("Wybierz portfel docelowy przed zapisaniem wykupu.");
      return;
    }
    const normalizedCode = normalizeTreasuryBondCode(bondDraft.code);
    const requestDate = toDateInputValue(bondDraft.purchaseDate);

    setBondRedemptionError(null);
    setBondSwapError(null);
    setBondError(null);
    setSyncError(null);

    if (!normalizedCode || bondDraft.quantity <= 0) {
      setBondRedemptionError("Podaj kod obligacji, ilość i datę dyspozycji wykupu.");
      return;
    }

    setIsBondRedemptionLoading(true);

    try {
      const preview = await buildBondRedemptionPreview({
        code: normalizedCode,
        quantity: bondDraft.quantity,
        requestDate,
        portfolio: targetPortfolio,
      });
      const currentTarget = getCurrentOperationTarget(
        targetPortfolio.id,
        expectedScopeKey
      );
      const targetGroup = getBondGroup(normalizedCode, currentTarget);

      if (!targetGroup) {
        throw new Error("Nie znaleziono pozycji do wykupu.");
      }
      if (bondDraft.quantity > targetGroup.quantity) {
        throw new Error("Ilość wykupu przekracza aktualną pozycję w wybranym portfelu.");
      }

      const representativeLot = targetGroup.lots[0];
      const result = applySaleToPortfolio({
        assets: currentTarget.assets,
        group: targetGroup,
        draft: {
          groupKey: targetGroup.key,
          name: targetGroup.name,
          symbol: normalizedCode,
          kind: "bond",
          purchaseCurrency: "PLN",
          marketCurrency: "PLN",
          provider: representativeLot?.provider ?? "obligacjeskarbowe",
          providerId: representativeLot?.providerId,
          priceScale: representativeLot?.priceScale,
          maxQuantity: targetGroup.quantity,
          quantity: bondDraft.quantity,
          quantityInput: bondDraft.quantityInput,
          salePrice: preview.grossValuePerUnit,
          salePriceInput: String(preview.grossValuePerUnit),
          saleDate: requestDate,
          feePln: round(preview.feeTotal + preview.taxTotal, 2),
        },
        fxRates,
      });

      const nextPortfolio = ensurePortfolioCoreModel({
        ...currentTarget,
        assets: result.assets,
        sales: getSortedPortfolioSales([
          buildBondSettlementSale({
            baseSale: result.sale,
            representativeLot,
            preview,
            transactionKind: "bond-redemption",
          }),
          ...(currentTarget.sales ?? []),
        ]),
      });
      await commitOperationPortfolioSnapshot(
        nextPortfolio,
        targetPortfolio.id,
        expectedScopeKey
      );
      setBondRedemptionPreview(preview);
      setBondSwapPreview(null);
      clearBondDraftSelection();
      setBondSuccess(`Wykup zapisano w portfelu „${targetPortfolio.name}”.`);
      announceTrade({ action: "redeem-bond", quantity: result.sale.quantity, name: result.sale.name, symbol: result.sale.symbol, price: result.sale.salePrice, currency: "PLN", portfolioName: targetPortfolio.name });
    } catch (error) {
      setBondRedemptionError(toErrorMessage(error, "Nie udało się zapisać wykupu."));
    } finally {
      setIsBondRedemptionLoading(false);
    }
  };

  const handleSwapBondAsset = async () => {
    const expectedScopeKey = operationScopeKeyRef.current;
    const targetPortfolio = resolveCurrentOperationTarget();
    if (!targetPortfolio) {
      setBondSwapError("Wybierz portfel docelowy przed zapisaniem zamiany obligacji.");
      return;
    }
    const normalizedSourceCode = normalizeTreasuryBondCode(bondDraft.code);
    const normalizedTargetCode = normalizeTreasuryBondCode(bondDraft.swapTargetCode);
    const requestDate = toDateInputValue(bondDraft.purchaseDate);

    setBondSwapError(null);
    setBondRedemptionError(null);
    setBondError(null);
    setSyncError(null);

    if (!normalizedSourceCode || bondDraft.quantity <= 0) {
      setBondSwapError("Podaj kod źródłowej obligacji, ilość i datę dyspozycji zamiany.");
      return;
    }

    if (!normalizedTargetCode || bondDraft.swapTargetQuantity <= 0) {
      setBondSwapError("Podaj kod docelowej serii oraz ilość obligacji po zamianie.");
      return;
    }

    setIsBondSwapLoading(true);

    try {
      const preview = await buildBondSwapPreview({
        code: normalizedSourceCode,
        quantity: bondDraft.quantity,
        requestDate,
        targetCode: normalizedTargetCode,
        targetQuantity: bondDraft.swapTargetQuantity,
        portfolio: targetPortfolio,
      });
      const currentTarget = getCurrentOperationTarget(
        targetPortfolio.id,
        expectedScopeKey
      );
      const targetGroup = getBondGroup(normalizedSourceCode, currentTarget);

      if (!targetGroup) {
        throw new Error("Nie znaleziono pozycji do zamiany.");
      }
      if (bondDraft.quantity > targetGroup.quantity) {
        throw new Error("Ilość zamiany przekracza aktualną pozycję w wybranym portfelu.");
      }

      const representativeLot = targetGroup.lots[0];
      const result = applySaleToPortfolio({
        assets: currentTarget.assets,
        group: targetGroup,
        draft: {
          groupKey: targetGroup.key,
          name: targetGroup.name,
          symbol: normalizedSourceCode,
          kind: "bond",
          purchaseCurrency: "PLN",
          marketCurrency: "PLN",
          provider: representativeLot?.provider ?? "obligacjeskarbowe",
          providerId: representativeLot?.providerId,
          priceScale: representativeLot?.priceScale,
          maxQuantity: targetGroup.quantity,
          quantity: bondDraft.quantity,
          quantityInput: bondDraft.quantityInput,
          salePrice: preview.sourceRedemption.grossValuePerUnit,
          salePriceInput: String(preview.sourceRedemption.grossValuePerUnit),
          saleDate: requestDate,
          feePln: round(
            preview.sourceRedemption.feeTotal + preview.sourceRedemption.taxTotal,
            2
          ),
        },
        fxRates,
      });
      const nextTargetGroupKey = getPortfolioAssetGroupKey({
        kind: "bond",
        symbol: preview.targetSeries.code,
      });
      const existingTargetGroupOrder = result.assets.find(
        (asset) => getPortfolioAssetGroupKey(asset) === nextTargetGroupKey
      )?.groupOrder;
      const swapTargetAssetId = createAssetId();
      const targetAsset: PortfolioAsset = {
        id: swapTargetAssetId,
        name: getTreasuryBondDisplayName(preview.targetSeries),
        symbol: preview.targetSeries.code,
        kind: "bond",
        purchaseDate: preview.settlementDate,
        quantity: preview.targetQuantity,
        purchasePrice: round(preview.swapPricePerUnit, 2),
        purchaseCurrency: "PLN",
        purchasePriceCurrency: "PLN",
        purchaseFxRateToPln: 1,
        purchaseSettlementFxRateToPln: 1,
        feePln: 0,
        marketCurrency: "PLN",
        provider: "obligacjeskarbowe",
        latestPrice: preview.targetQuote.grossValue,
        previousClose: preview.targetQuote.previousClose,
        latestPriceFetchedAt: preview.targetQuote.fetchedAt,
        lastUpdatedAt: preview.targetQuote.fetchedAt,
        bondMeta: preview.targetSeries,
        groupOrder: existingTargetGroupOrder ?? getNextGroupOrder(result.assets),
        createdAt: new Date().toISOString(),
      };

      const nextPortfolio = ensurePortfolioCoreModel({
        ...currentTarget,
        assets: normalizeStoredPortfolioAssets([targetAsset, ...result.assets]),
        sales: getSortedPortfolioSales([
          buildBondSettlementSale({
            baseSale: result.sale,
            representativeLot,
            preview: preview.sourceRedemption,
            transactionKind: "bond-swap",
            extra: {
              swapTargetCode: preview.targetCode,
              swapTargetQuantity: preview.targetQuantity,
              swapPricePerUnit: preview.swapPricePerUnit,
              swapResidualCashPln: preview.residualCashPln,
              swapTargetAssetId,
            },
          }),
          ...(currentTarget.sales ?? []),
        ]),
      });
      const approvedPortfolio = await approveCash(currentTarget, nextPortfolio);
      if (!approvedPortfolio) {
        setBondSwapError(new CashDeclinedError().message);
        return;
      }
      await commitOperationPortfolioSnapshot(
        approvedPortfolio,
        targetPortfolio.id,
        expectedScopeKey
      );
      setBondSwapPreview(preview);
      setBondRedemptionPreview(null);
      clearBondDraftSelection();
      setBondSuccess(`Zamianę zapisano w portfelu „${targetPortfolio.name}”.`);
      announceTrade({ action: "swap-bond", quantity: preview.targetQuantity, name: targetAsset.name, symbol: targetAsset.symbol, portfolioName: targetPortfolio.name });
    } catch (error) {
      setBondSwapError(toErrorMessage(error, "Nie udało się zapisać zamiany."));
    } finally {
      setIsBondSwapLoading(false);
    }
  };

  const handleAddAsset = async () => {
    const expectedScopeKey = operationScopeKeyRef.current;
    const targetPortfolio = resolveCurrentOperationTarget();
    if (!targetPortfolio) {
      setSearchError("Wybierz portfel docelowy przed dodaniem pozycji.");
      return;
    }
    const name = draft.name.trim() || draft.query.trim();
    const symbol = normalizeSymbolForMode(draft.symbol, searchMode);
    const purchaseDate = toDateInputValue(draft.purchaseDate);
    const isCfdPosition = draft.instrumentType === "CFD";
    const positionDirection = draft.positionDirection === "SHORT" ? "SHORT" : "LONG";
    const contractMultiplier = isCfdPosition ? draft.contractMultiplier : undefined;
    const isNonCashPosition = isCfdPosition || positionDirection === "SHORT";

    setSearchError(null);
    setQuoteError(null);

    if (!CRYPTO_UI_ENABLED && draft.kind === "crypto") {
      setSearchError("Dodawanie kryptowalut jest tymczasowo niedostępne.");
      return;
    }

    if (
      !name ||
      !symbol ||
      !purchaseDate ||
      draft.quantity <= 0 ||
      draft.purchasePrice <= 0 ||
      !Number.isFinite(draft.feePln) ||
      draft.feePln < 0
    ) {
      setSearchError("Uzupełnij nazwę, ticker, datę, dodatnią ilość i cenę oraz nieujemną prowizję.");
      return;
    }

    if (
      draft.kind === "etf" &&
      !hasStableEtfListingIdentity(draft.instrumentIdentity, draft.marketCurrencyConfirmed)
    ) {
      setSearchError(
        "Wybierz konkretny, zweryfikowany listing ETF z wyników wyszukiwania."
      );
      return;
    }

    if (
      isCfdPosition &&
      (!Number.isFinite(contractMultiplier) || (contractMultiplier ?? 0) <= 0)
    ) {
      setSearchError("Podaj dodatni mnożnik kontraktu zgodny ze specyfikacją brokera.");
      return;
    }

    // A standard lot is 100 000 units of the first currency, so its price is in the second one.
    // A position from a broker's file states its size differently and is not touched.
    const forexPair = isCfdPosition ? getForexPair(symbol) : null;
    if (forexPair && contractMultiplier === FOREX_LOT_SIZE && toCurrencyCode(draft.marketCurrency, "PLN") !== forexPair.quote) {
      setSearchError(`Kurs ${forexPair.base}/${forexPair.quote} jest podany w ${forexPair.quote}. Ustaw walutę instrumentu na ${forexPair.quote}.`);
      return;
    }

    if (isQuoteLoading && draft.kind !== "etf" && !isNonCashPosition) {
      setQuoteError("Poczekaj na pobranie kursu przed dodaniem pozycji.");
      return;
    }

    const targetAssets = normalizeStoredPortfolioAssets(targetPortfolio.assets);
    const prospectiveGroupKey = getPortfolioAssetGroupKey({
      kind: draft.kind,
      symbol,
      instrumentIdentity: draft.instrumentIdentity,
      instrumentType: isCfdPosition ? "CFD" : undefined,
      positionDirection,
    });
    const targetAssetGroups = new Set(targetAssets.map(getPortfolioAssetGroupKey));
    const planLimitError = getFreePlanAssetLimitError(
      targetAssetGroups.size + (targetAssetGroups.has(prospectiveGroupKey) ? 0 : 1)
    );

    if (planLimitError) {
      setSearchError(planLimitError);
      return;
    }

    if (symbol !== normalizeSymbolForMode(draft.symbol, searchMode)) {
      setDraft((currentDraft) => ({
        ...currentDraft,
        symbol,
      }));
    }

    if (assetAddInFlightRef.current) {
      return;
    }

    assetAddInFlightRef.current = true;
    setIsAssetAddPending(true);

    try {
      const purchaseCurrency = toCurrencyCode(draft.purchaseCurrency, "PLN");
      const expectedPriceCurrency = toCurrencyCode(
        draft.marketCurrency,
        draft.marketCurrency
      );
      const prefetchedFxCodes = new Set([purchaseCurrency, expectedPriceCurrency]);

      // Quote and historical FX are independent for a selected listing. They
      // used to run serially, making the add action wait for both latencies.
      const [quote, prefetchedFxRates] = await Promise.all([
        resolveDraftQuote(symbol, {
          allowRetry: shouldRetryQuoteRequest(searchMode),
        }).catch((error) => {
          if (isNonCashPosition) return null;
          throw error;
        }),
        fetchHistoricalFxRates(
          [purchaseCurrency, expectedPriceCurrency],
          purchaseDate
        ),
      ]);

      if (!quote && draft.kind !== "etf" && !isNonCashPosition) {
        return;
      }

      const storedSymbol = normalizeSymbolForMode(quote?.symbol ?? symbol, searchMode);
      const storedName = quote?.name?.trim() || name;
      const marketCurrency = quote?.marketCurrency ?? draft.marketCurrency;
      const purchasePriceCurrency = toCurrencyCode(marketCurrency, draft.marketCurrency);
      const purchaseFxRates = prefetchedFxCodes.has(purchasePriceCurrency)
        ? prefetchedFxRates
        : await fetchHistoricalFxRates(
            [purchaseCurrency, purchasePriceCurrency],
            purchaseDate
          );
      const purchaseFxRateToPln = getVerifiedHistoricalFxRate(purchasePriceCurrency, purchaseFxRates);
      const purchaseSettlementFxRateToPln = getVerifiedHistoricalFxRate(purchaseCurrency, purchaseFxRates);

      if (!purchaseFxRateToPln || !purchaseSettlementFxRateToPln) {
        setSearchError(
          "Brakuje kursu FX z dnia transakcji. Nie zapisano pozycji z niepewną wyceną."
        );
        return;
      }
      const currentTarget = getCurrentOperationTarget(
        targetPortfolio.id,
        expectedScopeKey
      );
      const currentAssets = normalizeStoredPortfolioAssets(currentTarget.assets);
      const nextAssetGroupKey = getPortfolioAssetGroupKey({
        kind: draft.kind,
        symbol: storedSymbol,
        instrumentIdentity: draft.instrumentIdentity,
        instrumentType: isCfdPosition ? "CFD" : quote?.instrumentType,
        positionDirection,
      });
      const currentAssetGroups = new Set(currentAssets.map(getPortfolioAssetGroupKey));
      const currentPlanLimitError = getFreePlanAssetLimitError(
        currentAssetGroups.size + (currentAssetGroups.has(nextAssetGroupKey) ? 0 : 1)
      );
      if (currentPlanLimitError) {
        setSearchError(currentPlanLimitError);
        return;
      }
      if (
        isCfdPosition &&
        currentAssets.some(
          (asset) =>
            getPortfolioAssetGroupKey(asset) === nextAssetGroupKey &&
            (asset.contractMultiplier ?? 1) !== contractMultiplier
        )
      ) {
        setSearchError(
          "Ta pozycja CFD ma już inny mnożnik kontraktu. Nie połączę kontraktów o różnej wielkości w jedną pozycję."
        );
        return;
      }
      const existingGroupOrder = currentAssets.find(
        (asset) => getPortfolioAssetGroupKey(asset) === nextAssetGroupKey
      )?.groupOrder;

      const nextAsset: PortfolioAsset = {
        id: createAssetId(),
        name: storedName,
        symbol: storedSymbol,
        kind: draft.kind,
        instrumentType: isCfdPosition
          ? "CFD"
          : draft.kind === "etf" && draft.fundType === "ETC"
          ? "ETC"
          : quote?.instrumentType ??
            (draft.kind === "etf" && draft.instrumentIdentity?.instrumentType === "ETF"
              ? "ETF"
              : getInstrumentTypeForAssetKind(draft.kind)),
        positionDirection,
        contractMultiplier,
        purchaseDate,
        quantity: draft.quantity,
        purchasePrice: draft.purchasePrice,
        purchaseCurrency,
        purchasePriceCurrency,
        purchaseFxRateToPln,
        purchaseSettlementFxRateToPln,
        feePln: draft.feePln,
        marketCurrency,
        provider: quote?.provider ?? draft.provider,
        providerId: quote?.providerId ?? draft.providerId,
        priceScale: quote?.priceScale ?? draft.priceScale,
        issuerCountry: draft.issuerCountry,
        issuerCountrySource: draft.issuerCountrySource,
        isin: draft.isin,
        instrumentIdentity: draft.instrumentIdentity,
        latestPrice: quote?.price,
        latestPriceDate: quote?.priceDate,
        latestPriceMarketTimestamp: quote?.marketTimestamp,
        latestPriceFetchedAt: quote?.fetchedAt,
        previousClose: quote?.previousClose ?? draft.previousClose,
        lastUpdatedAt: quote?.fetchedAt,
        groupOrder: existingGroupOrder ?? getNextGroupOrder(currentAssets),
        createdAt: new Date().toISOString(),
      };

      isManualSymbolRef.current = false;
      const nextAssets = normalizeStoredPortfolioAssets([nextAsset, ...currentAssets]);
      const portfolioWithInstrument = ensurePortfolioCoreModel({
        ...currentTarget,
        assets: nextAssets,
        sales: currentTarget.sales ?? [],
        realizedAdjustments: currentTarget.realizedAdjustments ?? [],
      });
      let nextAccounts = portfolioWithInstrument.accounts ?? [];

      // Keep the linked account available for the core trade record. CFD and
      // short notional is not booked as an ordinary cash purchase; only their
      // commission is posted to cash.
      nextAccounts = ensurePortfolioCashAccount(
        nextAccounts,
        portfolioWithInstrument.id,
        purchaseCurrency
      ).accounts;
      let positionFeeAccountId = `${portfolioWithInstrument.id}:account:cash:PLN`;
      if (draft.feePln > 0 || isNonCashPosition) {
        const ensuredFeeAccount = ensurePortfolioCashAccount(
          nextAccounts,
          portfolioWithInstrument.id,
          "PLN"
        );
        nextAccounts = ensuredFeeAccount.accounts;
        positionFeeAccountId = ensuredFeeAccount.account.id;
      }

      const manualFeeOperation = isNonCashPosition && draft.feePln > 0
        ? buildCashOperation({
            id: `op-manual-position-open-fee-${nextAsset.id}`,
            portfolioId: portfolioWithInstrument.id,
            accountId: positionFeeAccountId,
            operationType: "FEE",
            amount: draft.feePln,
            currency: "PLN",
            date: purchaseDate,
            notes: `Prowizja otwarcia ${isCfdPosition ? "CFD" : "short"} ${storedSymbol}`,
          })
        : null;
      const cashOperation = isNonCashPosition
        ? null
        : buildCashImpactBuyOperation(portfolioWithInstrument.id, nextAsset);
      const nextPortfolio = ensurePortfolioCoreModel({
        ...portfolioWithInstrument,
        assets: nextAssets,
        accounts: nextAccounts,
        operations: [
          ...(portfolioWithInstrument.operations ?? []).filter(
            (operation) => operation.id !== cashOperation?.id && operation.id !== manualFeeOperation?.id
          ),
          ...(cashOperation ? [cashOperation] : []),
          ...(manualFeeOperation ? [manualFeeOperation] : []),
        ],
      });

      // A portfolio that tracks cash has to cover the purchase, or the commission of a CFD or short.
      const approvedPortfolio = await approveCash(currentTarget, nextPortfolio);
      if (!approvedPortfolio) {
        setSearchError(new CashDeclinedError().message);
        return;
      }
      await commitOperationPortfolioSnapshot(
        approvedPortfolio,
        targetPortfolio.id,
        expectedScopeKey
      );
      resetAssetEntryForm();
      setAssetSuccess(`Pozycja została dodana do portfela „${targetPortfolio.name}”.`);
      announceTrade({
        action: isCfdPosition ? "open-cfd" : positionDirection === "SHORT" ? "open-short" : "buy",
        quantity: nextAsset.quantity, name: nextAsset.name, symbol: nextAsset.symbol,
        price: nextAsset.purchasePrice, currency: nextAsset.purchasePriceCurrency ?? nextAsset.purchaseCurrency,
        portfolioName: targetPortfolio.name,
      });
    } catch (error) {
      setSearchError(toErrorMessage(error, "Nie udało się dodać pozycji."));
    } finally {
      assetAddInFlightRef.current = false;
      setIsAssetAddPending(false);
    }
  };

  const handleSellAsset = async () => {
    const expectedScopeKey = operationScopeKeyRef.current;
    const targetPortfolio = resolveCurrentOperationTarget();
    if (!targetPortfolio) {
      setSearchError("Wybierz portfel docelowy przed zapisaniem sprzedaży.");
      return;
    }
    const name = draft.name.trim() || draft.query.trim();
    const symbol = normalizeSymbolForMode(draft.symbol, searchMode);
    const saleDate = toDateInputValue(draft.purchaseDate);

    setSearchError(null);
    setQuoteError(null);

    if (
      !symbol ||
      !saleDate ||
      draft.quantity <= 0 ||
      draft.purchasePrice <= 0 ||
      !Number.isFinite(draft.feePln) ||
      draft.feePln < 0
    ) {
      setSearchError("Uzupełnij ticker, datę, dodatnią ilość i cenę oraz nieujemną prowizję.");
      return;
    }

    const groupKey = getPortfolioAssetGroupKey({
      kind: draft.kind,
      symbol,
      instrumentIdentity: draft.instrumentIdentity,
      instrumentType: draft.instrumentType === "CFD" ? "CFD" : undefined,
      positionDirection: draft.positionDirection === "SHORT" ? "SHORT" : "LONG",
    });
    const targetGroup = getGroupedPortfolioAssets(
      targetPortfolio.assets,
      fxRates,
      toCurrencyCode(targetPortfolio.baseCurrency, "PLN")
    ).find((group) => group.key === groupKey);

    if (!targetGroup) {
      setSearchError("Nie masz otwartej pozycji dla tego aktywa.");
      return;
    }

    try {
      const representativeLot = targetGroup.lots[0];
      const saleCurrency = toCurrencyCode(draft.marketCurrency, targetGroup.marketCurrency);
      const settlementCurrency = toCurrencyCode(
        draft.purchaseCurrency,
        representativeLot?.purchaseCurrency ?? "PLN"
      );
      const historicalFxCodes = Array.from(
        new Set(
          [
            settlementCurrency,
            saleCurrency,
            ...targetGroup.lots.flatMap((lot) => [
              lot.purchaseCurrency,
              lot.purchasePriceCurrency,
              lot.marketCurrency,
            ]),
          ]
            .map((code) => toCurrencyCode(code))
            .filter(Boolean)
        )
      );
      let saleFxRates: FxRates = { PLN: 1 };
      let saleFxQuality: FxRatesResponse["quality"];

      try {
        const response = await fetchFxRates(historicalFxCodes, saleDate, true);
        saleFxRates = { ...response.rates, PLN: 1 };
        saleFxQuality = response.quality;
      } catch {
        saleFxQuality = {};
      }

      const missingHistoricalFx = historicalFxCodes.filter((currency) =>
        !getVerifiedHistoricalFxRate(currency, { rates: saleFxRates, quality: saleFxQuality })
      );
      if (missingHistoricalFx.length > 0) {
        setSearchError(
          `Brakuje zweryfikowanego historycznego kursu FX (${missingHistoricalFx.join(", ")}) z dnia transakcji. Nie zapisano sprzedaży z niepewnym wynikiem.`
        );
        return;
      }

      const currentTarget = getCurrentOperationTarget(
        targetPortfolio.id,
        expectedScopeKey
      );
      const currentGroup = getGroupedPortfolioAssets(
        currentTarget.assets,
        saleFxRates,
        toCurrencyCode(currentTarget.baseCurrency, "PLN")
      ).find((group) => group.key === groupKey);
      if (!currentGroup) {
        throw new Error("Pozycja nie jest już dostępna w wybranym portfelu.");
      }
      const currentRepresentativeLot = currentGroup.lots[0];
      if (draft.quantity > currentGroup.quantity) {
        throw new Error("Ilość sprzedaży przekracza aktualną pozycję w tym portfelu.");
      }
      const result = applySaleToPortfolio({
        assets: currentTarget.assets,
        group: currentGroup,
        draft: {
          groupKey,
          name: name || currentGroup.name,
          symbol,
          kind: draft.kind,
          purchaseCurrency: settlementCurrency,
          marketCurrency: saleCurrency,
          provider: currentRepresentativeLot?.provider ?? draft.provider,
          providerId: currentRepresentativeLot?.providerId ?? draft.providerId,
          priceScale: currentRepresentativeLot?.priceScale ?? draft.priceScale,
          maxQuantity: currentGroup.quantity,
          quantity: draft.quantity,
          quantityInput: draft.quantityInput,
          salePrice: draft.purchasePrice,
          salePriceInput: draft.purchasePriceInput,
          saleDate,
          feePln: draft.feePln,
        },
        fxRates: saleFxRates,
      });

      isManualSymbolRef.current = false;
      const nextSales = getSortedPortfolioSales([result.sale, ...(currentTarget.sales ?? [])]);
      const portfolioWithSale = ensurePortfolioCoreModel({
        ...currentTarget,
        assets: result.assets,
        sales: nextSales,
        realizedAdjustments: currentTarget.realizedAdjustments ?? [],
      });
      let nextAccounts = ensurePortfolioCashAccount(
        portfolioWithSale.accounts ?? [],
        portfolioWithSale.id,
        settlementCurrency
      ).accounts;
      const isNonCashPosition =
        currentGroup.instrumentType === "CFD" || currentGroup.positionDirection === "SHORT";
      let nonCashCloseOperations: import("@/types/portfolio").PortfolioOperation[] = [];

      if (isNonCashPosition) {
        const ensuredPlnAccount = ensurePortfolioCashAccount(
          nextAccounts,
          portfolioWithSale.id,
          "PLN"
        );
        nextAccounts = ensuredPlnAccount.accounts;
        const allocatedOpenFeesPln = result.sale.allocations.reduce(
          (total, allocation) => total + allocation.allocatedBuyFeePln,
          0
        );
        // The position lots hold the unrealized mark-to-market P/L. On close,
        // move only gross realized P/L to cash; commissions are separate FEE
        // entries, avoiding both notional cash movements and double-counting.
        const grossRealizedPnlPln = round(
          result.sale.realizedProfitLossPln + allocatedOpenFeesPln + result.sale.feePln,
          2
        );
        const realizedPnlOperation = buildCashOperation({
          id: `op-manual-position-close-pnl-${result.sale.id}`,
          portfolioId: portfolioWithSale.id,
          accountId: ensuredPlnAccount.account.id,
          operationType: "CUSTOM",
          amount: grossRealizedPnlPln,
          currency: "PLN",
          date: saleDate,
          notes: `Zrealizowany wynik ${currentGroup.instrumentType === "CFD" ? "CFD" : "short"} ${symbol}`,
        });
        const closeFeeOperation = result.sale.feePln > 0
          ? buildCashOperation({
              id: `op-manual-position-close-fee-${result.sale.id}`,
              portfolioId: portfolioWithSale.id,
              accountId: ensuredPlnAccount.account.id,
              operationType: "FEE",
              amount: result.sale.feePln,
              currency: "PLN",
              date: saleDate,
              notes: `Prowizja zamknięcia ${currentGroup.instrumentType === "CFD" ? "CFD" : "short"} ${symbol}`,
            })
          : null;
        nonCashCloseOperations = [realizedPnlOperation, ...(closeFeeOperation ? [closeFeeOperation] : [])];
      } else if (result.sale.feePln > 0 || (result.sale.taxTotalPln ?? 0) > 0) {
        nextAccounts = ensurePortfolioCashAccount(
          nextAccounts,
          portfolioWithSale.id,
          "PLN"
        ).accounts;
      }

      const cashOperation = isNonCashPosition
        ? null
        : buildCashImpactSellOperation(portfolioWithSale.id, result.sale);
      const nextPortfolio = ensurePortfolioCoreModel({
        ...portfolioWithSale,
        accounts: nextAccounts,
        operations: [
          ...(portfolioWithSale.operations ?? []).filter(
            (operation) => operation.id !== cashOperation?.id &&
              !nonCashCloseOperations.some((nextOperation) => nextOperation.id === operation.id)
          ),
          ...(cashOperation ? [cashOperation] : []),
          ...nonCashCloseOperations,
        ],
      });

      await commitOperationPortfolioSnapshot(
        nextPortfolio,
        targetPortfolio.id,
        expectedScopeKey
      );
      resetAssetEntryForm();
      setAssetSuccess(`Sprzedaż została zapisana w portfelu „${targetPortfolio.name}”.`);
      announceTrade({
        action: isNonCashPosition ? "close-position" : "sell",
        quantity: result.sale.quantity, name: result.sale.name, symbol: result.sale.symbol,
        price: result.sale.salePrice, currency: result.sale.marketCurrency,
        portfolioName: targetPortfolio.name,
      });
      setSyncError(null);
    } catch (error) {
      setSearchError(toErrorMessage(error, "Nie udało się zapisać sprzedaży."));
    }
  };

  const handleImportBrokerOperations = async (
    inputOperations: ImportedBrokerOperation[]
  ) => {
    if (!requireConcretePortfolioSelection()) {
      throw new Error("Wybierz konkretny portfel docelowy przed importem.");
    }
    if (!activePortfolio) {
      throw new Error("Brakuje aktywnego portfela do importu.");
    }

    const now = new Date().toISOString();
    const portfolioForImport =
      activePortfolioForEngine ??
      ensurePortfolioCoreModel({
        ...activePortfolio,
        assets,
        sales,
        realizedAdjustments,
      });
    const portfolioId = portfolioForImport.id;
    const existingImportKeys = getStoredImportedOperationKeys(portfolioForImport.operations ?? []);
    const operations = prepareXtbImportOperations(inputOperations, existingImportKeys);
    // A statement already held by another portfolio would be counted twice in the combined view.
    const importedElsewhere = findImportedInOtherPortfolios(
      operations,
      portfoliosRef.current.filter((portfolio) => portfolio.id !== portfolioId)
    );
    if (importedElsewhere.length > 0) {
      throw new Error(getImportedElsewhereMessage(importedElsewhere, portfolioForImport.name));
    }
    const importWarnings = operations.flatMap((operation) => operation.importWarning ? [operation.importWarning] : []);
    const importCurrencies = Array.from(
      new Set(
        operations
          .filter((operation) => operation.broker?.toUpperCase() !== "XTB")
          .flatMap((operation) => [
            operation.currency,
            operation.marketCurrency,
            operation.cashCurrency,
            operation.accountCurrency,
            operation.sourceCurrency,
            operation.targetCurrency,
          ])
          .filter((currency): currency is string => Boolean(currency?.trim()))
          .map((currency) => toCurrencyCode(currency, "PLN"))
      )
    );
    let importFxRates = fxRatesRef.current;

    const foreignImportCurrencies = importCurrencies.filter(
      (currency) => currency !== "PLN"
    );

    if (foreignImportCurrencies.length > 0) {
      try {
        const response = await fetchFxRates(foreignImportCurrencies);
        importFxRates = {
          ...FALLBACK_FX_RATES,
          ...fxRatesRef.current,
          ...response.rates,
        };
        fxRatesRef.current = importFxRates;
        setFxRates(importFxRates);
        setFxUpdatedAt(response.fetchedAt);
      } catch {
        importFxRates = {
          ...FALLBACK_FX_RATES,
          ...fxRatesRef.current,
        };
      }
    }

    // One dated batch per statement day, shared by its trades and cash rows.
    // These rates must never include the API's current-rate fallback.
    const xtbDates = new Map<string, Set<CurrencyCode>>();
    operations.filter((operation) => operation.broker?.toUpperCase() === "XTB")
      .forEach((operation) => {
        const codes = xtbDates.get(operation.date) ?? new Set<CurrencyCode>();
        const cashCurrency = getImportedStatementAccount(operation).currency;
        codes.add(cashCurrency);
        const marketCurrency = toCurrencyCode(operation.marketCurrency ?? operation.currency, cashCurrency);
        const isTrade = getImportedOperationType(operation) === "BUY" || getImportedOperationType(operation) === "SELL";
        if (isTrade && (operation.instrumentType === "CFD" ||
          !(typeof operation.cashAmount === "number" && operation.cashAmount > 0 &&
            typeof operation.marketAmount === "number" && operation.marketAmount > 0) &&
          !(typeof operation.exchangeRate === "number" && operation.exchangeRate > 0))) {
          codes.add(marketCurrency);
        }
        xtbDates.set(operation.date, codes);
      });
    const historicalRatesByDate = new Map<string, FxRates>();
    const pendingDates = Array.from(xtbDates.entries());
    let nextDateIndex = 0;
    const loadHistoricalImportRates = async () => {
      while (nextDateIndex < pendingDates.length) {
        const [date, codes] = pendingDates[nextDateIndex++];
        const foreignCodes = Array.from(codes).filter((code) => code !== "PLN");
        if (foreignCodes.length === 0) {
          historicalRatesByDate.set(date, { PLN: 1 });
          continue;
        }
        let datedRates: FxRates;
        try {
          const response = await fetchFxRates(foreignCodes, date, true);
          datedRates = { ...response.rates, PLN: 1 };
        } catch {
          throw new Error(
            `Nie można zaimportować operacji z ${date}: brak historycznych kursów ` +
            `${foreignCodes.join(", ")}/PLN. Spróbuj ponownie; nie użyto kursów bieżących ani 1:1.`
          );
        }
        const sample = operations.find((operation) => operation.date === date && operation.broker?.toUpperCase() === "XTB")!;
        foreignCodes.forEach((code) => requireImportedHistoricalFxRate(code, datedRates, sample));
        historicalRatesByDate.set(date, datedRates);
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, pendingDates.length) }, loadHistoricalImportRates));

    let nextAssets: PortfolioAsset[] = normalizeStoredPortfolioAssets(assets);
    let nextSales = getSortedPortfolioSales(sales);
    let nextRealizedAdjustments = getSortedPortfolioRealizedAdjustments(realizedAdjustments);
    let nextAccounts = portfolioForImport.accounts ?? [];
    let nextInstruments = portfolioForImport.instruments ?? [];
    let nextOperations = (portfolioForImport.operations ?? []).filter(
      (operation) => typeof operation.metadata.legacySource !== "string"
    );
    const existingOperationIds = new Set(nextOperations.map((operation) => operation.id));
    let importedBuys = 0;
    let importedSells = 0;
    let importedDividends = 0;
    let importedCashOperations = 0;
    let skippedSells = 0;
    let skippedInvalid = 0;
    let skippedDuplicates = 0;
    let skippedPlanLimit = 0;

    const appendImportedRealizedAdjustment = (
      operation: ImportedBrokerOperation,
      amount: number,
      note: string
    ) => {
      if (!Number.isFinite(amount) || amount === 0) return false;
      const importKey = `${operation.importKey ?? getImportedOperationId(portfolioId, operation)}:result`;

      if (nextRealizedAdjustments.some((adjustment) => adjustment.importKey === importKey)) {
        return false;
      }

      const currency = toCurrencyCode(
        operation.accountCurrency ?? operation.cashCurrency ?? operation.currency,
        "PLN"
      );
      const rate = operation.broker?.toUpperCase() === "XTB"
        ? requireImportedHistoricalFxRate(currency, historicalRatesByDate.get(operation.date) ?? {}, operation)
        : getFxRateToPlnSnapshot(currency, importFxRates);

      if (!rate) return false;

      nextRealizedAdjustments = getSortedPortfolioRealizedAdjustments([
        {
          id: `import-result-${getStableImportKeyHash(importKey)}`,
          amount: round(amount, 6),
          currency,
          amountPlnSnapshot: round(amount * rate),
          date: operation.date,
          source: "broker-import",
          importKey,
          note,
          createdAt: now,
        },
        ...nextRealizedAdjustments,
      ]);
      return true;
    };

    const appendCoreOperation = (
      operation: ImportedBrokerOperation,
      targetAccountId?: string,
      metadataPatch: Record<string, unknown> = {}
    ) => {
      const broker = normalizeImportedBroker(operation.broker);
      const { currency: sourceCurrency, accountNumber: sourceAccountNumber } =
        getImportedStatementAccount(operation);

      nextAccounts = upsertImportedAccount(
        nextAccounts,
        portfolioId,
        broker,
        sourceAccountNumber,
        sourceCurrency,
        now
      );

      const accountId = getImportedAccountId(
        portfolioId,
        broker,
        sourceAccountNumber,
        sourceCurrency
      );
      let resolvedTargetAccountId = targetAccountId;

      if (!resolvedTargetAccountId && (operation.targetAccountNumber || operation.targetCurrency)) {
        const targetCurrency = toCurrencyCode(
          operation.targetCurrency ?? operation.currency,
          sourceCurrency
        );

        nextAccounts = upsertImportedAccount(
          nextAccounts,
          portfolioId,
          broker,
          operation.targetAccountNumber,
          targetCurrency,
          now
        );
        resolvedTargetAccountId = getImportedAccountId(
          portfolioId,
          broker,
          operation.targetAccountNumber,
          targetCurrency
        );
      }

      const instrumentResult = upsertImportedInstrument(
        nextInstruments,
        portfolioId,
        operation,
        now
      );
      nextInstruments = instrumentResult.instruments;

      const importedOperation = buildImportedPortfolioOperation({
        portfolioId,
        accountId,
        targetAccountId: resolvedTargetAccountId,
        instrumentId: instrumentResult.instrumentId,
        operation,
        now,
      });
      const isXtb = operation.broker?.toUpperCase() === "XTB";
      const historicalRates = historicalRatesByDate.get(operation.date) ?? {};
      const historicalTrade = isXtb &&
        (importedOperation.operationType === "BUY" || importedOperation.operationType === "SELL")
        ? resolveImportedTradeValuation(operation, historicalRates)
        : undefined;
      const nextOperation = {
        ...importedOperation,
        metadata: {
          ...importedOperation.metadata,
          ...(isXtb ? {
            historicalFxVerified: true,
            historicalFxDate: operation.date,
            settlementFxRateToPln: requireImportedHistoricalFxRate(sourceCurrency, historicalRates, operation),
            purchaseFxRateToPln: historicalTrade?.purchaseFxRateToPln,
            purchasePriceCurrency: historicalTrade?.priceCurrency,
            feePln: historicalTrade?.totalFeePln,
          } : {}),
          ...metadataPatch,
        },
      };

      if (
        isImportedOperationDuplicate(
          operation,
          nextOperation.id,
          existingOperationIds,
          existingImportKeys
        )
      ) {
        skippedDuplicates += 1;
        return false;
      }

      const automaticConversion = buildAutomaticBrokerConversionOperation(
        nextOperation,
        operation
      );

      if (automaticConversion && !existingOperationIds.has(automaticConversion.id)) {
        nextOperations = [...nextOperations, automaticConversion];
        existingOperationIds.add(automaticConversion.id);
      }

      nextOperations = [...nextOperations, nextOperation];
      existingOperationIds.add(nextOperation.id);

      if (operation.importKey) {
        existingImportKeys.add(operation.importKey);
      }

      (operation.legacyImportKeys ?? []).forEach((key) => {
        if (key.trim()) {
          existingImportKeys.add(key);
        }
      });

      return true;
    };

    const orderedOperations = [...operations].sort(compareImportedBrokerOperations);

    for (const [operationIndex, operation] of orderedOperations.entries()) {
      if (operationIndex > 0 && operationIndex % 32 === 0) {
        await new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => resolve());
        });
      }

      const operationType = getImportedOperationType(operation);
      const operationId = getImportedOperationId(portfolioId, operation);

      if (
        isImportedOperationDuplicate(
          operation,
          operationId,
          existingOperationIds,
          existingImportKeys
        )
      ) {
        skippedDuplicates += 1;
        continue;
      }

      if (operationType !== "BUY" && operationType !== "SELL") {
        if (appendCoreOperation(operation)) {
          if (
            operationType === "CUSTOM" &&
            typeof operation.realizedProfitLoss === "number"
          ) {
            appendImportedRealizedAdjustment(
              operation,
              operation.realizedProfitLoss,
              `Zrealizowany wynik importowany: ${operation.name || operation.symbol}`
            );
          } else if (getImportedStandaloneExpense(operation) !== undefined) {
            appendImportedRealizedAdjustment(
              operation,
              getImportedStandaloneExpense(operation)!,
              `${typeof operation.financing === "number" ? "Koszt finansowania" : "Prowizja / koszt brokera"}: ${operation.name || operation.symbol || "pozycja"}`
            );
          }
          if (operationType === "DIVIDEND") {
            importedDividends += 1;
          } else {
            importedCashOperations += 1;
          }
        }

        continue;
      }

      if (!operation.symbol || operation.quantity <= 0 || operation.price <= 0) {
        if (operation.broker?.toUpperCase() === "XTB") {
          throw new Error(`Wiersz ${operation.rowNumber}: nieprawidłowy symbol, ilość lub cena transakcji XTB. Import nie został zapisany.`);
        }
        console.warn("[broker-import] Pominięto nieprawidłową transakcję.", {
          rowNumber: operation.rowNumber,
          importKey: operation.importKey,
          operationType,
          symbol: operation.symbol,
          quantity: operation.quantity,
          price: operation.price,
        });
        skippedInvalid += 1;
        if (operationType === "SELL") {
          skippedSells += 1;
        }

        continue;
      }

      const groupKey = getPortfolioAssetGroupKey({
        kind: operation.kind,
        symbol: operation.symbol,
        instrumentType: operation.instrumentType,
        positionDirection: getImportedPositionDirection(operation),
      });
      const importedMarketCurrency = toCurrencyCode(
        operation.marketCurrency ?? operation.currency,
        "PLN"
      );
      const importedCashCurrency = toCurrencyCode(
        operation.cashCurrency ?? operation.accountCurrency ?? operation.currency,
        "PLN"
      );
      const importedSettlementUnitPrice =
        operation.cashAmount && operation.quantity > 0
          ? round(operation.cashAmount / operation.quantity, 6)
          : operation.price;
      const hasImportedMarketUnitPrice =
        typeof operation.price === "number" &&
        Number.isFinite(operation.price) &&
        operation.price > 0;
      const importedUnitPrice = hasImportedMarketUnitPrice
        ? operation.price
        : importedSettlementUnitPrice;
      const importedPriceCurrency = hasImportedMarketUnitPrice
        ? importedMarketCurrency
        : importedCashCurrency;
      const xtbValuation = operation.broker?.toUpperCase() === "XTB"
        ? resolveImportedTradeValuation(operation, historicalRatesByDate.get(operation.date) ?? {})
        : undefined;
      const importedPurchaseFxRateToPln =
        xtbValuation?.purchaseFxRateToPln ?? (importedPriceCurrency === "PLN"
          ? 1
          : importedCashCurrency === "PLN" &&
              typeof operation.exchangeRate === "number" &&
              Number.isFinite(operation.exchangeRate) &&
              operation.exchangeRate > 0
            ? operation.exchangeRate
            : getFxRateToPlnSnapshot(importedPriceCurrency, importFxRates));
      const importedSettlementFxRateToPln = xtbValuation?.settlementFxRateToPln ?? getFxRateToPlnSnapshot(
        importedCashCurrency,
        importFxRates
      );

      if (!importedPurchaseFxRateToPln || !importedSettlementFxRateToPln) {
        console.warn("[broker-import] Pominięto transakcje bez kursu FX.", {
          rowNumber: operation.rowNumber,
          importKey: operation.importKey,
          symbol: operation.symbol,
          priceCurrency: importedPriceCurrency,
          settlementCurrency: importedCashCurrency,
        });
        skippedInvalid += 1;
        if (operationType === "SELL") {
          skippedSells += 1;
        }
        continue;
      }
      const importedFinancingPln =
        typeof operation.financing === "number" && Number.isFinite(operation.financing)
          ? Math.abs(operation.financing) * importedSettlementFxRateToPln
          : 0;
      const importedTotalFeePln = xtbValuation?.totalFeePln ?? round(operation.feePln + importedFinancingPln, 6);

      const positionDirection = getImportedPositionDirection(operation);
      const positionEffect = getImportedPositionEffect(operation);

      if (positionEffect === "OPEN") {
        const nextAssetGroups = new Set([
          ...nextAssets.map(getPortfolioAssetGroupKey),
          groupKey,
        ]).size;
        const planLimitError = getFreePlanAssetLimitError(nextAssetGroups);

        if (planLimitError) {
          skippedPlanLimit += 1;
          continue;
        }

        const existingGroupOrder = nextAssets.find(
          (asset) => getPortfolioAssetGroupKey(asset) === groupKey
        )?.groupOrder;
        const nextAsset: PortfolioAsset = {
          id: createAssetId(),
          name: operation.name,
          symbol: operation.symbol,
          kind: operation.kind,
          instrumentType: operation.instrumentType,
          positionDirection,
          contractMultiplier: operation.contractMultiplier,
          purchaseDate: operation.date,
          quantity: operation.quantity,
          purchasePrice: importedUnitPrice,
          purchaseCurrency: importedCashCurrency,
          purchasePriceCurrency: importedPriceCurrency,
          purchaseFxRateToPln: importedPurchaseFxRateToPln,
          purchaseSettlementFxRateToPln: importedSettlementFxRateToPln,
          feePln: importedTotalFeePln,
          marketCurrency: importedMarketCurrency,
          provider: operation.provider,
          providerId: operation.providerId,
          isin: operation.isin,
          priceScale: operation.priceScale,
          ...getOpenCfdLotPrice(operation),
          groupOrder: existingGroupOrder ?? getNextGroupOrder(nextAssets),
          createdAt: new Date(`${operation.date}T00:00:00.000Z`).toISOString(),
        };

        if (appendCoreOperation(operation, undefined, {
          lotId: nextAsset.id,
          positionDirection,
          positionEffect,
          ...getOpenCfdMetadata(operation),
        })) {
          nextAssets = [nextAsset, ...nextAssets];
          importedBuys += 1;
        }
        continue;
      }

      const targetGroup = getGroupedPortfolioAssets(nextAssets, importFxRates).find(
        (group) => group.key === groupKey
      );

      if (!targetGroup) {
        const retainedBrokerResult =
          typeof operation.realizedProfitLoss === "number" &&
          appendCoreOperation(operation, undefined, {
            unmatchedClose: true,
            cashImpact: operation.instrumentType === "CFD" ? false : undefined,
          });

        if (retainedBrokerResult) {
          appendImportedRealizedAdjustment(
            operation,
            operation.realizedProfitLoss!,
            `Zamknięta pozycja bez danych otwarcia: ${operation.name || operation.symbol}`
          );
          importedSells += 1;
          continue;
        }

        if (operation.broker?.toUpperCase() === "XTB") {
          throw new Error(
            `Wiersz ${operation.rowNumber} (${operation.symbol}, ${operation.date}): ` +
            "brak pasującej otwartej pozycji dla sprzedaży. Zaimportuj pełną historię rachunku; import nie został zapisany."
          );
        }

        console.warn("[broker-import] Pominięto sprzedaż bez pasującej otwartej pozycji.", {
          rowNumber: operation.rowNumber,
          importKey: operation.importKey,
          symbol: operation.symbol,
        });
        skippedSells += 1;
        continue;
      }

      try {
        const representativeLot = targetGroup.lots[0];
        const importedSaleCurrency = hasImportedMarketUnitPrice
          ? importedMarketCurrency
          : importedCashCurrency;
        const importedSaleFxRateToPln =
          xtbValuation?.purchaseFxRateToPln ?? (importedSaleCurrency === "PLN"
            ? 1
            : importedCashCurrency === "PLN" &&
              typeof operation.exchangeRate === "number" &&
              Number.isFinite(operation.exchangeRate) &&
              operation.exchangeRate > 0
              ? operation.exchangeRate
              : getFxRateToPlnSnapshot(importedSaleCurrency, importFxRates));

        if (!importedSaleFxRateToPln) {
          console.warn("[broker-import] Pominięto sprzedaż bez kursu FX.", {
            rowNumber: operation.rowNumber,
            importKey: operation.importKey,
            symbol: operation.symbol,
            saleCurrency: importedSaleCurrency,
          });
          skippedInvalid += 1;
          skippedSells += 1;
          continue;
        }

        const result = applySaleToPortfolio({
          assets: nextAssets,
          group: targetGroup,
          draft: {
            groupKey,
            name: operation.name || targetGroup.name,
            symbol: operation.symbol,
            kind: operation.kind,
            purchaseCurrency: importedCashCurrency,
            marketCurrency: importedSaleCurrency,
            provider: representativeLot?.provider ?? operation.provider,
            providerId: representativeLot?.providerId ?? operation.providerId,
            priceScale: representativeLot?.priceScale,
            maxQuantity: targetGroup.quantity,
            quantity: operation.quantity,
            quantityInput: String(operation.quantity),
            salePrice: importedUnitPrice,
            salePriceInput: String(importedUnitPrice),
            saleDate: operation.date,
            feePln: importedTotalFeePln,
          },
          fxRates: {
            ...(xtbValuation ? historicalRatesByDate.get(operation.date) : importFxRates),
            [importedSaleCurrency]: importedSaleFxRateToPln,
          },
        });

        if (appendCoreOperation(operation, undefined, {
          saleId: result.sale.id,
          positionDirection,
          positionEffect,
        })) {
          nextAssets = result.assets;
          nextSales = getSortedPortfolioSales([
            applyBrokerRealizedResult(result.sale, operation),
            ...nextSales,
          ]);
          importedSells += 1;
        }
      } catch (error) {
        if (operation.broker?.toUpperCase() === "XTB") {
          throw new Error(
            `Wiersz ${operation.rowNumber} (${operation.symbol}, ${operation.date}): ` +
            `${error instanceof Error ? error.message : "niezgodna historia sprzedaży"}. Import nie został zapisany.`
          );
        }
        console.warn("[broker-import] Pominięto sprzedaż z powodu niezgodnej historii.", {
          importKey: operation.importKey,
          symbol: operation.symbol,
          error,
        });
        skippedSells += 1;
      }
    }

    // Open CFDs imported earlier follow what this file says about their positions.
    const assetsBeforeCfdState = nextAssets;
    const cfdState = reconcileXtbOpenCfds({ assets: nextAssets, operations: nextOperations, imported: operations, sales: nextSales });
    nextAssets = cfdState.assets;
    nextSales = cfdState.sales;
    nextOperations = cfdState.operations;
    if (cfdState.replacedManualCloses > 0) {
      importWarnings.push(`Zamknięcia CFD dodane ręcznie zastąpiliśmy danymi z pliku XTB, żeby wynik liczył się raz: ${cfdState.replacedManualCloses}.`);
    }
    if (cfdState.completed > 0) importWarnings.push(`Uzupełniono dźwignię pozycji CFD: ${cfdState.completed}.`);
    if (cfdState.closed + cfdState.reduced > 0) {
      importWarnings.push(
        `Pozycje CFD według pliku XTB: zamknięte ${cfdState.closed}, zmniejszone ${cfdState.reduced}. Wynik zamknięcia pochodzi z wiersza „Close trade”.`
      );
    }

    const cfdDetails = attachClosedCfdDetails(nextOperations, operations);
    nextOperations = cfdDetails.operations;
    if (cfdDetails.attached > 0) {
      importWarnings.push(`Zamknięte pozycje CFD w „Zamkniętych”: ${cfdDetails.attached}. Wynik się nie zmienił, jest liczony raz z wiersza „Close trade”.`);
    }

    const importedTotal =
      importedBuys + importedSells + importedDividends + importedCashOperations;
    const referencedAccountIds = new Set(
      nextOperations.flatMap((operation) => [
        operation.accountId,
        typeof operation.metadata.targetAccountId === "string"
          ? operation.metadata.targetAccountId
          : "",
      ]).filter(Boolean)
    );
    const accountCountBeforePrune = nextAccounts.length;
    nextAccounts = nextAccounts.filter(
      (account) => account.metadata.imported !== true || referencedAccountIds.has(account.id)
    );
    const removedOrphanImportedAccounts = nextAccounts.length < accountCountBeforePrune;

    // A repeated import can be a no-op for operations while still exposing an
    // imported account that belonged to a stale/removed statement mapping. In
    // that case persist only the safe account cleanup; never recreate a
    // counterparty account just because it appeared in the broker comment.
    if (importedTotal === 0 && !removedOrphanImportedAccounts && cfdState.assets === assetsBeforeCfdState && cfdState.replacedManualCloses === 0 && cfdDetails.attached === 0) {
      return {
        importedBuys,
        importedSells,
        importedDividends,
        importedCashOperations,
        skippedSells,
        skippedInvalid,
        skippedDuplicates,
        skippedPlanLimit,
        warnings: importWarnings,
      };
    }

    const nextPortfolio = ensurePortfolioCoreModel({
      ...portfolioForImport,
      assets: nextAssets,
      sales: nextSales,
      realizedAdjustments: nextRealizedAdjustments,
      accounts: nextAccounts,
      instruments: nextInstruments,
      operations: nextOperations,
      updatedAt: now,
    });

    const nextPortfolios = portfoliosRef.current.map((portfolio) =>
      portfolio.id === portfolioId
        ? {
            ...portfolio,
            ...nextPortfolio,
            assets: nextAssets,
            sales: nextSales,
            realizedAdjustments: nextRealizedAdjustments,
            updatedAt: now,
          }
        : portfolio
    );
    setIsPortfolioMutationPending(true);
    try {
      await queuePortfolioSave(
        {
          schemaVersion: 2,
          portfolios: nextPortfolios,
          activePortfolioId: activePortfolioIdRef.current,
        },
        true
      );
      const importedActivePortfolio =
        nextPortfolios.find(
          (portfolio) => portfolio.id === activePortfolioIdRef.current
        ) ?? nextPortfolios[0];
      applyPortfolioBook(nextPortfolios, activePortfolioIdRef.current);
      replaceWorkspace({
        assets: importedActivePortfolio.assets,
        sales: importedActivePortfolio.sales,
        realizedAdjustments: importedActivePortfolio.realizedAdjustments,
      });

      // Persistence is the import success boundary. The existing assets-change
      // effect starts one in-flight-deduplicated background quote refresh, so
      // a slow provider no longer blocks import or starts a competing refresh.
      setLastSyncAt(new Date().toISOString());
      setSyncError(null);

      return {
        importedBuys,
        importedSells,
        importedDividends,
        importedCashOperations,
        skippedSells,
        skippedInvalid,
        skippedDuplicates,
        skippedPlanLimit,
        quoteTotal: 0,
        missingQuotes: 0,
        warnings: importWarnings,
      };
    } catch (error) {
      restoreLastPersistedPortfolioBook();
      throw error;
    } finally {
      setIsPortfolioMutationPending(false);
    }
  };

  const handleAddRealizedAdjustment = async () => {
    if (!requireConcretePortfolioSelection()) {
      return;
    }
    const amount = realizedAdjustmentDraft.amount;
    const currency = toCurrencyCode(realizedAdjustmentDraft.currency, "PLN");
    const date = toDateInputValue(realizedAdjustmentDraft.date);
    const note = realizedAdjustmentDraft.note.trim();

    setRealizedAdjustmentError(null);
    setSyncError(null);

    if (!date || amount === 0) {
      setRealizedAdjustmentError("Podaj kwotę różną od zera oraz datę.");
      return;
    }

    let nextRates = fxRates;
    let amountPlnSnapshot: number;

    if (currency === "PLN") {
      amountPlnSnapshot = amount;
    } else {
      let rate: number | undefined = nextRates[currency];

      if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
        try {
          const response = await fetchFxRates([currency]);
          nextRates = {
            ...FALLBACK_FX_RATES,
            ...fxRatesRef.current,
            ...response.rates,
          };
          fxRatesRef.current = nextRates;
          setFxRates(nextRates);
          setFxUpdatedAt(response.fetchedAt);
          rate = nextRates[currency];
        } catch {
          rate = undefined;
        }
      }

      if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
        setRealizedAdjustmentError("Brakuje kursu FX dla wybranej waluty.");
        return;
      }

      amountPlnSnapshot = amount * rate;
    }

    const nextAdjustment = createPortfolioRealizedAdjustment({
      amount,
      currency,
      amountPlnSnapshot,
      date,
      note,
    });

    updateWorkspaceRealizedAdjustments((currentAdjustments) =>
      getSortedPortfolioRealizedAdjustments([nextAdjustment, ...currentAdjustments])
    );
    setRealizedAdjustmentDraft(createEmptyRealizedAdjustmentDraft());
  };

  const handleRemoveRealizedAdjustment = (adjustmentId: string) => {
    if (!requireConcretePortfolioSelection()) {
      return;
    }
    setSyncError(null);
    updateWorkspaceRealizedAdjustments((currentAdjustments) =>
      getSortedPortfolioRealizedAdjustments(
        currentAdjustments.filter(
          (adjustment) =>
            !(adjustment.id === adjustmentId && adjustment.source === "manual")
        )
      )
    );
  };

  const handleUndoSale = async (saleId: string) => {
    if (!requireConcretePortfolioSelection()) {
      return;
    }
    try {
      const result = undoPortfolioSale({
        assets,
        sales,
        saleId,
      });
      const portfolioWithoutSaleCash = activePortfolioForEngine
        ? ensurePortfolioCoreModel({
            ...activePortfolioForEngine,
            assets: result.assets,
            sales: result.sales,
            operations: (activePortfolioForEngine.operations ?? []).filter(
              (operation) =>
                !(
                  operation.metadata.cashMirror === true &&
                  operation.metadata.saleId === saleId
                )
            ),
          })
        : null;
      if (portfolioWithoutSaleCash && activePortfolioForEngine && !(await approveCash(activePortfolioForEngine, portfolioWithoutSaleCash))) {
        return;
      }

      replaceWorkspace({
        ...workspaceRef.current,
        assets: result.assets,
        sales: result.sales,
      });
      if (portfolioWithoutSaleCash) {
        handlePortfolioCoreModelChange(portfolioWithoutSaleCash);
      }
      setSyncError(null);
    } catch (error) {
      setSyncError(toErrorMessage(error, "Nie udało się cofnąć sprzedaży."));
    }
  };

  const handleReorderAssetGroups = (nextGroupKeys: string[]) => {
    if (!requireConcretePortfolioSelection()) {
      return;
    }
    setSyncError(null);
    updateWorkspaceAssets((currentAssets) => {
      const orderedGroupKeys = getManualOrderKeys(currentAssets);

      if (
        nextGroupKeys.length !== orderedGroupKeys.length ||
        orderedGroupKeys.every((key, index) => key === nextGroupKeys[index])
      ) {
        return currentAssets;
      }

      const nextGroupOrderByKey = new Map(
        nextGroupKeys.map((key, index) => [key, index] as const)
      );

      return normalizeStoredPortfolioAssets(
        currentAssets.map((asset) => ({
          ...asset,
          groupOrder:
            nextGroupOrderByKey.get(getPortfolioAssetGroupKey(asset)) ?? asset.groupOrder,
        }))
      );
    });
  };

  const loadPortfolioIntoWorkspace = (portfolio: InvestmentPortfolio) => {
    isSwitchingPortfolioRef.current = true;
    const nextWorkspace = {
      assets: normalizeStoredPortfolioAssets(portfolio.assets),
      sales: getSortedPortfolioSales(portfolio.sales),
      realizedAdjustments: getSortedPortfolioRealizedAdjustments(portfolio.realizedAdjustments),
    };
    replaceWorkspace(nextWorkspace);
    setFilter("");
    setSyncError(null);
    setResults([]);
    setSearchError(null);
    setQuoteError(null);
    window.setTimeout(() => {
      isSwitchingPortfolioRef.current = false;
    }, 0);
  };

  const handleSelectPortfolio = async (
    portfolioId: string,
    navigation: "push" | "replace" = "replace"
  ) => {
    if (isPortfolioMutationPending) {
      return;
    }
    const navigationGeneration = portfolioNavigationGenerationRef.current;

    if (portfolioId === ALL_PORTFOLIOS_ID) {
      // Commit the currently visible real portfolio into local memory before
      // switching presentation only. Its URL state is never persisted in the
      // portfolio book and retains the current workspace route/query.
      const currentPortfolios = commitActivePortfolioSnapshot(portfoliosRef.current);
      portfoliosRef.current = currentPortfolios;
      setPortfolios(currentPortfolios);
      replacePortfolioContextQuery({ mode: "ALL" }, activeBaseCurrency, navigation);
      setFilter("");
      setSyncError(null);
      return;
    }

    if (portfolioId === activePortfolioId) {
      replacePortfolioContextQuery({ mode: "SINGLE", portfolioId }, activeBaseCurrency, navigation);
      return;
    }

    const currentPortfolios = commitActivePortfolioSnapshot(portfoliosRef.current);
    const nextPortfolio = currentPortfolios.find((portfolio) => portfolio.id === portfolioId);

    if (!nextPortfolio) {
      return;
    }

    const requestedScope: PortfolioScopeSelection = {
      mode: "SINGLE",
      portfolioId: nextPortfolio.id,
    };
    pendingPortfolioScopeRef.current = requestedScope;
    setIsPortfolioMutationPending(true);
    applyPortfolioBook(currentPortfolios, nextPortfolio.id);
    loadPortfolioIntoWorkspace(nextPortfolio);

    try {
      await queuePortfolioSave(
        {
          schemaVersion: 2,
          portfolios: currentPortfolios,
          activePortfolioId: nextPortfolio.id,
        },
        true
      );
      if (navigationGeneration === portfolioNavigationGenerationRef.current) {
        replacePortfolioContextQuery({ mode: "SINGLE", portfolioId: nextPortfolio.id }, activeBaseCurrency, navigation);
      } else if (
        pendingPortfolioScopeRef.current?.mode === "SINGLE" &&
        pendingPortfolioScopeRef.current.portfolioId === nextPortfolio.id
      ) {
        pendingPortfolioScopeRef.current = null;
      }
    } catch {
      if (
        pendingPortfolioScopeRef.current?.mode === "SINGLE" &&
        pendingPortfolioScopeRef.current.portfolioId === nextPortfolio.id
      ) {
        pendingPortfolioScopeRef.current = null;
      }
      restoreLastPersistedPortfolioBook();
    } finally {
      setIsPortfolioMutationPending(false);
    }
  };

  const handlePortfolioScopeChange = (selection: PortfolioScopeSelection) => {
    const normalized = normalizePortfolioScope(selection, portfolioIds);
    if (normalized.mode === "SINGLE") {
      void handleSelectPortfolio(normalized.portfolioId, "push");
      return;
    }

    const currentPortfolios = commitActivePortfolioSnapshot(portfoliosRef.current);
    portfoliosRef.current = currentPortfolios;
    setPortfolios(currentPortfolios);
    replacePortfolioContextQuery(normalized, activeBaseCurrency, "push");
    setFilter("");
    setSyncError(null);
  };

  useEffect(() => {
    const syncAction = getPortfolioScopeSyncAction({
      urlScope: portfolioScope,
      lastObservedUrlScope: lastObservedPortfolioScopeRef.current,
      pendingScope: pendingPortfolioScopeRef.current,
      activePortfolioId,
      isMutationPending: isPortfolioMutationPending,
      portfolioIds,
    });
    lastObservedPortfolioScopeRef.current = portfolioScope;

    if (syncAction === "ACKNOWLEDGE") {
      pendingPortfolioScopeRef.current = null;
      return;
    }

    if (syncAction === "APPLY_URL_SCOPE" && portfolioScope.mode === "SINGLE") {
      pendingPortfolioScopeRef.current = null;
      void handleSelectPortfolio(portfolioScope.portfolioId);
    }
    // The handler intentionally snapshots the currently visible real book;
    // URL changes are the source of truth only for SINGLE read scopes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePortfolioId, isPortfolioMutationPending, portfolioIds, portfolioScope]);

  const handleCreatePortfolio = async ({
    name,
    accountType,
    accountConfiguration,
    cashMode,
  }: {
    name: string;
    accountType: PortfolioAccountType;
    accountConfiguration: PortfolioAccountConfiguration;
    cashMode: "tracked" | "off";
  }) => {
    if (isPortfolioMutationPending) throw new Error("Poczekaj na zakończenie bieżącego zapisu portfela.");

    if (!name.trim()) {
      throw new Error("Nazwa portfela nie może być pusta.");
    }

    const currentPortfolios = commitActivePortfolioSnapshot(portfoliosRef.current);
    if (!canCreatePortfolio(account, currentPortfolios.length)) {
      throw new Error("Obecny plan nie pozwala utworzyć kolejnego portfela. Istniejące dane pozostają dostępne.");
    }
    if (getDuplicatePortfolioName(currentPortfolios, name)) {
      throw new Error("Masz już portfel o tej nazwie. Wybierz inną nazwę.");
    }
    const nextPortfolio = withCashMode(createInvestmentPortfolio(name.trim(), undefined, {
      accountType,
      accountConfiguration,
    }), cashMode);
    const nextPortfolios = [...currentPortfolios, nextPortfolio];

    setIsPortfolioMutationPending(true);
    applyPortfolioBook(nextPortfolios, nextPortfolio.id);
    loadPortfolioIntoWorkspace(nextPortfolio);

    try {
      await queuePortfolioSave(
        {
          schemaVersion: 2,
          portfolios: nextPortfolios,
          activePortfolioId: nextPortfolio.id,
        },
        true
      );
      replacePortfolioContextQuery({ mode: "SINGLE", portfolioId: nextPortfolio.id }, activeBaseCurrency);
    } catch (error) {
      restoreLastPersistedPortfolioBook();
      throw error;
    } finally {
      setIsPortfolioMutationPending(false);
    }
  };

  /** Adds a portfolio from a backup file, with the same checks and save queue as a new portfolio. */
  const handleRestorePortfolio = async (backupText: string) => {
    if (isPortfolioMutationPending) throw new Error("Poczekaj na zakończenie bieżącego zapisu portfela.");

    const currentPortfolios = commitActivePortfolioSnapshot(portfoliosRef.current);
    if (!canCreatePortfolio(account, currentPortfolios.length)) {
      throw new Error("Obecny plan nie pozwala utworzyć kolejnego portfela. Istniejące dane pozostają dostępne.");
    }
    const backup = parsePortfolioBackup(backupText, {
      existingIds: currentPortfolios.map((portfolio) => portfolio.id),
      existingNames: currentPortfolios.map((portfolio) => portfolio.name),
      createId: () => `portfolio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });
    const normalizedBook = normalizePortfolioBook({ schemaVersion: 2, portfolios: [...currentPortfolios, backup], activePortfolioId: backup.id });
    const restored = normalizedBook.portfolios.find((portfolio) => portfolio.id === backup.id);
    if (!restored) throw new Error("Kopia portfela jest uszkodzona i nie da się jej wczytać.");
    const restoredGroups = new Set(restored.assets.map(getPortfolioAssetGroupKey)).size;
    if (restoredGroups > 0 && !canAddAsset(account, restoredGroups - 1)) {
      throw new Error(`Portfel z kopii ma ${restoredGroups} pozycji, a obecny plan pozwala na ${FREE_PLAN_ASSET_LIMIT} w jednym portfelu.`);
    }
    const nextPortfolios = [...currentPortfolios, restored];

    setIsPortfolioMutationPending(true);
    applyPortfolioBook(nextPortfolios, restored.id);
    loadPortfolioIntoWorkspace(restored);

    try {
      await queuePortfolioSave({ schemaVersion: 2, portfolios: nextPortfolios, activePortfolioId: restored.id }, true);
      replacePortfolioContextQuery({ mode: "SINGLE", portfolioId: restored.id }, activeBaseCurrency);
    } catch (error) {
      restoreLastPersistedPortfolioBook();
      throw error;
    } finally {
      setIsPortfolioMutationPending(false);
    }
  };

  const handleRenamePortfolio = async () => {
    if (!activePortfolio || isPortfolioMutationPending) {
      return;
    }

    const name = window.prompt("Nowa nazwa portfela", activePortfolio.name);

    if (!name?.trim()) {
      return;
    }

    const currentPortfolios = commitActivePortfolioSnapshot(portfoliosRef.current);
    if (getDuplicatePortfolioName(currentPortfolios, name, activePortfolioId)) {
      setSyncError("Masz już portfel o tej nazwie. Wybierz inną nazwę.");
      return;
    }

    const now = new Date().toISOString();
    const nextPortfolios = currentPortfolios.map((portfolio) =>
      portfolio.id === activePortfolioId
        ? {
            ...portfolio,
            name: name.trim().slice(0, 64),
            updatedAt: now,
          }
        : portfolio
    );
    setIsPortfolioMutationPending(true);
    applyPortfolioBook(nextPortfolios, activePortfolioId);

    try {
      await queuePortfolioSave(
        {
          schemaVersion: 2,
          portfolios: nextPortfolios,
          activePortfolioId,
        },
        true
      );
    } catch {
      restoreLastPersistedPortfolioBook();
    } finally {
      setIsPortfolioMutationPending(false);
    }
  };

  const handleDeletePortfolio = async () => {
    if (!activePortfolio || portfolios.length <= 1) {
      setSyncError("Nie można usunąć ostatniego portfela.");
      return;
    }

    if (isPortfolioMutationPending) {
      return;
    }

    const confirmed = window.confirm(
      `Usunąć portfel "${activePortfolio.name}" razem z jego transakcjami? Tej operacji nie da się cofnąć.`
    );

    if (!confirmed) {
      return;
    }

    const currentPortfolios = commitActivePortfolioSnapshot(portfoliosRef.current);
    const nextPortfolios = currentPortfolios.filter(
      (portfolio) => portfolio.id !== activePortfolioId
    );
    const nextPortfolio = nextPortfolios[0];

    setIsPortfolioMutationPending(true);
    applyPortfolioBook(nextPortfolios, nextPortfolio.id);
    loadPortfolioIntoWorkspace(nextPortfolio);

    try {
      await queuePortfolioSave(
        {
          schemaVersion: 2,
          portfolios: nextPortfolios,
          activePortfolioId: nextPortfolio.id,
        },
        true
      );
      replacePortfolioContextQuery({ mode: "SINGLE", portfolioId: nextPortfolio.id }, activeBaseCurrency);
    } catch {
      restoreLastPersistedPortfolioBook();
    } finally {
      setIsPortfolioMutationPending(false);
    }
  };

  const handleLogout = async () => {
    setIsLoggingOut(true);

    try {
      await logoutUser();
      clearPortfolioHistoryRequestCache();
      router.replace("/login");
    } catch (error) {
      setSyncError(toErrorMessage(error, "Nie udało się wylogować."));
      setIsLoggingOut(false);
    }
  };

  const handleVerificationRequest = async () => {
    setIsSendingVerification(true);
    setVerificationMessage(null);
    setVerificationError(null);
    setVerificationPreviewUrl(null);

    try {
      const response = await requestEmailVerification();

      if (response.alreadyVerified) {
        setVerificationMessage("Ten adres email jest już zweryfikowany.");
        return;
      }

      setVerificationMessage("Link weryfikacyjny jest gotowy.");
      setVerificationPreviewUrl(response.previewUrl);
    } catch (error) {
      setVerificationError(
        toErrorMessage(error, "Nie udało się przygotować linku weryfikacyjnego.")
      );
    } finally {
      setIsSendingVerification(false);
    }
  };

  const summary = useMemo(
    () => {
      if (!isAllPortfoliosSelected) {
        const cashBalances = activePortfolioForEngine
          ? calculateCashBalances(
              getLedgerOperations(activePortfolioForEngine),
              activePortfolioForEngine.accounts ?? []
            )
          : [];
        return getPortfolioSummary(
          displayedAssets,
          displayedSales,
          effectiveRealizedAdjustments,
          fxRates,
          activeBaseCurrency,
          cashBalances,
          baseRateAt
        );
      }

      return aggregatePortfolioSummaries(
        selectedPortfolioSummaries.map(({ summary: portfolioSummary }) => portfolioSummary),
        fxRates,
        activeBaseCurrency,
        getOpenTotalsAtCostBase(viewedAssets, fxRates, activeBaseCurrency, baseRateAt)
      );
    },
    [
      activeBaseCurrency,
      activePortfolioForEngine,
      baseRateAt,
      viewedAssets,
      displayedAssets,
      effectiveRealizedAdjustments,
      displayedSales,
      fxRates,
      isAllPortfoliosSelected,
      selectedPortfolioSummaries,
    ]
  );
  const displayedSyncError = syncError ?? fxError;

  const summaryPanel = <PortfolioSummary summary={summary} lastSyncAt={lastSyncAt} fxUpdatedAt={fxUpdatedAt} fxQualityNote={fxQualityNote} isRefreshing={isRefreshing} isLoggingOut={isLoggingOut} isSendingVerification={isSendingVerification} canVerifyEmail={!account.emailVerifiedAt} syncError={displayedSyncError} verificationMessage={verificationMessage} verificationError={verificationError} verificationPreviewUrl={verificationPreviewUrl} subscriptionPlan={account.subscriptionPlan} subscriptionStatus={account.subscriptionStatus} subscriptionExpiresAt={account.subscriptionExpiresAt} testerAccess={account.testerAccess} role={account.role} onRefresh={() => { void handleRefreshPortfolioData(); }} onRequestVerification={() => { void handleVerificationRequest(); }} />;

  const removeAsset = (assetId: string) => {
    if (!requireConcretePortfolioSelection()) {
      return;
    }
    setSyncError(null);
    const nextAssets = normalizeStoredPortfolioAssets(
      assets.filter((asset) => asset.id !== assetId)
    );
    const lotHasSaleHistory = sales.some((sale) =>
      sale.allocations.some((allocation) => allocation.lotId === assetId)
    );

    if (activePortfolioForEngine) {
      const nextPortfolio = ensurePortfolioCoreModel({
        ...activePortfolioForEngine,
        assets: nextAssets,
        operations: (activePortfolioForEngine.operations ?? []).filter(
          (operation) =>
            lotHasSaleHistory ||
            !(
              operation.metadata.cashMirror === true &&
              operation.metadata.lotId === assetId
            )
        ),
      });
      handlePortfolioCoreModelChange(nextPortfolio);
    }

    updateWorkspaceAssets(() => nextAssets);
  };

  const handleUpdatePortfolioAccount = async ({
    accountType,
    accountConfiguration,
  }: {
    accountType: PortfolioAccountType;
    accountConfiguration: PortfolioAccountConfiguration;
  }) => {
    if (!activePortfolio || isPortfolioMutationPending || isAllPortfoliosSelected) {
      return;
    }

    const currentPortfolios = commitActivePortfolioSnapshot(portfoliosRef.current);
    const nextPortfolios = currentPortfolios.map((portfolio) =>
      portfolio.id === activePortfolioId
        ? {
            ...portfolio,
            accountType,
            accountConfiguration,
            updatedAt: new Date().toISOString(),
          }
        : portfolio
    );

    setIsPortfolioMutationPending(true);
    applyPortfolioBook(nextPortfolios, activePortfolioId);
    loadPortfolioIntoWorkspace(
      nextPortfolios.find((portfolio) => portfolio.id === activePortfolioId) ?? activePortfolio
    );

    try {
      await queuePortfolioSave(
        {
          schemaVersion: 2,
          portfolios: nextPortfolios,
          activePortfolioId,
        },
        true
      );
    } catch {
      restoreLastPersistedPortfolioBook();
    } finally {
      setIsPortfolioMutationPending(false);
    }
  };

  const handleSetCashMode = async (portfolioId: string, mode: "tracked" | "off") => {
    const target = portfoliosRef.current.find((portfolio) => portfolio.id === portfolioId);
    if (!target) throw new Error("Nie znaleziono portfela.");
    await persistPortfolioCoreModelChange(withCashMode(target, mode));
    // The history of the same operations differs between the modes.
    clearPortfolioHistoryRequestCache();
  };
  const handleSetFundType = async (portfolioId: string, lotIds: string[], fundType: "ETF" | "ETC") => {
    const scopeKey = operationScopeKeyRef.current;
    const target = getCurrentOperationTarget(portfolioId, scopeKey);
    await commitOperationPortfolioSnapshot(setExchangeProductType(target, lotIds, fundType), portfolioId, scopeKey);
  };
  const handleAddMissingDeposits = async (portfolioId: string) => {
    const target = portfoliosRef.current.find((portfolio) => portfolio.id === portfolioId);
    if (!target) throw new Error("Nie znaleziono portfela.");
    const missing = findHistoricalShortfalls(target.operations ?? []);
    if (missing.length === 0) return;
    await persistPortfolioCoreModelChange(addDeposits(target, missing, createCashDepositId));
  };
  const entryTargetPortfolio = isAllPortfoliosSelected
    ? selectedPortfolios.find((portfolio) => portfolio.id === operationTargetPortfolioId)
    : activePortfolioForEngine;

  const assetEntryForm = <AddAssetForm variant={entryVariant} showModeSelector={entryVariant !== "asset"} searchMode={searchMode} draft={draft} results={results} etfResultGroups={etfResultGroups} lastAddedResult={lastAddedResult} isSearching={isSearching} isQuoteLoading={isQuoteLoading} isBuyPending={isAssetAddPending} searchError={searchError} quoteError={quoteError} successMessage={assetSuccess} isPrefilled={isPrefilledDraft} searchFocusKey={assetSearchFocusKey} onSearchFocused={() => setAssetSearchFocusKey(0)} targetPortfolios={isAllPortfoliosSelected ? selectedPortfolios : undefined} targetPortfolioId={operationTargetPortfolioId} onTargetPortfolioChange={isAllPortfoliosSelected ? handleOperationTargetChange : undefined} isTargetPortfolioPending={isPortfolioMutationPending} watchlistKeys={watchlistKeys} isWatchlistTogglePending={isWatchlistTogglePending} watchlistError={watchlistError} onToggleWatchlist={(result: AssetSearchResult) => { void handleToggleWatchlist(result); }} onDraftChange={setDraft} onSearchModeChange={handleSearchModeChange} onQueryChange={(query: string) => { const trimmedQuery = query.trim(); const minimumSearchLength = getMinimumSearchLength(searchMode); quoteRequestSeqRef.current += 1; lastPreviewRequestKeyRef.current = ""; isManualSymbolRef.current = false; setIsSearching(trimmedQuery.length >= minimumSearchLength); setIsQuoteLoading(false); setResults([]); setEtfResultGroups([]); setSearchError(null); setAssetSuccess(null); setQuoteError(null); setWatchlistError(null); setDraft((currentDraft) => ({ ...currentDraft, query, name: query, symbol: "", providerId: undefined, priceScale: undefined, issuerCountry: undefined, instrumentIdentity: undefined, marketCurrencyConfirmed: undefined, latestPrice: undefined, latestPriceDate: undefined, previousClose: undefined })); }} onSymbolChange={(symbol: string) => { quoteRequestSeqRef.current += 1; lastPreviewRequestKeyRef.current = ""; isManualSymbolRef.current = true; setIsSearching(false); setIsQuoteLoading(false); setResults([]); setEtfResultGroups([]); setSearchError(null); setAssetSuccess(null); setQuoteError(null); setWatchlistError(null); setDraft((currentDraft) => ({ ...currentDraft, symbol: symbol.toUpperCase(), query: "", name: "", providerId: undefined, priceScale: undefined, issuerCountry: undefined, instrumentIdentity: undefined, marketCurrencyConfirmed: undefined, latestPrice: undefined, latestPriceDate: undefined, previousClose: undefined })); }} onPickResult={(result: AssetSearchResult) => { void handlePickResult(result); }} onPickForexPair={handlePickForexPair} onReuseLastAddedResult={(result: AssetSearchResult) => { void handlePickResult(result); }} onBuySubmit={() => { void handleAddAsset(); }} onSellSubmit={() => { void handleSellAsset(); }} />;
  const assetEntryWorkspace = <>
    <section className="panel panel-compact workspace-entry-head"><div><p className="eyebrow">Nowa operacja</p><h2 className="section-title">Dodaj instrument</h2><p className="section-copy">Wybierz klasę aktywa i dodaj zakup lub sprzedaż {isAllPortfoliosSelected ? "do wybranego portfela docelowego z bieżącego zakresu" : "do aktywnego portfela"}.</p></div><AssetModeSelector value={entryMode} onChange={handleEntryModeChange} /></section>
    <CashModePanel portfolio={entryTargetPortfolio} context="entry" />
    {assetEntryForm}
  </>;
  // Treasury bonds have their own page in Majątek (Obligacje Skarbowe).
  const bondEntryForm = <TreasuryBondForm draft={bondDraft} series={bondSeries} quote={bondQuote} redemptionPreview={bondRedemptionPreview} swapPreview={bondSwapPreview} isLoadingSeries={isBondLoading} isLoadingRedemption={isBondRedemptionLoading} isLoadingSwap={isBondSwapLoading} error={bondError} redemptionError={bondRedemptionError} swapError={bondSwapError} successMessage={bondSuccess} targetPortfolios={isAllPortfoliosSelected ? selectedPortfolios : undefined} targetPortfolioId={operationTargetPortfolioId} onTargetPortfolioChange={isAllPortfoliosSelected ? handleOperationTargetChange : undefined} isTargetPortfolioPending={isPortfolioMutationPending || isBondRedemptionLoading || isBondSwapLoading} onChange={(nextDraft: TreasuryBondDraft) => { if (nextDraft.code !== bondDraft.code || nextDraft.purchaseDate !== bondDraft.purchaseDate) { setBondSeries(null); setBondQuote(null); setBondError(null); setIsBondLoading(false); } setBondDraft(nextDraft); setBondSuccess(null); resetBondInteractionState(); }} onCodeChange={(code: string) => { setBondDraft((currentDraft) => ({ ...currentDraft, code: normalizeTreasuryBondCode(code) })); setBondSeries(null); setBondQuote(null); setIsBondLoading(false); setBondError(null); setBondSuccess(null); resetBondInteractionState(); }} onBuySubmit={() => { void handleAddBondAsset(); }} onSellSubmit={() => { void handleSellBondAsset(); }} onRedeemSubmit={() => { void handleRedeemBondAsset(); }} onSwapSubmit={() => { void handleSwapBondAsset(); }} />;

  const portfolioManagement = <PortfolioAccountManagement portfolios={portfolios} activePortfolio={activePortfolio} activePortfolioId={activePortfolioId} isAllPortfoliosSelected={isAllPortfoliosSelected} canCreateAnotherPortfolio={canCreatePortfolio(account, portfolios.length)} summaries={portfolioSummaries} isPending={isSavingPortfolio || isPortfolioMutationPending} onSelect={(portfolioId: string) => { void handleSelectPortfolio(portfolioId); }} onRename={() => { void handleRenamePortfolio(); }} onDelete={() => { void handleDeletePortfolio(); }} onCreate={handleCreatePortfolio} onSetCashMode={async (mode: "tracked" | "off") => { if (activePortfolio) await handleSetCashMode(activePortfolio.id, mode); }} onRestore={handleRestorePortfolio} onUpdateAccount={(input: Parameters<ComponentProps<typeof PortfolioAccountManagement>["onUpdateAccount"]>[0]) => { void handleUpdatePortfolioAccount(input); }} />;

  const operationsWorkspace = (
    <OperationsHistory
      key={`${operationScopeKey}:operations`}
      portfolios={isAllPortfoliosSelected
        ? selectedPortfolios
        : activePortfolioForEngine
          ? [activePortfolioForEngine]
          : []}
      scopeLabel={isAllPortfoliosSelected ? portfolioScopeLabel : activePortfolio?.name ?? ""}
      isAggregate={isAllPortfoliosSelected}
      baseCurrency={activeBaseCurrency}
      fxRates={fxRates}
      headerAction={(
        <div className="operations-header-actions">
          <button
            className="primary-button"
            type="button"
            onClick={() => router.push(getWorkspaceReadHref(
              "/portfolio/positions?add=asset",
              selectedPortfolioId,
              activeBaseCurrency,
              portfolioScope
            ))}
          >
            Dodaj operację
          </button>
          {/* Undoing and deleting entries works on one portfolio; choosing it keeps this page. */}
          {isAllPortfoliosSelected ? <PortfolioChooser label="Zmiany we wpisach w portfelu:" /> : null}
        </div>
      )}
      canUndoSale={!isAllPortfoliosSelected ? (saleId: string) => canUndoPortfolioSale(sales, saleId) : undefined}
      onUndoSale={!isAllPortfoliosSelected ? handleUndoSale : undefined}
      onRemoveRealizedAdjustment={!isAllPortfoliosSelected ? handleRemoveRealizedAdjustment : undefined}
    >
      {!isAllPortfoliosSelected ? (
        <RealizedAdjustmentsPanel
          draft={realizedAdjustmentDraft}
          adjustments={effectiveRealizedAdjustments}
          error={realizedAdjustmentError}
          onChange={(nextDraft: RealizedAdjustmentDraft) => { setRealizedAdjustmentDraft(nextDraft); setRealizedAdjustmentError(null); }}
          onSubmit={() => { void handleAddRealizedAdjustment(); }}
          onRemove={handleRemoveRealizedAdjustment}
          showHistory={false}
        />
      ) : null}
    </OperationsHistory>
  );
  const incomePortfolio = isAllPortfoliosSelected ? selectedPortfolios[0] : activePortfolioForEngine;
  const incomePortfolios = isAllPortfoliosSelected ? selectedPortfolios : portfolios;
  const incomeScopeKey = `${portfolioScope.mode}:${portfolioScope.mode === "CUSTOM" ? portfolioScope.portfolioIds.join(",") : portfolioScope.mode === "SINGLE" ? portfolioScope.portfolioId : "all"}:active:${activePortfolioId}`;
  const incomeWorkspace = incomePortfolio ? <PortfolioIncomeWorkspace key={incomeScopeKey} portfolio={ensurePortfolioCoreModel(incomePortfolio)} portfolios={incomePortfolios} activePortfolioId={isAllPortfoliosSelected ? incomePortfolio.id : activePortfolioId} isAllPortfoliosSelected={isAllPortfoliosSelected} isPortfolioMutationPending={isPortfolioMutationPending} fxRates={fxRates} verifiedFxCurrencies={verifiedFxCurrencies} baseCurrency={activeBaseCurrency} totalPortfolioValue={summary.totalValue} isAdmin={isAdmin} onPortfolioChange={(nextPortfolio: InvestmentPortfolio) => persistPortfolioWithinCurrentScope(nextPortfolio, operationScopeKey)} /> : null;
  const aggregateDividendWorkspace = isAllPortfoliosSelected && selectedPortfolios[0] ? (
    <DividendCashWorkspace
      key={`${incomeScopeKey}:aggregate-dividend-entry`}
      activeView="dividends"
      portfolio={ensurePortfolioCoreModel(selectedPortfolios[0])}
      portfolios={selectedPortfolios}
      isAggregateMode
      targetPortfolioId={operationTargetPortfolioId}
      onTargetPortfolioChange={handleOperationTargetChange}
      entryOnly
      isPortfolioMutationPending={isPortfolioMutationPending}
      fxRates={fxRates}
      verifiedFxCurrencies={verifiedFxCurrencies}
      baseCurrency={activeBaseCurrency}
      onPortfolioChange={(nextPortfolio: InvestmentPortfolio) => persistPortfolioWithinCurrentScope(nextPortfolio, operationScopeKey)}
    />
  ) : null;
  const importWorkspace = <BrokerImportPanel onImport={handleImportBrokerOperations} />;
  const wealthWorkspace = <WealthWorkspace profile={profile} fxRates={fxRates} onChange={setProfile} portfolioSummaries={portfolioSummaries} />;
  const effectivePlan = resolveEffectiveEntitlements(account);
  const settingsWorkspace = <><SettingsSectionNav /><AccountPreferencesPanel profile={profile} email={account.email} onChange={(patch: Partial<UserProfile>) => setProfile((current) => ({ ...current, ...patch, updatedAt: new Date().toISOString() }))} /><div id="profil" className="settings-section"><UserProfilePanel account={account} profile={profile} positionsCount={groupedAssets.length} assetsCount={displayedAssets.length} isLoggingOut={isLoggingOut} onChange={(patch: Partial<UserProfile>) => setProfile((current) => ({ ...current, ...patch, updatedAt: new Date().toISOString() }))} onReset={() => setProfile((current) => ({ ...current, displayName: "", country: "", preferredBroker: "", investmentGoal: "", monthlyContributionPln: 0, updatedAt: new Date().toISOString() }))} onLogout={() => { void handleLogout(); }} /></div><div id="bezpieczenstwo" className="settings-section"><SecuritySettingsPanel email={account.email} hasPassword={account.hasPassword} security={security} onChange={setSecurity} /></div><div id="haslo" className="settings-section"><ChangePasswordPanel email={account.email} hasPassword={account.hasPassword} /></div><div id="prywatnosc" className="settings-section"><PrivacyDataPanel account={account} positionsCount={groupedAssets.length} assetsCount={displayedAssets.length} /></div><section id="plan" className="panel panel-compact workspace-plan-placeholder settings-section"><p className="eyebrow">Plan</p><h2 className="section-title">{account.testerAccess ? "Tester · " : ""}Mexo {effectivePlan.effectivePlan[0]?.toUpperCase()}{effectivePlan.effectivePlan.slice(1)}</h2><p className="section-copy">{effectivePlan.isExpired ? "Płatny okres wygasł. Twoje dane pozostają zapisane; obowiązują limity Free." : account.testerAccess ? "Dostęp testowy przypisany do tego konta. Rola administratora i plan abonamentowy są niezależnymi ustawieniami." : "Plan i rola konta są rozdzielone. Zakup płatnych planów będzie dostępny po uruchomieniu płatności."}</p>{account.subscriptionExpiresAt ? <p className="field-note">Dostęp do planu do: {createDateFormat().format(new Date(account.subscriptionExpiresAt))}</p> : null}</section></>;

  const workspaceValue: PortfolioWorkspaceValue = {
    account, isAdmin, portfolios, selectedPortfolios, portfolioSummaries, selectedPortfolioSummaries,
    activePortfolio, activePortfolioId, selectedPortfolioId, portfolioScope, portfolioScopeLabel,
    selectedPortfolioIds, isPortfolioScopeAggregate: isAllPortfoliosSelected,
    isAllRealPortfoliosSelected, isAllPortfoliosSelected, activeBaseCurrency, presentationCurrency,
    portfolioBaseCurrency: activePortfolioBaseCurrency, isPortfolioMutationPending, isLoggingOut,
    onPortfolioChange: (portfolioId) => { void handleSelectPortfolio(portfolioId); },
    onSavePortfolio: async (nextPortfolio) => { await persistPortfolioWithinCurrentScope(nextPortfolio, operationScopeKey); },
    onPortfolioScopeChange: handlePortfolioScopeChange,
    onBenchmarksChange: async (benchmarks) => {
      if (!activePortfolio || isAllPortfoliosSelected) return;
      await persistPortfolioCoreModelChange({ ...activePortfolio, benchmarks });
    },
    onBaseCurrencyChange: (currency) => { void handleBaseCurrencyChange(currency); },
    getReadHref: (href) => getWorkspaceReadHref(href, selectedPortfolioId, activeBaseCurrency, portfolioScope),
    onQuickAdd: () => { router.push(getWorkspaceReadHref("/portfolio/positions?add=asset", selectedPortfolioId, activeBaseCurrency, portfolioScope)); },
    resetAssetEntryForm,
    entryForm: assetEntryForm,
    bondEntryForm,
    entryTargetPortfolio: entryTargetPortfolio ?? null,
    onSetCashMode: handleSetCashMode,
    onAddMissingDeposits: handleAddMissingDeposits,
    onSetFundType: handleSetFundType,
    prefillAssetEntry,
    onLogout: () => { void handleLogout(); },
    displayedSyncError, assets: displayedAssets, sales: displayedSales, realizedAdjustments: displayedRealizedAdjustments, effectiveRealizedAdjustments, fxRates, verifiedFxCurrencies, groupedAssets,
    watchlistItems, isWatchlistLoading, watchlistReadError,
    onToggleWatchlistItem: handleToggleWatchlist,
    isWatchlistTogglePending,
    onRemoveWatchlistItem: async (canonicalKey) => {
      await removeWatchlistItem(canonicalKey);
      setWatchlistItems((current) => current.filter((item) => item.canonicalKey !== canonicalKey));
    },
    filter, assetSortMode, isRefreshing,
    isManualPricePending,
    manualPriceError,
    onUpdateManualPrice: handleUpdateManualPrice,
    onClearManualPrice: handleClearManualPrice,
    summaryTotalValue: summary.totalValue, summaryTotalValuePln: summary.totalValuePln, summaryCombinedProfitLoss: summary.combinedProfitLoss,
    summaryTotalInvested: summary.totalInvested, summaryCashValue: summary.cashValue, refreshRevision,
    activeDividendYtd, activeDividendMonth, activeDividendAnnualIncome, activeDividendForecast, activeDividendTotals, summaryPanel, assetEntryWorkspace, operationsWorkspace, incomeWorkspace, aggregateDividendWorkspace, importWorkspace, settingsWorkspace, portfolioManagementWorkspace: portfolioManagement, wealthWorkspace,
    onFilterChange: setFilter, onSortModeChange: setAssetSortMode, onReorderGroups: handleReorderAssetGroups, onRemoveAsset: removeAsset,
    userProfile: profile,
    onUpdateEtfCurrencyProfiles: (etfCurrencyProfiles) => setProfile((current) => ({ ...current, etfCurrencyProfiles, updatedAt: new Date().toISOString() })),
  };

  return <PortfolioWorkspaceProvider value={workspaceValue}><AppWorkspaceShell account={account} portfolios={portfolios} selectedPortfolioId={selectedPortfolioId} portfolioScope={portfolioScope} activeBaseCurrency={activeBaseCurrency} isPortfolioMutationPending={isPortfolioMutationPending} isLoggingOut={isLoggingOut} isAdmin={isAdmin} preferences={profile.uiPreferences} onPortfolioScopeChange={workspaceValue.onPortfolioScopeChange} onBaseCurrencyChange={workspaceValue.onBaseCurrencyChange} onQuickAdd={workspaceValue.onQuickAdd} onLogout={workspaceValue.onLogout}>{isRegionalFormatReady ? children : <div className="workspace-page" aria-busy="true" />}<TradeNoticeToast notice={tradeNotice} onClose={closeTradeNotice} /><CashShortfallDialog question={cashQuestion} onAnswer={(addDeposit) => cashQuestion?.answer(addDeposit)} /><IdleLogout minutes={security.idleLogoutMinutes} /></AppWorkspaceShell></PortfolioWorkspaceProvider>;
}
