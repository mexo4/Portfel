"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
  type TooltipPayloadEntry,
} from "recharts";
import { createPortal } from "react-dom";
import { acquireBodyScrollLock } from "@/lib/client/body-scroll-lock";
import TruncatedText from "@/components/TruncatedText";
import { getUserFacingHistoryWarnings } from "@/lib/history-warning-visibility";
import {
  excludeWeekendZeroPoints,
  filterChartPointsByRange,
  getPaddedChartNumberDomain,
  getPortfolioValueRangeSummary,
  getChartRangeViewport,
  getFullChartViewport,
  getSupportedChartRangePresets,
  normalizeChartRangePreset,
  zoomChartViewport,
  type ChartRangePreset,
  type ChartViewport,
} from "@/lib/chart-viewport";
import { SEARCH_DEBOUNCE_MS, VISIBLE_SEARCH_MODE_OPTIONS } from "@/lib/constants";
import { resolveEtfListingPrice, searchAssets, searchEtfInstruments } from "@/lib/api";
import {
  createPortfolioHistoryRequestDescriptor,
  getPortfolioHistoryCached,
  hasPortfolioHistoryInputs,
  type PortfolioHistoryRequest,
} from "@/lib/portfolio-history-client-cache";
import type { PortfolioHistoryProgress } from "@/lib/portfolio-history-progress";
import { isRepairableEtfBenchmark, repairEtfBenchmark } from "@/lib/benchmark-repair";
import {
  createPortfolioBenchmarkDefinition,
  hasExactCoreBenchmarkMatch,
  needsEtfPriceSourceResolution,
  rankBenchmarkSearchResults,
} from "@/lib/benchmark-search";
import { buildPortfolioDailyMetricPoints } from "@/lib/portfolio-daily-metrics";
import {
  calculateCapitalReturnPercent,
  calculatePeriodCapitalReturnPercent,
} from "@/lib/portfolio-performance";
import {
  convertFromPln,
  convertToPln,
  getAssetPurchaseUnitValuePln,
  getAssetPurchaseValuePln,
} from "@/lib/pricing";
import { getMinimumSearchLength, getSearchPlaceholder } from "@/lib/search";
import { DEPOSIT_BENCHMARK, INFLATION_BENCHMARK, MAX_MIX_COMPONENTS, createMixBenchmark, isMixBenchmark, isSyntheticBenchmark } from "@/lib/synthetic-benchmarks";
import { getPortfolioAssetGroupKey } from "@/lib/ticker";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  round,
  toDateInputValue,
} from "@/lib/utils";
import type {
  AssetSearchMode,
  AssetSearchResult,
  CurrencyCode,
  EtfListing,
  FxRates,
  PortfolioAsset,
  PortfolioAccount,
  PortfolioAccountType,
  PortfolioAssetHistorySeries,
  PortfolioBenchmarkDefinition,
  PortfolioBenchmarkHistorySeries,
  PortfolioHistoryPoint,
  PortfolioHistoryResponse,
  PortfolioHistoryScope,
  PortfolioOperation,
  PortfolioRealizedAdjustment,
  PortfolioSale,
} from "@/types/portfolio";
import { createDateFormat, createNumberFormat } from "@/lib/regional-format";

type PortfolioLineChartsProps = {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
  fxRates: FxRates;
  baseCurrency: CurrencyCode;
  combinedProfitLoss: number;
  refreshRevision: number;
  historyUserId: string;
  operations?: PortfolioOperation[];
  accounts?: PortfolioAccount[];
  accountType?: PortfolioAccountType;
  benchmarks?: PortfolioBenchmarkDefinition[];
  onBenchmarksChange?: (benchmarks: PortfolioBenchmarkDefinition[]) => Promise<void>;
  /** Real portfolio boundaries for the URL-only all-portfolios view. */
  portfolioScopes?: PortfolioHistoryScope[];
  initialMode?: ChartMode;
};

type RangePreset = ChartRangePreset;
type ChartMode =
  | "value"
  | "return"
  | "drawdown"
  | "portfolio-vs-benchmark"
  | "daily-change"
  | "daily-investment-result";
type ToneClass = "tone-positive" | "tone-negative" | "tone-neutral";

type ChartRow = {
  date: string;
} & Record<string, number | string | null>;

type ReturnPoint = PortfolioHistoryPoint & {
  returnPercent: number | null;
};

type DrawdownPoint = PortfolioHistoryPoint & {
  drawdownPercent: number;
  runningPeakPln: number;
};

type DailyChangePoint = PortfolioHistoryPoint & {
  dailyChangePln: number;
  dailyChangePercent: number;
};

type DailyInvestmentResultBarPoint = {
  date: string;
  investmentResult: number;
};

type ChartLineDefinition = {
  dataKey: string;
  label: string;
  color: string;
  variant?: "line" | "area";
  strokeWidth?: number;
  connectNulls?: boolean;
  valueFormatter: (value: number) => string;
  detailFormatter?: (row: ChartRow) => string | null;
};

type ChartStat = {
  label: string;
  value: string;
  tone?: ToneClass;
};

type ChartModel = {
  title: string;
  copy: string;
  data: ChartRow[];
  lines: ChartLineDefinition[];
  summaryLabel: string;
  summaryValue: string;
  deltaLabel: string;
  deltaValue: string;
  deltaTone: ToneClass;
  stats: ChartStat[];
  referenceValue?: number;
  yAxisDomain?: [number, number];
  yAxisTickFormatter: (value: number) => string;
  emptyTitle: string;
  emptyCopy: string;
};

type FallbackSegment = {
  id: string;
  groupKey: string;
  label: string;
  symbol: string;
  kind: PortfolioAsset["kind"];
  startDate: string;
  endDate: string;
  quantity: number;
  startValuePlnPerUnit: number;
  endValuePlnPerUnit: number;
};

type FallbackHistoryState = {
  points: PortfolioHistoryPoint[];
  assetSeries: PortfolioAssetHistorySeries[];
};

type ManualChartViewport = ChartViewport | "full" | null;

const DEFAULT_BENCHMARK_SEARCH_MODE: AssetSearchMode = "etf";

// One ETF is listed on many venues, so symbol alone does not tell two search
// results apart (it is also not unique as a React key).
const getBenchmarkResultKey = (result: AssetSearchResult) =>
  [
    result.provider,
    result.providerId ?? result.symbol,
    result.instrumentIdentity?.figi ?? result.instrumentIdentity?.exchangeCode ?? "",
    result.marketCurrency,
  ].join(":");
const RANGE_PRESET_STORAGE_KEY = "mexo.lineCharts.rangePreset";
const AGGREGATE_BENCHMARKS_STORAGE_KEY = "mexo.lineCharts.aggregateBenchmarks";

const isPortfolioBenchmarkDefinition = (
  value: unknown
): value is PortfolioBenchmarkDefinition => {
  if (!value || typeof value !== "object") return false;

  const benchmark = value as Partial<PortfolioBenchmarkDefinition>;
  return Boolean(
    typeof benchmark.id === "string" &&
      typeof benchmark.name === "string" &&
      typeof benchmark.symbol === "string" &&
      (benchmark.kind === "stock" ||
        benchmark.kind === "etf" ||
        benchmark.kind === "crypto" ||
        benchmark.kind === "bond") &&
      typeof benchmark.marketCurrency === "string" &&
      typeof benchmark.provider === "string"
  );
};

const parseAggregateBenchmarks = (raw: string): PortfolioBenchmarkDefinition[] => {
  try {
    const stored = JSON.parse(raw) as unknown;
    return Array.isArray(stored) ? stored.filter(isPortfolioBenchmarkDefinition) : [];
  } catch {
    return [];
  }
};

// The all-portfolios selection lives in this browser only. It is read as an
// external store (like the range preset below) instead of being copied into
// state from an effect, so the first client render already shows it.
const AGGREGATE_BENCHMARKS_EVENT = "mexo:aggregate-benchmarks-change";
// Last known selection as JSON. It is what the chart keeps showing when browser
// storage cannot be read or written.
let aggregateBenchmarksMemory = "[]";
let aggregateBenchmarksNotPersisted = false;
const subscribeAggregateBenchmarks = (listener: () => void) => {
  window.addEventListener("storage", listener);
  window.addEventListener(AGGREGATE_BENCHMARKS_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(AGGREGATE_BENCHMARKS_EVENT, listener);
  };
};
const getAggregateBenchmarksSnapshot = (): string => {
  if (!aggregateBenchmarksNotPersisted) {
    try {
      const stored = window.localStorage.getItem(AGGREGATE_BENCHMARKS_STORAGE_KEY);
      if (stored !== null) aggregateBenchmarksMemory = stored;
    } catch {
      // Keep the last known selection when browser storage is disabled.
    }
  }
  return aggregateBenchmarksMemory;
};
const getAggregateBenchmarksServerSnapshot = (): string => "[]";
const writeAggregateBenchmarks = (benchmarks: PortfolioBenchmarkDefinition[]) => {
  aggregateBenchmarksMemory = JSON.stringify(benchmarks);
  try {
    window.localStorage.setItem(AGGREGATE_BENCHMARKS_STORAGE_KEY, aggregateBenchmarksMemory);
    aggregateBenchmarksNotPersisted = false;
  } catch {
    // Keep the in-memory selection usable if browser storage is unavailable.
    aggregateBenchmarksNotPersisted = true;
  }
  window.dispatchEvent(new Event(AGGREGATE_BENCHMARKS_EVENT));
};
const RANGE_PRESET_EVENT = "mexo:chart-range-change";
let rangePresetMemory: RangePreset = "1M";
const subscribeRangePreset = (listener: () => void) => {
  window.addEventListener("storage", listener);
  window.addEventListener(RANGE_PRESET_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(RANGE_PRESET_EVENT, listener);
  };
};
const getRangePresetSnapshot = (): RangePreset => {
  try {
    const stored = normalizeChartRangePreset(window.localStorage.getItem(RANGE_PRESET_STORAGE_KEY));
    if (stored) rangePresetMemory = stored;
  } catch {
    // Keep the chart usable when browser storage is disabled.
  }
  return rangePresetMemory;
};
const getRangePresetServerSnapshot = (): RangePreset => "1M";

// False while the server renders and while React hydrates, true afterwards. A portal
// cannot be hydrated, and the history progress overlay is wanted from the first
// render, so it must wait for this instead of testing `typeof document`.
const subscribeToMount = () => () => undefined;
const getMountedSnapshot = () => true;
const getServerMountedSnapshot = () => false;

const MODE_OPTIONS: Array<{
  value: ChartMode;
  label: string;
  copy: string;
}> = [
  {
    value: "value",
    label: "Wartość portfela",
    copy: "główna linia wartości i kapitał netto",
  },
  {
    value: "return",
    label: "Zwrot procentowy",
    copy: "wynik od początku w %",
  },
  {
    value: "drawdown",
    label: "Drawdown",
    copy: "spadek od ostatniego maksimum",
  },
  {
    value: "portfolio-vs-benchmark",
    label: "Portfel vs benchmark",
    copy: "stopa kapitałowa w wybranym zakresie",
  },
  {
    value: "daily-change",
    label: "Zmiana dzienna",
    copy: "sesja do sesji w walucie bazowej",
  },
  {
    value: "daily-investment-result",
    label: "Wynik dzienny",
    copy: "zysk lub strata bez wpłat i wypłat",
  },
];

const SERIES_COLORS = [
  "#13314a",
  "#0f766e",
  "#d38d38",
  "#2f6f8f",
  "#b45309",
  "#3c7a57",
];

const EMPTY_HISTORY: PortfolioHistoryResponse = {
  points: [],
  warnings: [],
  assetSeries: [],
  benchmarkSeries: [],
};

const getPointDate = (value: string) => new Date(`${value}T12:00:00.000Z`);

const shiftDate = (date: string, days: number) => {
  const nextDate = getPointDate(date);
  nextDate.setUTCDate(nextDate.getUTCDate() + days);
  return nextDate.toISOString().slice(0, 10);
};

const getDateRange = (startDate: string, endDate: string) => {
  const dates: string[] = [];

  for (let cursor = startDate; cursor <= endDate; cursor = shiftDate(cursor, 1)) {
    dates.push(cursor);
  }

  return dates;
};

const formatPercent = (value: number, fractionDigits = 2) =>
  `${createNumberFormat({
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value)}%`;

const formatSignedPercent = (value: number, fractionDigits = 2) =>
  `${value > 0 ? "+" : ""}${formatPercent(value, fractionDigits)}`;

const formatSignedCurrency = (value: number, currency: CurrencyCode) =>
  `${value > 0 ? "+" : ""}${formatCurrency(value, currency)}`;

const formatSignedPercentagePoints = (value: number, fractionDigits = 2) =>
  `${value > 0 ? "+" : ""}${createNumberFormat({
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value)} p.p.`;

const formatCompactCurrency = (value: number, currency: CurrencyCode) => {
  const absValue = Math.abs(value);
  const prefix = value < 0 ? "-" : "";

  if (absValue >= 1_000_000) {
    return `${prefix}${formatNumber(absValue / 1_000_000, absValue >= 10_000_000 ? 0 : 1)} mln`;
  }

  if (absValue >= 1_000) {
    return `${prefix}${formatNumber(absValue / 1_000, absValue >= 100_000 ? 0 : 1)} tys.`;
  }

  return `${formatNumber(value, 0)} ${currency}`;
};

const convertHistoryPointsToBase = (
  points: PortfolioHistoryPoint[],
  baseCurrency: CurrencyCode,
  fxRates: FxRates,
  historyCurrency?: CurrencyCode
) => points.flatMap((point) => {
  if (historyCurrency === baseCurrency && typeof point.presentationPortfolioValue === "number") {
    return [{
      ...point,
      portfolioValuePln: point.presentationPortfolioValue,
      netInvestedPln: point.presentationNetInvested ?? Number.NaN,
      profitLossPln: point.presentationProfitLoss ?? Number.NaN,
      timeWeightedReturnPercent: point.presentationTimeWeightedReturnPercent ?? null,
    }];
  }
  // Current spot FX is not a valid substitute for historical FX. A legacy or
  // incomplete non-PLN response therefore yields no converted point.
  if (baseCurrency !== "PLN") return [];
  return [{ ...point,
    portfolioValuePln: convertFromPln(point.portfolioValuePln, baseCurrency, fxRates),
    netInvestedPln: convertFromPln(point.netInvestedPln, baseCurrency, fxRates),
    profitLossPln: convertFromPln(point.profitLossPln, baseCurrency, fxRates),
  }];
});

const convertBenchmarkSeriesToBase = (
  series: PortfolioBenchmarkHistorySeries[],
  baseCurrency: CurrencyCode,
  fxRates: FxRates,
  historyCurrency?: CurrencyCode
) =>
  series.map((entry) => ({
    ...entry,
    points: entry.points.map((point) => ({
      ...point,
      pricePln: historyCurrency === baseCurrency && typeof point.pricePresentation === "number"
        ? point.pricePresentation
        : baseCurrency === "PLN"
          ? point.pricePln
          : Number.NaN,
      returnPercent: historyCurrency === baseCurrency
        ? point.presentationReturnPercent ?? null
        : point.returnPercent,
    })),
  }));

