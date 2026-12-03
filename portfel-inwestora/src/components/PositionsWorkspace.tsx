"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { CfdSourceNote, ChartEventNotes, ChartReportList, ChartStyleSwitch, InstrumentChartLegend, InstrumentPriceChartBody, RangePicker, useInstrumentChartData, type RangeKey } from "@/components/InstrumentChartsWorkspace";
import { usePortfolioWorkspace } from "@/components/PortfolioWorkspaceContext";
import { getAssetEntryHref, getDividendEntryHref, getEntryVariant, getLatestLot, type AssetEntrySide } from "@/lib/asset-entry-prefill";
import { formatUnitPrice, getCfdFigures, getCfdQuoteSource, getQuantityUnit, isUncheckedCfdSource } from "@/lib/cfd";
import { getCfdDailyPercent, getCfdHeldValue } from "@/lib/cfd-holding";
import { describeFxPair } from "@/lib/fx-pair";
import { getAssetClassGroup } from "@/lib/geographic-allocation";
import { instrumentKeyOf, listChartInstruments } from "@/lib/instrument-chart";
import { getAssetInvestedPln, getAssetMarketValuePln, getAssetProfitLossPln, hasAssetBaseCurrencyValuation, type PortfolioAssetGroup } from "@/lib/portfolio-engine";
import { convertFromPln } from "@/lib/pricing";
import type { CurrencyCode, FxRates, PortfolioAsset } from "@/types/portfolio";
import { formatCurrency, formatDate, round } from "@/lib/utils";
import { createNumberFormat } from "@/lib/regional-format";

/**
 * Pozycje as a list with a preview: holdings grouped by asset class on the left, the selected
 * holding on the right (price chart with the user's trades, key numbers, purchases). On a narrow
 * screen the preview opens under the selected row.
 */

/** Loaded only when a bond is previewed. */
const BondValueChart = dynamic(() => import("@/components/BondValueChart"), { loading: () => <p className="field-note">Wczytywanie wykresu…</p> });

/** The newest company reports under the chart; the rest are on the instrument's own page. */
const PREVIEW_REPORTS = 4;

/** What one purchase is worth today and what it has earned, in the presentation currency. */
const getLotResult = (lot: PortfolioAsset, fxRates: FxRates, base: CurrencyCode) => {
  if (!hasAssetBaseCurrencyValuation(lot, fxRates)) return null;
  const invested = getAssetInvestedPln(lot, fxRates);
  const profit = getAssetProfitLossPln(lot, fxRates);
  return {
    value: convertFromPln(getAssetMarketValuePln(lot, fxRates), base, fxRates),
    profit: convertFromPln(profit, base, fxRates),
    percent: invested > 0 ? (profit / invested) * 100 : null,
  };
};

const pct = createNumberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = createNumberFormat({ maximumFractionDigits: 6 });
const formatPercent = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) ? `${value > 0 ? "+" : ""}${pct.format(value)}%` : "—");
const tone = (value: number | null | undefined) => (typeof value === "number" ? (value > 0.004 ? "tone-positive" : value < -0.004 ? "tone-negative" : undefined) : undefined);
const signed = (value: number, currency: string) => `${value > 0 ? "+" : ""}${formatCurrency(value, currency)}`;
const DAY_MS = 86_400_000;

/** A row's "Dziś": the price move, turned round for a short, which loses when the price rises. */
const getRowDailyPercent = (group: PortfolioAssetGroup) =>
  typeof group.dailyChangePercent === "number" && group.positionDirection === "SHORT" ? -group.dailyChangePercent : group.dailyChangePercent;

const rowId = (group: PortfolioAssetGroup) => `${group.portfolioId ?? "p"}|${group.key}`;
const isCfdGroup = (group: PortfolioAssetGroup) => group.instrumentType === "CFD";
/** A CFD's return is shown on its margin, as the broker does; without the leverage, as the price move. */
const rowReturnPercent = (group: PortfolioAssetGroup) =>
  isCfdGroup(group) ? group.marginReturnPercent ?? getCfdFigures(group.lots).returnOnMarginPercent ?? group.profitLossPercent : group.profitLossPercent;

type ActionKey = "buy" | "sell" | "dividend" | "history" | "analysis";

