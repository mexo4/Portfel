/**
 * The value of a holding of retail treasury bonds on each day: bonds have no market price, so the chart is
 * the same calculation that values them today (nominal plus accrued interest at each period's rate).
 */
import { addUtcYears, calculateBondQuoteSnapshot, getDaysBetweenDates, shiftBondDateByDays } from "@/lib/treasury-bonds";
import { round } from "@/lib/utils";
import type { TreasuryBondSeries } from "@/types/portfolio";

export type BondChartLot = { purchaseDate: string; quantity: number; purchasePrice: number };

export type BondValuePoint = {
  date: string;
  value: number;
  paidIn: number;
  /** Interest already paid out (COI), gross, up to this day; 0 for capitalised series. */
  couponsPaid: number;
};

/** About this many days are drawn; period changes, purchases and the last day are always among them. */
const MAX_POINTS = 420;

const couponDaysOf = (lot: BondChartLot, series: TreasuryBondSeries) =>
  series.couponMode === "paid-out"
    ? Array.from({ length: series.yearsToMaturity - 1 }, (_, index) => ({ date: addUtcYears(lot.purchaseDate, index + 1), yearIndex: index + 1 }))
    : [];

const rateOfYear = (series: TreasuryBondSeries, yearIndex: number) =>
  series.rateSchedule?.find((entry) => entry.yearIndex === yearIndex)?.annualRate ?? series.firstYearRate;

export const buildBondValueSeries = (lots: BondChartLot[], series: TreasuryBondSeries, today: string): BondValuePoint[] => {
  const held = lots.filter((lot) => lot.purchaseDate && lot.purchaseDate <= today && lot.quantity > 0);
  if (held.length === 0) return [];
  const first = held.map((lot) => lot.purchaseDate).sort()[0]!;
  const step = Math.max(1, Math.ceil(getDaysBetweenDates(first, today) / MAX_POINTS));
  const days = new Set<string>([today]);
  for (let date = first; date <= today; date = shiftBondDateByDays(date, step)) days.add(date);
  for (const lot of held) {
    days.add(lot.purchaseDate);
    for (let year = 1; year <= series.yearsToMaturity; year += 1) {
      const anniversary = addUtcYears(lot.purchaseDate, year);
      for (const date of [shiftBondDateByDays(anniversary, -1), anniversary]) if (date >= first && date <= today) days.add(date);
    }
  }
  return [...days].sort().map((date) => {
    let value = 0;
    let paidIn = 0;
    let couponsPaid = 0;
    for (const lot of held) {
      if (lot.purchaseDate > date) continue;
      value += lot.quantity * round(calculateBondQuoteSnapshot({ series, purchaseDate: lot.purchaseDate, asOfDate: date }).price, 2);
      paidIn += lot.quantity * lot.purchasePrice;
      for (const coupon of couponDaysOf(lot, series)) {
        if (coupon.date <= date) couponsPaid += lot.quantity * series.nominalValue * (rateOfYear(series, coupon.yearIndex) / 100);
      }
    }
    return { date, value: round(value, 2), paidIn: round(paidIn, 2), couponsPaid: round(couponsPaid, 2) };
  });
};
