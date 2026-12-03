import type { BaseRateLookup } from "@/lib/portfolio-engine";
import type { CurrencyCode, PortfolioAsset } from "@/types/portfolio";

/**
 * The portfolio currency's past złoty rates (NBP), so that in a view in dollars or euros each purchase
 * costs what it cost on its own day and only today's value moves with the currency.
 */

export type BaseRatePoint = { date: string; rate: number };

/** NBP publishes rates from 2002; earlier days have none. */
const FIRST_NBP_DAY = "2002-01-02";

const isIsoDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export const isValidHistoryRequest = (code: string, from: string, today: string) =>
  /^[A-Z]{3}$/.test(code) && code !== "PLN" && isIsoDay(from) && from >= FIRST_NBP_DAY && from <= today;

/**
 * The day from which rates are needed: a week before the earliest purchase (a purchase on a day
 * without a table takes the one before it), never before NBP's first table.
 */
export const getBaseRateHistoryFrom = (assets: readonly Pick<PortfolioAsset, "purchaseDate">[]) => {
  let earliest: string | null = null;
  for (const asset of assets) {
    const day = asset.purchaseDate?.slice(0, 10);
    if (day && isIsoDay(day) && (earliest === null || day < earliest)) earliest = day;
  }
  if (earliest === null) return null;
  const start = new Date(`${earliest}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 7);
  const from = start.toISOString().slice(0, 10);
  return from < FIRST_NBP_DAY ? FIRST_NBP_DAY : from;
};

/**
 * The rate in force on a day: that day's table or the last one before it (weekends, holidays). A day
 * before the first known table has none, so the engine falls back to today's rate.
 */
export const createBaseRateLookup = (points: readonly BaseRatePoint[]): BaseRateLookup | undefined => {
  const sorted = points.filter((point) => point.rate > 0 && isIsoDay(point.date)).sort((left, right) => left.date.localeCompare(right.date));
  if (sorted.length === 0) return undefined;
  return (date: string) => {
    if (date < sorted[0]!.date) return undefined;
    let low = 0;
    let high = sorted.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (sorted[middle]!.date <= date) low = middle;
      else high = middle - 1;
    }
    return sorted[low]!.rate;
  };
};

export type BaseRateHistory = { code: CurrencyCode; from: string; points: BaseRatePoint[] };