function Icon({ name }: { name: ActionKey }) {
  const paths = {
    buy: <><path d="M3 5h10v8H3z" /><path d="M8 7v4M6 9h4" /></>,
    sell: <><path d="M3 5h10v8H3z" /><path d="M6 9h4" /></>,
    dividend: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v6M6.5 6.5h2.2a1.2 1.2 0 0 1 0 2.4H7.3a1.2 1.2 0 0 0 0 2.4h2.2" /></>,
    history: <><path d="M3 8a5 5 0 1 0 1.5-3.5" /><path d="M3 3v2.5h2.5" /><path d="M8 5.5V8l1.8 1.2" /></>,
    analysis: <><path d="M2.5 12.5h11" /><path d="M3.5 10l3-3 2.5 2 4-4.5" /></>,
  };
  return <svg viewBox="0 0 16 16" aria-hidden="true" className="positions-icon">{paths[name]}</svg>;
}

type HoldingAction = { key: ActionKey; label: string; shortLabel: string; href: string; entrySide?: AssetEntrySide };

/**
 * The actions of one holding, shown as icons on its row and as buttons in its preview. In the
 * combined view each one carries the portfolio that holds the position.
 */
function useHoldingActions(group: PortfolioAssetGroup, showPortfolio: boolean, hasAnalysis: boolean) {
  const workspace = usePortfolioWorkspace();
  const searchParams = useSearchParams();
  const lot = getLatestLot(group.lots);
  const targetId = showPortfolio ? group.portfolioId : undefined;
  const paysDividends = (group.kind === "stock" || group.kind === "etf") && group.instrumentType !== "CFD" && group.positionDirection !== "SHORT";
  const operationsParams = new URLSearchParams({ walor: group.symbol });
  if (targetId) operationsParams.set("cel", targetId);
  const actions: HoldingAction[] = [];
  if (lot) {
    const variant = getEntryVariant(lot);
    const [buyLabel, sellLabel] = variant === "cfd" ? ["Dołóż do pozycji", "Zamknij pozycję"] : variant === "short" ? ["Sprzedaj więcej", "Odkup"] : ["Kup", "Sprzedaj"];
    actions.push(
      { key: "buy", label: buyLabel, shortLabel: variant === "cfd" ? "Dołóż" : variant === "short" ? "Sprzedaj" : "Kup", entrySide: "buy", href: workspace.getReadHref(getAssetEntryHref(lot.id, "buy", targetId, variant)) },
      { key: "sell", label: sellLabel, shortLabel: variant === "cfd" ? "Zamknij" : variant === "short" ? "Odkup" : "Sprzedaj", entrySide: "sell", href: workspace.getReadHref(getAssetEntryHref(lot.id, "sell", targetId, variant)) },
    );
    if (paysDividends) actions.push({ key: "dividend", label: "Dodaj dywidendę", shortLabel: "Dywidenda", href: workspace.getReadHref(getDividendEntryHref(lot.id, targetId)) });
  }
  actions.push({ key: "history", label: "Historia operacji", shortLabel: "Operacje", href: workspace.getReadHref(`/portfolio/operations?${operationsParams.toString()}`) });
  if (hasAnalysis) actions.push({ key: "analysis", label: "Wykres i analiza", shortLabel: "Analiza waloru", href: workspace.getReadHref(`/analytics/assets?instrument=${encodeURIComponent(instrumentKeyOf(group))}`) });
  // With the form already open it changes on the click itself. Waiting for the new address would
  // leave the previous instrument in the form for a moment, ready to be bought or sold.
  const applyToOpenForm = (action: HoldingAction, event: MouseEvent) => {
    // A CFD or a short opens its own page, so the form open here is not filled with it.
    if (!action.entrySide || !lot || getEntryVariant(lot) !== "asset" || searchParams.get("add") !== "asset") return;
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    workspace.prefillAssetEntry({ lotId: lot.id, targetPortfolioId: targetId ?? null, side: action.entrySide, again: true });
  };
  return { actions, applyToOpenForm };
}

function RowActions({ group, showPortfolio, hasAnalysis }: { group: PortfolioAssetGroup; showPortfolio: boolean; hasAnalysis: boolean }) {
  const { actions, applyToOpenForm } = useHoldingActions(group, showPortfolio, hasAnalysis);
  return (
    <span className="positions-row-icons" onClick={(event) => event.stopPropagation()}>
      {actions.map((action) => (
        <Link key={action.key} href={action.href} prefetch={false} className={`action-${action.key}`} title={action.label} aria-label={`${action.label}: ${group.name}`} onClick={(event: MouseEvent) => applyToOpenForm(action, event)}><Icon name={action.key} /></Link>
      ))}
    </span>
  );
}

