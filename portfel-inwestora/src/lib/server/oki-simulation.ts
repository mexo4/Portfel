import { getCashMode } from "@/lib/cash-mode";
import { FALLBACK_FX_RATES } from "@/lib/constants";
import { getPortfolioDividends } from "@/lib/dividend-engine";
import { calculateOkiBelka, collectOkiBelkaRateNeeds } from "@/lib/oki-belka";
import {
  OKI_SIMULATION_FIRST_YEAR,
  calculateOkiYearTax,
  classifyOkiHolding,
  getOkiHoldingKey,
  getOkiSimulationRate,
  isOkiChosenGroup,
  type OkiAccountYear,
  type OkiHoldingGroup,
  type OkiSimulationHolding,
  type OkiSimulationResult,
  type OkiSimulationRow,
} from "@/lib/oki-simulation";
import { ensurePortfolioCoreModel, getPortfolioInstrumentId } from "@/lib/operation-engine";
import { buildAutomaticBondCouponAdjustments, getSortedPortfolioRealizedAdjustments, normalizePortfolioState } from "@/lib/portfolio-state";
import { findGpwCatalogEntry } from "@/lib/server/gpw-catalog";
import { buildPortfolioHistory, fetchHistoricalFxPoints } from "@/lib/server/portfolio-history";
import { createRateBefore } from "@/lib/tax-pit38";
import { isGpwSymbol } from "@/lib/ticker";
import { round } from "@/lib/utils";
import type {
  AssetKind,
  CurrencyCode,
  InstrumentType,
  InvestmentPortfolio,
  PortfolioHistoryResponse,
  PositionDirection,
} from "@/types/portfolio";

type HoldingRecord = {
  /** The segment the history values: an asset's id, or "sale:lot" of a sold lot. */
  segmentId: string;
  kind: AssetKind;
  symbol: string;
  name: string;
  instrumentType?: InstrumentType;
  positionDirection?: PositionDirection;
  marketCurrency?: CurrencyCode;
  isin?: string;
};

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

const getHoldingRecords = (portfolio: InvestmentPortfolio): HoldingRecord[] => {
  const instrumentIsin = (record: Pick<HoldingRecord, "kind" | "symbol" | "instrumentType" | "positionDirection">) => {
    const id = getPortfolioInstrumentId(portfolio.id, record);
    return portfolio.instruments?.find((instrument) => instrument.id === id)?.isin;
  };
  const open = portfolio.assets.map((asset) => ({
    segmentId: asset.id,
    kind: asset.kind,
    symbol: asset.symbol,
    name: asset.name,
    instrumentType: asset.instrumentType,
    positionDirection: asset.positionDirection,
    marketCurrency: asset.marketCurrency,
    isin: asset.isin ?? instrumentIsin(asset),
  }));
  const sold = portfolio.sales.flatMap((sale) =>
    sale.allocations.map((allocation) => {
      const record = {
        segmentId: `${sale.id}:${allocation.lotId}`,
        kind: allocation.kind ?? sale.kind,
        symbol: allocation.symbol ?? sale.symbol,
        name: allocation.name ?? sale.name,
        instrumentType: allocation.instrumentType ?? sale.instrumentType,
        positionDirection: allocation.positionDirection ?? sale.positionDirection,
        marketCurrency: allocation.marketCurrency ?? sale.marketCurrency,
      };
      return { ...record, isin: allocation.isin ?? sale.isin ?? instrumentIsin(record) };
    })
  );
  return [...open, ...sold];
};

const isWarsawRecord = (record: Pick<HoldingRecord, "symbol" | "marketCurrency">) =>
  isGpwSymbol(record.symbol) || record.marketCurrency === "PLN";

/** Warsaw shares saved without an ISIN get the one GPW's own quotation table lists. */
const resolveIsins = async (records: HoldingRecord[]) => {
  const lookups = new Map<string, Promise<string | undefined>>();
  return Promise.all(records.map(async (record) => {
    const own = record.isin?.trim().toUpperCase();
    if (own && ISIN.test(own)) return { ...record, isin: own };
    const isWarsawShare = record.kind === "stock" && isWarsawRecord(record);
    if (!isWarsawShare) return { ...record, isin: undefined };
    const lookup = lookups.get(record.symbol) ?? findGpwCatalogEntry(record.symbol).then((entry) => entry?.isin).catch(() => undefined);
    lookups.set(record.symbol, lookup);
    return { ...record, isin: await lookup };
  }));
};

type PortfolioYear = OkiAccountYear & { year: number; valuePln: number; notAllowedValuePln: number; endProfitPln: number };

