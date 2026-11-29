"use client";

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { buildDividendsByInstrument, OTHER_INSTRUMENTS_KEY } from "@/lib/dividends-by-instrument";
import { convertFromPln } from "@/lib/pricing";
import { createNumberFormat } from "@/lib/regional-format";
import { formatCurrency, getTodayDateInputValue } from "@/lib/utils";
import type { CurrencyCode, FxRates, PortfolioDividend } from "@/types/portfolio";

/** The colour classes are defined for both themes; the order never changes. */
const colorOf = (index: number, key: string) => (key === OTHER_INSTRUMENTS_KEY ? "var(--dbi-other)" : `var(--dbi-${index + 1})`);

function YearTooltip({ active, label, payload, currency }: { active?: boolean; label?: string | number; payload?: ReadonlyArray<{ dataKey?: unknown; name?: unknown; value?: unknown; color?: string }>; currency: string }) {
  if (!active || !payload?.length) return null;
  const items = payload.filter((item) => Number(item.value) > 0).sort((left, right) => Number(right.value) - Number(left.value));
  const total = items.reduce((sum, item) => sum + Number(item.value), 0);
  return (
    <div className="report-tooltip">
      <strong>{label} · {formatCurrency(total, currency)}</strong>
      {items.map((item) => (
        <span key={String(item.dataKey)}><i className="report-tooltip-swatch" style={{ background: item.color }} />{String(item.name)}: {formatCurrency(Number(item.value), currency)}</span>
      ))}
    </div>
  );
}

export default function DividendsByInstrumentPanel({ dividends, currency, fxRates }: { dividends: PortfolioDividend[]; currency: CurrencyCode; fxRates: FxRates }) {
  const [amountMode, setAmountMode] = useState<"net" | "gross">("net");
  const today = getTodayDateInputValue();
  const data = useMemo(
    () => buildDividendsByInstrument(dividends, {
      today,
      amount: (dividend) => convertFromPln(amountMode === "net" ? dividend.netAmountPln : dividend.grossAmountPln, currency, fxRates),
    }),
    [amountMode, currency, dividends, fxRates, today]
  );
  if (data.instruments.length === 0) return null;
  const axisFormatter = createNumberFormat({ maximumFractionDigits: 0 });
  const amountLabel = amountMode === "net" ? "netto" : "brutto";

  return (
    <section className="panel dividends-by-instrument" aria-labelledby="dividends-by-instrument-title">
      <div className="income-dashboard-heading income-dashboard-chart-heading">
        <div>
          <p className="eyebrow">Według waloru</p>
          <h3 id="dividends-by-instrument-title" className="section-title">Dywidendy wypłacone według waloru</h3>
        </div>
        <div className="income-chart-mode" role="group" aria-label="Wartość na wykresie według waloru">
          <button type="button" className={amountMode === "net" ? "is-active" : ""} aria-pressed={amountMode === "net"} onClick={() => setAmountMode("net")}>Netto</button>
          <button type="button" className={amountMode === "gross" ? "is-active" : ""} aria-pressed={amountMode === "gross"} onClick={() => setAmountMode("gross")}>Brutto</button>
        </div>
      </div>
      <div className="dividends-by-instrument-chart" role="img" aria-label={`Dywidendy ${amountLabel} według waloru w latach ${data.years[0]}–${data.years.at(-1)}, razem ${formatCurrency(data.total, currency)}. Kwoty są w tabeli niżej.`}>
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 480, height: 280 }}>
          <BarChart data={data.rows} margin={{ top: 12, right: 8, left: 0, bottom: 2 }}>
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" />
            <XAxis dataKey="year" axisLine={false} tickLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} />
            <YAxis axisLine={false} tickLine={false} width={56} tick={{ fill: "var(--muted)", fontSize: 11 }} tickFormatter={(value: number) => axisFormatter.format(value)} />
            <Tooltip content={<YearTooltip currency={currency} />} cursor={{ fill: "var(--line)", opacity: 0.35 }} wrapperStyle={{ outline: "none", zIndex: 20 }} />
            {data.series.map((series, index) => <Bar key={series.key} dataKey={series.key} name={series.label} stackId="dividends" fill={colorOf(index, series.key)} stroke="var(--surface-strong)" strokeWidth={1} maxBarSize={96} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <ul className="dividends-by-instrument-legend" aria-label="Walory na wykresie">
        {data.series.map((series, index) => <li key={series.key}><i style={{ background: colorOf(index, series.key) }} aria-hidden="true" />{series.label}</li>)}
      </ul>
      <details className="instrument-trades mt-3">
        <summary>Tabela: wszystkie walory ({data.instruments.length}), kwoty {amountLabel} w {currency}</summary>
        <div className="sprint-table-wrap mt-3">
          <table className="portfolio-table sprint-table report-table dividends-by-instrument-table">
            <thead><tr><th>Walor</th>{data.years.map((year) => <th key={year} className="num">{year}</th>)}<th className="num">Razem</th></tr></thead>
            <tbody>
              {data.instruments.map((instrument) => (
                <tr key={instrument.key}>
                  <td><strong>{instrument.name}</strong><small className="block">{instrument.symbol}</small></td>
                  {data.years.map((year) => <td key={year} className="num" data-label={year}>{instrument.byYear[year] ? formatCurrency(instrument.byYear[year]!, currency) : "—"}</td>)}
                  <td className="num" data-label="Razem"><strong>{formatCurrency(instrument.total, currency)}</strong></td>
                </tr>
              ))}
              <tr className="dividends-by-instrument-total">
                <td><strong>Razem</strong></td>
                {data.years.map((year) => <td key={year} className="num" data-label={year}><strong>{formatCurrency(data.yearTotals[year] ?? 0, currency)}</strong></td>)}
                <td className="num" data-label="Razem"><strong>{formatCurrency(data.total, currency)}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
