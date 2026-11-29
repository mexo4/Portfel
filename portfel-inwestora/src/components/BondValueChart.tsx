"use client";

import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, ComposedChart, Line, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { monthTicks } from "@/components/InstrumentChartsWorkspace";
import { AXIS, BUY, PRICE, monthTick } from "@/components/instrument-chart-parts";
import { fetchTreasuryBondSeries } from "@/lib/api";
import { buildBondValueSeries, type BondValuePoint } from "@/lib/bond-value-series";
import { niceTicks } from "@/lib/chart-events";
import { shiftBondDateByDays } from "@/lib/treasury-bonds";
import { formatCurrency, formatDate, getTodayDateInputValue } from "@/lib/utils";
import type { PortfolioAsset, TreasuryBondSeries } from "@/types/portfolio";
import { createNumberFormat } from "@/lib/regional-format";

type Range = "6M" | "1Y" | "3Y" | "ALL";
const RANGES: Record<Range, { label: string; days: number | null }> = {
  "6M": { label: "6M", days: 183 }, "1Y": { label: "1R", days: 365 }, "3Y": { label: "3L", days: 1096 }, ALL: { label: "Od 1. zakupu", days: null },
};
const PAID_IN = "#8a94a0";
const toTime = (date: string) => Date.parse(`${date}T00:00:00.000Z`);
const percent = createNumberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = createNumberFormat({ maximumFractionDigits: 0 });

type Row = BondValuePoint & { t: number; total: number };

function BondTooltip({ active, payload, hasCoupons }: { active?: boolean; payload?: Array<{ payload?: Row }>; hasCoupons: boolean }) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="report-tooltip">
      <strong>{formatDate(row.date)}</strong>
      <span>Wartość: {formatCurrency(row.value, "PLN")}</span>
      <span>Wpłacone: {formatCurrency(row.paidIn, "PLN")}</span>
      {hasCoupons ? <span>Wypłacone odsetki (brutto): {formatCurrency(row.couponsPaid, "PLN")}</span> : null}
      <span className={row.total >= row.paidIn ? "tone-positive" : "tone-negative"}>Odsetki razem: {formatCurrency(row.total - row.paidIn, "PLN")}</span>
    </div>
  );
}

/** The rates of the periods known so far; the last one is the period running now. */
function RateList({ series }: { series: TreasuryBondSeries }) {
  const rates = series.rateSchedule ?? [];
  if (rates.length === 0) return null;
  return (
    <p className="field-note mt-2">
      Oprocentowanie z tabel odsetkowych: {rates.map((rate, index) => `${rate.yearIndex}. rok ${percent.format(rate.annualRate)}%${index === rates.length - 1 && rates.length < series.yearsToMaturity ? " (bieżący)" : ""}`).join(" · ")}
    </p>
  );
}

