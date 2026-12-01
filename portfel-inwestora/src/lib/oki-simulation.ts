import { OKI_ANNUAL_RULES, calculateOkiRateFromNbpReferenceRate } from "@/lib/portfolio-account-rules";
import { roundToWholeZloty } from "@/lib/tax-pit38";
import { round } from "@/lib/utils";
import type { AssetKind, InstrumentType, PositionDirection } from "@/types/portfolio";

/**
 * "What if these portfolios had been on an OKI": the OKI asset tax year by year next to the capital
 * gains tax of an ordinary account. The act is Dz.U. 2026 poz. 1098, in force from 2027; every
 * earlier year is hypothetical. A simulation, not a tax return.
 */

export const OKI_SIMULATION_FIRST_YEAR = 2014;
export const OKI_SAVINGS_EXEMPTION_PLN = 25_000;
export const OKI_TOTAL_EXEMPTION_PLN = 100_000;

/**
 * The NBP reference rate in force on 31 October, in percent, from the bank's own archive
 * (static.nbp.pl/dane/stopy/stopy_procentowe_archiwum.xml, read 30.11.2026).
 */
export const NBP_REFERENCE_RATE_ON_31_OCTOBER: Readonly<Record<number, number>> = {
  2013: 2.5, 2014: 2, 2015: 1.5, 2016: 1.5, 2017: 1.5, 2018: 1.5, 2019: 1.5,
  2020: 0.1, 2021: 0.5, 2022: 6.75, 2023: 5.75, 2024: 5.75, 2025: 4.5,
};

export type OkiSimulationRate = {
  /** A fraction: 0.0085 is 0.85%. */
  rate: number;
  /** "statute": written in the act (2027). "formula": 19% of the reference rate (art. 25). */
  basis: "statute" | "formula";
  referenceRatePercent?: number;
};

export const getOkiSimulationRate = (year: number): OkiSimulationRate | null => {
  const statutory = OKI_ANNUAL_RULES[year];
  if (statutory) return { rate: statutory.taxRate, basis: "statute" };
  const referenceRatePercent = NBP_REFERENCE_RATE_ON_31_OCTOBER[year - 1];
  if (referenceRatePercent === undefined) return null;
  const rate = calculateOkiRateFromNbpReferenceRate(referenceRatePercent);
  return rate === null ? null : { rate, basis: "formula", referenceRatePercent };
};

/**
 * SAVINGS: the 25 000 zł sub-limit (art. 26 ust. 1 pkt 1). INVESTMENT: the 100 000 zł limit (pkt 2).
 * NON_EXEMPT: may be held on an OKI, taxed from the first złoty. NOT_ALLOWED: cannot be on an OKI,
 * so it is left out of both taxes.
 */
export type OkiHoldingGroup = "SAVINGS" | "INVESTMENT" | "NON_EXEMPT" | "NOT_ALLOWED";
export type OkiChosenGroup = Exclude<OkiHoldingGroup, "NOT_ALLOWED">;

export type OkiHoldingBasis =
  | "treasury-bond"
  | "polish-company"
  | "foreign-company"
  | "foreign-listing"
  | "unknown-company"
  | "fund"
  | "etc"
  | "crypto"
  | "derivative";

export type OkiHoldingClass = {
  group: OkiHoldingGroup;
  basis: OkiHoldingBasis;
  /** Mexo cannot prove the group from its data, so the user may choose it. */
  adjustable: boolean;
};

export const isOkiChosenGroup = (value: unknown): value is OkiChosenGroup =>
  value === "SAVINGS" || value === "INVESTMENT" || value === "NON_EXEMPT";

