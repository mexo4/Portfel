"use client";

import { useEffect, useMemo, useState } from "react";
import TruncatedText from "@/components/TruncatedText";
import { useListingVenues } from "@/components/useListingVenues";
import { fetchBenchmarkComparisons } from "@/lib/api";
import { getAssetClassAllocation, getGeographicAllocation } from "@/lib/geographic-allocation";
import { buildPortfolioBenchmarkInvestments } from "@/lib/portfolio-state";
import { calculateCapitalReturnPercent } from "@/lib/portfolio-performance";
import { convertFromPln, getGroupedPortfolioAssets } from "@/lib/pricing";
import { formatCurrency, round } from "@/lib/utils";
import type {
  BenchmarkComparison,
  CurrencyCode,
  FxRates,
  PortfolioAsset,
  PortfolioRealizedAdjustment,
  PortfolioSale,
} from "@/types/portfolio";
import { formatFixed } from "@/lib/regional-format";

type PortfolioChartsProps = {
  assets: PortfolioAsset[];
  sales: PortfolioSale[];
  realizedAdjustments: PortfolioRealizedAdjustment[];
  fxRates: FxRates;
  baseCurrency: CurrencyCode;
  combinedProfitLoss: number;
  cashValue?: number;
  view?: "all" | "structure" | "benchmarks";
};

const CHART_COLORS = [
  "#0f766e",
  "#d38d38",
  "#13314a",
  "#2f6f8f",
  "#b45309",
  "#3c7a57",
];

const COMPARISON_COLORS: Record<string, string> = {
  portfolio: "#13314a",
  sp500: "#0f766e",
  nasdaq100: "#2f6f8f",
  wig20: "#d38d38",
  bitcoin: "#b45309",
};

const toPercent = (value: number, total: number) => {
  if (total <= 0) return 0;
  return (value / total) * 100;
};

const createDonutBackground = (
  items: Array<{
    color: string;
    share: number;
  }>
) => {
  if (items.length === 0) {
    return "conic-gradient(#e7e2da 0 100%)";
  }

  let current = 0;

  return `conic-gradient(${items
    .map((item) => {
      const start = current;
      const end = current + item.share;
      current = end;
      return `${item.color} ${start}% ${end}%`;
    })
    .join(", ")})`;
};