/** The history's daily parts added up for each year. */
export const summarizeOkiHistoryYears = (history: Pick<PortfolioHistoryResponse, "points" | "dailyBuckets" | "externalCashFlows">, countsRedeposits: boolean): PortfolioYear[] => {
  const paidInAndOut = new Map<string, { in: number; out: number }>();
  for (const flow of history.externalCashFlows ?? []) {
    const day = paidInAndOut.get(flow.date) ?? { in: 0, out: 0 };
    if (flow.kind === "DEPOSIT") day.in += Math.max(0, flow.amountPln);
    if (flow.kind === "WITHDRAW") day.out += Math.abs(flow.amountPln);
    paidInAndOut.set(flow.date, day);
  }
  const bucketsByDate = new Map((history.dailyBuckets ?? []).map((entry) => [entry.date, entry.values]));
  const years = new Map<number, PortfolioYear>();
  for (const point of history.points) {
    const year = Number(point.date.slice(0, 4));
    const entry = years.get(year) ?? {
      year, daysHeld: 0, savingsSum: 0, investmentSum: 0, nonExemptSum: 0, redepositedPln: 0, valuePln: 0, notAllowedValuePln: 0, endProfitPln: 0,
    };
    const values = bucketsByDate.get(point.date) ?? {};
    const part = (...names: string[]) => names.reduce((total, name) => total + Math.max(0, values[name] ?? 0), 0);
    entry.daysHeld += 1;
    entry.savingsSum += part("SAVINGS");
    // Złoty on the account counts within the 100 000 limit (art. 26 ust. 1 pkt 2 lit. h); other money does not.
    entry.investmentSum += part("INVESTMENT", "cash:PLN");
    entry.nonExemptSum += part("NON_EXEMPT", "cash:foreign");
    const day = paidInAndOut.get(point.date);
    if (countsRedeposits && day) entry.redepositedPln += Math.min(day.in, day.out);
    // The points come in date order, so the last one of the year stays.
    entry.valuePln = point.portfolioValuePln;
    entry.notAllowedValuePln = values.NOT_ALLOWED ?? 0;
    entry.endProfitPln = point.profitLossPln;
    years.set(year, entry);
  }
  return [...years.values()].sort((left, right) => left.year - right.year);
};

const shiftDate = (date: string, days: number) => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

const MAX_WARNINGS = 8;