export const classifyOkiHolding = (holding: {
  kind: AssetKind;
  instrumentType?: InstrumentType;
  positionDirection?: PositionDirection;
  isin?: string;
  /** Listed in Warsaw (or priced in złoty); false for a listing known to be elsewhere. */
  isWarsawListing?: boolean;
}): OkiHoldingClass => {
  if (holding.instrumentType === "CFD" || holding.positionDirection === "SHORT") {
    return { group: "NOT_ALLOWED", basis: "derivative", adjustable: false };
  }
  if (holding.kind === "crypto") return { group: "NOT_ALLOWED", basis: "crypto", adjustable: false };
  // The only bonds Mexo keeps are the retail treasury savings bonds (art. 26 ust. 1 pkt 1 lit. b).
  if (holding.kind === "bond") return { group: "SAVINGS", basis: "treasury-bond", adjustable: false };
  if (holding.instrumentType === "ETC") return { group: "NON_EXEMPT", basis: "etc", adjustable: false };
  // A fund counts only when its policy keeps at least 70% in qualified assets, which Mexo cannot check.
  if (holding.kind === "etf" || holding.instrumentType === "ETF" || holding.instrumentType === "FUND") {
    return { group: "NON_EXEMPT", basis: "fund", adjustable: true };
  }
  const isin = holding.isin?.trim().toUpperCase() ?? "";
  // A company with a Polish ISIN is registered in Poland, where share capital is set in złoty.
  if (/^PL[A-Z0-9]{9}[0-9]$/.test(isin)) return { group: "INVESTMENT", basis: "polish-company", adjustable: false };
  if (/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) return { group: "NON_EXEMPT", basis: "foreign-company", adjustable: false };
  return { group: "NON_EXEMPT", basis: holding.isWarsawListing === false ? "foreign-listing" : "unknown-company", adjustable: true };
};

/** One portfolio in one year, taken as one OKI. */
export type OkiAccountYear = {
  /** Days of the year on which the account was held. */
  daysHeld: number;
  /** Sums of the daily end-of-day values, in złoty. */
  savingsSum: number;
  investmentSum: number;
  nonExemptSum: number;
  /** Money paid in on a day it was also paid out (art. 23 ust. 4). */
  redepositedPln: number;
};

export type OkiYearTax = {
  averageSavingsPln: number;
  averageInvestmentPln: number;
  averageNonExemptPln: number;
  exemptPln: number;
  taxableBasePln: number;
  taxPln: number;
};

/** Art. 23, 24 and 26: each account's daily average, the averages added up, then the two limits. */
export const calculateOkiYearTax = (accounts: OkiAccountYear[], rate: number): OkiYearTax => {
  let savings = 0;
  let investment = 0;
  let nonExempt = 0;
  for (const account of accounts) {
    if (account.daysHeld <= 0) continue;
    const total = account.savingsSum + account.investmentSum + account.nonExemptSum;
    // The money paid in again is split between the groups as the account's values are (art. 26 ust. 3).
    const withRedeposits = (sum: number) => sum + (total > 0 ? account.redepositedPln * (sum / total) : 0);
    savings += withRedeposits(account.savingsSum) / account.daysHeld;
    investment += withRedeposits(account.investmentSum) / account.daysHeld;
    nonExempt += withRedeposits(account.nonExemptSum) / account.daysHeld;
  }
  const averageSavingsPln = round(savings, 2);
  const averageInvestmentPln = round(investment, 2);
  const averageNonExemptPln = round(nonExempt, 2);
  const exemptSavings = Math.min(averageSavingsPln, OKI_SAVINGS_EXEMPTION_PLN);
  const exemptInvestment = Math.min(averageInvestmentPln, OKI_TOTAL_EXEMPTION_PLN - exemptSavings);
  const exemptPln = round(exemptSavings + exemptInvestment, 2);
  const taxableBasePln = round(Math.max(0, averageSavingsPln + averageInvestmentPln + averageNonExemptPln - exemptPln), 2);
  return {
    averageSavingsPln,
    averageInvestmentPln,
    averageNonExemptPln,
    exemptPln,
    taxableBasePln,
    // Base and tax in whole złoty, as the Tax Ordinance rounds them (art. 63).
    taxPln: roundToWholeZloty(roundToWholeZloty(taxableBasePln) * rate),
  };
};

