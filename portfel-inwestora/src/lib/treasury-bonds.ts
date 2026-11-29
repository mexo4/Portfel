import { getTodayDateInputValue, round, toDateInputValue } from "@/lib/utils";
import type {
  TreasuryBondCouponMode,
  TreasuryBondDraft,
  TreasuryBondRateEntry,
  TreasuryBondSeries,
  TreasuryBondType,
} from "@/types/portfolio";

type TreasuryBondTypeConfig = {
  label: string;
  yearsToMaturity: number;
  offerPath: string;
  couponMode: TreasuryBondCouponMode;
  isFamilyOnly: boolean;
};

type ParsedTreasuryBondCode = {
  code: string;
  type: TreasuryBondType;
  yearsToMaturity: number;
  issueMonth: number;
  issueYear: number;
  redemptionMonth: number;
  redemptionYear: number;
};

const MS_PER_DAY = 24 * 60 * 60 * 1_000;

export const TREASURY_BOND_TYPE_CONFIG: Record<
  TreasuryBondType,
  TreasuryBondTypeConfig
> = {
  EDO: {
    label: "10-letnie obligacje EDO",
    yearsToMaturity: 10,
    offerPath: "obligacje-10-letnie-edo",
    couponMode: "capitalized",
    isFamilyOnly: false,
  },
  COI: {
    label: "4-letnie obligacje COI",
    yearsToMaturity: 4,
    offerPath: "obligacje-4-letnie-coi",
    couponMode: "paid-out",
    isFamilyOnly: false,
  },
  ROS: {
    label: "6-letnie obligacje ROS",
    yearsToMaturity: 6,
    offerPath: "obligacje-6-letnie-ros",
    couponMode: "capitalized",
    isFamilyOnly: true,
  },
};

const getShortYear = (year: number) => year % 100;

const toUtcDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