/** A holding of retail treasury bonds over time: what it is worth, what was paid in, and its purchases. */
export default function BondValueChart({ code, lots }: { code: string; lots: PortfolioAsset[] }) {
  const [range, setRange] = useState<Range>("ALL");
  const [state, setState] = useState<{ code: string; series: TreasuryBondSeries | null; error: boolean } | null>(null);
  const [today] = useState(() => getTodayDateInputValue());
  const firstPurchase = useMemo(() => lots.map((lot) => lot.purchaseDate).filter(Boolean).sort()[0] ?? today, [lots, today]);

  useEffect(() => {
    let cancelled = false;
    fetchTreasuryBondSeries({ code, purchaseDate: firstPurchase })
      .then((response) => { if (!cancelled) setState({ code, series: response.series, error: false }); })
      .catch(() => { if (!cancelled) setState({ code, series: null, error: true }); });
    return () => { cancelled = true; };
  }, [code, firstPurchase]);

  const current = state?.code === code ? state : null;
  const series = current?.series ?? null;
  const rows = useMemo<Row[]>(() => {
    if (!series) return [];
    const days = RANGES[range].days;
    const start = days === null ? "" : shiftBondDateByDays(today, -days);
    return buildBondValueSeries(lots, series, today)
      .filter((point) => point.date >= start)
      .map((point) => ({ ...point, t: toTime(point.date), total: point.value + point.couponsPaid }));
  }, [lots, range, series, today]);
  const hasCoupons = series?.couponMode === "paid-out";
  const purchases = useMemo(() => {
    const dates = new Set(lots.map((lot) => lot.purchaseDate));
    return rows.filter((row) => dates.has(row.date));
  }, [lots, rows]);

  const body = () => {
    if (!current) return <p className="empty-row mt-4">Wczytywanie oprocentowania…</p>;
    if (current.error || !series) return <p className="empty-row mt-4">Nie udało się pobrać danych serii {code}. Spróbuj ponownie później.</p>;
    if (rows.length === 0) return <p className="empty-row mt-4">Brak danych w wybranym zakresie.</p>;
    const values = rows.flatMap((row) => [row.value, row.paidIn, row.total]);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const pad = (high - low || high || 1) * 0.08;
    const description = `Wartość obligacji ${code} od ${formatDate(rows[0]!.date)} do ${formatDate(rows.at(-1)!.date)}: ${formatCurrency(rows.at(-1)!.value, "PLN")}, wpłacone ${formatCurrency(rows.at(-1)!.paidIn, "PLN")}.`;
    return (
      <>
        {series.ratesIncomplete ? <p className="field-note field-note-error mt-2">Nie udało się pobrać stóp ze wszystkich tabel odsetkowych, więc część okresów liczona jest po ostatniej znanej stopie. Wycena jest orientacyjna; Mexo spróbuje ponownie za kilka minut.</p> : null}
        <div className="instrument-chart mt-3" style={{ height: 300 }} role="img" aria-label={description}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} margin={{ top: 12, right: 8, bottom: 0, left: 4 }}>
              <CartesianGrid stroke="rgba(20, 35, 48, 0.08)" strokeDasharray="3 10" vertical={false} />
              <XAxis dataKey="t" type="number" scale="time" domain={[rows[0]!.t, rows.at(-1)!.t]} ticks={monthTicks(rows[0]!.t, rows.at(-1)!.t, 6)} axisLine={false} tickLine={false} tick={AXIS} tickFormatter={monthTick} />
              <YAxis type="number" domain={[low - pad, high + pad]} ticks={niceTicks(low - pad, high + pad)} allowDataOverflow axisLine={false} tickLine={false} tick={AXIS} orientation="right" width={64} tickFormatter={(value: number) => compact.format(value)} />
              <Tooltip content={<BondTooltip hasCoupons={hasCoupons} />} cursor={{ stroke: "rgba(20, 35, 48, 0.16)", strokeDasharray: "6 8" }} wrapperStyle={{ outline: "none", zIndex: 20 }} />
              <Line dataKey="paidIn" type="stepAfter" stroke={PAID_IN} strokeWidth={2} strokeDasharray="6 4" dot={false} isAnimationActive={false} name="Wpłacone" />
              {hasCoupons ? <Line dataKey="total" type="linear" stroke={BUY} strokeWidth={2} dot={false} isAnimationActive={false} name="Z wypłaconymi odsetkami" /> : null}
              <Line dataKey="value" type="linear" stroke={PRICE} strokeWidth={2} dot={false} isAnimationActive={false} name="Wartość" />
              {purchases.map((row) => <ReferenceDot key={row.date} x={row.t} y={row.value} r={6} fill={BUY} stroke="#ffffff" strokeWidth={2} />)}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <RateList series={series} />
      </>
    );
  };

  return (
    <section className="positions-card">
      <div className="positions-card-bar">
        <h3>Wartość obligacji w czasie</h3>
        <div className="risk-period-selector" role="group" aria-label="Zakres wykresu">
          {(Object.keys(RANGES) as Range[]).map((item) => <button key={item} type="button" className={range === item ? "is-active" : ""} aria-pressed={range === item} onClick={() => setRange(item)}>{RANGES[item].label}</button>)}
        </div>
      </div>
      <ul className="instrument-legend" aria-label="Legenda">
        <li><i className="is-line" style={{ background: PRICE }} />Wartość</li>
        <li><i className="is-dash" style={{ borderColor: PAID_IN }} />Wpłacone</li>
        {hasCoupons ? <li><i className="is-line" style={{ background: BUY }} />Z wypłaconymi odsetkami</li> : null}
        <li><i className="is-dot" style={{ background: BUY }}>+</i>Zakup</li>
      </ul>
      {body()}
      <p className="field-note">Kwoty w PLN, przed podatkiem. Obligacje skarbowe nie mają notowań: wartość to nominał powiększony o narosłe odsetki.</p>
    </section>
  );
}
