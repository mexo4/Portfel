import { round } from "@/lib/utils";
import type { PortfolioDividend } from "@/types/portfolio";

/**
 * Paid dividends by instrument and year: stacked columns and the full table under them. The same
 * instrument held in two portfolios is one. The eight largest of all time get colours of their own,
 * so a colour stays with its instrument; with more of them, the rest of the columns is one.
 */

export const MAX_COLOURED_INSTRUMENTS = 8;
export const OTHER_INSTRUMENTS_KEY = "__other";

export type DividendInstrumentTotal = {
  key: string;
  symbol: string;
  name: string;
  /** In the presentation currency, by year. */
  byYear: Record<string, number>;
  total: number;
};

export type DividendsByInstrument = {
  years: string[];
  /** Every instrument, the largest first: the table. */
  instruments: DividendInstrumentTotal[];
  /** The columns' series in their fixed order; the last may be the rest. */
  series: Array<{ key: string; label: string }>;
  rows: Array<Record<string, string | number>>;
  yearTotals: Record<string, number>;
  total: number;
};

const instrumentKey = (dividend: Pick<PortfolioDividend, "symbol" | "instrumentName">) =>
  (dividend.symbol || dividend.instrumentName).trim().toUpperCase().replace(/\.(PL|WA)$/, "");

export const buildDividendsByInstrument = (
  dividends: readonly PortfolioDividend[],
  { amount, today }: {
    /** The dividend's amount in the presentation currency. */
    amount: (dividend: PortfolioDividend) => number;
    today: string;
  }
): DividendsByInstrument => {
  const byKey = new Map<string, DividendInstrumentTotal>();
  for (const dividend of dividends) {
    if (dividend.paymentDate > today) continue;
    const value = amount(dividend);
    if (!Number.isFinite(value)) continue;
    const key = instrumentKey(dividend);
    const year = dividend.paymentDate.slice(0, 4);
    const row = byKey.get(key) ?? { key, symbol: dividend.symbol, name: dividend.instrumentName || dividend.symbol, byYear: {}, total: 0 };
    row.byYear[year] = (row.byYear[year] ?? 0) + value;
    row.total += value;
    byKey.set(key, row);
  }
  const instruments = Array.from(byKey.values())
    .map((row) => ({ ...row, total: round(row.total, 2), byYear: Object.fromEntries(Object.entries(row.byYear).map(([year, value]) => [year, round(value, 2)])) }))
    .sort((left, right) => right.total - left.total || left.key.localeCompare(right.key));
  if (instruments.length === 0) return { years: [], instruments, series: [], rows: [], yearTotals: {}, total: 0 };

  const paidYears = instruments.flatMap((row) => Object.keys(row.byYear)).map(Number);
  const years = Array.from({ length: Number(today.slice(0, 4)) - Math.min(...paidYears) + 1 }, (_, index) => String(Math.min(...paidYears) + index));

  const hasOther = instruments.length > MAX_COLOURED_INSTRUMENTS;
  const own = hasOther ? instruments.slice(0, MAX_COLOURED_INSTRUMENTS - 1) : instruments;
  const rest = instruments.slice(own.length);
  const series = [
    ...own.map((row) => ({ key: row.key, label: row.symbol && row.symbol !== row.name ? `${row.name} (${row.symbol})` : row.name })),
    ...(rest.length ? [{ key: OTHER_INSTRUMENTS_KEY, label: `Pozostałe walory (${rest.length})` }] : []),
  ];
  const rows = years.map((year) => {
    const row: Record<string, string | number> = { year };
    for (const instrument of own) row[instrument.key] = instrument.byYear[year] ?? 0;
    if (rest.length) row[OTHER_INSTRUMENTS_KEY] = round(rest.reduce((sum, instrument) => sum + (instrument.byYear[year] ?? 0), 0), 2);
    return row;
  });
  const yearTotals = Object.fromEntries(years.map((year) => [year, round(instruments.reduce((sum, row) => sum + (row.byYear[year] ?? 0), 0), 2)]));
  return { years, instruments, series, rows, yearTotals, total: round(instruments.reduce((sum, row) => sum + row.total, 0), 2) };
};