function useNarrow(query = "(max-width: 1100px)") {
  const [isNarrow, setIsNarrow] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setIsNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return isNarrow;
}

/** Whether a listed holding is an ETF or an ETC; the search cannot tell them apart. */
function FundTypeChoice({ group }: { group: PortfolioAssetGroup }) {
  const workspace = usePortfolioWorkspace();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const portfolioId = group.portfolioId ?? workspace.activePortfolioId;
  const current = group.lots.some((lot) => lot.instrumentType === "ETC") ? "ETC" : "ETF";
  const change = async (next: "ETF" | "ETC") => {
    if (next === current) return;
    setPending(true);
    setError(null);
    try {
      await workspace.onSetFundType(portfolioId, group.lots.map((lot) => lot.id), next);
    } catch {
      setError("Nie udało się zapisać rodzaju. Spróbuj ponownie.");
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="positions-fund-type">
      <label>Rodzaj
        <select value={current} disabled={pending} onChange={(event) => { void change(event.target.value === "ETC" ? "ETC" : "ETF"); }}>
          <option value="ETF">ETF (fundusz)</option>
          <option value="ETC">ETC (surowce, np. złoto)</option>
        </select>
      </label>
      {error ? <span className="field-note field-note-error" role="alert">{error}</span> : <span className="field-note">Od rodzaju zależy podział w Strukturze i Raportach.</span>}
    </div>
  );
}

function Preview({ group, showPortfolio }: { group: PortfolioAssetGroup; showPortfolio: boolean }) {
  const workspace = usePortfolioWorkspace();
  const [range, setRange] = useState<RangeKey>("ALL");
  const [now] = useState(() => Date.now());
  const instruments = useMemo(() => listChartInstruments(workspace.selectedPortfolios), [workspace.selectedPortfolios]);
  const instrumentKey = instrumentKeyOf(group);
  const instrument = instruments.find((item) => item.key === instrumentKey);
  const data = useInstrumentChartData(instrument, workspace.selectedPortfolios, range);
  const base = group.baseCurrency;
  const total = workspace.summaryTotalValue;
  const share = total > 0 ? (group.marketValueBase / total) * 100 : null;
  const firstPurchase = group.lots.map((lot) => lot.purchaseDate).filter(Boolean).sort()[0];
  const days = firstPurchase ? Math.max(0, Math.round((now - Date.parse(`${firstPurchase}T00:00:00Z`)) / DAY_MS)) : null;
  const { actions, applyToOpenForm } = useHoldingActions(group, showPortfolio, Boolean(instrument));
  const router = useRouter();
  const cfd = isCfdGroup(group) ? getCfdFigures(group.lots) : null;
  const quoteSource = getCfdQuoteSource(group);
  // A source that must fit the broker's prices has priced the position only once a quote came in.
  const isQuotedBySource = quoteSource !== null && (isUncheckedCfdSource(quoteSource) || data.current?.result?.cfdStatus === "ok" || group.lots.some((lot) => lot.priceSource === "AUTOMATIC"));
  const analysisHref = actions.find((action) => action.key === "analysis")?.href;
  const fxPair = describeFxPair(group.marketCurrency, base, group.conversionRate, group.fxChangePercent);
  // The price's own move and the currency's, when the day's change in the portfolio currency holds both.
  const showsSplit = !cfd && group.positionDirection !== "SHORT" && fxPair !== null && typeof group.priceChangePercent === "number";

  return (
    <div className="positions-preview">
      <div className="positions-preview-head">
        <div>
          <h2>{group.name} <span>{group.symbol}</span></h2>
          <p>
            {typeof group.currentUnitPrice === "number" ? <strong className="positions-price">{formatUnitPrice(group.currentUnitPrice, group.marketCurrency, group)}</strong> : "brak kursu"}
            {group.hasDailyChange ? <> <span className={tone(group.dailyChangePercent)}>{formatPercent(group.dailyChangePercent)}</span> dziś{fxPair ? ` w ${base}` : ""}</> : null}
            {group.latestPriceDate ? <> · kurs z {formatDate(group.latestPriceDate)}{cfd ? (isQuotedBySource && quoteSource ? ` (z ${quoteSource.label})` : " (z pliku brokera lub ręczny)") : ""}</> : null}
          </p>
          {fxPair ? (
            <p className="positions-fx">
              {fxPair.label} {fxPair.text}
              {typeof fxPair.change === "number" && Math.abs(fxPair.change) >= 0.005 ? <> (<span className={tone(fxPair.change)}>{formatPercent(fxPair.change)}</span> dziś)</> : null}
              {showsSplit ? <> · cena <span className={tone(group.priceChangePercent)}>{formatPercent(group.priceChangePercent)}</span> w {group.marketCurrency}</> : null}
            </p>
          ) : null}
        </div>
        <div className="positions-actions">
          {actions.map((action) => (
            <Link key={action.key} href={action.href} prefetch={false} className={`ghost-button action-${action.key}`} onClick={(event: MouseEvent) => applyToOpenForm(action, event)}><Icon name={action.key} />{action.shortLabel}</Link>
          ))}
        </div>
      </div>

      {cfd ? (
        <>
          {/* A CFD is not owned: it has a result, a margin deposit and a contract size, not a value. */}
          <dl className="positions-facts">
            <div><dt>Wynik</dt><dd className={tone(group.profitLossBase)}>{signed(group.profitLossBase, base)}</dd></div>
            <div><dt>Zwrot od depozytu</dt><dd className={tone(group.marginReturnPercent ?? cfd.returnOnMarginPercent)}>{formatPercent(group.marginReturnPercent ?? cfd.returnOnMarginPercent)}</dd></div>
            <div><dt>Ruch ceny</dt><dd className={tone(cfd.priceMovePercent)}>{formatPercent(cfd.priceMovePercent)}</dd></div>
            <div><dt>Dźwignia</dt><dd>{cfd.leverage === null ? "—" : `1:${qty.format(cfd.leverage)}`}</dd></div>
            <div><dt>Depozyt</dt><dd>{cfd.margin === null ? "—" : formatCurrency(round(cfd.margin), group.marketCurrency)}</dd></div>
            <div><dt>Wielkość pozycji</dt><dd>{cfd.exposure === null ? "—" : formatCurrency(cfd.exposure, group.marketCurrency)}</dd></div>
            <div><dt>Ilość</dt><dd>{qty.format(group.quantity)}</dd></div>
            <div><dt>Cena otwarcia</dt><dd>{formatUnitPrice(group.averagePurchasePrice, group.averagePurchasePriceCurrency, group)}</dd></div>
          </dl>
          {cfd.margin === null ? <p className="field-note">Dźwignia i depozyt pojawią się po imporcie eksportu XTB z tą otwartą pozycją.</p> : null}
        </>
      ) : (
        <dl className="positions-facts">
            <div><dt>Wartość</dt><dd>{formatCurrency(group.marketValueBase, base)}</dd></div>
            <div><dt>Zysk</dt><dd className={tone(group.profitLossBase)}>{signed(group.profitLossBase, base)}</dd></div>
            <div><dt>Zwrot</dt><dd className={tone(group.profitLossPercent)}>{formatPercent(group.profitLossPercent)}</dd></div>
            <div><dt>Udział</dt><dd>{share === null ? "—" : `${pct.format(share)}%`}</dd></div>
            <div><dt>Ilość</dt><dd>{qty.format(group.quantity)}</dd></div>
            <div><dt>Śr. cena kupna</dt><dd>{formatCurrency(group.averagePurchasePrice, group.averagePurchasePriceCurrency)}</dd></div>
            <div><dt>Dni w portfelu</dt><dd>{days ?? "—"}</dd></div>
            <div><dt>{showPortfolio ? "Portfel" : "Zakupy"}</dt><dd>{showPortfolio ? group.portfolioName ?? "—" : group.lotsCount}</dd></div>
        </dl>
      )}
      {/* Where the result in the portfolio currency comes from, when the holding is priced in another one. */}
      {!cfd && group.resultSplit && group.marketCurrency !== base ? (
        <p className="positions-result-split">
          Zysk od zakupu: z ceny <span className={tone(group.resultSplit.price)}>{signed(group.resultSplit.price, base)}</span>
          {" · "}z kursu {fxPair?.label ?? `${group.marketCurrency}/${base}`} <span className={tone(group.resultSplit.currency)}>{signed(group.resultSplit.currency, base)}</span>
          {group.resultSplit.fees !== 0 ? <>{" · "}prowizje <span className={tone(group.resultSplit.fees)}>{signed(group.resultSplit.fees, base)}</span></> : null}
        </p>
      ) : null}

      {group.kind === "etf" && !cfd ? <FundTypeChoice group={group} /> : null}

      {instrument ? (
        <section className="positions-card">
          <div className="positions-card-bar">
            <h3>Kurs i Twoje transakcje</h3>
            <div className="positions-chart-switches">
              <ChartStyleSwitch />
              <RangePicker value={range} onChange={setRange} label="Zakres wykresu" />
            </div>
          </div>
          <InstrumentChartLegend data={data} />
          {/* The same place as „Analiza waloru”, which stays the way in from the keyboard. */}
          <div className="positions-chart-open" title="Kliknij dwukrotnie, aby otworzyć wykres i analizę waloru" onDoubleClick={() => { if (analysisHref) router.push(analysisHref); }}>
            <InstrumentPriceChartBody instrument={instrument} data={data} height={300} />
          </div>
          <CfdSourceNote symbol={group.symbol} isCfd={Boolean(cfd)} marketCurrency={group.marketCurrency} data={data} />
          <ChartEventNotes data={data} />
        </section>
      ) : group.kind === "bond" ? (
        <BondValueChart code={group.symbol} lots={group.lots} />
      ) : null}

      {instrument && data.announcements.length > 0 ? (
        <section className="positions-card">
          <div className="positions-card-bar">
            <h3>Komunikaty spółki (ESPI)</h3>
            {data.announcements.length > PREVIEW_REPORTS ? <Link href={workspace.getReadHref(`/analytics/assets?instrument=${encodeURIComponent(instrumentKey)}`)} prefetch={false}>Wszystkie ({data.announcements.length}) →</Link> : null}
          </div>
          <ChartReportList data={data} limit={PREVIEW_REPORTS} />
        </section>
      ) : null}

      <section className="positions-card">
        <h3>{cfd ? "Otwarte pozycje i ich wynik" : "Zakupy w pozycji i ich zysk"}</h3>
        <div className="sprint-table-wrap positions-lots-wrap">
          <table className="portfolio-table positions-lots">
            <thead><tr><th>Data</th><th className="num">Ilość</th><th className="num">Cena</th>{cfd ? null : <><th className="num lot-fee">Prowizja</th><th className="num">Wartość dziś</th></>}<th className="num">Zysk</th></tr></thead>
            <tbody>
              {[...group.lots].sort((left, right) => right.purchaseDate.localeCompare(left.purchaseDate)).map((lot) => {
                const result = getLotResult(lot, workspace.fxRates, base);
                const percent = cfd ? getCfdFigures([lot]).returnOnMarginPercent ?? result?.percent ?? null : result?.percent ?? null;
                return (
                  <tr key={lot.id}>
                    <td>{formatDate(lot.purchaseDate)}</td>
                    <td className="num">{qty.format(lot.quantity)}</td>
                    <td className="num">{formatUnitPrice(lot.purchasePrice, lot.purchasePriceCurrency ?? lot.purchaseCurrency, lot)}</td>
                    {cfd ? null : <>
                      <td className="num lot-fee">{formatCurrency(lot.feePln ?? 0, "PLN")}</td>
                      <td className="num">{result ? formatCurrency(result.value, base) : "—"}</td>
                    </>}
                    <td className={`num ${result ? tone(result.profit) ?? "" : ""}`}>{result ? <>{signed(result.profit, base)}{percent === null ? null : <small>{formatPercent(percent)}</small>}</> : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function PositionsWorkspace({ toolbar }: { toolbar?: ReactNode }) {
  const workspace = usePortfolioWorkspace();
  const isNarrow = useNarrow();
  const showPortfolio = workspace.isAllPortfoliosSelected;
  const base = workspace.activeBaseCurrency;
  const filter = workspace.filter.trim().toLocaleLowerCase("pl-PL");

  const sections = useMemo(() => {
    const map = new Map<string, { id: string; label: string; rows: PortfolioAssetGroup[]; value: number; valueKnown: boolean; profit: number; daily: number }>();
    // A CFD is listed with its deposit and result; its market value alone is just the result.
    const listedValue = (group: PortfolioAssetGroup) => (isCfdGroup(group) ? getCfdHeldValue(group, workspace.fxRates) : group.marketValueBase);
    for (const group of workspace.groupedAssets) {
      if (filter && !`${group.name} ${group.symbol} ${group.portfolioName ?? ""}`.toLocaleLowerCase("pl-PL").includes(filter)) continue;
      const bucket = getAssetClassGroup(group);
      const section = map.get(bucket.id) ?? { id: bucket.id, label: bucket.label, rows: [], value: 0, valueKnown: true, profit: 0, daily: 0 };
      const value = listedValue(group);
      section.rows.push(group);
      section.value += value ?? 0;
      section.valueKnown &&= value !== null;
      section.profit += group.profitLossBase;
      section.daily += group.hasDailyChange ? group.dailyChangeBase ?? 0 : 0;
      map.set(bucket.id, section);
    }
    return [...map.values()]
      .map((section) => ({
        ...section,
        rows: [...section.rows].sort((left, right) => (listedValue(right) ?? 0) - (listedValue(left) ?? 0)),
        // A CFD section holds only deposits and results, so its day is the move of its prices.
        dailyPercent: section.id === "cfd"
          ? getCfdDailyPercent(section.rows, workspace.fxRates)
          : section.value - section.daily > 0 ? (section.daily / (section.value - section.daily)) * 100 : null,
      }))
      .sort((left, right) => right.value - left.value);
  }, [filter, workspace.fxRates, workspace.groupedAssets]);

  const allRows = useMemo(() => sections.flatMap((section) => section.rows), [sections]);
  const chartInstrumentKeys = useMemo(() => new Set(listChartInstruments(workspace.selectedPortfolios).map((item) => item.key)), [workspace.selectedPortfolios]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = allRows.find((group) => rowId(group) === selectedId) ?? (isNarrow ? undefined : allRows[0]);

  // The rates the holdings are converted at, one per currency, so they do not have to be looked for.
  const fxPairs = useMemo(() => {
    const pairs = new Map<string, NonNullable<ReturnType<typeof describeFxPair>>>();
    for (const group of workspace.groupedAssets) {
      const pair = describeFxPair(group.marketCurrency, base, group.conversionRate, group.fxChangePercent);
      if (pair && !pairs.has(pair.label)) pairs.set(pair.label, pair);
    }
    return [...pairs.values()].sort((left, right) => left.label.localeCompare(right.label)).slice(0, 4);
  }, [base, workspace.groupedAssets]);
  const daily = workspace.groupedAssets.reduce((sum, group) => sum + (group.hasDailyChange ? group.dailyChangeBase ?? 0 : 0), 0);
  const dailyBase = workspace.summaryTotalValue - daily;
  const invested = workspace.summaryTotalInvested;

  const select = (group: PortfolioAssetGroup) => {
    const id = rowId(group);
    setSelectedId((current) => (isNarrow && current === id ? null : id));
  };

  return (
    <div className="positions-workspace">
      <div className="positions-top">
      <dl className="summary-strip">
        <div><dt>Wartość</dt><dd>{formatCurrency(workspace.summaryTotalValue, base)}</dd></div>
        <div><dt>Dziś</dt><dd className={tone(daily)}>{signed(daily, base)}{dailyBase > 0 ? ` (${formatPercent((daily / dailyBase) * 100)})` : ""}</dd></div>
        <div title="Wynik otwartych pozycji i sprzedaży. Dywidendy, odsetki i opłaty z rachunku są w wyniku całego portfela (Wyniki, Wykresy)."><dt>Zysk bez dywidend</dt><dd className={tone(workspace.summaryCombinedProfitLoss)}>{signed(workspace.summaryCombinedProfitLoss, base)}</dd></div>
        <div><dt>Zwrot</dt><dd className={tone(workspace.summaryCombinedProfitLoss)}>{invested > 0 ? formatPercent((workspace.summaryCombinedProfitLoss / invested) * 100) : "—"}</dd></div>
        <div><dt>Gotówka</dt><dd>{formatCurrency(workspace.summaryCashValue, base)}</dd></div>
        {fxPairs.length > 0 ? (
          <div title="Kursy, po których walory w innych walutach są liczone w walucie portfela; w nawiasie zmiana dzisiaj.">
            <dt>Kursy walut</dt>
            <dd className="positions-fx-rates">{fxPairs.map((pair) => (
              <span key={pair.label}>{pair.label} {pair.text}{typeof pair.change === "number" && Math.abs(pair.change) >= 0.005 ? <small className={tone(pair.change)}> {formatPercent(pair.change)}</small> : null}</span>
            ))}</dd>
          </div>
        ) : null}
      </dl>
      {toolbar ? <div className="positions-top-actions">{toolbar}</div> : null}
      </div>

      <div className="positions-split">
        <section className="positions-list" aria-label="Lista pozycji">
          <div className="positions-list-bar">
            <input type="search" value={workspace.filter} onChange={(event) => workspace.onFilterChange(event.target.value)} placeholder="Filtruj walory" aria-label="Filtruj walory" />
            <span>{allRows.length} {allRows.length === 1 ? "pozycja" : "pozycji"}</span>
          </div>
          {allRows.length === 0 ? (
            <p className="empty-row">{workspace.groupedAssets.length === 0 ? "Nie masz jeszcze pozycji. Dodaj pierwszą transakcję albo zaimportuj historię od brokera." : "Żaden walor nie pasuje do filtra."}</p>
          ) : (
            <table className="positions-table">
              <thead><tr><th>Walor</th>{isNarrow ? null : <th aria-label="Akcje" />}<th className="num">Wartość</th><th className="num">Dziś</th><th className="num">Zysk</th></tr></thead>
              <tbody>
                {sections.map((section) => (
                  <Fragment key={section.id}>
                    <tr className="positions-group">
                      <th scope="rowgroup" colSpan={isNarrow ? 1 : 2}>{section.label} · {section.rows.length}</th>
                      <td className="num">{section.valueKnown ? formatCurrency(section.value, base) : "—"}</td>
                      <td className={`num ${tone(section.daily) ?? ""}`}>{formatPercent(section.dailyPercent)}</td>
                      <td className={`num ${tone(section.profit) ?? ""}`}>{signed(section.profit, base)}</td>
                    </tr>
                    {section.rows.map((group) => {
                      const id = rowId(group);
                      const isSelected = selected ? rowId(selected) === id : false;
                      const share = workspace.summaryTotalValue > 0 ? (group.marketValueBase / workspace.summaryTotalValue) * 100 : 0;
                      const cfdValue = isCfdGroup(group) ? getCfdHeldValue(group, workspace.fxRates) : null;
                      return (
                        <Fragment key={id}>
                          <tr className={isSelected ? "positions-row is-selected" : "positions-row"} onClick={() => select(group)}>
                            <td>
                              <button type="button" className="positions-name" aria-expanded={isNarrow ? isSelected : undefined} aria-pressed={isNarrow ? undefined : isSelected} onClick={(event) => { event.stopPropagation(); select(group); }}>
                                <strong>{group.name}</strong>
                                <small>{group.symbol} · {qty.format(group.quantity)} {getQuantityUnit(group.quantity, isCfdGroup(group))}{showPortfolio && group.portfolioName ? ` · ${group.portfolioName}` : ""}</small>
                              </button>
                            </td>
                            {isNarrow ? null : <td className="positions-actions-cell"><RowActions group={group} showPortfolio={showPortfolio} hasAnalysis={chartInstrumentKeys.has(instrumentKeyOf(group))} /></td>}
                            {/* No share for a CFD: its deposit is already counted in the cash. */}
                            <td className="num">{!isCfdGroup(group) ? <>{formatCurrency(group.marketValueBase, base)}<small>{pct.format(share)}%</small></> : cfdValue === null ? <>—<small>CFD</small></> : <>{formatCurrency(cfdValue, base)}<small>depozyt + wynik</small></>}</td>
                            <td className={`num ${tone(getRowDailyPercent(group)) ?? ""}`}>{group.hasDailyChange ? formatPercent(getRowDailyPercent(group)) : "—"}<small className="positions-row-price">{typeof group.currentUnitPrice === "number" ? formatUnitPrice(group.currentUnitPrice, group.marketCurrency, group) : "brak kursu"}</small></td>
                            <td className={`num ${tone(group.profitLossBase) ?? ""}`}>{signed(group.profitLossBase, base)}<small>{formatPercent(rowReturnPercent(group))}</small></td>
                          </tr>
                          {isNarrow && isSelected ? (
                            <tr className="positions-inline-preview"><td colSpan={isNarrow ? 4 : 5}><Preview key={id} group={group} showPortfolio={showPortfolio} /></td></tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {!isNarrow ? (
          <section className="positions-pane" aria-label="Podgląd waloru">
            {selected ? <Preview key={rowId(selected)} group={selected} showPortfolio={showPortfolio} /> : <p className="empty-row">Wybierz walor z listy.</p>}
          </section>
        ) : null}
      </div>
    </div>
  );
}