export default function PortfolioCharts({
  assets,
  sales,
  fxRates,
  baseCurrency,
  combinedProfitLoss,
  cashValue = 0,
  view = "all",
}: PortfolioChartsProps) {
  const [benchmarkState, setBenchmarkState] = useState<{
    signature: string;
    comparisons: BenchmarkComparison[];
    error: string | null;
  } | null>(null);

  const groupedAssets = useListingVenues(useMemo(
    () => getGroupedPortfolioAssets(assets, fxRates, baseCurrency),
    [assets, baseCurrency, fxRates]
  ));
  const marketValue = groupedAssets.reduce(
    (total, asset) => total + asset.totalValue,
    0
  );
  const totalValue = marketValue + cashValue;
  const benchmarkInvestments = useMemo(
    () => buildPortfolioBenchmarkInvestments(assets, sales, fxRates),
    [assets, sales, fxRates]
  );
  const benchmarkSignature = JSON.stringify(benchmarkInvestments);
  const benchmarkStateMatches = benchmarkState?.signature === benchmarkSignature;
  const benchmarkComparisons = benchmarkStateMatches ? benchmarkState.comparisons : [];
  const benchmarkError = benchmarkStateMatches ? benchmarkState.error : null;
  const isLoadingBenchmarks = benchmarkInvestments.length > 0 && !benchmarkStateMatches;
  const comparisonInvested = useMemo(
    () =>
      convertFromPln(
        benchmarkInvestments.reduce((total, investment) => total + investment.amountPln, 0),
        baseCurrency,
        fxRates
      ),
    [baseCurrency, benchmarkInvestments, fxRates]
  );
  useEffect(() => {
    if (benchmarkInvestments.length === 0) {
      return;
    }

    let isCancelled = false;

    void (async () => {
      try {
        const comparisons = await fetchBenchmarkComparisons(benchmarkInvestments);

        if (!isCancelled) {
          setBenchmarkState({ signature: benchmarkSignature, comparisons, error: null });
        }
      } catch (error) {
        if (!isCancelled) {
          setBenchmarkState({
            signature: benchmarkSignature,
            comparisons: [],
            error: error instanceof Error ? error.message : "Nie udało się pobrać benchmarków.",
          });
        }
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [benchmarkInvestments, benchmarkSignature]);

  if (groupedAssets.length === 0 && benchmarkInvestments.length === 0 && cashValue === 0) {
    return (
      <section className="panel chart-card">
        <p className="eyebrow">Wykresy</p>
        <h2 className="section-title">Najpierw dodaj aktywa</h2>
        <p className="section-copy">
          Gdy pojawią się pierwsze pozycje, tutaj od razu zobaczysz strukturę,
          porównanie z benchmarkami i ranking wyników.
        </p>
      </section>
    );
  }

  const topAssets = [...groupedAssets]
    .sort((left, right) => right.totalValue - left.totalValue)
    .slice(0, 6)
    .map((asset, index) => ({
      ...asset,
      share: toPercent(asset.totalValue, totalValue),
      color: CHART_COLORS[index % CHART_COLORS.length],
    }));

  const kindBreakdown = [
    ...getAssetClassAllocation(groupedAssets),
    ...(cashValue !== 0
      ? [{ id: "cash", label: "Gotówka", totalValue: cashValue }]
      : []),
  ]
    .sort(
      (left, right) =>
        right.totalValue - left.totalValue ||
        left.label.localeCompare(right.label, "pl")
    )
    .map((item, index) => ({
      ...item,
      share: toPercent(item.totalValue, totalValue),
      color: CHART_COLORS[index % CHART_COLORS.length],
    }));
  const geographicTotal = getGeographicAllocation(groupedAssets).reduce(
    (sum, item) => sum + item.totalValue,
    0
  );
  const geographicBreakdown = getGeographicAllocation(groupedAssets).map((item, index) => ({
    ...item,
    share: toPercent(item.totalValue, geographicTotal),
    color: CHART_COLORS[index % CHART_COLORS.length],
  }));

  const performanceRanking = [...groupedAssets].sort(
    (left, right) => right.totalProfitLoss - left.totalProfitLoss
  );
  const topWinners = performanceRanking
    .filter((asset) => asset.totalProfitLoss > 0)
    .slice(0, 3);
  const topLosers = [...performanceRanking]
    .reverse()
    .filter((asset) => asset.totalProfitLoss < 0)
    .slice(0, 3);

  const portfolioComparison: BenchmarkComparison = {
    id: "portfolio",
    label: "Twój portfel",
    investedPln: comparisonInvested,
    currentValuePln: round(totalValue),
    profitLossPln: combinedProfitLoss,
    returnPercent: calculateCapitalReturnPercent(combinedProfitLoss, comparisonInvested) ?? 0,
  };

  const comparisonItems = [
    portfolioComparison,
    ...benchmarkComparisons.map((item) => ({
      ...item,
      investedPln: convertFromPln(item.investedPln, baseCurrency, fxRates),
      currentValuePln: convertFromPln(item.currentValuePln, baseCurrency, fxRates),
      profitLossPln: convertFromPln(item.profitLossPln, baseCurrency, fxRates),
    })),
  ].map((item) => ({
    ...item,
    returnPercent: calculateCapitalReturnPercent(item.profitLossPln, item.investedPln) ?? 0,
  }));
  const maxAbsoluteReturn = Math.max(
    6,
    ...comparisonItems.map((item) => Math.abs(item.returnPercent))
  );

  return (
    <div className="charts-grid">
      {view !== "structure" ? <section className="panel chart-card chart-card-wide">
        <p className="eyebrow">Porównanie</p>
        <h2 className="section-title">Portfel vs benchmarki</h2>
        <p className="section-copy">
          Benchmarki liczymy na tych samych przepływach gotówki co portfel, a procent
          pokazuje wynik względem kapitału netto.
        </p>

        <div className="comparison-list mt-6">
          {comparisonItems.map((item) => {
            const width = (Math.abs(item.returnPercent) / maxAbsoluteReturn) * 50;
            const left = item.returnPercent >= 0 ? 50 : 50 - width;

            return (
              <article key={item.id} className="comparison-card">
                <div className="comparison-header">
                  <div>
                    <p className="table-title">{item.label}</p>
                    <p className="table-note">
                      inwestycja: {formatCurrency(item.investedPln, baseCurrency)} · dzisiaj:{" "}
                      {formatCurrency(item.currentValuePln, baseCurrency)}
                    </p>                    <p className="table-note">
                      zwrot: {item.returnPercent >= 0 ? "+" : ""}
                      {formatFixed(item.returnPercent, 2)}%
                    </p>                  </div>
                  <strong
                    className={
                      item.profitLossPln >= 0 ? "tone-positive" : "tone-negative"
                    }
                  >
                    {item.returnPercent >= 0 ? "+" : ""}
                    {formatFixed(item.returnPercent, 2)}%
                  </strong>
                </div>

                <div className="comparison-track">
                  <div className="comparison-zero" />
                  <div
                    className={
                      item.returnPercent >= 0
                        ? "comparison-fill is-positive"
                        : "comparison-fill is-negative"
                    }
                    style={{
                      left: `${left}%`,
                      width: `${Math.max(width, 1.6)}%`,
                      background:
                        COMPARISON_COLORS[item.id] ?? CHART_COLORS[0],
                    }}
                  />
                </div>

                <p className="table-note mt-3">
                  {item.profitLossPln >= 0 ? "zysk" : "strata"}:{" "}
                  {formatCurrency(item.profitLossPln, baseCurrency)}
                </p>
              </article>
            );
          })}
        </div>

        {isLoadingBenchmarks ? (
          <p className="field-note mt-4">Ładuję benchmarki do porównania...</p>
        ) : null}
        {benchmarkError ? (
          <p className="field-note field-note-error mt-4">{benchmarkError}</p>
        ) : null}
      </section> : null}

      {view !== "benchmarks" ? <section className="panel chart-card">
        <p className="eyebrow">Struktura</p>
        <h2 className="section-title">Największe pozycje portfela</h2>
        <p className="section-copy">
          Szybko widzisz, które aktywa dominują w wartości całego portfela.
        </p>

        <div className="chart-stack mt-6">
          {topAssets.map((asset) => (
            <article key={asset.key} className="chart-row">
              <div className="chart-row-copy">
                <div>
                  <TruncatedText
                    as="p"
                    className="table-title"
                    text={`${asset.name} (${asset.symbol})`}
                  >
                    {asset.name} <span className="table-note">({asset.symbol})</span>
                  </TruncatedText>
                  <p className="table-note">
                    {formatFixed(asset.share, 1)}% portfela · {formatCurrency(asset.totalValue, baseCurrency)}
                  </p>
                </div>
                <strong>{formatCurrency(asset.totalProfitLoss, baseCurrency)}</strong>
              </div>

              <div className="chart-bar-track">
                <div
                  className="chart-bar-fill"
                  style={{
                    width: `${Math.max(asset.share, 6)}%`,
                    background: asset.color,
                  }}
                />
              </div>
            </article>
          ))}
        </div>
      </section> : null}

      {view !== "benchmarks" ? <section className="panel chart-card">
        <p className="eyebrow">Dywersyfikacja</p>
        <h2 className="section-title">Udział klas aktywów</h2>
        <p className="section-copy">
          Podział portfela na aktywa inwestycyjne i gotówkę.
        </p>

        <div className="donut-layout mt-6">
          <div
            className="donut-chart"
            style={{ background: createDonutBackground(kindBreakdown) }}
          >
            <div className="donut-hole">
              <span className="table-note">Razem</span>
              <strong>{formatCurrency(totalValue, baseCurrency)}</strong>
            </div>
          </div>

          <div className="legend-list">
            {kindBreakdown.map((item) => (
              <div key={item.id} className="legend-item">
                <span
                  className="legend-swatch"
                  style={{ background: item.color }}
                />
                <div>
                  <p className="table-title">{item.label}</p>
                  <p className="table-note">
                    {formatFixed(item.share, 1)}% · {formatCurrency(item.totalValue, baseCurrency)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section> : null}

      {view !== "benchmarks" ? <section className="panel chart-card">
        <p className="eyebrow">Geografia</p>
        <h2 className="section-title">Ekspozycja krajowa</h2>
        <p className="section-copy">
          Tylko akcje z potwierdzonym krajem emitenta. ETF-y bez zweryfikowanego look-through nie są tu przypisywane.
        </p>
        {geographicBreakdown.length ? <div className="legend-list mt-6">
          {geographicBreakdown.map((item) => (
            <div key={item.country} className="legend-item">
              <span className="legend-swatch" style={{ background: item.color }} />
              <div>
                <p className="table-title">{item.country}</p>
                <p className="table-note">{formatFixed(item.share, 1)}% · {formatCurrency(item.totalValue, baseCurrency)}</p>
              </div>
            </div>
          ))}
        </div> : <p className="workspace-empty-state mt-6">Brak potwierdzonych metadanych kraju emitenta dla obecnych akcji.</p>}
      </section> : null}

      {view !== "benchmarks" ? <section className="panel chart-card chart-card-wide">
        <p className="eyebrow">Wynik</p>
        <h2 className="section-title">Najmocniejsze i najsłabsze pozycje</h2>
        <p className="section-copy">
          Taki widok szybko pokazuje, co aktualnie ciągnie portfel w górę, a co
          go obciąża.
        </p>

        <div className="chart-split mt-6">
          <div className="ranking-card">
            <p className="table-title">Największy zysk</p>
            <div className="ranking-list mt-4">
              {topWinners.length > 0 ? (
                topWinners.map((asset) => (
                  <div key={asset.key} className="ranking-row">
                    <div>
                      <TruncatedText
                        as="p"
                        className="table-title"
                        text={`${asset.name} (${asset.symbol})`}
                      >
                        {asset.name} <span className="table-note">({asset.symbol})</span>
                      </TruncatedText>
                      <p className="table-note">{formatCurrency(asset.totalValue, baseCurrency)}</p>
                    </div>
                    <strong className="tone-positive">
                      {formatCurrency(asset.totalProfitLoss, baseCurrency)}
                    </strong>
                  </div>
                ))
              ) : (
                <p className="table-note">
                  Na razie nie ma pozycji na plusie, więc ranking jest pusty.
                </p>
              )}
            </div>
          </div>

          <div className="ranking-card">
            <p className="table-title">Największa strata</p>
            <div className="ranking-list mt-4">
              {topLosers.length > 0 ? (
                topLosers.map((asset) => (
                  <div key={asset.key} className="ranking-row">
                    <div>
                      <TruncatedText
                        as="p"
                        className="table-title"
                        text={`${asset.name} (${asset.symbol})`}
                      >
                        {asset.name} <span className="table-note">({asset.symbol})</span>
                      </TruncatedText>
                      <p className="table-note">{formatCurrency(asset.totalValue, baseCurrency)}</p>
                    </div>
                    <strong className="tone-negative">
                      {formatCurrency(asset.totalProfitLoss, baseCurrency)}
                    </strong>
                  </div>
                ))
              ) : (
                <p className="table-note">
                  Na razie nie ma pozycji ze stratą, więc ranking jest pusty.
                </p>
              )}
            </div>
          </div>
        </div>
      </section> : null}
    </div>
  );
}