export const buildOkiSimulation = async ({
  portfolios,
  overrides = {},
  today = new Date().toISOString().slice(0, 10),
}: {
  portfolios: InvestmentPortfolio[];
  overrides?: Record<string, unknown>;
  today?: string;
}): Promise<OkiSimulationResult> => {
  const book = portfolios.map(ensurePortfolioCoreModel);
  // IKE and IKZE are already free of the capital gains tax, so there is nothing to compare.
  const excluded = book.filter((portfolio) => portfolio.accountType === "IKE" || portfolio.accountType === "IKZE");
  const included = book.filter((portfolio) => !excluded.includes(portfolio) &&
    (portfolio.assets.length || portfolio.sales.length || (portfolio.operations?.length ?? 0)));
  const warnings = new Set<string>();
  const holdings = new Map<string, OkiSimulationHolding>();
  const portfolioYears: PortfolioYear[] = [];

  for (const portfolio of included) {
    const records = await resolveIsins(getHoldingRecords(portfolio));
    const groupBySegment = new Map<string, OkiHoldingGroup>();
    for (const record of records) {
      const key = getOkiHoldingKey(record);
      const found = classifyOkiHolding({ ...record, isWarsawListing: isWarsawRecord(record) });
      const chosen = overrides[key];
      const group = found.adjustable && isOkiChosenGroup(chosen) ? chosen : found.group;
      groupBySegment.set(record.segmentId, group);
      const holding = holdings.get(key);
      if (!holding) {
        holdings.set(key, { ...found, group, defaultGroup: found.group, key, name: record.name, symbol: record.symbol, portfolioNames: [portfolio.name] });
      } else if (!holding.portfolioNames.includes(portfolio.name)) {
        holding.portfolioNames.push(portfolio.name);
      }
    }

    const state = normalizePortfolioState({ assets: portfolio.assets, sales: portfolio.sales, realizedAdjustments: portfolio.realizedAdjustments });
    const adjustments = new Map(
      [...state.realizedAdjustments, ...buildAutomaticBondCouponAdjustments(state.assets, state.sales, portfolio.accountType)]
        .map((adjustment) => [adjustment.id, adjustment] as const)
    );
    const cashMode = getCashMode(portfolio);
    const history = await buildPortfolioHistory({
      assets: state.assets,
      sales: state.sales,
      realizedAdjustments: getSortedPortfolioRealizedAdjustments([...adjustments.values()]),
      operations: portfolio.operations ?? [],
      cashMode,
      accounts: portfolio.accounts ?? [],
      includeAssetSeries: false,
      bucketOfSegment: (segmentId) => groupBySegment.get(segmentId) ?? "NON_EXEMPT",
    });
    for (const warning of history.warnings) warnings.add(included.length > 1 ? `${portfolio.name}: ${warning}` : warning);
    // Without cash every trade looks like money paid in and out, which an OKI account would not see.
    portfolioYears.push(...summarizeOkiHistoryYears(history, cashMode !== "off"));
  }

  const years = [...new Set(portfolioYears.map((entry) => entry.year))]
    .filter((year) => getOkiSimulationRate(year) !== null)
    .sort((left, right) => left - right);
  if (portfolioYears.some((entry) => entry.year < OKI_SIMULATION_FIRST_YEAR)) {
    warnings.add(`Lata przed ${OKI_SIMULATION_FIRST_YEAR} pomijamy: nie liczymy dla nich stawki.`);
  }

  const dividendsByPortfolio = new Map(included.map((portfolio) => [portfolio.id, getPortfolioDividends(portfolio, FALLBACK_FX_RATES)]));
  const needs = collectOkiBelkaRateNeeds(included, dividendsByPortfolio, today);
  const points = new Map<CurrencyCode, Array<{ date: string; rate: number }>>(
    await Promise.all([...needs.entries()].map(async ([currency, dates]) => {
      const sorted = [...dates].sort();
      const series = await fetchHistoricalFxPoints(currency, shiftDate(sorted[0], -14), sorted[sorted.length - 1]);
      return [currency, series.filter((point) => point.rate > 0)] as const;
    }))
  );
  const belka = calculateOkiBelka({ portfolios: included, dividendsByPortfolio, years, today, rateBefore: createRateBefore(points) });
  if (belka.missingRates.length > 0) {
    warnings.add(`Brakuje kursu NBP dla ${belka.missingRates.length === 1 ? "jednej daty" : `${belka.missingRates.length} dat`}, więc podatek Belki może być niepełny.`);
  }

  const currentYear = Number(today.slice(0, 4));
  let cumulativeBelkaPln = 0;
  let cumulativeOkiPln = 0;
  let previousProfitPln = 0;
  // Profit before the first simulated year belongs to that earlier time, not to the first row.
  const earlierYears = [...new Set(portfolioYears.map((entry) => entry.year))].filter((year) => years.length > 0 && year < years[0]).sort((left, right) => right - left);
  if (earlierYears.length > 0) {
    previousProfitPln = portfolioYears.filter((entry) => entry.year === earlierYears[0]).reduce((total, entry) => total + entry.endProfitPln, 0);
  }

  const rows: OkiSimulationRow[] = years.map((year) => {
    const entries = portfolioYears.filter((entry) => entry.year === year);
    const rate = getOkiSimulationRate(year)!;
    const oki = calculateOkiYearTax(entries, rate.rate);
    const parts = belka.byYear.get(year) ?? { securitiesPln: 0, lossDeductedPln: 0, dividendsPln: 0, interestPln: 0, bondsPln: 0 };
    const belkaPln = parts.securitiesPln + parts.dividendsPln + parts.interestPln + parts.bondsPln;
    cumulativeBelkaPln += belkaPln;
    cumulativeOkiPln += oki.taxPln;
    const endProfitPln = entries.reduce((total, entry) => total + entry.endProfitPln, 0);
    const profitPln = round(endProfitPln - previousProfitPln, 2);
    previousProfitPln = endProfitPln;
    return {
      year,
      isPartial: year === currentYear,
      isHypothetical: year < 2027,
      valuePln: round(entries.reduce((total, entry) => total + entry.valuePln, 0), 2),
      notAllowedValuePln: round(entries.reduce((total, entry) => total + entry.notAllowedValuePln, 0), 2),
      profitPln,
      belkaPln,
      belka: parts,
      okiPln: oki.taxPln,
      differencePln: belkaPln - oki.taxPln,
      cumulativeBelkaPln,
      cumulativeOkiPln,
      ratePercent: round(rate.rate * 100, 2),
      rateBasis: rate.basis,
      referenceRatePercent: rate.referenceRatePercent,
      oki,
    };
  });

  return {
    rows,
    totals: { belkaPln: cumulativeBelkaPln, okiPln: cumulativeOkiPln, differencePln: cumulativeBelkaPln - cumulativeOkiPln },
    holdings: [...holdings.values()].sort((left, right) => left.name.localeCompare(right.name, "pl")),
    unrealized: belka.unrealized,
    includedPortfolios: included.map((portfolio) => portfolio.name),
    excludedPortfolios: excluded.map((portfolio) => portfolio.name),
    warnings: [...warnings].slice(0, MAX_WARNINGS),
  };
};