/** One-time deduction of a loss is allowed up to this amount for losses from 2019 on. */
const ONE_TIME_LOSS_LIMIT_PLN = 5_000_000;

/**
 * A loss on securities is deducted from the securities income of the next five years, oldest first
 * (art. 9 ust. 3 of the PIT act): at once for a loss from 2019 on up to 5 million, else at most half
 * of it in a year. Only losses recorded in Mexo are known.
 */
export const applyLossCarryForward = (years: Array<{ year: number; incomePln: number; lossPln: number }>) => {
  const losses: Array<{ year: number; original: number; remaining: number }> = [];
  const result = new Map<number, { deductedPln: number; taxableIncomePln: number }>();
  for (const entry of [...years].sort((left, right) => left.year - right.year)) {
    let income = Math.max(0, entry.incomePln);
    let deducted = 0;
    for (const loss of losses) {
      if (income <= 0) break;
      if (entry.year <= loss.year || entry.year > loss.year + 5 || loss.remaining <= 0) continue;
      const allowed = loss.year >= 2019 && loss.original <= ONE_TIME_LOSS_LIMIT_PLN ? loss.remaining : Math.min(loss.remaining, loss.original / 2);
      const used = Math.min(allowed, income);
      loss.remaining = round(loss.remaining - used, 2);
      income = round(income - used, 2);
      deducted = round(deducted + used, 2);
    }
    if (entry.lossPln > 0) losses.push({ year: entry.year, original: entry.lossPln, remaining: entry.lossPln });
    result.set(entry.year, { deductedPln: deducted, taxableIncomePln: income });
  }
  return result;
};

export type OkiBelkaParts = {
  /** Shares and funds, after losses carried forward. */
  securitiesPln: number;
  lossDeductedPln: number;
  dividendsPln: number;
  interestPln: number;
  bondsPln: number;
};

export type OkiSimulationRow = {
  year: number;
  /** The current year, up to today. */
  isPartial: boolean;
  /** Before 2027 there was no OKI. */
  isHypothetical: boolean;
  /** At the end of the year, or today. */
  valuePln: number;
  /** The part of that value an OKI cannot hold. */
  notAllowedValuePln: number;
  /** How much the portfolios' total profit changed in the year. */
  profitPln: number;
  belkaPln: number;
  belka: OkiBelkaParts;
  okiPln: number;
  /** Belka minus OKI: above zero, the OKI would have cost less. */
  differencePln: number;
  cumulativeBelkaPln: number;
  cumulativeOkiPln: number;
  ratePercent: number;
  rateBasis: OkiSimulationRate["basis"];
  referenceRatePercent?: number;
  oki: OkiYearTax;
};

export type OkiSimulationHolding = OkiHoldingClass & {
  key: string;
  name: string;
  symbol: string;
  portfolioNames: string[];
  /** The group Mexo would give without the user's choice. */
  defaultGroup: OkiHoldingGroup;
};

export type OkiSimulationResult = {
  rows: OkiSimulationRow[];
  totals: { belkaPln: number; okiPln: number; differencePln: number };
  holdings: OkiSimulationHolding[];
  /** What selling every open share and fund today would add to this year's Belka. */
  unrealized: { gainPln: number; belkaPln: number; skippedPositions: number };
  includedPortfolios: string[];
  excludedPortfolios: string[];
  warnings: string[];
};

/** One key for every lot of a walor, open or sold, in any of the portfolios. */
export const getOkiHoldingKey = (holding: { kind: AssetKind; symbol: string; instrumentType?: InstrumentType; positionDirection?: PositionDirection }) => {
  const shape = holding.instrumentType === "CFD" ? ":CFD" : holding.positionDirection === "SHORT" ? ":SHORT" : "";
  return `${holding.kind}:${holding.symbol.trim().toUpperCase()}${shape}`;
};
