"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { PortfolioAssetGroup } from "@/lib/pricing";
import type { WatchlistItem } from "@/lib/watchlist";
import type { PortfolioScopeSelection } from "@/lib/portfolio-selection";
import type {
  AuthenticatedUser,
  CurrencyCode,
  FxRates,
  InvestmentPortfolio,
  PortfolioAsset,
  PortfolioRealizedAdjustment,
  PortfolioSale,
  AssetSearchResult,
  PortfolioBenchmarkDefinition,
  PortfolioSummary,
  DividendForecast,
  EtfCurrencyProfile,
  UserProfile,
} from "@/types/portfolio";
import type { DividendTotals } from "@/lib/dividend-engine";

export type PortfolioWorkspaceValue = {
  account: AuthenticatedUser;
  isAdmin: boolean;
  portfolios: InvestmentPortfolio[];
  /** The real portfolios included by the global read-only scope. */
  selectedPortfolios: InvestmentPortfolio[];
  portfolioSummaries: Array<{ portfolio: InvestmentPortfolio; summary: PortfolioSummary }>;
  selectedPortfolioSummaries: Array<{ portfolio: InvestmentPortfolio; summary: PortfolioSummary }>;
  activePortfolio?: InvestmentPortfolio;
  /** The persisted active portfolio always remains a real record. */
  activePortfolioId: string;
  selectedPortfolioId: string;
  portfolioScope: PortfolioScopeSelection;
  portfolioScopeLabel: string;
  selectedPortfolioIds: string[];
  isPortfolioScopeAggregate: boolean;
  isAllRealPortfoliosSelected: boolean;
  onPortfolioScopeChange: (selection: PortfolioScopeSelection) => void;
  isAllPortfoliosSelected: boolean;
  /** Global read-only currency used to present analytics; never persisted on a portfolio. */
  presentationCurrency: CurrencyCode;
  /** Persisted currency of the selected real portfolio, used for transaction defaults. */
  portfolioBaseCurrency: CurrencyCode;
  /** @deprecated use presentationCurrency for display and portfolioBaseCurrency for writes. */
  activeBaseCurrency: CurrencyCode;
  isPortfolioMutationPending: boolean;
  isLoggingOut: boolean;
  onPortfolioChange: (portfolioId: string) => void;
  /** Saves a changed real portfolio within the current scope. */
  onSavePortfolio: (portfolio: InvestmentPortfolio) => Promise<void>;
  onBenchmarksChange: (benchmarks: PortfolioBenchmarkDefinition[]) => Promise<void>;
  onBaseCurrencyChange: (currency: string) => void;
  getReadHref: (href: string) => string;
  onQuickAdd: () => void;
  /** With a variant the form becomes that kind of form; without one it keeps its kind. */
  resetAssetEntryForm: (variant?: import("@/lib/asset-entry-prefill").EntryVariant) => void;
  /** The transaction form alone, as the pages of CFD and short sales show it. */
  entryForm: ReactNode;
  /** The treasury bond form (buy, sell, redeem, swap), shown on Majątek → Obligacje Skarbowe. */
  bondEntryForm: ReactNode;
  /** The portfolio a transaction entered now would go to. */
  entryTargetPortfolio: InvestmentPortfolio | null;
  onSetCashMode: (portfolioId: string, mode: "tracked" | "off") => Promise<void>;
  /** Marks listed holdings as an ETF or an ETC. */
  onSetFundType: (portfolioId: string, lotIds: string[], fundType: "ETF" | "ETC") => Promise<void>;
  /** Adds the deposits that cover the days on which the cash runs below zero. */
  onAddMissingDeposits: (portfolioId: string) => Promise<void>;
  prefillAssetEntry: (input: { lotId: string | null; targetPortfolioId: string | null; side: "buy" | "sell"; again?: boolean }) => void;
  onLogout: () => void;
  displayedSyncError: string | null;
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
  effectiveRealizedAdjustments: PortfolioRealizedAdjustment[];
  fxRates: FxRates;
  verifiedFxCurrencies: CurrencyCode[];
  groupedAssets: PortfolioAssetGroup[];
  watchlistItems: WatchlistItem[];
  isWatchlistLoading: boolean;
  watchlistReadError: boolean;
  onRemoveWatchlistItem: (canonicalKey: string) => Promise<void>;
  onToggleWatchlistItem: (result: AssetSearchResult) => Promise<void>;
  isWatchlistTogglePending: boolean;
  filter: string;
  assetSortMode: "manual" | "value-desc" | "value-asc" | "profit-desc" | "loss-asc" | "profit-percent-desc" | "profit-percent-asc" | "daily-gain-desc" | "daily-loss-asc";
  isRefreshing: boolean;
  isManualPricePending: boolean;
  manualPriceError: string | null;
  onUpdateManualPrice: (group: PortfolioAssetGroup, price: number, currency: CurrencyCode) => Promise<void>;
  onClearManualPrice: (group: PortfolioAssetGroup) => Promise<void>;
  summaryTotalValue: number;
  /** The same value in złoty, whatever currency the app shows. */
  summaryTotalValuePln: number;
  summaryCombinedProfitLoss: number;
  summaryTotalInvested: number;
  summaryCashValue: number;
  refreshRevision: number;
  activeDividendYtd: number;
  activeDividendMonth: number;
  activeDividendAnnualIncome: number;
  activeDividendForecast: DividendForecast;
  activeDividendTotals: DividendTotals;
  summaryPanel: ReactNode;
  assetEntryWorkspace: ReactNode;
  operationsWorkspace: ReactNode;
  incomeWorkspace: ReactNode;
  aggregateDividendWorkspace: ReactNode;
  importWorkspace: ReactNode;
  settingsWorkspace: ReactNode;
  portfolioManagementWorkspace: ReactNode;
  wealthWorkspace: ReactNode;
  userProfile: UserProfile;
  onUpdateEtfCurrencyProfiles: (profiles: EtfCurrencyProfile[]) => void;
  onFilterChange: (value: string) => void;
  onSortModeChange: (value: PortfolioWorkspaceValue["assetSortMode"]) => void;
  onReorderGroups: (keys: string[]) => void;
  onRemoveAsset: (assetId: string) => void;
};

const PortfolioWorkspaceContext = createContext<PortfolioWorkspaceValue | null>(null);

export function PortfolioWorkspaceProvider({ value, children }: { value: PortfolioWorkspaceValue; children: ReactNode }) {
  return <PortfolioWorkspaceContext.Provider value={value}>{children}</PortfolioWorkspaceContext.Provider>;
}

export function usePortfolioWorkspace() {
  const value = useContext(PortfolioWorkspaceContext);
  if (!value) throw new Error("usePortfolioWorkspace must be used inside PortfolioWorkspaceProvider.");
  return value;
}