const formatAxisPercent = (value: number) => formatPercent(value, 0);

const getChartExportBaseName = (mode: ChartMode, rangePreset: RangePreset) =>
  `mexo-${mode}-${rangePreset.toLowerCase()}-${new Date().toISOString().slice(0, 10)}`;

const toCsvCell = (value: string | number | null | undefined) => {
  if (value === null || typeof value === "undefined") {
    return "";
  }

  const text = String(value);

  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const downloadBlob = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
};

const formatShortDate = (value: string) =>
  createDateFormat({
    day: "2-digit",
    month: "short",
  }).format(getPointDate(value));

const getEarliestHistoryDate = ({
  assets,
  sales,
  realizedAdjustments,
}: {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
}) => {
  const dates = [
    ...assets.map((asset) => asset.purchaseDate),
    ...sales.flatMap((sale) => [
      sale.saleDate,
      ...sale.allocations.map((allocation) => allocation.purchaseDate),
    ]),
    ...realizedAdjustments.map((adjustment) => adjustment.date),
  ]
    .map((date) => toDateInputValue(date, ""))
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right));

  return dates[0] ?? null;
};

const addAmountToDateMap = (map: Map<string, number>, date: string, amount: number) => {
  if (!Number.isFinite(amount) || amount === 0) {
    return;
  }

  map.set(date, round((map.get(date) ?? 0) + amount));
};

const getSegmentSpanDays = (startDate: string, endDate: string) =>
  Math.max(
    1,
    Math.floor(
      (getPointDate(endDate).getTime() - getPointDate(startDate).getTime()) / 86_400_000
    )
  );

const getInterpolatedSegmentValue = (segment: FallbackSegment, date: string) => {
  if (segment.startDate === segment.endDate) {
    return round(segment.endValuePlnPerUnit * segment.quantity);
  }

  const elapsedDays = Math.max(
    0,
    Math.floor(
      (getPointDate(date).getTime() - getPointDate(segment.startDate).getTime()) / 86_400_000
    )
  );
  const ratio = Math.min(1, elapsedDays / getSegmentSpanDays(segment.startDate, segment.endDate));
  const unitValue = round(
    segment.startValuePlnPerUnit +
      (segment.endValuePlnPerUnit - segment.startValuePlnPerUnit) * ratio,
    6
  );

  return round(unitValue * segment.quantity);
};

const buildFallbackHistory = ({
  assets,
  sales,
  realizedAdjustments,
  fxRates,
}: {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
  fxRates: FxRates;
}): FallbackHistoryState => {
  const startDate = getEarliestHistoryDate({
    assets,
    sales,
    realizedAdjustments,
  });
  const today = toDateInputValue(new Date().toISOString());

  if (!startDate) {
    return {
      points: [],
      assetSeries: [],
    };
  }

  const dates = getDateRange(startDate, today);
  const netInvestedEvents = new Map<string, number>();
  const adjustmentEvents = new Map<string, number>();
  const segments: FallbackSegment[] = [];
  const assetMetaByGroupKey = new Map<
    string,
    {
      groupKey: string;
      label: string;
      symbol: string;
      kind: PortfolioAsset["kind"];
    }
  >();

  for (const asset of assets) {
    const groupKey = getPortfolioAssetGroupKey(asset);

    if (!assetMetaByGroupKey.has(groupKey)) {
      assetMetaByGroupKey.set(groupKey, {
        groupKey,
        label: asset.name,
        symbol: asset.symbol,
        kind: asset.kind,
      });
    }

    addAmountToDateMap(
      netInvestedEvents,
      asset.purchaseDate,
      getAssetPurchaseValuePln(asset, fxRates) + asset.feePln
    );

    segments.push({
      id: asset.id,
      groupKey,
      label: asset.name,
      symbol: asset.symbol,
      kind: asset.kind,
      startDate: asset.purchaseDate,
      endDate: today,
      quantity: asset.quantity,
      startValuePlnPerUnit: getAssetPurchaseUnitValuePln(asset, fxRates),
      endValuePlnPerUnit: convertToPln(
        asset.latestPrice ?? asset.purchasePrice,
        asset.marketCurrency,
        fxRates
      ),
    });
  }

  for (const sale of sales) {
    addAmountToDateMap(netInvestedEvents, sale.saleDate, -round(sale.realizedInvestedPln));

    for (const allocation of sale.allocations) {
      const kind = allocation.kind ?? sale.kind;
      const symbol = allocation.symbol ?? sale.symbol;
      const groupKey = getPortfolioAssetGroupKey({
        kind,
        symbol,
      });

      if (!assetMetaByGroupKey.has(groupKey)) {
        assetMetaByGroupKey.set(groupKey, {
          groupKey,
          label: allocation.name ?? sale.name,
          symbol,
          kind,
        });
      }

      addAmountToDateMap(
        netInvestedEvents,
        allocation.purchaseDate,
        getAssetPurchaseValuePln(allocation, fxRates) + allocation.allocatedBuyFeePln
      );

      const segmentEndDate = shiftDate(sale.saleDate, -1);

      if (segmentEndDate < allocation.purchaseDate) {
        continue;
      }

      segments.push({
        id: `${sale.id}:${allocation.lotId}`,
        groupKey,
        label: allocation.name ?? sale.name,
        symbol,
        kind,
        startDate: allocation.purchaseDate,
        endDate: segmentEndDate,
        quantity: allocation.quantity,
        startValuePlnPerUnit: getAssetPurchaseUnitValuePln(allocation, fxRates),
        endValuePlnPerUnit: convertToPln(sale.salePrice, sale.marketCurrency, fxRates),
      });
    }
  }

  for (const adjustment of realizedAdjustments) {
    addAmountToDateMap(adjustmentEvents, adjustment.date, adjustment.amountPlnSnapshot);
  }

  const assetValueByGroupKey = new Map(
    Array.from(assetMetaByGroupKey.keys()).map((groupKey) => [
      groupKey,
      new Map<string, number>(dates.map((date) => [date, 0] as [string, number])),
    ] as const)
  );
  const points: PortfolioHistoryPoint[] = [];
  let cumulativeNetInvestedPln = 0;
  let cumulativeAdjustmentsPln = 0;
  let cumulativeTimeWeightedReturnFactor = 1;
  let previousPortfolioValuePln: number | null = null;

  for (const date of dates) {
    const externalFlowPln = netInvestedEvents.get(date) ?? 0;
    const realizedAdjustmentPln = adjustmentEvents.get(date) ?? 0;

    cumulativeNetInvestedPln = round(
      cumulativeNetInvestedPln + externalFlowPln
    );
    cumulativeAdjustmentsPln = round(
      cumulativeAdjustmentsPln + realizedAdjustmentPln
    );

    const portfolioValuePln = round(
      segments.reduce((total, segment) => {
        if (date < segment.startDate || date > segment.endDate) {
          return total;
        }

        const segmentValue = getInterpolatedSegmentValue(segment, date);

        assetValueByGroupKey
          .get(segment.groupKey)
          ?.set(
            date,
            round((assetValueByGroupKey.get(segment.groupKey)?.get(date) ?? 0) + segmentValue)
          );

        return total + segmentValue;
      }, 0)
    );

    if (previousPortfolioValuePln !== null && previousPortfolioValuePln > 0) {
      const dailyReturn =
        (portfolioValuePln +
          realizedAdjustmentPln -
          previousPortfolioValuePln -
          externalFlowPln) /
        previousPortfolioValuePln;

      if (Number.isFinite(dailyReturn)) {
        cumulativeTimeWeightedReturnFactor *= 1 + dailyReturn;
      }
    }

    points.push({
      date,
      portfolioValuePln,
      netInvestedPln: round(cumulativeNetInvestedPln),
      profitLossPln: round(
        portfolioValuePln - cumulativeNetInvestedPln + cumulativeAdjustmentsPln
      ),
      timeWeightedReturnPercent: round(
        (cumulativeTimeWeightedReturnFactor - 1) * 100,
        2
      ),
    });

    previousPortfolioValuePln = portfolioValuePln;
  }

  const assetSeries = Array.from(assetMetaByGroupKey.values())
    .map((meta) => ({
      groupKey: meta.groupKey,
      label: meta.label,
      symbol: meta.symbol,
      kind: meta.kind,
      points: dates.map((date) => ({
        date,
        valuePln: round(assetValueByGroupKey.get(meta.groupKey)?.get(date) ?? 0),
      })),
    }))
    .filter((series) => series.points.some((point) => point.valuePln !== 0));

  return {
    points,
    assetSeries,
  };
};

const buildReturnSeries = (points: PortfolioHistoryPoint[]): ReturnPoint[] =>
  points.map((point) => ({
    ...point,
    returnPercent: calculateCapitalReturnPercent(point.profitLossPln, point.netInvestedPln),
  }));

const buildDrawdownSeries = (points: PortfolioHistoryPoint[]): DrawdownPoint[] => {
  let runningPeakPln = 0;

  return points.map((point) => {
    runningPeakPln = Math.max(runningPeakPln, point.portfolioValuePln);

    return {
      ...point,
      runningPeakPln,
      drawdownPercent:
        runningPeakPln > 0
          ? round(((point.portfolioValuePln - runningPeakPln) / runningPeakPln) * 100, 2)
          : 0,
    };
  });
};

const buildDailyChangeSeries = (points: PortfolioHistoryPoint[]): DailyChangePoint[] =>
  points.map((point, index) => {
    const previousPoint = index > 0 ? points[index - 1] : null;
    const dailyChangePln = previousPoint
      ? round(point.portfolioValuePln - previousPoint.portfolioValuePln)
      : 0;
    const dailyChangePercent =
      previousPoint && previousPoint.portfolioValuePln > 0
        ? round((dailyChangePln / previousPoint.portfolioValuePln) * 100, 2)
        : 0;

    return {
      ...point,
      dailyChangePln,
      dailyChangePercent,
    };
  });

const getToneClass = (value: number): ToneClass => {
  if (value > 0) {
    return "tone-positive";
  }

  if (value < 0) {
    return "tone-negative";
  }

  return "tone-neutral";
};

const getFiniteNumber = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const calculateRelativeReturnPercent = (
  currentPercent: number | null | undefined,
  baselinePercent: number | null | undefined
) => {
  const currentNumber = getFiniteNumber(currentPercent);
  const baselineNumber = getFiniteNumber(baselinePercent);

  if (currentNumber === null) {
    return null;
  }

  if (baselineNumber === null) {
    return currentNumber;
  }

  const baselineFactor = 1 + baselineNumber / 100;

  if (!Number.isFinite(baselineFactor) || baselineFactor === 0) {
    return currentNumber;
  }

  return round(((1 + currentNumber / 100) / baselineFactor - 1) * 100, 2);
};

