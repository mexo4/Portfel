import { addMonths, getDepositState, getLoanState, getWealthItemValue } from "@/lib/wealth-instruments";
import { round } from "@/lib/utils";
import type { WealthCategory, WealthItem, WealthItemKind } from "@/types/portfolio";

/**
 * Holdings outside the portfolios, each kind on a page of its own. Every category belongs to
 * exactly one section, so each item is listed, edited and counted in one place.
 */
export const WEALTH_SECTIONS = {
  deposits: {
    href: "/wealth/deposits", label: "Lokaty", kind: "asset", categories: ["deposit"],
    addTitle: "Dodaj lokatę", editTitle: "Edytuj lokatę", empty: "Nie dodano jeszcze żadnej lokaty.", namePlaceholder: "np. lokata 12 miesięcy w banku",
  },
  loans: {
    href: "/wealth/loans", label: "Kredyty", kind: "liability", categories: ["mortgage", "car-loan", "loan", "other-liability"],
    addTitle: "Dodaj kredyt lub pożyczkę", editTitle: "Edytuj zobowiązanie", empty: "Nie dodano jeszcze żadnego kredytu ani pożyczki.", namePlaceholder: "np. kredyt hipoteczny",
  },
  realEstate: {
    href: "/wealth/real-estate", label: "Nieruchomości", kind: "asset", categories: ["apartment", "house", "land"],
    addTitle: "Dodaj nieruchomość", editTitle: "Edytuj nieruchomość", empty: "Nie dodano jeszcze żadnej nieruchomości.", namePlaceholder: "np. mieszkanie w Krakowie",
  },
  movables: {
    href: "/wealth/movables", label: "Ruchomości", kind: "asset", categories: ["car", "motorcycle", "gold", "art", "collection", "other"],
    addTitle: "Dodaj ruchomość", editTitle: "Edytuj ruchomość", empty: "Nie dodano jeszcze żadnej ruchomości.", namePlaceholder: "np. samochód, złote monety",
  },
} as const satisfies Record<string, {
  href: string; label: string; kind: WealthItemKind; categories: readonly WealthCategory[];
  addTitle: string; editTitle: string; empty: string; namePlaceholder: string;
}>;

export type WealthSectionId = keyof typeof WEALTH_SECTIONS;
export const WEALTH_SECTION_IDS = Object.keys(WEALTH_SECTIONS) as WealthSectionId[];

/** The section an item is on. An unknown category follows its kind, so that nothing is ever hidden. */
export const getWealthSectionOf = (item: Pick<WealthItem, "kind" | "category">): WealthSectionId => {
  if (item.kind === "liability") return "loans";
  return WEALTH_SECTION_IDS.find((id) => id !== "loans" && (WEALTH_SECTIONS[id].categories as readonly string[]).includes(item.category)) ?? "movables";
};

export type WealthSectionTotals = {
  count: number;
  /** Today's value (for loans: what is still owed), in złoty. */
  valuePln: number;
  /** The same a year from today. */
  nextYearPln: number;
  /** Deposits: what was put in, and the net interest earned so far and by maturity. */
  principalPln: number;
  interestPln: number;
  interestAtMaturityPln: number;
  /** Loans with a schedule: the next installment of each, and interest paid and still to pay. */
  nextInstallmentsPln: number;
  paidInterestPln: number;
  remainingInterestPln: number;
  /** The nearest day something happens: a deposit ending or an installment due. */
  nextDate: string | null;
};

export const buildWealthSectionTotals = (
  items: readonly WealthItem[],
  section: WealthSectionId,
  today: string,
  rateToPln: (currency: string) => number
): WealthSectionTotals => {
  const totals: WealthSectionTotals = {
    count: 0, valuePln: 0, nextYearPln: 0, principalPln: 0, interestPln: 0, interestAtMaturityPln: 0,
    nextInstallmentsPln: 0, paidInterestPln: 0, remainingInterestPln: 0, nextDate: null,
  };
  const noteDate = (date: string) => {
    if (date > today && (totals.nextDate === null || date < totals.nextDate)) totals.nextDate = date;
  };
  const inAYear = addMonths(today, 12);
  for (const item of items) {
    if (getWealthSectionOf(item) !== section) continue;
    const rate = rateToPln(item.currency);
    const value = getWealthItemValue(item, today);
    totals.count += 1;
    totals.valuePln += value * rate;
    // A deposit and a scheduled loan follow their terms over the next year, not a growth rate.
    totals.nextYearPln += (item.deposit || item.loan ? getWealthItemValue(item, inAYear) : item.value * (1 + item.annualChangePercent / 100)) * rate;
    if (item.kind === "asset" && item.deposit) {
      const state = getDepositState(item.deposit, today);
      totals.principalPln += item.deposit.principal * rate;
      totals.interestPln += state.interestNet * rate;
      totals.interestAtMaturityPln += state.interestAtMaturityNet * rate;
      noteDate(state.maturityDate);
    }
    if (item.kind === "liability" && item.loan) {
      const state = getLoanState(item.loan, today);
      totals.nextInstallmentsPln += (state.nextInstallment?.payment ?? 0) * rate;
      totals.paidInterestPln += state.paidInterest * rate;
      totals.remainingInterestPln += state.remainingInterest * rate;
      if (state.nextInstallment) noteDate(state.nextInstallment.date);
    }
  }
  for (const key of Object.keys(totals) as Array<keyof WealthSectionTotals>) {
    if (typeof totals[key] === "number" && key !== "count") (totals[key] as number) = round(totals[key] as number, 2);
  }
  return totals;
};