const addUtcDays = (value: string, days: number) => {
  const date = toUtcDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

export const addUtcYears = (value: string, years: number) => {
  const date = toUtcDate(value);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date.toISOString().slice(0, 10);
};

export const getDaysBetweenDates = (startDate: string, endDate: string) =>
  Math.max(0, Math.round((toUtcDate(endDate).getTime() - toUtcDate(startDate).getTime()) / MS_PER_DAY));

export const getDaysInBondPeriod = (startDate: string, endDate: string) =>
  Math.max(1, getDaysBetweenDates(startDate, endDate));

export const normalizeTreasuryBondCode = (value: string) =>
  value.trim().toUpperCase().replace(/\s+/g, "");

export const isTreasuryBondCode = (value: string) =>
  /^[A-Z]{3}\d{4}$/.test(normalizeTreasuryBondCode(value));

export const parseTreasuryBondCode = (value: string): ParsedTreasuryBondCode => {
  const code = normalizeTreasuryBondCode(value);

  if (!/^[A-Z]{3}\d{4}$/.test(code)) {
    throw new Error("Kod obligacji powinien mieć format np. EDO0125.");
  }

  const type = code.slice(0, 3) as TreasuryBondType;
  const config = TREASURY_BOND_TYPE_CONFIG[type];

  if (!config) {
    throw new Error("Obsługujemy tylko polskie obligacje EDO, COI i ROS.");
  }

  const redemptionMonth = Number(code.slice(3, 5));
  const redemptionYearSuffix = Number(code.slice(5, 7));

  if (!Number.isInteger(redemptionMonth) || redemptionMonth < 1 || redemptionMonth > 12) {
    throw new Error("Kod obligacji ma niepoprawny miesiąc wykupu.");
  }

  const currentCentury = Math.floor(new Date().getUTCFullYear() / 100) * 100;
  let redemptionYear = currentCentury + redemptionYearSuffix;

  while (redemptionYear - config.yearsToMaturity < 1990) {
    redemptionYear += 100;
  }

  while (redemptionYear - config.yearsToMaturity > new Date().getUTCFullYear() + 20) {
    redemptionYear -= 100;
  }

  return {
    code,
    type,
    yearsToMaturity: config.yearsToMaturity,
    issueMonth: redemptionMonth,
    issueYear: redemptionYear - config.yearsToMaturity,
    redemptionMonth,
    redemptionYear,
  };
};

export const getTreasuryBondOfferUrl = (code: string) => {
  const parsed = parseTreasuryBondCode(code);
  const { offerPath } = TREASURY_BOND_TYPE_CONFIG[parsed.type];

  return `https://www.obligacjeskarbowe.pl/oferta-obligacji/${offerPath}/${parsed.code.toLowerCase()}/`;
};

export const createFallbackTreasuryBondSeries = (code: string): TreasuryBondSeries => {
  const parsed = parseTreasuryBondCode(code);
  const config = TREASURY_BOND_TYPE_CONFIG[parsed.type];

  return {
    code: parsed.code,
    type: parsed.type,
    yearsToMaturity: parsed.yearsToMaturity,
    issueMonth: parsed.issueMonth,
    issueYear: parsed.issueYear,
    redemptionMonth: parsed.redemptionMonth,
    redemptionYear: parsed.redemptionYear,
    nominalValue: 100,
    salePrice: 100,
    firstYearRate: 0,
    marginRate: 0,
    earlyRedemptionFee: 0,
    couponMode: config.couponMode,
    interestPaymentDescription:
      config.couponMode === "capitalized"
        ? "Odsetki są kapitalizowane i wypłacane przy wykupie."
        : "Odsetki są wypłacane co roku.",
    isFamilyOnly: config.isFamilyOnly,
    sourceLinks: {
      offerPageUrl: getTreasuryBondOfferUrl(code),
    },
    resolvedAt: new Date().toISOString(),
  };
};

export const getTreasuryBondDisplayName = (series: Pick<TreasuryBondSeries, "code" | "type">) =>
  `${series.type} ${series.code}`;

export const formatTreasuryBondIssueMonth = (series: Pick<TreasuryBondSeries, "issueMonth" | "issueYear">) =>
  `${String(series.issueMonth).padStart(2, "0")}/${series.issueYear}`;

export const formatTreasuryBondRedemptionMonth = (
  series: Pick<TreasuryBondSeries, "redemptionMonth" | "redemptionYear">
) => `${String(series.redemptionMonth).padStart(2, "0")}/${series.redemptionYear}`;

export const isTreasuryBondPurchaseDateInIssueWindow = (
  code: string,
  purchaseDate: string
) => {
  const parsed = parseTreasuryBondCode(code);
  const normalizedPurchaseDate = toDateInputValue(purchaseDate, "");

  if (!normalizedPurchaseDate) {
    return false;
  }

  const [year, month] = normalizedPurchaseDate.split("-").map(Number);
  return year === parsed.issueYear && month === parsed.issueMonth;
};

const MONTHS_LOCATIVE = ["styczniu", "lutym", "marcu", "kwietniu", "maju", "czerwcu", "lipcu", "sierpniu", "wrześniu", "październiku", "listopadzie", "grudniu"];

/** Retail bonds are sold only in their series' issue month; "w maju 2018". */
export const describeTreasuryBondSaleMonth = (code: string) => {
  const { issueMonth, issueYear } = parseTreasuryBondCode(code);
  return `w ${MONTHS_LOCATIVE[issueMonth - 1]} ${issueYear}`;
};

/**
 * The rate of the series' latest started period, counted from its issue month. Null when it could
 * not be read: a missing rate must not be shown as 0%.
 */
export const getCurrentSeriesRate = (series: Pick<TreasuryBondSeries, "rateSchedule" | "ratesIncomplete">) => {
  const latest = series.rateSchedule?.at(-1);
  if (!latest || (latest.source === "fallback" && !(latest.annualRate > 0))) return null;
  return latest.annualRate;
};

export const getTreasuryBondMaturityDate = (purchaseDate: string, yearsToMaturity: number) =>
  addUtcYears(toDateInputValue(purchaseDate), yearsToMaturity);

export const createEmptyTreasuryBondDraft = (): TreasuryBondDraft => ({
  code: "",
  quantity: 0,
  quantityInput: "",
  purchaseDate: getTodayDateInputValue(),
  purchasePrice: 100,
  purchasePriceInput: "100",
  swapTargetCode: "",
  swapTargetQuantity: 0,
  swapTargetQuantityInput: "",
});

export const getTreasuryBondCouponPaymentDates = (
  purchaseDate: string,
  series: TreasuryBondSeries
) => {
  const normalizedPurchaseDate = toDateInputValue(purchaseDate);
  const paymentDates: string[] = [];

  if (series.couponMode !== "paid-out") {
    return paymentDates;
  }

  for (let yearIndex = 1; yearIndex < series.yearsToMaturity; yearIndex += 1) {
    paymentDates.push(addUtcYears(normalizedPurchaseDate, yearIndex));
  }

  return paymentDates;
};

export const getBondQuoteAccrual = ({
  baseAmount,
  annualRate,
  elapsedDays,
  periodDays,
}: {
  baseAmount: number;
  annualRate: number;
  elapsedDays: number;
  periodDays: number;
}) => round(baseAmount * (annualRate / 100) * (elapsedDays / Math.max(1, periodDays)), 8);

export const clampBondFee = (interestAmount: number, feeCap: number) =>
  round(Math.max(0, Math.min(Math.max(0, interestAmount), Math.max(0, feeCap))), 8);

export const getBondPeriodEndDate = (purchaseDate: string, yearIndex: number) =>
  addUtcYears(purchaseDate, yearIndex);

export const getBondPeriodStartDate = (purchaseDate: string, yearIndex: number) =>
  addUtcYears(purchaseDate, yearIndex - 1);

export const shiftBondDateByDays = (value: string, days: number) => addUtcDays(value, days);

export const getBondRedemptionCodeSuffix = (series: Pick<TreasuryBondSeries, "code">) =>
  getShortYear(parseTreasuryBondCode(series.code).redemptionYear);

export type BondQuoteSnapshot = {
  price: number;
  previousClose?: number;
  annualRate: number;
  grossInterest: number;
  currentPeriodInterest: number;
  maturityDate: string;
  couponPaymentDate?: string;
  rateSchedule: TreasuryBondRateEntry[];
};

const getRateForYear = (series: TreasuryBondSeries, yearIndex: number) =>
  series.rateSchedule?.find((entry) => entry.yearIndex === yearIndex)?.annualRate ??
  series.rateSchedule?.filter((entry) => entry.yearIndex < yearIndex).at(-1)?.annualRate ??
  series.firstYearRate;

export const calculateBondQuoteSnapshot = ({
  series,
  purchaseDate,
  asOfDate,
}: {
  series: TreasuryBondSeries;
  purchaseDate: string;
  asOfDate: string;
}): BondQuoteSnapshot => {
  const normalizedPurchaseDate = toDateInputValue(purchaseDate);
  const normalizedAsOfDate =
    toDateInputValue(asOfDate, normalizedPurchaseDate) < normalizedPurchaseDate
      ? normalizedPurchaseDate
      : toDateInputValue(asOfDate, normalizedPurchaseDate);
  const maturityDate = getTreasuryBondMaturityDate(
    normalizedPurchaseDate,
    series.yearsToMaturity
  );
  const cappedAsOfDate = normalizedAsOfDate > maturityDate ? maturityDate : normalizedAsOfDate;
  const rateSchedule = series.rateSchedule ?? [];
  let baseAmount = series.nominalValue;
  let price = series.nominalValue;
  let grossInterest = 0;
  let currentPeriodInterest = 0;
  let annualRate = getRateForYear(series, 1);
  let couponPaymentDate: string | undefined;

  for (let yearIndex = 1; yearIndex <= series.yearsToMaturity; yearIndex += 1) {
    const periodStartDate = getBondPeriodStartDate(normalizedPurchaseDate, yearIndex);
    const periodEndDate = getBondPeriodEndDate(normalizedPurchaseDate, yearIndex);
    const periodDays = getDaysInBondPeriod(periodStartDate, periodEndDate);
    annualRate = getRateForYear(series, yearIndex);
    const fullInterest = round(baseAmount * (annualRate / 100), 8);

    if (cappedAsOfDate >= periodEndDate) {
      if (series.couponMode === "capitalized") {
        baseAmount = round(baseAmount + fullInterest, 8);
        price = baseAmount;
        grossInterest = round(price - series.nominalValue, 8);
        currentPeriodInterest = 0;
      } else if (yearIndex < series.yearsToMaturity) {
        couponPaymentDate = periodEndDate;
        price = series.nominalValue;
        grossInterest = 0;
        currentPeriodInterest = 0;
      } else {
        price = round(series.nominalValue + fullInterest, 8);
        grossInterest = fullInterest;
        currentPeriodInterest = fullInterest;
      }

      continue;
    }

    const elapsedDays = getDaysBetweenDates(periodStartDate, cappedAsOfDate);
    const accruedInterest = getBondQuoteAccrual({
      baseAmount,
      annualRate,
      elapsedDays,
      periodDays,
    });

    currentPeriodInterest = accruedInterest;

    if (series.couponMode === "capitalized") {
      price = round(baseAmount + accruedInterest, 8);
      grossInterest = round(price - series.nominalValue, 8);
    } else {
      price = round(series.nominalValue + accruedInterest, 8);
      grossInterest = accruedInterest;
      couponPaymentDate = yearIndex < series.yearsToMaturity ? periodEndDate : undefined;
    }

    return {
      price,
      annualRate,
      previousClose: undefined,
      grossInterest,
      currentPeriodInterest,
      maturityDate,
      couponPaymentDate,
      rateSchedule,
    };
  }

  return {
    price,
    annualRate,
    previousClose: undefined,
    grossInterest,
    currentPeriodInterest,
    maturityDate,
    couponPaymentDate,
    rateSchedule,
  };
};