function ChartTooltip({
  active,
  isFullscreen = false,
  label,
  payload,
  lines,
}: TooltipContentProps & {
  isFullscreen?: boolean;
  lines: ChartLineDefinition[];
}) {
  if (!active || !label || !payload || payload.length === 0) {
    return null;
  }

  const row = payload[0]?.payload as ChartRow | undefined;
  const payloadByKey = new Map(
    payload.map((entry) => [String(entry.dataKey ?? ""), entry] as const)
  );
  const sortedTooltipRows = lines
    .map((line) => {
      const entry = payloadByKey.get(line.dataKey) as TooltipPayloadEntry | undefined;
      const value = getFiniteNumber(entry?.value);

      return value === null
        ? null
        : {
            line,
            value,
          };
    })
    .filter((item): item is { line: ChartLineDefinition; value: number } =>
      Boolean(item)
    )
    .sort((left, right) => right.value - left.value);

  return (
    <div
      className={
        isFullscreen
          ? "line-chart-tooltip line-visual-tooltip is-fullscreen"
          : "line-chart-tooltip line-visual-tooltip"
      }
    >
      <p className="table-title">{formatDate(String(label))}</p>
      <div className="line-chart-tooltip-list">
        {sortedTooltipRows.map(({ line, value }) => {
          return (
            <div key={line.dataKey} className="line-chart-tooltip-row">
              <span className="line-chart-tooltip-key">
                <span
                  className="line-chart-tooltip-dot"
                  style={{ background: line.color }}
                />
                <span className="line-chart-tooltip-label">{line.label}</span>
              </span>
              <div className="line-visual-tooltip-values">
                <strong className="line-chart-tooltip-value">
                  {line.valueFormatter(value)}
                </strong>
                {row && line.detailFormatter ? (
                  <span className="table-note">{line.detailFormatter(row)}</span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function PortfolioLineCharts({
  assets,
  sales,
  realizedAdjustments,
  fxRates,
  baseCurrency,
  combinedProfitLoss,
  refreshRevision,
  historyUserId,
  operations = [],
  accounts = [],
  accountType,
  benchmarks = [],
  onBenchmarksChange,
  portfolioScopes,
  initialMode = "value",
}: PortfolioLineChartsProps) {
  const isAggregateHistory = Boolean(portfolioScopes?.length);
  const [mode, setMode] = useState<ChartMode>(initialMode);
  const rangePreset = useSyncExternalStore(
    subscribeRangePreset,
    getRangePresetSnapshot,
    getRangePresetServerSnapshot
  );
  const isMounted = useSyncExternalStore(
    subscribeToMount,
    getMountedSnapshot,
    getServerMountedSnapshot
  );
  const setRangePreset = useCallback((nextPreset: RangePreset) => {
    rangePresetMemory = nextPreset;
    try {
      window.localStorage.setItem(RANGE_PRESET_STORAGE_KEY, nextPreset);
    } catch {
      // The chosen range still works for this page session without persistence.
    }
    window.dispatchEvent(new Event(RANGE_PRESET_EVENT));
  }, []);
  const [manualViewportState, setManualViewportState] = useState<{
    signature: string;
    viewport: ManualChartViewport;
  }>({ signature: "", viewport: null });
  const [isRangePickerOpen, setIsRangePickerOpen] = useState(false);
  const [hiddenSeriesState, setHiddenSeriesState] = useState<{ signature: string; keys: string[] }>({ signature: "", keys: [] });
  const [isChartModalOpen, setIsChartModalOpen] = useState(false);
  const benchmarkPropSignature = JSON.stringify(benchmarks);
  const [selectedBenchmarkOverride, setSelectedBenchmarkOverride] = useState<{
    sourceSignature: string;
    values: PortfolioBenchmarkDefinition[];
  } | null>(null);
  const aggregateBenchmarksRaw = useSyncExternalStore(
    subscribeAggregateBenchmarks,
    getAggregateBenchmarksSnapshot,
    getAggregateBenchmarksServerSnapshot
  );
  const aggregateBenchmarks = useMemo(
    () => parseAggregateBenchmarks(aggregateBenchmarksRaw),
    [aggregateBenchmarksRaw]
  );
  const selectedBenchmarks = isAggregateHistory
    ? aggregateBenchmarks
    : selectedBenchmarkOverride?.sourceSignature === benchmarkPropSignature
      ? selectedBenchmarkOverride.values
      : benchmarks;
  const selectedBenchmarkIdsSignature = selectedBenchmarks.map((benchmark) => benchmark.id).join("|");
  const [visibleBenchmarkOverride, setVisibleBenchmarkOverride] = useState<{
    selectionSignature: string;
    ids: string[];
  } | null>(null);
  const visibleBenchmarkIds = visibleBenchmarkOverride?.selectionSignature === selectedBenchmarkIdsSignature
    ? visibleBenchmarkOverride.ids
    : selectedBenchmarks.map((benchmark) => benchmark.id);
  const setVisibleBenchmarkIds = (
    update: string[] | ((current: string[]) => string[]),
    selectionSignature = selectedBenchmarkIdsSignature,
    current = visibleBenchmarkIds
  ) => {
    const next = typeof update === "function" ? update(current) : update;
    setVisibleBenchmarkOverride({ selectionSignature, ids: next });
  };

  const [benchmarkSearchMode, setBenchmarkSearchMode] = useState<AssetSearchMode>(
    DEFAULT_BENCHMARK_SEARCH_MODE
  );
  const [benchmarkQuery, setBenchmarkQuery] = useState("");
  const [benchmarkSearchState, setBenchmarkSearchState] = useState<{
    identity: string;
    results: AssetSearchResult[];
    error: string | null;
    loading: boolean;
  } | null>(null);
  // Adding an ETF benchmark first asks the server for its price source, which
  // takes a moment and can fail; the picker shows both states.
  const [pendingBenchmarkResultKey, setPendingBenchmarkResultKey] = useState<string | null>(null);
  const [benchmarkAddError, setBenchmarkAddError] = useState<string | null>(null);
  const [isMixBuilderOpen, setIsMixBuilderOpen] = useState(false);
  const [mixWeights, setMixWeights] = useState<Record<string, string>>({});
  const [mixError, setMixError] = useState<string | null>(null);
  const [serverHistory, setServerHistory] = useState<PortfolioHistoryResponse>(EMPTY_HISTORY);
  const [serverHistorySignature, setServerHistorySignature] = useState("");
  const [historyWarningsState, setHistoryWarningsState] = useState<{ signature: string; values: string[] }>({ signature: "", values: [] });
  const [historyErrorState, setHistoryErrorState] = useState<{ signature: string; message: string } | null>(null);
  const [historyProgressState, setHistoryProgressState] = useState<{
    signature: string;
    progress: PortfolioHistoryProgress | null;
  }>({ signature: "", progress: null });
  const chartFrameRef = useRef<HTMLDivElement | null>(null);
  const modalChartFrameRef = useRef<HTMLDivElement | null>(null);
  const manualViewportRef = useRef<ManualChartViewport>(null);
  const viewportSignatureRef = useRef("");
  const pendingViewportRef = useRef<ManualChartViewport>(null);
  const viewportFrameRef = useRef<number | null>(null);
  const pendingCrosshairRef = useRef<{
    frame: HTMLDivElement;
    x?: number;
    y?: number;
    visible: boolean;
  } | null>(null);
  const crosshairFrameRef = useRef<number | null>(null);
  const nativeFullscreenActiveRef = useRef(false);

  const cancelScheduledViewport = useCallback(() => {
    if (viewportFrameRef.current !== null) {
      window.cancelAnimationFrame(viewportFrameRef.current);
      viewportFrameRef.current = null;
    }

    pendingViewportRef.current = null;
  }, []);

  const setViewportImmediately = useCallback(
    (nextViewport: ManualChartViewport) => {
      cancelScheduledViewport();
      manualViewportRef.current = nextViewport;
      setManualViewportState({ signature: viewportSignatureRef.current, viewport: nextViewport });
    },
    [cancelScheduledViewport]
  );

  const scheduleViewportUpdate = useCallback((nextViewport: ManualChartViewport) => {
    pendingViewportRef.current = nextViewport;
    // Event handlers use this value immediately, while React only reconciles
    // the expensive SVG tree once per painted frame.
    manualViewportRef.current = nextViewport;

    if (viewportFrameRef.current !== null) {
      return;
    }

    viewportFrameRef.current = window.requestAnimationFrame(() => {
      viewportFrameRef.current = null;
      const scheduledViewport = pendingViewportRef.current;
      pendingViewportRef.current = null;
      setManualViewportState((currentState) => {
        const currentViewport = currentState.signature === viewportSignatureRef.current
          ? currentState.viewport
          : null;
        if (
          currentViewport === scheduledViewport ||
          (currentViewport !== null &&
            currentViewport !== "full" &&
            scheduledViewport !== null &&
            scheduledViewport !== "full" &&
            currentViewport.startIndex === scheduledViewport.startIndex &&
            currentViewport.endIndex === scheduledViewport.endIndex)
        ) {
          return currentState;
        }

        return { signature: viewportSignatureRef.current, viewport: scheduledViewport };
      });
    });
  }, []);

  const scheduleCrosshairUpdate = useCallback(
    (
      frame: HTMLDivElement,
      position: { x?: number; y?: number; visible: boolean }
    ) => {
      pendingCrosshairRef.current = { frame, ...position };

      if (crosshairFrameRef.current !== null) {
        return;
      }

      crosshairFrameRef.current = window.requestAnimationFrame(() => {
        crosshairFrameRef.current = null;
        const update = pendingCrosshairRef.current;
        pendingCrosshairRef.current = null;

        if (!update) {
          return;
        }

        const crosshair = update.frame.querySelector<HTMLElement>(
          "[data-chart-crosshair]"
        );

        if (!crosshair) {
          return;
        }

        if (!update.visible) {
          crosshair.dataset.visible = "false";
          return;
        }

        crosshair.style.setProperty("--crosshair-x", `${update.x ?? 0}px`);
        crosshair.style.setProperty("--crosshair-y", `${update.y ?? 0}px`);
        crosshair.dataset.visible = "true";
      });
    },
    []
  );

  useEffect(
    () => () => {
      cancelScheduledViewport();

      if (crosshairFrameRef.current !== null) {
        window.cancelAnimationFrame(crosshairFrameRef.current);
      }
    },
    [cancelScheduledViewport]
  );
  const closeChartModal = useCallback(() => {
    nativeFullscreenActiveRef.current = false;
    setIsRangePickerOpen(false);
    setIsChartModalOpen(false);

    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    if (!isChartModalOpen) {
      return;
    }

    const releaseBodyScrollLock = acquireBodyScrollLock(document);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isRangePickerOpen) {
          setIsRangePickerOpen(false);
          return;
        }

        closeChartModal();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      releaseBodyScrollLock();
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeChartModal, isChartModalOpen, isRangePickerOpen]);

  useEffect(() => {
    if (!isRangePickerOpen) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;

      if (target instanceof Element && target.closest(".line-visual-range-picker")) {
        return;
      }

      setIsRangePickerOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsRangePickerOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isRangePickerOpen]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!nativeFullscreenActiveRef.current || document.fullscreenElement) {
        return;
      }

      nativeFullscreenActiveRef.current = false;
      setIsChartModalOpen(false);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const fallbackHistory = useMemo(() => {
    // Flat assets cannot safely represent the virtual all-portfolios history:
    // same symbols can belong to different portfolios and base currencies.
    if (portfolioScopes && portfolioScopes.length > 0) return EMPTY_HISTORY;
    return buildFallbackHistory({ assets, sales, realizedAdjustments, fxRates });
  }, [assets, fxRates, portfolioScopes, realizedAdjustments, sales]);

  // Provider history is determined by transactions and selected benchmarks,
  // not by the latest in-memory quote. Excluding volatile quote fields keeps
  // the 15/30-second quote refresh from re-fetching a complete chart history.
  const historyRequestDescriptor = useMemo(
    () => createPortfolioHistoryRequestDescriptor({
      userId: historyUserId,
      refreshRevision,
      payload: {
        assets,
        sales,
        realizedAdjustments,
        operations,
        accounts,
        accountType,
        benchmarks: selectedBenchmarks,
        portfolioScopes,
        presentationCurrency: baseCurrency,
      },
    }),
    [accountType, accounts, assets, baseCurrency, historyUserId, operations, portfolioScopes, realizedAdjustments, refreshRevision, sales, selectedBenchmarks]
  );
  const historyRequestSignature = historyRequestDescriptor.key;
  const historyRequest = useMemo(
    () => JSON.parse(historyRequestSignature).request as PortfolioHistoryRequest,
    [historyRequestSignature]
  );
  const hasHistoryInputs = hasPortfolioHistoryInputs(historyRequest);
  const error = historyErrorState?.signature === historyRequestSignature ? historyErrorState.message : null;

  useEffect(() => {
    let isCancelled = false;
    if (!hasPortfolioHistoryInputs(historyRequest)) return;

    void (async () => {
      try {
        const response = await getPortfolioHistoryCached({
          key: historyRequestSignature,
          payload: {
            ...historyRequest,
            presentationCurrency: historyRequest.presentationCurrency ?? baseCurrency,
          },
        }, (progress) => {
          if (!isCancelled) setHistoryProgressState({ signature: historyRequestSignature, progress });
        });

        if (isCancelled) {
          return;
        }

        setServerHistory(response);
        setServerHistorySignature(historyRequestSignature);
        setHistoryWarningsState({ signature: historyRequestSignature, values: response.warnings });
        setHistoryErrorState(null);
      } catch (fetchError) {
        if (isCancelled) {
          return;
        }

        setHistoryErrorState({
          signature: historyRequestSignature,
          message: fetchError instanceof Error
            ? fetchError.message
            : "Nie udało się pobrać historii portfela.",
        });
        setServerHistory(EMPTY_HISTORY);
        setServerHistorySignature(historyRequestSignature);
        setHistoryWarningsState({ signature: historyRequestSignature, values: [] });
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [baseCurrency, historyRequest, historyRequestSignature]);

  const isHistoryPending = hasHistoryInputs && serverHistorySignature !== historyRequestSignature;
  const historyProgress = historyProgressState.signature === historyRequestSignature
    ? historyProgressState.progress
    : null;
  const effectiveServerHistory = hasHistoryInputs && serverHistorySignature === historyRequestSignature
    ? serverHistory
    : EMPTY_HISTORY;
  const historyPoints = useMemo(
    () => isHistoryPending
      ? []
      : effectiveServerHistory.points.length > 0
        ? effectiveServerHistory.points
        : baseCurrency === "PLN" ? fallbackHistory.points : [],
    [baseCurrency, effectiveServerHistory.points, fallbackHistory.points, isHistoryPending]
  );
  const displayPoints = useMemo(
    () => convertHistoryPointsToBase(historyPoints, baseCurrency, fxRates, effectiveServerHistory.presentationCurrency),
    [baseCurrency, effectiveServerHistory.presentationCurrency, fxRates, historyPoints]
  );
  const displayBenchmarkSeries = useMemo(
    () => convertBenchmarkSeriesToBase(effectiveServerHistory.benchmarkSeries, baseCurrency, fxRates, effectiveServerHistory.presentationCurrency),
    [baseCurrency, effectiveServerHistory.benchmarkSeries, effectiveServerHistory.presentationCurrency, fxRates]
  );
  const displayWarnings = useMemo(() => {
    const warnings = historyWarningsState.signature === historyRequestSignature
      ? historyWarningsState.values
      : [];
    return isHistoryPending ? [] : getUserFacingHistoryWarnings(warnings);
  }, [historyRequestSignature, historyWarningsState, isHistoryPending]);
  const benchmarkSearchKind = VISIBLE_SEARCH_MODE_OPTIONS.find(
    (option) => option.value === benchmarkSearchMode
  )?.kind;
  const benchmarkSearchMinimumLength = getMinimumSearchLength(benchmarkSearchMode);
  const trimmedBenchmarkQuery = benchmarkQuery.trim();
  const hasActiveBenchmarkQuery = trimmedBenchmarkQuery.length > 0;
  const hasReachedBenchmarkMinimumLength = trimmedBenchmarkQuery.length >= benchmarkSearchMinimumLength;
  const benchmarkSearchIdentity = JSON.stringify({
    mode,
    benchmarkSearchMode,
    query: trimmedBenchmarkQuery,
    kind: benchmarkSearchKind ?? null,
  });
  const benchmarkCoreResults = useMemo(
    () => rankBenchmarkSearchResults(trimmedBenchmarkQuery),
    [trimmedBenchmarkQuery]
  );
  const hasBenchmarkCoreExactMatch = hasExactCoreBenchmarkMatch(trimmedBenchmarkQuery);
  const shouldSearchBenchmarks = Boolean(
    benchmarkSearchKind &&
    mode === "portfolio-vs-benchmark" &&
    hasReachedBenchmarkMinimumLength
  );
  const benchmarkSearchMatches = benchmarkSearchState?.identity === benchmarkSearchIdentity;
  const benchmarkResults = !shouldSearchBenchmarks
    ? []
    : hasBenchmarkCoreExactMatch
      ? benchmarkCoreResults
      : benchmarkSearchMatches ? benchmarkSearchState.results : [];
  const benchmarkSearchError = benchmarkSearchMatches ? benchmarkSearchState.error : null;
  const isSearchingBenchmarks = shouldSearchBenchmarks && !hasBenchmarkCoreExactMatch && (
    !benchmarkSearchMatches || benchmarkSearchState.loading
  );
  const visibleBenchmarkIdSet = useMemo(
    () => new Set(visibleBenchmarkIds),
    [visibleBenchmarkIds]
  );
  const visibleBenchmarkDefinitions = useMemo(
    () => selectedBenchmarks.filter((benchmark) => visibleBenchmarkIdSet.has(benchmark.id)),
    [selectedBenchmarks, visibleBenchmarkIdSet]
  );
  const benchmarkSeriesById = useMemo(
    () => new Map(displayBenchmarkSeries.map((series) => [series.id, series] as const)),
    [displayBenchmarkSeries]
  );
  // A benchmark in the list that has no series once the history has loaded. It
  // used to disappear without a word: the only warning the server gave was the
  // purchase-data one, which this screen hides.
  const isBenchmarkHistoryReady =
    hasHistoryInputs && !isHistoryPending && !error && serverHistorySignature === historyRequestSignature;
  const benchmarkIdsWithoutSeries = useMemo(
    () =>
      new Set(
        isBenchmarkHistoryReady
          ? selectedBenchmarks
              .filter((benchmark) => !benchmarkSeriesById.has(benchmark.id))
              .map((benchmark) => benchmark.id)
          : []
      ),
    [benchmarkSeriesById, isBenchmarkHistoryReady, selectedBenchmarks]
  );
  const repairableBenchmarkIdsSignature = selectedBenchmarks
    .filter(
      (benchmark) =>
        benchmarkIdsWithoutSeries.has(benchmark.id) && isRepairableEtfBenchmark(benchmark)
    )
    .map((benchmark) => benchmark.id)
    .join("|");
  const benchmarkRepairAttemptedIdsRef = useRef<Set<string>>(new Set());
  const isChartMountedRef = useRef(true);
  const benchmarkRepairContextRef = useRef<{
    selectedBenchmarks: PortfolioBenchmarkDefinition[];
    apply: (deadId: string, repaired: PortfolioBenchmarkDefinition) => void;
  }>({ selectedBenchmarks: [], apply: () => undefined });

  useEffect(() => {
    if (!shouldSearchBenchmarks || hasBenchmarkCoreExactMatch || !benchmarkSearchKind) return;

    // A complete match for a known index is already a stable benchmark
    // definition. Avoid asking an ETF provider for dozens of listing variants
    // merely to offer the user the plain S&P 500 index.
    let isCancelled = false;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setBenchmarkSearchState({
        identity: benchmarkSearchIdentity,
        results: benchmarkCoreResults,
        error: null,
        loading: true,
      });

      try {
        // ETF discovery is intentionally isolated from `/api/search`. The
        // default benchmark mode is ETF, so using the generic search endpoint
        // here made that benchmark path unusable.
        const nextResults: AssetSearchResult[] =
          benchmarkSearchMode === "etf"
            ? (await searchEtfInstruments({
                query: trimmedBenchmarkQuery,
                signal: controller.signal,
              })).flatMap((group) => group.listings)
            : await searchAssets({
              query: trimmedBenchmarkQuery,
                kind: benchmarkSearchKind,
                mode: benchmarkSearchMode,
                signal: controller.signal,
              });

        if (!isCancelled) {
          setBenchmarkSearchState({
            identity: benchmarkSearchIdentity,
            results: rankBenchmarkSearchResults(trimmedBenchmarkQuery, nextResults),
            error: null,
            loading: false,
          });
        }
      } catch (searchError) {
        if (isCancelled) {
          return;
        }

        // A local index result remains usable even when the optional provider
        // search for additional benchmarks has a transient failure.
        setBenchmarkSearchState({
          identity: benchmarkSearchIdentity,
          results: benchmarkCoreResults,
          error: benchmarkCoreResults.length > 0
            ? null
            : searchError instanceof Error
              ? searchError.message
              : "Nie udało się pobrać benchmarków.",
          loading: false,
        });
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      isCancelled = true;
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [
    benchmarkCoreResults,
    benchmarkSearchIdentity,
    benchmarkSearchKind,
    benchmarkSearchMode,
    hasBenchmarkCoreExactMatch,
    shouldSearchBenchmarks,
    trimmedBenchmarkQuery,
  ]);

  const availableRangePresets = useMemo(
    () => getSupportedChartRangePresets(displayPoints),
    [displayPoints]
  );
  const effectiveRangePreset = availableRangePresets.length > 0 && !availableRangePresets.includes(rangePreset)
    ? availableRangePresets.at(-1) ?? "MAX"
    : rangePreset;

  // The comparison mode must calculate returns from the selected window, not
  // from the first day ever stored for the portfolio. The other modes keep the
  // full series so their viewport controls can still reveal earlier context.
  const comparisonPoints = useMemo(
    () => filterChartPointsByRange(displayPoints, effectiveRangePreset),
    [displayPoints, effectiveRangePreset]
  );

  // The selected range is a rendering viewport for the other chart modes.
  // Portfolio-vs-benchmark uses comparisonPoints above so its performance
  // baseline and summary match the selected period.
  const visiblePoints = displayPoints;
  const visibleReturnPoints = useMemo(
    () => buildReturnSeries(displayPoints),
    [displayPoints]
  );
  const visibleDrawdownPoints = useMemo(
    () => buildDrawdownSeries(displayPoints),
    [displayPoints]
  );
  const visibleDailyChangePoints = useMemo(
    () => buildDailyChangeSeries(displayPoints),
    [displayPoints]
  );
  const dailyInvestmentResultPoints = useMemo<DailyInvestmentResultBarPoint[]>(
    () =>
      buildPortfolioDailyMetricPoints(displayPoints).map((point) => ({
        date: point.date,
        investmentResult: point.cashFlowNeutralResultPln,
      })),
    [displayPoints]
  );

  const persistBenchmarkSelection = (nextBenchmarks: PortfolioBenchmarkDefinition[]) => {
    if (isAggregateHistory) {
      writeAggregateBenchmarks(nextBenchmarks);
      return;
    }

    if (onBenchmarksChange) {
      void onBenchmarksChange(nextBenchmarks).catch(() => undefined);
    }
  };

  // Replaces a repaired entry in place, in the same store the picker writes to.
  const applyBenchmarkRepair = (deadId: string, repaired: PortfolioBenchmarkDefinition) => {
    if (!selectedBenchmarks.some((benchmark) => benchmark.id === deadId)) return;

    const replaced = selectedBenchmarks.map((benchmark) =>
      benchmark.id === deadId ? repaired : benchmark
    );
    const nextBenchmarks = replaced.filter(
      (benchmark, index) => replaced.findIndex((other) => other.id === benchmark.id) === index
    );

    setSelectedBenchmarkOverride({ sourceSignature: benchmarkPropSignature, values: nextBenchmarks });
    persistBenchmarkSelection(nextBenchmarks);
  };

  useEffect(() => {
    benchmarkRepairContextRef.current = { selectedBenchmarks, apply: applyBenchmarkRepair };
  });

  useEffect(() => {
    isChartMountedRef.current = true;
    return () => {
      isChartMountedRef.current = false;
    };
  }, []);

  // An ETF saved without a price source by the old picker (a venue with no
  // prices) is looked up again and replaced by a venue that has them. One try
  // per entry per page load, and only once the history showed it has no series.
  useEffect(() => {
    if (!repairableBenchmarkIdsSignature) return;

    void (async () => {
      for (const benchmarkId of repairableBenchmarkIdsSignature.split("|")) {
        if (benchmarkRepairAttemptedIdsRef.current.has(benchmarkId)) continue;
        benchmarkRepairAttemptedIdsRef.current.add(benchmarkId);

        const benchmark = benchmarkRepairContextRef.current.selectedBenchmarks.find(
          (item) => item.id === benchmarkId
        );
        if (!benchmark) continue;

        try {
          const repaired = await repairEtfBenchmark({
            benchmark,
            searchEtfs: (query) => searchEtfInstruments({ query }),
            resolvePrice: resolveEtfListingPrice,
          });

          if (repaired && isChartMountedRef.current) {
            benchmarkRepairContextRef.current.apply(benchmarkId, repaired);
          }
        } catch {
          // The note on the card stays; the user can remove and add it again.
        }
      }
    })();
  }, [repairableBenchmarkIdsSignature]);

  const handleAddBenchmark = async (searchResult: AssetSearchResult) => {
    if (pendingBenchmarkResultKey) return;

    let result = searchResult;
    setBenchmarkAddError(null);

    // An ETF found through OpenFIGI names only its venue. Without a price source
    // the benchmark would be saved but never get a series ("pominięto go na
    // wykresie"), so the source is settled first, exactly like when an ETF is
    // added to a portfolio. A listing that cannot get one is not added at all.
    if (needsEtfPriceSourceResolution(searchResult)) {
      setPendingBenchmarkResultKey(getBenchmarkResultKey(searchResult));

      try {
        const resolvedListing = await resolveEtfListingPrice(searchResult as EtfListing);

        if (resolvedListing.priceStatus === "unavailable" || !resolvedListing.providerId) {
          setBenchmarkAddError(
            `Brak notowań dla ${searchResult.symbol} na tej giełdzie, więc nie da się z niego zrobić benchmarku. Wybierz inną giełdę lub ETF.`
          );
          return;
        }

        result = resolvedListing;
      } catch {
        setBenchmarkAddError("Nie udało się sprawdzić źródła notowań tego ETF. Spróbuj ponownie.");
        return;
      } finally {
        setPendingBenchmarkResultKey(null);
      }
    }

    addBenchmarkDefinition(createPortfolioBenchmarkDefinition(result, benchmarkSearchMode));
  };

  /** Adds a benchmark (from search, a preset or the mix builder), shows it and opens the comparison. */
  const addBenchmarkDefinition = (benchmark: PortfolioBenchmarkDefinition) => {
    const nextBenchmarks = selectedBenchmarks.some((item) => item.id === benchmark.id)
      ? selectedBenchmarks
      : [...selectedBenchmarks, benchmark];
    if (nextBenchmarks !== selectedBenchmarks) {
      setSelectedBenchmarkOverride({ sourceSignature: benchmarkPropSignature, values: nextBenchmarks });
      persistBenchmarkSelection(nextBenchmarks);
    }
    const nextSelectionSignature = nextBenchmarks.map((item) => item.id).join("|");
    const visible = visibleBenchmarkIds.includes(benchmark.id)
      ? visibleBenchmarkIds
      : [...visibleBenchmarkIds, benchmark.id];
    setVisibleBenchmarkOverride({ selectionSignature: nextSelectionSignature, ids: visible });
    setBenchmarkQuery("");
    setMode("portfolio-vs-benchmark");
  };

  const mixCandidates = selectedBenchmarks.filter((benchmark) => !isMixBenchmark(benchmark)).slice(0, MAX_MIX_COMPONENTS * 2);
  const mixWeightTotal = mixCandidates.reduce((total, benchmark) => total + (Number(String(mixWeights[benchmark.id] ?? "").replace(",", ".")) || 0), 0);

  const handleCreateMixBenchmark = () => {
    setMixError(null);
    try {
      const parts = mixCandidates
        .map((benchmark) => ({ benchmark, weight: Number(String(mixWeights[benchmark.id] ?? "").replace(",", ".")) || 0 }))
        .filter((part) => part.weight > 0);
      addBenchmarkDefinition(createMixBenchmark(parts));
      setMixWeights({});
      setIsMixBuilderOpen(false);
    } catch (error) {
      setMixError(error instanceof Error ? error.message : "Nie udało się utworzyć benchmarku złożonego.");
    }
  };

  const handleRemoveBenchmark = (benchmarkId: string) => {
    const nextBenchmarks = selectedBenchmarks.filter((benchmark) => benchmark.id !== benchmarkId);
    if (nextBenchmarks.length !== selectedBenchmarks.length) {
      setSelectedBenchmarkOverride({ sourceSignature: benchmarkPropSignature, values: nextBenchmarks });
      persistBenchmarkSelection(nextBenchmarks);
    }
    const nextSelectionSignature = nextBenchmarks.map((item) => item.id).join("|");
    setVisibleBenchmarkOverride({
      selectionSignature: nextSelectionSignature,
      ids: visibleBenchmarkIds.filter((visibleBenchmarkId) => visibleBenchmarkId !== benchmarkId),
    });
  };

  const handleToggleBenchmarkVisibility = (benchmarkId: string) => {
    setVisibleBenchmarkIds((currentIds) =>
      currentIds.includes(benchmarkId)
        ? currentIds.filter((visibleBenchmarkId) => visibleBenchmarkId !== benchmarkId)
        : [...currentIds, benchmarkId]
    );
  };

  const chartModel = useMemo<ChartModel>(() => {
    if (mode === "value") {
      const firstPoint = visiblePoints[0];
      const lastPoint = visiblePoints.at(-1);

      if (!firstPoint || !lastPoint) {
        return {
          title: "Wartość portfela",
          copy: `Główny widok portfela w ${baseCurrency} z kapitałem netto jako linia odniesienia.`,
          data: [],
          lines: [],
          summaryLabel: "Brak danych",
          summaryValue: formatCurrency(0, baseCurrency),
          deltaLabel: "Zmiana w zakresie",
          deltaValue: formatCurrency(0, baseCurrency),
          deltaTone: "tone-neutral",
          stats: [],
          yAxisTickFormatter: (value) => formatCompactCurrency(value, baseCurrency),
          emptyTitle: "Brakuje historii do wykresu wartości",
          emptyCopy: "Dodaj aktywa albo poczekaj, aż pojawi się seria dziennych punktów.",
        };
      }

      const rangeChangePln = round(lastPoint.portfolioValuePln - firstPoint.portfolioValuePln);
      const totalReturnPercent =
        lastPoint.netInvestedPln > 0
          ? round((lastPoint.profitLossPln / lastPoint.netInvestedPln) * 100, 2)
          : 0;
      const yAxisDomain = getPaddedChartNumberDomain(
        visiblePoints.flatMap((point) => [point.portfolioValuePln, point.netInvestedPln])
      );

      return {
        title: "Wartość portfela",
        copy: "Najczystszy widok fintech: dominująca krzywa portfela z kapitałem netto jako cicha linia odniesienia.",
        data: visiblePoints,
        lines: [
          {
            dataKey: "portfolioValuePln",
            label: "Portfel",
            color: SERIES_COLORS[0],
            variant: "area",
            strokeWidth: 3,
            valueFormatter: (value) => formatCurrency(value, baseCurrency),
          },
          {
            dataKey: "netInvestedPln",
            label: "Kapitał netto",
            color: SERIES_COLORS[1],
            strokeWidth: 2.2,
            valueFormatter: (value) => formatCurrency(value, baseCurrency),
          },
        ],
        summaryLabel: "Wartość teraz",
        summaryValue: formatCurrency(lastPoint.portfolioValuePln, baseCurrency),
        deltaLabel: "Zmiana w zakresie",
        deltaValue: formatSignedCurrency(rangeChangePln, baseCurrency),
        deltaTone: getToneClass(rangeChangePln),
        stats: [
          {
            label: "Wynik od początku",
            value: formatSignedCurrency(lastPoint.profitLossPln, baseCurrency),
            tone: getToneClass(lastPoint.profitLossPln),
          },
          {
            label: "Zwrot od początku",
            value: formatSignedPercent(totalReturnPercent),
            tone: getToneClass(totalReturnPercent),
          },
          {
            label: "Kapitał netto",
            value: formatCurrency(lastPoint.netInvestedPln, baseCurrency),
          },
        ],
        yAxisDomain,
        yAxisTickFormatter: (value) => formatCompactCurrency(value, baseCurrency),
        emptyTitle: "Brakuje historii do wykresu wartości",
        emptyCopy: "Dodaj aktywa albo poczekaj, aż pojawi się seria dziennych punktów.",
      };
    }

    if (mode === "return") {
      const numericReturnPoints = visibleReturnPoints.filter(
        (point) => getFiniteNumber(point.returnPercent) !== null
      );
      const firstPoint = numericReturnPoints[0];
      const lastPoint = numericReturnPoints.at(-1);

      if (!firstPoint || !lastPoint) {
        return {
          title: "Zwrot procentowy",
          copy: "Wynik portfela liczony jako procent kapitału netto.",
          data: [],
          lines: [],
          summaryLabel: "Brak danych",
          summaryValue: "0,00%",
          deltaLabel: "Zmiana w zakresie",
          deltaValue: "0,00%",
          deltaTone: "tone-neutral",
          stats: [],
          referenceValue: 0,
          yAxisTickFormatter: formatAxisPercent,
          emptyTitle: "Brakuje danych do liczenia zwrotu",
          emptyCopy: "Zwrot pojawi się, gdy portfel będzie miał dodatni kapitał netto.",
        };
      }

      const maxReturnPercent = Math.max(
        ...numericReturnPoints.map((point) => point.returnPercent!)
      );
      const rangeChangePercent = round(lastPoint.returnPercent! - firstPoint.returnPercent!, 2);

      return {
        title: "Zwrot procentowy",
        copy: "Ten widok pokazuje, jaki procent kapitału netto stanowi bieżący wynik portfela.",
        data: visibleReturnPoints,
        lines: [
          {
            dataKey: "returnPercent",
            label: "Zwrot od początku",
            color: SERIES_COLORS[1],
            strokeWidth: 2.8,
            valueFormatter: (value) => formatSignedPercent(value),
            detailFormatter: (row) =>
              typeof row.profitLossPln === "number"
                ? formatSignedCurrency(row.profitLossPln, baseCurrency)
                : null,
          },
        ],
        summaryLabel: "Zwrot teraz",
        summaryValue: formatSignedPercent(lastPoint.returnPercent!),
        deltaLabel: "Zmiana w zakresie",
        deltaValue: formatSignedPercent(rangeChangePercent),
        deltaTone: getToneClass(rangeChangePercent),
        stats: [
          {
            label: `Wynik w ${baseCurrency}`,
            value: formatSignedCurrency(lastPoint.profitLossPln, baseCurrency),
            tone: getToneClass(lastPoint.profitLossPln),
          },
          {
            label: "Kapitał netto",
            value: formatCurrency(lastPoint.netInvestedPln, baseCurrency),
          },
          {
            label: "Najwyżej w zakresie",
            value: formatSignedPercent(maxReturnPercent),
            tone: getToneClass(maxReturnPercent),
          },
        ],
        referenceValue: 0,
        yAxisTickFormatter: formatAxisPercent,
        emptyTitle: "Brakuje danych do liczenia zwrotu",
        emptyCopy: "Zwrot pojawi się, gdy portfel będzie miał dodatni kapitał netto.",
      };
    }

    if (mode === "drawdown") {
      const firstPoint = visibleDrawdownPoints[0];
      const lastPoint = visibleDrawdownPoints.at(-1);

      if (!firstPoint || !lastPoint) {
        return {
          title: "Drawdown",
          copy: "Spadek od najwyższego punktu do bieżącej wyceny.",
          data: [],
          lines: [],
          summaryLabel: "Brak danych",
          summaryValue: "0,00%",
          deltaLabel: "Najgłębszy spadek",
          deltaValue: "0,00%",
          deltaTone: "tone-neutral",
          stats: [],
          referenceValue: 0,
          yAxisTickFormatter: formatAxisPercent,
          emptyTitle: "Brakuje danych do drawdownu",
          emptyCopy: "Drawdown potrzebuje ciągłej serii wycen portfela.",
        };
      }

      const worstDrawdown = Math.min(
        ...visibleDrawdownPoints.map((point) => point.drawdownPercent)
      );
      const lastRecoveryPercent = round(100 + lastPoint.drawdownPercent, 2);

      return {
        title: "Drawdown",
        copy: "Widok ryzyka w stylu TradingView: ile portfel oddał od ostatniego maksimum.",
        data: visibleDrawdownPoints,
        lines: [
          {
            dataKey: "drawdownPercent",
            label: "Drawdown",
            color: SERIES_COLORS[4],
            strokeWidth: 2.8,
            valueFormatter: (value) => formatPercent(value),
            detailFormatter: (row) =>
              typeof row.runningPeakPln === "number"
                ? `szczyt ${formatCurrency(row.runningPeakPln, baseCurrency)}`
                : null,
          },
        ],
        summaryLabel: "Bieżący drawdown",
        summaryValue: formatPercent(lastPoint.drawdownPercent),
        deltaLabel: "Najgłębszy spadek",
        deltaValue: formatPercent(worstDrawdown),
        deltaTone: getToneClass(worstDrawdown),
        stats: [
          {
            label: "Bieżąca wartość",
            value: formatCurrency(lastPoint.portfolioValuePln, baseCurrency),
          },
          {
            label: "Ostatni szczyt",
            value: formatCurrency(lastPoint.runningPeakPln, baseCurrency),
          },
          {
            label: "Odbicie od dołka",
            value: formatPercent(lastRecoveryPercent),
            tone: getToneClass(lastRecoveryPercent - 100),
          },
        ],
        referenceValue: 0,
        yAxisTickFormatter: formatAxisPercent,
        emptyTitle: "Brakuje danych do drawdownu",
        emptyCopy: "Drawdown potrzebuje ciągłej serii wycen portfela.",
      };
    }

    if (mode === "portfolio-vs-benchmark") {
      if (selectedBenchmarks.length === 0 || comparisonPoints.length === 0) {
        return {
          title: "Portfel vs benchmark",
          copy: "Porównanie stopy zwrotu portfela z benchmarkami w stylu myfund.",
          data: [],
          lines: [],
          summaryLabel: "Dodaj benchmark",
          summaryValue: "0,00%",
          deltaLabel: "Przewaga",
          deltaValue: "0,00 p.p.",
          deltaTone: "tone-neutral",
          stats: [],
          referenceValue: 0,
          yAxisTickFormatter: formatAxisPercent,
          emptyTitle: "Dodaj benchmark z wyszukiwarki",
          emptyCopy:
            "Wyszukaj akcje, ETF albo krypto, żeby porównać stopy zwrotu w czasie.",
        };
      }

      const visibleDates = comparisonPoints.map((point) => point.date);
      const visibleDateSet = new Set(visibleDates);
      const portfolioBaselineProfitLoss = getFiniteNumber(
        comparisonPoints.find((point) => getFiniteNumber(point.profitLossPln) !== null)?.profitLossPln
      ) ?? 0;
      const portfolioPercentByDate = new Map(
        comparisonPoints.map(
          (point) =>
            [
              point.date,
              calculatePeriodCapitalReturnPercent(
                portfolioBaselineProfitLoss,
                point.profitLossPln,
                point.netInvestedPln
              ),
            ] as const
        )
      );
      const portfolioPointByDate = new Map(
        comparisonPoints.map((point) => [point.date, point] as const)
      );
      const numericPortfolioPoints = comparisonPoints
        .map((point) => ({
          point,
          percent: portfolioPercentByDate.get(point.date) ?? null,
        }))
        .filter((entry) => getFiniteNumber(entry.percent) !== null);
      const lastPortfolioPoint = numericPortfolioPoints.at(-1);
      const portfolioPercent = lastPortfolioPoint?.percent ?? 0;
      const portfolioLine: ChartLineDefinition = {
        dataKey: "portfolio",
        label: "Portfel",
        color: SERIES_COLORS[0],
        strokeWidth: 2.8,
        valueFormatter: (value) => formatSignedPercent(value),
        detailFormatter: (row) => {
          const valuePln = getFiniteNumber(row.portfolioValuePln);
          const profitLossPln = getFiniteNumber(row.portfolioProfitLossPln);

          return [
            valuePln === null ? null : `wartość ${formatCurrency(valuePln, baseCurrency)}`,
            profitLossPln === null ? null : `wynik ${formatSignedCurrency(profitLossPln, baseCurrency)}`,
          ]
            .filter(Boolean)
            .join(" | ");
        },
      };
      const visibleBenchmarkModels = visibleBenchmarkDefinitions.reduce<
        Array<{
          color: string;
          currentPercent: number;
          currentPrice: number;
          dataKey: string;
          /** Inflation, the deposit and mixes are indices, not prices in a currency. */
          isIndex: boolean;
          label: string;
          marketCurrency: string;
          percentByDate: Map<string, number | null>;
          pointByDate: Map<string, PortfolioBenchmarkHistorySeries["points"][number]>;
        }>
      >((models, benchmark, index) => {
        const series = benchmarkSeriesById.get(benchmark.id);

        if (!series) {
          return models;
        }

        const visibleBenchmarkPoints = series.points.filter((point) =>
          visibleDateSet.has(point.date)
        );
        const baselinePercent = visibleBenchmarkPoints.find(
          (point) => getFiniteNumber(point.returnPercent) !== null
        )?.returnPercent ?? null;
        const percentByDate = new Map(
          visibleBenchmarkPoints.map(
            (point) =>
              [
                point.date,
                calculateRelativeReturnPercent(point.returnPercent, baselinePercent),
              ] as const
          )
        );
        const numericBenchmarkPoints = visibleBenchmarkPoints
          .map((point) => ({
            point,
            percent: percentByDate.get(point.date) ?? null,
          }))
          .filter((entry) => getFiniteNumber(entry.percent) !== null);
        const lastBenchmarkPoint = numericBenchmarkPoints.at(-1);

        if (!lastBenchmarkPoint) {
          return models;
        }

        models.push({
          color: SERIES_COLORS[(index + 1) % SERIES_COLORS.length] ?? SERIES_COLORS[1],
          currentPercent: lastBenchmarkPoint.percent!,
          currentPrice: lastBenchmarkPoint.point.price,
          dataKey: `benchmark${index}`,
          isIndex: isSyntheticBenchmark(benchmark),
          label: series.label,
          marketCurrency: benchmark.marketCurrency,
          percentByDate,
          pointByDate: new Map(series.points.map((point) => [point.date, point] as const)),
        });

        return models;
      }, []);
      const data = visibleDates
        .map((date) => {
          const portfolioPoint = portfolioPointByDate.get(date);
          const row: ChartRow = {
            date,
            portfolio: portfolioPercentByDate.get(date) ?? null,
            portfolioProfitLossPln: portfolioPoint?.profitLossPln ?? null,
            portfolioValuePln: portfolioPoint?.portfolioValuePln ?? null,
          };

          visibleBenchmarkModels.forEach((benchmarkModel) => {
            const point = benchmarkModel.pointByDate.get(date);

            row[benchmarkModel.dataKey] = benchmarkModel.percentByDate.get(date) ?? null;
            row[`${benchmarkModel.dataKey}Price`] = point?.price ?? null;
            row[`${benchmarkModel.dataKey}PricePln`] = point?.pricePln ?? null;
          });

          return row;
        })
        .filter(
          (row) =>
            getFiniteNumber(row.portfolio) !== null ||
            visibleBenchmarkModels.some(
              (benchmarkModel) => getFiniteNumber(row[benchmarkModel.dataKey]) !== null
            )
        );
      const benchmarkLines: ChartLineDefinition[] = visibleBenchmarkModels.map(
        (benchmarkModel) => ({
          dataKey: benchmarkModel.dataKey,
          label: benchmarkModel.label,
          color: benchmarkModel.color,
          strokeWidth: 2.3,
          valueFormatter: (value) => formatSignedPercent(value),
          detailFormatter: (row) => {
            const returnPercent = getFiniteNumber(row[benchmarkModel.dataKey]);
            const price = getFiniteNumber(row[`${benchmarkModel.dataKey}Price`]);
            const pricePln = getFiniteNumber(row[`${benchmarkModel.dataKey}PricePln`]);

            return [
              returnPercent === null ? null : `stopa ${formatSignedPercent(returnPercent)}`,
              price === null || benchmarkModel.isIndex ? null : `kurs ${formatNumber(price, 2)}`,
              pricePln === null || benchmarkModel.isIndex ? null : `kurs ${baseCurrency} ${formatCurrency(pricePln, baseCurrency)}`,
            ]
              .filter(Boolean)
              .join(" | ");
          },
        })
      );
      const missingBenchmarkCount =
        visibleBenchmarkDefinitions.length - visibleBenchmarkModels.length;

      if (visibleBenchmarkDefinitions.length === 0) {
        return {
          title: "Portfel vs benchmark",
          copy: "Dodane benchmarki są ukryte, a portfel zostaje widoczny jako zmiana procentowa.",
          data,
          lines: [portfolioLine],
          summaryLabel: "Portfel w zakresie",
          summaryValue: formatSignedPercent(portfolioPercent),
          deltaLabel: "Benchmarki",
          deltaValue: "ukryte",
          deltaTone: "tone-neutral",
          stats: [
            {
              label: "Zakres",
              value: effectiveRangePreset,
            },
            {
              label: "Dodane benchmarki",
              value: String(selectedBenchmarks.length),
            },
            {
              label: "Portfel",
              value: formatSignedPercent(portfolioPercent),
              tone: getToneClass(portfolioPercent),
            },
            {
              label: "Wynik łączny",
              value: formatSignedCurrency(combinedProfitLoss, baseCurrency),
              tone: getToneClass(combinedProfitLoss),
            },
          ],
          referenceValue: 0,
          yAxisTickFormatter: formatAxisPercent,
          emptyTitle: "Brakuje danych portfela",
          emptyCopy: "Ten tryb potrzebuje historii portfela do policzenia stopy zwrotu.",
        };
      }

      if (visibleBenchmarkModels.length === 0) {
        return {
          title: "Portfel vs benchmark",
          copy: "Portfel jest widoczny, ale wybrane benchmarki nie zwróciły używalnej historii kursu.",
          data,
          lines: [portfolioLine],
          summaryLabel: "Portfel w zakresie",
          summaryValue: formatSignedPercent(portfolioPercent),
          deltaLabel: "Widoczne benchmarki",
          deltaValue: "brak danych",
          deltaTone: "tone-neutral",
          stats: [
            {
              label: "Zakres",
              value: effectiveRangePreset,
            },
            {
              label: "Portfel",
              value: formatSignedPercent(portfolioPercent),
              tone: getToneClass(portfolioPercent),
            },
            {
              label: "Brak serii",
              value: String(missingBenchmarkCount),
            },
            {
              label: "Wynik łączny",
              value: formatSignedCurrency(combinedProfitLoss, baseCurrency),
              tone: getToneClass(combinedProfitLoss),
            },
          ],
          referenceValue: 0,
          yAxisTickFormatter: formatAxisPercent,
          emptyTitle: "Brakuje danych portfela",
          emptyCopy: "Ten tryb potrzebuje historii portfela do policzenia stopy zwrotu.",
        };
      }

      const comparisons = visibleBenchmarkModels.map((benchmarkModel) => ({
        label: benchmarkModel.label,
        outperformance: round(portfolioPercent - benchmarkModel.currentPercent, 2),
      }));
      const hasPositiveOutperformance = comparisons.some(
        (comparison) => comparison.outperformance >= 0
      );
      const focusComparison =
        comparisons.length === 1
          ? comparisons[0]!
          : hasPositiveOutperformance
            ? comparisons.reduce((bestComparison, comparison) =>
                comparison.outperformance > bestComparison.outperformance
                  ? comparison
                  : bestComparison
              )
            : comparisons.reduce((worstComparison, comparison) =>
                comparison.outperformance < worstComparison.outperformance
                  ? comparison
                  : worstComparison
              );
      const stats = [
        {
          label: "Zakres",
          value: effectiveRangePreset,
        },
        {
          label: "Portfel",
          value: formatSignedPercent(portfolioPercent),
          tone: getToneClass(portfolioPercent),
        },
        ...visibleBenchmarkModels.map((benchmarkModel) => ({
          label: benchmarkModel.label,
          value: benchmarkModel.isIndex
            ? formatSignedPercent(benchmarkModel.currentPercent)
            : `${formatNumber(benchmarkModel.currentPrice, 2)} ${benchmarkModel.marketCurrency} | ${formatSignedPercent(benchmarkModel.currentPercent)}`,
          tone: getToneClass(benchmarkModel.currentPercent),
        })),
        missingBenchmarkCount > 0
          ? {
              label: "Brak serii",
              value: String(missingBenchmarkCount),
            }
          : null,
        {
          label: "Wynik łączny",
          value: formatSignedCurrency(combinedProfitLoss, baseCurrency),
          tone: getToneClass(combinedProfitLoss),
        },
      ].filter((stat): stat is ChartStat => Boolean(stat));

      return {
        title: "Portfel vs benchmark",
        copy: "Portfel pokazuje zmianę wyniku netto względem kapitału końcowego, a benchmarki są rebazowane do pierwszego punktu wybranego zakresu.",
        data,
        lines: [portfolioLine, ...benchmarkLines],
        summaryLabel: "Stopa portfela",
        summaryValue: formatSignedPercent(portfolioPercent),
        deltaLabel:
          comparisons.length === 1
            ? `Przewaga vs ${focusComparison.label}`
            : focusComparison.outperformance >= 0
              ? `Największa przewaga vs ${focusComparison.label}`
              : `Największe opóźnienie vs ${focusComparison.label}`,
        deltaValue: formatSignedPercentagePoints(focusComparison.outperformance),
        deltaTone: getToneClass(focusComparison.outperformance),
        stats,
        referenceValue: 0,
        yAxisTickFormatter: formatAxisPercent,
        emptyTitle: "Brakuje serii benchmarków",
        emptyCopy:
          "Ten tryb potrzebuje historii kursu benchmarku do policzenia stopy zwrotu.",
      };
    }

    const firstPoint = visibleDailyChangePoints[0];
    const lastPoint = visibleDailyChangePoints.at(-1);

    if (!firstPoint || !lastPoint) {
      return {
        title: "Zmiana dzienna",
        copy: "Dzień do dnia, z szybkim odczytem rytmu portfela.",
        data: [],
        lines: [],
        summaryLabel: "Brak danych",
        summaryValue: formatCurrency(0, baseCurrency),
        deltaLabel: "Dzienna stopa",
        deltaValue: "0,00%",
        deltaTone: "tone-neutral",
        stats: [],
        referenceValue: 0,
        yAxisTickFormatter: (value) => formatCompactCurrency(value, baseCurrency),
        emptyTitle: "Brakuje danych do zmian dziennych",
        emptyCopy: "Zmiana dzienna pojawi się po zebraniu kolejnych punktów historii.",
      };
    }

    const bestDayPln = Math.max(
      ...visibleDailyChangePoints.map((point) => point.dailyChangePln)
    );
    const worstDayPln = Math.min(
      ...visibleDailyChangePoints.map((point) => point.dailyChangePln)
    );

    return {
      title: "Zmiana dzienna",
      copy: "Szybki widok sesja do sesji, dobry do oceny zmienności i tempa portfela.",
      data: visibleDailyChangePoints,
      lines: [
        {
          dataKey: "dailyChangePln",
          label: "Zmiana dzienna",
          color: SERIES_COLORS[2],
          strokeWidth: 2.6,
          valueFormatter: (value) => formatSignedCurrency(value, baseCurrency),
          detailFormatter: (row) =>
            typeof row.dailyChangePercent === "number"
              ? formatSignedPercent(Number(row.dailyChangePercent))
              : null,
        },
      ],
      summaryLabel: "Ostatnia zmiana",
      summaryValue: formatSignedCurrency(lastPoint.dailyChangePln, baseCurrency),
      deltaLabel: "Dzienna stopa",
      deltaValue: formatSignedPercent(lastPoint.dailyChangePercent),
      deltaTone: getToneClass(lastPoint.dailyChangePercent),
      stats: [
        {
          label: "Najlepszy dzień",
          value: formatSignedCurrency(bestDayPln, baseCurrency),
          tone: getToneClass(bestDayPln),
        },
        {
            label: "Najsłabszy dzień",
          value: formatSignedCurrency(worstDayPln, baseCurrency),
          tone: getToneClass(worstDayPln),
        },
        {
          label: "Zakres",
          value:
            firstPoint.date && lastPoint.date
              ? `${formatDate(firstPoint.date)} - ${formatDate(lastPoint.date)}`
              : "-",
        },
      ],
      referenceValue: 0,
      yAxisTickFormatter: (value) => formatCompactCurrency(value, baseCurrency),
      emptyTitle: "Brakuje danych do zmian dziennych",
      emptyCopy: "Zmiana dzienna pojawi się po zebraniu kolejnych punktów historii.",
    };
  }, [
    benchmarkSeriesById,
    baseCurrency,
    combinedProfitLoss,
    comparisonPoints,
    effectiveRangePreset,
    mode,
    selectedBenchmarks,
    visibleBenchmarkDefinitions,
    visibleDailyChangePoints,
    visibleDrawdownPoints,
    visiblePoints,
    visibleReturnPoints,
  ]);

  const chartViewportDataSignature = [
    mode,
    effectiveRangePreset,
    chartModel.data.length,
    chartModel.data[0]?.date ?? "",
    chartModel.data.at(-1)?.date ?? "",
  ].join("|");
  const manualViewport = manualViewportState.signature === chartViewportDataSignature
    ? manualViewportState.viewport
    : null;

  useLayoutEffect(() => {
    viewportSignatureRef.current = chartViewportDataSignature;
    cancelScheduledViewport();
    manualViewportRef.current = null;
    chartFrameRef.current
      ?.querySelector<HTMLElement>("[data-chart-crosshair]")
      ?.setAttribute("data-visible", "false");
    modalChartFrameRef.current
      ?.querySelector<HTMLElement>("[data-chart-crosshair]")
      ?.setAttribute("data-visible", "false");
  }, [cancelScheduledViewport, chartViewportDataSignature]);

  useLayoutEffect(() => {
    manualViewportRef.current = manualViewport;
  }, [manualViewport]);

  const baseChartViewport = useMemo(
    () => getChartRangeViewport(chartModel.data, effectiveRangePreset),
    [chartModel.data, effectiveRangePreset]
  );

  const effectiveChartViewport = useMemo(() => {
    const fullViewport = getFullChartViewport(chartModel.data.length);

    if (manualViewport === "full") {
      return fullViewport;
    }

    return manualViewport ?? baseChartViewport ?? fullViewport;
  }, [baseChartViewport, chartModel.data.length, manualViewport]);

  const renderedChartData = useMemo(() => {
    if (!effectiveChartViewport || chartModel.data.length === 0) {
      return chartModel.data;
    }

    const startIndex = Math.max(0, effectiveChartViewport.startIndex);
    const endIndex = Math.max(startIndex, effectiveChartViewport.endIndex);

    return chartModel.data.slice(startIndex, endIndex + 1);
  }, [chartModel.data, effectiveChartViewport]);

  const visiblePortfolioValuePoints = useMemo(() =>
    renderedChartData.flatMap((point) => {
      const portfolioValuePln = getFiniteNumber(point.portfolioValuePln);
      const netInvestedPln = getFiniteNumber(point.netInvestedPln);
      const profitLossPln = getFiniteNumber(point.profitLossPln);
      if (
        typeof point.date !== "string" ||
        portfolioValuePln === null ||
        netInvestedPln === null ||
        profitLossPln === null
      ) return [];

      return [{
        date: point.date,
        portfolioValuePln,
        netInvestedPln,
        profitLossPln,
      }];
    }),
    [renderedChartData]
  );

  const visibleChartSummary = useMemo(() => {
    if (mode !== "value") return chartModel;
    const rangeSummary = getPortfolioValueRangeSummary(visiblePortfolioValuePoints);
    if (!rangeSummary) return chartModel;

    return {
      ...chartModel,
      deltaValue: rangeSummary.valueChangePln === null
        ? "—"
        : formatSignedCurrency(rangeSummary.valueChangePln, baseCurrency),
      deltaTone: getToneClass(rangeSummary.valueChangePln ?? 0),
      stats: [
        {
          label: "Wynik w zakresie",
          value: rangeSummary.investmentResultPln === null
            ? "—"
            : formatSignedCurrency(rangeSummary.investmentResultPln, baseCurrency),
          tone: getToneClass(rangeSummary.investmentResultPln ?? 0),
        },
        {
          label: "Stopa kapitałowa w zakresie",
          value: rangeSummary.capitalReturnPercent === null
            ? "—"
            : formatSignedPercent(rangeSummary.capitalReturnPercent),
          tone: getToneClass(rangeSummary.capitalReturnPercent ?? 0),
        },
        {
          label: "Zmiana kapitału netto",
          value: rangeSummary.netInvestedChangePln === null
            ? "—"
            : formatSignedCurrency(rangeSummary.netInvestedChangePln, baseCurrency),
          tone: getToneClass(rangeSummary.netInvestedChangePln ?? 0),
        },
      ],
    } satisfies ChartModel;
  }, [baseCurrency, chartModel, mode, visiblePortfolioValuePoints]);
  const renderedChartYAxisDomain = useMemo(
    () => mode === "value"
      ? getPaddedChartNumberDomain(
          renderedChartData.flatMap((point) => [
            getFiniteNumber(point.portfolioValuePln),
            getFiniteNumber(point.netInvestedPln),
          ])
        )
      : chartModel.yAxisDomain,
    [chartModel.yAxisDomain, mode, renderedChartData]
  );

  // This panel is deliberately independent from the selected main-chart mode.
  // It shares the user's chosen time range, while its values are the existing
  // P/L deltas, so deposits and withdrawals cannot be painted as daily gain.
  const renderedDailyInvestmentResultPoints = useMemo(
    () => filterChartPointsByRange(
      excludeWeekendZeroPoints(
        dailyInvestmentResultPoints,
        (point) => Math.abs(point.investmentResult) < 0.005,
      ),
      effectiveRangePreset,
    ),
    [dailyInvestmentResultPoints, effectiveRangePreset]
  );
  const hasDailyInvestmentResultData = renderedDailyInvestmentResultPoints.length > 0;
  const dailyInvestmentResultDomain = useMemo(
    () =>
      getPaddedChartNumberDomain(
        renderedDailyInvestmentResultPoints.map((point) => point.investmentResult)
      ),
    [renderedDailyInvestmentResultPoints]
  );
  const dailyInvestmentResultLine = useMemo<ChartLineDefinition>(
    () => ({
      dataKey: "investmentResult",
      label: "Wynik dzienny",
      color: SERIES_COLORS[0],
      valueFormatter: (value) => formatSignedCurrency(value, baseCurrency),
    }),
    [baseCurrency]
  );

  const chartLineKeySignature = chartModel.lines.map((line) => line.dataKey).join("|");
  const chartLineKeys = useMemo(
    () => new Set(chartLineKeySignature ? chartLineKeySignature.split("|") : []),
    [chartLineKeySignature]
  );
  const hiddenSeriesKeys = hiddenSeriesState.signature === chartLineKeySignature
    ? hiddenSeriesState.keys
    : hiddenSeriesState.keys.filter((key) => chartLineKeys.has(key));
  const setHiddenSeriesKeys = (
    update: string[] | ((current: string[]) => string[])
  ) => {
    const current = hiddenSeriesState.signature === chartLineKeySignature
      ? hiddenSeriesState.keys
      : hiddenSeriesState.keys.filter((key) => chartLineKeys.has(key));
    const next = typeof update === "function" ? update(current) : update;
    setHiddenSeriesState({ signature: chartLineKeySignature, keys: next });
  };

  const hiddenSeriesKeySet = useMemo(
    () => new Set(hiddenSeriesKeys),
    [hiddenSeriesKeys]
  );
  const visibleChartLines = useMemo(
    () => chartModel.lines.filter((line) => !hiddenSeriesKeySet.has(line.dataKey)),
    [chartModel.lines, hiddenSeriesKeySet]
  );

  const handleToggleSeriesVisibility = (dataKey: string) => {
    setHiddenSeriesKeys((currentKeys) => {
      const isHidden = currentKeys.includes(dataKey);

      if (isHidden) {
        return currentKeys.filter((currentKey) => currentKey !== dataKey);
      }

      const visibleCount = chartModel.lines.filter(
        (line) => !currentKeys.includes(line.dataKey)
      ).length;

      if (visibleCount <= 1) {
        return currentKeys;
      }

      return [...currentKeys, dataKey];
    });
  };

  const handleResetViewport = () => setViewportImmediately(null);

  const getActiveChartSvg = () => {
    const activeFrame = isChartModalOpen ? modalChartFrameRef.current : chartFrameRef.current;

    return activeFrame?.querySelector("svg") ?? null;
  };

  const getSerializedChartSvg = () => {
    const svg = getActiveChartSvg();

    if (!svg) {
      return null;
    }

    const clone = svg.cloneNode(true) as SVGSVGElement;
    const bounds = svg.getBoundingClientRect();
    const width = Math.max(1, Math.ceil(bounds.width));
    const height = Math.max(1, Math.ceil(bounds.height));

    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(width));
    clone.setAttribute("height", String(height));

    return {
      height,
      source: `<?xml version="1.0" encoding="UTF-8"?>${new XMLSerializer().serializeToString(
        clone
      )}`,
      width,
    };
  };

  const handleExportSvg = () => {
    const svgExport = getSerializedChartSvg();

    if (!svgExport) {
      return;
    }

    downloadBlob(
      new Blob([svgExport.source], { type: "image/svg+xml;charset=utf-8" }),
      `${getChartExportBaseName(mode, effectiveRangePreset)}.svg`
    );
  };

  const handleExportPng = () => {
    const svgExport = getSerializedChartSvg();

    if (!svgExport) {
      return;
    }

    const svgUrl = URL.createObjectURL(
      new Blob([svgExport.source], { type: "image/svg+xml;charset=utf-8" })
    );
    const image = new Image();

    image.onload = () => {
      const scale = 2;
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");

      canvas.width = svgExport.width * scale;
      canvas.height = svgExport.height * scale;

      if (!context) {
        URL.revokeObjectURL(svgUrl);
        return;
      }

      context.scale(scale, scale);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, svgExport.width, svgExport.height);
      context.drawImage(image, 0, 0, svgExport.width, svgExport.height);
      URL.revokeObjectURL(svgUrl);

      canvas.toBlob((blob) => {
        if (blob) {
          downloadBlob(blob, `${getChartExportBaseName(mode, effectiveRangePreset)}.png`);
        }
      }, "image/png");
    };
    image.onerror = () => {
      URL.revokeObjectURL(svgUrl);
    };
    image.src = svgUrl;
  };

  const handleExportCsv = () => {
    const header = ["date", ...visibleChartLines.map((line) => line.label)];
    const rows = chartModel.data.map((row) =>
      [
        row.date,
        ...visibleChartLines.map((line) => {
          const value = row[line.dataKey];

          return typeof value === "number" ? value : null;
        }),
      ]
        .map(toCsvCell)
        .join(",")
    );

    downloadBlob(
      new Blob([`\uFEFF${[header.map(toCsvCell).join(","), ...rows].join("\n")}`], {
        type: "text/csv;charset=utf-8",
      }),
      `${getChartExportBaseName(mode, effectiveRangePreset)}.csv`
    );
  };

  if (
    !isHistoryPending &&
    !error &&
    assets.length === 0 &&
    sales.length === 0 &&
    realizedAdjustments.length === 0
  ) {
    return (
      <section className="panel chart-card chart-card-wide">
        <p className="eyebrow">Wykresy liniowe</p>
        <h2 className="section-title">Najpierw dodaj historię portfela</h2>
        <p className="section-copy">
          Tutaj pojawi się jeden nowoczesny wykres z wieloma trybami: wartość,
          zwrot, drawdown, benchmarki i zmiana dzienna.
        </p>
      </section>
    );
  }

  const hasRenderableData =
    !isHistoryPending && chartModel.data.length > 0 && visibleChartLines.length > 0;
  const hasSelectedChartData =
    !isHistoryPending && (mode === "daily-investment-result"
      ? hasDailyInvestmentResultData
      : hasRenderableData);
  const hasManualViewport = manualViewport !== null;

  const handleOpenChartModal = () => {
    if (!hasSelectedChartData) {
      return;
    }

    setIsRangePickerOpen(false);
    setIsChartModalOpen(true);

    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      void document.documentElement
        .requestFullscreen()
        .then(() => {
          nativeFullscreenActiveRef.current = true;
        })
        .catch(() => undefined);
    }
  };

  const handleSelectRange = (preset: RangePreset) => {
    setIsRangePickerOpen(false);

    if (preset === effectiveRangePreset) {
      handleResetViewport();
      return;
    }

    setViewportImmediately(null);
    setRangePreset(preset);
  };

  const handleChartZoom = (factor: number, anchorRatio = 0.5) => {
    const currentViewport = pendingViewportRef.current ?? manualViewportRef.current;
    const viewport =
      currentViewport === "full"
        ? getFullChartViewport(chartModel.data.length)
        : currentViewport ?? baseChartViewport;
    const nextViewport = zoomChartViewport({
      viewport,
      pointCount: chartModel.data.length,
      factor,
      anchorRatio,
    });

    scheduleViewportUpdate(nextViewport ?? "full");
  };

  const updateCrosshairPosition = (event: ReactPointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();

    scheduleCrosshairUpdate(event.currentTarget, {
      visible: true,
      x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
      y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)),
    });
  };

  const renderRangeSelector = (isFullscreen = false) => {
    if (availableRangePresets.length === 0) {
      return null;
    }

    return (
      <div
        className={
          isFullscreen
            ? "line-visual-range-picker is-fullscreen"
            : "line-visual-range-picker"
        }
      >
        <button
          type="button"
          className="ghost-button line-visual-range-trigger"
          aria-expanded={isRangePickerOpen}
          aria-haspopup="dialog"
          onClick={() => setIsRangePickerOpen((isOpen) => !isOpen)}
        >
          Zakres: <strong>{effectiveRangePreset}</strong>
          <span aria-hidden="true">⌄</span>
        </button>
        {isRangePickerOpen ? (
          <section
            className="line-visual-range-popover"
            role="dialog"
            aria-label="Wybierz zakres historii"
          >
            <div className="line-visual-range-popover-head">
              <div>
                <p className="table-title">Zakres wykresu</p>
                <p className="table-note">Dostępne na podstawie historii portfela.</p>
              </div>
              <button
                type="button"
                className="ghost-button line-visual-range-dismiss"
                aria-label="Zamknij wybór zakresu"
                onClick={() => setIsRangePickerOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="line-visual-range-option-grid">
              {availableRangePresets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={effectiveRangePreset === preset}
                  className={
                    effectiveRangePreset === preset
                      ? "line-visual-range-option is-active"
                      : "line-visual-range-option"
                  }
                  onClick={() => handleSelectRange(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
            {hasManualViewport ? (
              <p className="line-visual-range-reset-note">
                Ponowne wybranie aktywnego zakresu przywraca pełny widok.
              </p>
            ) : null}
          </section>
        ) : null}
      </div>
    );
  };

  const renderLegend = (isFullscreen = false) => (
    <div
      className={
        isFullscreen
          ? "line-visual-legend line-visual-legend-modal"
          : "line-visual-legend"
      }
    >
      {chartModel.lines.map((line) => {
        const isVisible = !hiddenSeriesKeySet.has(line.dataKey);

        return (
          <button
            key={line.dataKey}
            type="button"
            aria-pressed={isVisible}
            className={
              isVisible
                ? "line-visual-legend-item"
                : "line-visual-legend-item is-muted"
            }
            onClick={() => handleToggleSeriesVisibility(line.dataKey)}
            title={
              isVisible
                ? `Ukryj serie ${line.label}`
                : `Pokaż serie ${line.label}`
            }
          >
            <span
              className="line-visual-legend-dot"
              style={{ background: line.color }}
            />
            <span>{line.label}</span>
          </button>
        );
      })}
    </div>
  );

  const renderChartActions = (isFullscreen = false) => (
    <div className="line-visual-chart-actions" onClick={(event) => event.stopPropagation()}>
      <button
        type="button"
        className="ghost-button line-visual-zoom-button"
        disabled={!hasRenderableData}
        onClick={() => handleChartZoom(0.72)}
        aria-label="Przybliż wykres"
        title="Przybliż wykres"
      >
        +
      </button>
      <button
        type="button"
        className="ghost-button line-visual-zoom-button"
        disabled={!hasRenderableData}
        onClick={() => handleChartZoom(1.38)}
        aria-label="Oddal wykres"
        title="Oddal wykres"
      >
        −
      </button>
      {hasManualViewport ? (
        <button type="button" className="ghost-button" onClick={handleResetViewport}>
          Reset widoku
        </button>
      ) : null}
      <button
        type="button"
        className="ghost-button"
        disabled={!hasRenderableData}
        onClick={handleExportPng}
      >
        PNG
      </button>
      <button
        type="button"
        className="ghost-button"
        disabled={!hasRenderableData}
        onClick={handleExportSvg}
      >
        SVG
      </button>
      <button
        type="button"
        className="ghost-button"
        disabled={!hasRenderableData}
        onClick={handleExportCsv}
      >
        CSV
      </button>
      {isFullscreen ? (
        <button
          type="button"
          className="ghost-button line-visual-close-button"
          onClick={closeChartModal}
        >
          × Zamknij
        </button>
      ) : (
        <button
          type="button"
          className="ghost-button line-visual-expand-button"
          disabled={!hasRenderableData}
          onClick={handleOpenChartModal}
        >
          Powiększ
        </button>
      )}
    </div>
  );

  const renderDailyResultActions = (isFullscreen = false) => (
    <div className="line-visual-chart-actions" onClick={(event) => event.stopPropagation()}>
      {isFullscreen ? (
        <button
          type="button"
          className="ghost-button line-visual-close-button"
          onClick={closeChartModal}
        >
          × Zamknij
        </button>
      ) : (
        <button
          type="button"
          className="ghost-button line-visual-expand-button"
          disabled={!hasDailyInvestmentResultData}
          onClick={handleOpenChartModal}
        >
          Powiększ
        </button>
      )}
    </div>
  );

  const renderSummary = (isFullscreen = false) => (
    <div
      className={
        isFullscreen
          ? "line-visual-summary line-visual-summary-modal mt-4"
          : "line-visual-summary mt-6"
      }
    >
      <article className="line-visual-hero">
        <span className="line-visual-hero-label">{visibleChartSummary.summaryLabel}</span>
        <strong className="line-visual-hero-value">{visibleChartSummary.summaryValue}</strong>
        <span className={`line-visual-hero-delta ${visibleChartSummary.deltaTone}`}>
          {visibleChartSummary.deltaLabel}: {visibleChartSummary.deltaValue}
        </span>
      </article>

      {visibleChartSummary.stats.map((stat) => (
        <article key={stat.label} className="line-visual-stat-card">
          <span className="line-visual-stat-label">{stat.label}</span>
          <strong className={stat.tone ?? "tone-neutral"}>{stat.value}</strong>
        </article>
      ))}
    </div>
  );

  const renderChartFrame = (isFullscreen = false) => {
    const axisFontSize = isFullscreen ? 15 : 12;
    const axisWidth = isFullscreen ? 104 : 84;
    const chartMargin = isFullscreen
      ? { top: 28, right: 30, left: 14, bottom: 18 }
      : { top: 8, right: 8, left: 0, bottom: 0 };

    return (
      <div
        ref={isFullscreen ? modalChartFrameRef : chartFrameRef}
        className={
          isFullscreen
            ? "line-visual-chart-frame line-visual-modal-chart-frame mt-4"
            : "line-visual-chart-frame mt-4"
        }
        aria-label={`${chartModel.title}. Najedź na wykres, aby zobaczyć szczegóły.`}
        onPointerLeave={(event) => {
          scheduleCrosshairUpdate(event.currentTarget, { visible: false });
        }}
        onPointerMove={updateCrosshairPosition}
        onDoubleClick={handleOpenChartModal}
      >
        <ResponsiveContainer width="100%" height={isFullscreen ? "100%" : 420} initialDimension={{ width: 900, height: isFullscreen ? 600 : 420 }}>
          <ComposedChart data={renderedChartData} margin={chartMargin}>
            {visibleChartLines.some((line) => line.variant === "area") ? (
              <defs>
                {visibleChartLines
                  .filter((line) => line.variant === "area")
                  .map((line) => (
                    <linearGradient
                      key={`gradient-${line.dataKey}`}
                      id={`gradient-${isFullscreen ? "modal-" : ""}${line.dataKey}`}
                      x1="0"
                      x2="0"
                      y1="0"
                      y2="1"
                    >
                      <stop offset="0%" stopColor={line.color} stopOpacity={0.3} />
                      <stop offset="100%" stopColor={line.color} stopOpacity={0.02} />
                    </linearGradient>
                  ))}
              </defs>
            ) : null}

            <CartesianGrid
              stroke="rgba(20, 35, 48, 0.08)"
              strokeDasharray="3 10"
              vertical={false}
            />
            <XAxis
              axisLine={false}
              dataKey="date"
              minTickGap={isFullscreen ? 48 : 36}
              tick={{ fill: "#7b8895", fontSize: axisFontSize, fontWeight: 700 }}
              tickFormatter={(value) => formatShortDate(String(value))}
              tickLine={false}
            />
            <YAxis
              axisLine={false}
              domain={renderedChartYAxisDomain}
              orientation="right"
              tick={{ fill: "#7b8895", fontSize: axisFontSize, fontWeight: 700 }}
              tickFormatter={(value: number) => chartModel.yAxisTickFormatter(value)}
              tickLine={false}
              width={axisWidth}
            />
            <Tooltip
              allowEscapeViewBox={{ x: false, y: false }}
              content={(props) => (
                <ChartTooltip
                  {...props}
                  isFullscreen={isFullscreen}
                  lines={visibleChartLines}
                />
              )}
              cursor={{
                stroke: "rgba(20, 35, 48, 0.16)",
                strokeDasharray: "6 8",
                strokeWidth: isFullscreen ? 1.6 : 1.2,
              }}
              wrapperStyle={{
                outline: "none",
                pointerEvents: "none",
                zIndex: isFullscreen ? 1200 : 20,
              }}
            />

            {typeof chartModel.referenceValue === "number" ? (
              <ReferenceLine
                stroke="rgba(180, 35, 24, 0.24)"
                strokeDasharray="8 8"
                strokeWidth={1}
                y={chartModel.referenceValue}
              />
            ) : null}

            {visibleChartLines.map((line) =>
              line.variant === "area" ? (
                <Area
                  key={line.dataKey}
                  activeDot={{
                    r: isFullscreen ? 6 : 4.5,
                    fill: line.color,
                    stroke: "#ffffff",
                    strokeWidth: 3,
                  }}
                  animationDuration={isFullscreen ? 640 : 480}
                  animationEasing="ease-out"
                  isAnimationActive
                  connectNulls={line.connectNulls}
                  dataKey={line.dataKey}
                  fill={`url(#gradient-${isFullscreen ? "modal-" : ""}${line.dataKey})`}
                  fillOpacity={1}
                  stroke={line.color}
                  strokeWidth={isFullscreen ? (line.strokeWidth ?? 2.8) + 0.8 : line.strokeWidth ?? 2.8}
                  type="monotone"
                />
              ) : (
                <Line
                  key={line.dataKey}
                  activeDot={{
                    r: isFullscreen ? 6 : 4.5,
                    fill: line.color,
                    stroke: "#ffffff",
                    strokeWidth: 3,
                  }}
                  animationDuration={isFullscreen ? 640 : 480}
                  animationEasing="ease-out"
                  isAnimationActive
                  connectNulls={line.connectNulls}
                  dataKey={line.dataKey}
                  dot={false}
                  stroke={line.color}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={isFullscreen ? (line.strokeWidth ?? 2.4) + 0.8 : line.strokeWidth ?? 2.4}
                  type="monotone"
                />
              )
            )}
          </ComposedChart>
        </ResponsiveContainer>
        <div
          aria-hidden="true"
          className="line-visual-crosshair"
          data-chart-crosshair
          data-visible="false"
        />
      </div>
    );
  };

  const renderDailyInvestmentResultChart = (isFullscreen = false) =>
    hasDailyInvestmentResultData ? (
      <div
        className={
          isFullscreen
            ? "line-visual-chart-frame line-visual-modal-chart-frame line-visual-daily-result-chart mt-4"
            : "line-visual-chart-frame line-visual-daily-result-chart mt-4"
        }
        aria-label="Inwestycyjny wynik dzień po dniu. Dotknij lub najedź na słupek, aby zobaczyć szczegóły."
        onDoubleClick={() => {
          if (!isFullscreen) {
            handleOpenChartModal();
          }
        }}
      >
        <ResponsiveContainer width="100%" height={isFullscreen ? "100%" : 260} initialDimension={{ width: 900, height: isFullscreen ? 600 : 260 }}>
          <ComposedChart
            data={renderedDailyInvestmentResultPoints}
            margin={
              isFullscreen
                ? { top: 28, right: 30, left: 14, bottom: 18 }
                : { top: 12, right: 12, left: 0, bottom: 0 }
            }
          >
            <CartesianGrid
              stroke="rgba(20, 35, 48, 0.08)"
              strokeDasharray="3 10"
              vertical={false}
            />
            <XAxis
              axisLine={false}
              dataKey="date"
              minTickGap={isFullscreen ? 48 : 40}
              tick={{ fill: "#7b8895", fontSize: isFullscreen ? 15 : 11, fontWeight: 700 }}
              tickFormatter={(value) => formatShortDate(String(value))}
              tickLine={false}
            />
            <YAxis
              axisLine={false}
              domain={dailyInvestmentResultDomain}
              orientation="right"
              tick={{ fill: "#7b8895", fontSize: isFullscreen ? 15 : 11, fontWeight: 700 }}
              tickFormatter={(value: number) => formatCompactCurrency(value, baseCurrency)}
              tickLine={false}
              width={isFullscreen ? 104 : 84}
            />
            <Tooltip
              allowEscapeViewBox={{ x: false, y: false }}
              content={(props) => (
                <ChartTooltip
                  {...props}
                  isFullscreen={isFullscreen}
                  lines={[dailyInvestmentResultLine]}
                />
              )}
              cursor={{ fill: "rgba(15, 118, 110, 0.06)" }}
              wrapperStyle={{
                outline: "none",
                pointerEvents: "none",
                zIndex: isFullscreen ? 1200 : 20,
              }}
            />
            <ReferenceLine
              stroke="rgba(180, 35, 24, 0.36)"
              strokeDasharray="6 6"
              strokeWidth={1.1}
              y={0}
            />
            <Bar
              dataKey="investmentResult"
              isAnimationActive
              maxBarSize={isFullscreen ? 28 : 18}
              radius={isFullscreen ? [6, 6, 3, 3] : [4, 4, 2, 2]}
            >
              {renderedDailyInvestmentResultPoints.map((point) => (
                <Cell
                  key={point.date}
                  fill={point.investmentResult >= 0 ? "#087657" : "#b42318"}
                />
              ))}
            </Bar>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    ) : (
      <div className="line-chart-empty mt-4">
        <p className="table-title">Brakuje danych do wyniku dziennego</p>
        <p className="table-note mt-2">
          Wykres pojawi się po zebraniu co najmniej dwóch kolejnych obserwacji historii.
        </p>
      </div>
    );

  const renderDailyInvestmentResultChartFrame = () => (
    <div className="line-chart-shell line-visual-chart-shell line-visual-daily-result-frame mt-6">
      <div className="line-visual-chart-head">
        <div>
          <p className="table-title">Inwestycyjny wynik dzień po dniu</p>
          <p className="table-note">
            Zielony słupek oznacza zysk, czerwony stratę. Wpłaty i wypłaty nie są traktowane
            jako wynik inwestycyjny.
          </p>
        </div>
        <div className="line-visual-chart-side">
          {renderDailyResultActions()}
          <span className="line-visual-daily-result-range">Zakres: {effectiveRangePreset}</span>
        </div>
      </div>
      {!isChartModalOpen ? renderDailyInvestmentResultChart() : null}
    </div>
  );

  const renderHistorySkeleton = () => (
    <div className="line-chart-shell line-visual-chart-shell line-visual-history-skeleton mt-6" role="status" aria-label="Wczytywanie historii portfela">
      <span className="line-visual-history-skeleton-title" />
      <span className="line-visual-history-skeleton-chart" />
      <span className="line-visual-history-skeleton-note">Pobieram historię wybranego zakresu…</span>
    </div>
  );

  return (
    <>
      <section className="panel chart-card chart-card-wide line-visual-panel">
      <div className="line-visual-topbar">
        <div>
          <p className="eyebrow">Wykresy liniowe</p>
          <h2 className="section-title">Jeden wykres, sześć trybów analizy</h2>
          <p className="section-copy">
            Widok inspirowany TradingView i myfund: mniej szumu, szybszy odczyt,
            te same dane w różnych perspektywach.
          </p>
        </div>

        {renderRangeSelector()}
      </div>

      <div className="line-visual-mode-strip mt-6">
        {MODE_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={
              mode === option.value
                ? "line-visual-mode-tab is-active"
                : "line-visual-mode-tab"
            }
            onClick={() => setMode(option.value)}
          >
            <span className="line-visual-mode-name">{option.label}</span>
            <span className="line-visual-mode-copy">{option.copy}</span>
          </button>
        ))}
      </div>

      {mode === "portfolio-vs-benchmark" ? (
        <section className="line-visual-benchmark-panel mt-6">
          <div className="line-visual-benchmark-head">
            <div>
              <p className="table-title">Wyszukaj benchmark</p>
              <p className="table-note">
                Zacznij od podstawowego indeksu, a następnie — jeśli potrzebujesz —
                wybierz konkretny instrument referencyjny.
              </p>
              {isAggregateHistory ? (
                <p className="table-note">
                  W widoku „Wszystkie portfele” wybór benchmarków zapisuje się w tej przeglądarce.
                </p>
              ) : null}
            </div>
            {selectedBenchmarks.length > 0 ? (
              <span className="search-panel-count">{selectedBenchmarks.length}</span>
            ) : null}
          </div>

          <div className="line-chart-range-tabs line-visual-benchmark-search-modes mt-4">
            {VISIBLE_SEARCH_MODE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={
                  benchmarkSearchMode === option.value
                    ? "line-chart-range-tab is-active"
                    : "line-chart-range-tab"
                }
                onClick={() => setBenchmarkSearchMode(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>

          <label className="field line-visual-benchmark-field mt-4">
            <span>Indeks, symbol lub nazwa benchmarku</span>
            <input
              type="text"
              value={benchmarkQuery}
              onChange={(event) => {
                setBenchmarkAddError(null);
                setBenchmarkQuery(event.target.value);
              }}
              placeholder={getSearchPlaceholder(benchmarkSearchMode)}
            />
          </label>

          <div className="line-visual-benchmark-presets mt-4" aria-label="Gotowe punkty odniesienia">
            <p className="table-note">Gotowe punkty odniesienia:</p>
            {[INFLATION_BENCHMARK, DEPOSIT_BENCHMARK].map((preset) => {
              const isAdded = selectedBenchmarks.some((benchmark) => benchmark.id === preset.id);
              return (
                <button key={preset.id} type="button" className="ghost-button" disabled={isAdded} onClick={() => addBenchmarkDefinition(preset)}>
                  {isAdded ? `${preset.name} · dodano` : `+ ${preset.name}`}
                </button>
              );
            })}
            {mixCandidates.length >= 2 ? (
              <button type="button" className="ghost-button" aria-expanded={isMixBuilderOpen} onClick={() => { setIsMixBuilderOpen((open) => !open); setMixError(null); }}>
                {isMixBuilderOpen ? "Zamknij kreator" : "+ Benchmark złożony"}
              </button>
            ) : null}
          </div>

          {isMixBuilderOpen && mixCandidates.length >= 2 ? (
            <section className="line-visual-mix-builder mt-3" aria-label="Benchmark złożony">
              <p className="table-note">
                Podaj udział każdego składnika w procentach (razem 100%). Benchmark złożony jest codziennie przywracany do tych wag. Wybierz od 2 do {MAX_MIX_COMPONENTS} składników.
              </p>
              <div className="line-visual-mix-rows">
                {mixCandidates.map((benchmark) => (
                  <label key={benchmark.id} className="field">
                    <span>{benchmark.name}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="0"
                      value={mixWeights[benchmark.id] ?? ""}
                      onChange={(event) => { setMixError(null); setMixWeights((current) => ({ ...current, [benchmark.id]: event.target.value })); }}
                    />
                  </label>
                ))}
              </div>
              <p className={Math.abs(mixWeightTotal - 100) <= 0.01 ? "field-note" : "field-note field-note-error"}>Suma wag: {String(Math.round(mixWeightTotal * 100) / 100).replace(".", ",")}%</p>
              {mixError ? <p className="field-note field-note-error" role="alert">{mixError}</p> : null}
              <button type="button" className="primary-button" onClick={handleCreateMixBenchmark}>Dodaj benchmark złożony</button>
            </section>
          ) : null}

          {selectedBenchmarks.length > 0 ? (
            <div className="line-visual-benchmark-list mt-4">
              {selectedBenchmarks.map((benchmark) => {
                const isVisible = visibleBenchmarkIdSet.has(benchmark.id);

                return (
                  <article
                    key={benchmark.id}
                    className={
                      isVisible
                        ? "line-visual-benchmark-card is-active"
                        : "line-visual-benchmark-card"
                    }
                  >
                    <div className="line-visual-benchmark-card-main">
                      <span className="line-visual-benchmark-card-name">{benchmark.name}</span>
                      <span className="line-visual-benchmark-card-meta">
                        {benchmark.symbol}
                      </span>
                    </div>
                    <label className="line-visual-benchmark-toggle">
                      <input
                        type="checkbox"
                        checked={isVisible}
                        onChange={() => handleToggleBenchmarkVisibility(benchmark.id)}
                      />
                      <span>Pokaż</span>
                    </label>
                    <button
                      type="button"
                      className="ghost-button admin-danger-button line-visual-benchmark-remove"
                      onClick={() => handleRemoveBenchmark(benchmark.id)}
                    >
                      Usuń
                    </button>
                    {benchmarkIdsWithoutSeries.has(benchmark.id) ? (
                      <p
                        className="field-note field-note-error line-visual-benchmark-card-note"
                        role="status"
                      >
                        {isSyntheticBenchmark(benchmark)
                          ? "Nie udało się teraz pobrać danych dla tego punktu odniesienia (Eurostat, NBP albo notowania składnika). Spróbuj ponownie później."
                          : "Brak notowań dla tego benchmarku, więc nie ma go na wykresie. Usuń go i dodaj ponownie, wybierając giełdę z notowaniami."}
                      </p>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : null}

          {(hasActiveBenchmarkQuery || benchmarkResults.length > 0 || benchmarkSearchError) ? (
            <div className="search-stack-panel mt-4">
              <div className="search-panel-header">
                <p className="search-panel-title">Sugestie</p>
                {benchmarkResults.length > 0 ? (
                  <span className="search-panel-count">{benchmarkResults.length}</span>
                ) : null}
              </div>

              {hasActiveBenchmarkQuery && isSearchingBenchmarks ? (
                <p className="field-note">Szukam benchmarków...</p>
              ) : null}

              {hasActiveBenchmarkQuery && benchmarkSearchError ? (
                <p className="field-note field-note-error">{benchmarkSearchError}</p>
              ) : null}

              {!isSearchingBenchmarks && hasActiveBenchmarkQuery && !hasReachedBenchmarkMinimumLength ? (
                <p className="field-note">
                  Wpisz min. {benchmarkSearchMinimumLength} znaki, aby zobaczyć wyniki.
                </p>
              ) : null}

              {!isSearchingBenchmarks &&
              hasReachedBenchmarkMinimumLength &&
              benchmarkResults.length === 0 &&
              !benchmarkSearchError ? (
                <p className="field-note">Brak wyników</p>
              ) : null}

              {benchmarkAddError ? (
                <p className="field-note field-note-error" role="alert">{benchmarkAddError}</p>
              ) : null}

              {benchmarkResults.length > 0 ? (
                <div className="search-result-list">
                  {benchmarkResults.map((result) => {
                    const benchmark = createPortfolioBenchmarkDefinition(result, benchmarkSearchMode);
                    const resultKey = getBenchmarkResultKey(result);
                    const isSelected = selectedBenchmarks.some(
                      (selectedItem) => selectedItem.id === benchmark.id
                    );
                    const isResolving = pendingBenchmarkResultKey === resultKey;

                    return (
                      <button
                        key={`${benchmark.id}:${resultKey}`}
                        type="button"
                        className="search-result-card text-left"
                        disabled={Boolean(pendingBenchmarkResultKey)}
                        onClick={() => void handleAddBenchmark(result)}
                      >
                        <TruncatedText as="p" className="search-result-title" text={result.name} />
                        <p className="search-result-meta">
                          {result.subtitle ?? result.marketCurrency} · {result.symbol}
                          {isResolving ? " | sprawdzam notowania…" : ""}
                          {isSelected ? " | dodany" : ""}
                        </p>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {mode === "daily-investment-result" || isHistoryPending ? null : renderSummary()}

      {isHistoryPending || error || displayWarnings.length > 0 ? (
        <div className="line-visual-status mt-6">
          {isHistoryPending ? (
            <p className="field-note">Wczytuję historię wybranego zakresu…</p>
          ) : null}
          {error ? <p className="field-note field-note-error">{error}</p> : null}
          {displayWarnings.length > 0 ? (
            <div className="line-chart-warning-list">
              {displayWarnings.slice(0, 4).map((warning) => (
                <p key={warning} className="field-note">
                  {warning}
                </p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {isHistoryPending ? (
        renderHistorySkeleton()
      ) : mode === "daily-investment-result" ? (
        renderDailyInvestmentResultChartFrame()
      ) : (
        <div className="line-chart-shell line-visual-chart-shell mt-6">
          {hasRenderableData ? (
            <>
              <div className="line-visual-chart-head">
                <div>
                  <p className="table-title">{chartModel.title}</p>
                  <p className="table-note">{chartModel.copy}</p>
                </div>

                <div className="line-visual-chart-side">
                  {renderChartActions()}
                  {renderLegend()}
                </div>
              </div>

              {!isChartModalOpen ? renderChartFrame() : null}
            </>
          ) : (
            <div className="line-chart-empty">
              <p className="table-title">{chartModel.emptyTitle}</p>
              <p className="table-note mt-2">{chartModel.emptyCopy}</p>
            </div>
          )}
        </div>
      )}
      </section>

      {isHistoryPending && isMounted
        ? createPortal(
            <div className="portfolio-history-progress" role="status" aria-live="polite">
              <div className="portfolio-history-progress-heading">
                <span className="portfolio-history-progress-spinner" aria-hidden="true" />
                <div>
                  <strong>Ładowanie wykresu</strong>
                  <p>{historyProgress?.phase ?? "Przygotowuję pobieranie historii…"}</p>
                </div>
                <span className="portfolio-history-progress-percent">
                  {historyProgress?.percentage ?? 0}%
                </span>
              </div>
              <progress
                className="portfolio-history-progress-bar"
                max={100}
                value={historyProgress?.percentage ?? 0}
                aria-label="Postęp przygotowania historii wykresu"
              />
              <span className="portfolio-history-progress-detail">
                {historyProgress
                  ? `${historyProgress.completed} z ${historyProgress.total} etapów`
                  : "Pobieram dane rynkowe i kursy walut"}
              </span>
            </div>,
            document.body,
          )
        : null}

      {isChartModalOpen && hasSelectedChartData && typeof document !== "undefined"
        ? createPortal(
        <div
          className="line-visual-modal-backdrop"
          role="presentation"
          onClick={closeChartModal}
        >
          <section
            aria-label={
              mode === "daily-investment-result"
                ? "Powiększony inwestycyjny wynik dzień po dniu"
                : "Powiększony wykres liniowy"
            }
            className={
              mode === "daily-investment-result"
                ? "line-visual-modal-card is-daily-result"
                : "line-visual-modal-card"
            }
            role="dialog"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="line-visual-modal-head">
              <div>
                <p className="eyebrow">Wykres liniowy</p>
                <h2 className="section-title">
                  {mode === "daily-investment-result"
                    ? "Inwestycyjny wynik dzień po dniu"
                    : chartModel.title}
                </h2>
                <p className="section-copy">
                  {mode === "daily-investment-result"
                    ? "Zysk lub strata inwestycyjna bez wpłat i wypłat."
                    : chartModel.copy}
                </p>
              </div>
              <div className="line-visual-modal-head-actions">
                {renderRangeSelector(true)}
                {mode === "daily-investment-result"
                  ? renderDailyResultActions(true)
                  : renderChartActions(true)}
              </div>
            </div>

            {mode === "daily-investment-result" ? (
              renderDailyInvestmentResultChart(true)
            ) : (
              <>
                {renderSummary(true)}
                {renderLegend(true)}
                {renderChartFrame(true)}
              </>
            )}
          </section>
        </div>,
        document.body
      ) : null}
    </>
  );
}
