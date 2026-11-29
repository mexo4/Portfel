import { buildCashOperation } from "@/lib/cash-engine";
import { calculateCashBalances, ensurePortfolioCashAccount, getOperationCashDeltas } from "@/lib/operation-engine";
import { toCurrencyCode } from "@/lib/utils";
import type { CurrencyCode, InvestmentPortfolio, PortfolioOperation } from "@/types/portfolio";

/**
 * How a portfolio treats cash.
 * - "tracked": the cash is real. Nothing the user enters may take it below zero; a missing deposit
 *   can be added with one click. Imports are never refused.
 * - "off": the cash is not kept. A purchase counts as money paid in and a sale, a dividend or any
 *   other income as money taken out. The stored operations are not changed, so the mode can be
 *   switched back at any time.
 * - "unset": a portfolio from before the choice existed; it works as it always did until chosen.
 */
export type CashMode = "tracked" | "off" | "unset";

export const CASH_MODE_LABELS: Record<Exclude<CashMode, "unset">, string> = {
  tracked: "Z gotówką",
  off: "Bez gotówki",
};

export const CASH_MODE_DESCRIPTIONS: Record<Exclude<CashMode, "unset">, string> = {
  tracked: "Pilnujemy salda. Zakupu, wypłaty ani opłaty nie zapiszesz, gdy brakuje gotówki; brakującą wpłatę dodasz jednym kliknięciem.",
  off: "Salda nie prowadzimy. Zakup liczy się jak wpłata, a sprzedaż, dywidenda i odsetki jak wypłata.",
};

export const getCashMode = (portfolio: Pick<InvestmentPortfolio, "metadata"> | null | undefined): CashMode => {
  const value = portfolio?.metadata?.cashMode;
  return value === "tracked" || value === "off" ? value : "unset";
};

export const withCashMode = <T extends InvestmentPortfolio>(portfolio: T, mode: Exclude<CashMode, "unset">): T => ({
  ...portfolio,
  metadata: { ...(portfolio.metadata ?? {}), cashMode: mode },
});

// ---------------------------------------------------------------------------------------------
// "off": every movement of cash gets its opposite as money paid in or taken out

/** Rows that only move money in and out of the portfolio, which this mode does not follow. */
const isMoneyMovement = (operation: PortfolioOperation) =>
  operation.operationType === "DEPOSIT" ||
  operation.operationType === "WITHDRAW" ||
  (operation.operationType === "CUSTOM" && operation.metadata.cashEntryKind === "BALANCE_ADJUSTMENT");

const mirrorOf = (operation: PortfolioOperation, accountId: string, currency: CurrencyCode, delta: number, index: number): PortfolioOperation => ({
  id: `${operation.id}:mirror:${index}`,
  portfolioId: operation.portfolioId,
  accountId,
  assetId: null,
  operationType: delta > 0 ? "WITHDRAW" : "DEPOSIT",
  quantity: null,
  price: null,
  currency,
  exchangeRate: null,
  fee: 0,
  tax: 0,
  amount: Math.abs(delta),
  date: operation.date,
  notes: "",
  metadata: { kind: "cash", cashImpact: true, cashModeMirror: true },
  createdAt: operation.createdAt,
  updatedAt: operation.updatedAt,
});

export const applyCashFreeMode = (operations: readonly PortfolioOperation[]): PortfolioOperation[] =>
  operations.flatMap((operation) => {
    if (operation.metadata.cashModeMirror === true) return [];
    if (isMoneyMovement(operation)) return [{ ...operation, metadata: { ...operation.metadata, cashImpact: false } }];
    return [operation, ...getOperationCashDeltas(operation).map((delta, index) => mirrorOf(operation, delta.accountId, delta.currency, delta.amount, index))];
  });

/**
 * The operations every calculation reads: the stored ones, except in a portfolio without cash.
 * Lists, editing and saving always use the stored operations.
 */
export const getLedgerOperations = (portfolio: Pick<InvestmentPortfolio, "metadata" | "operations"> | null | undefined): PortfolioOperation[] =>
  getCashMode(portfolio) === "off" ? applyCashFreeMode(portfolio?.operations ?? []) : portfolio?.operations ?? [];

// ---------------------------------------------------------------------------------------------
// "tracked": no change may leave the cash short

/** Below this a balance counts as zero: amounts are kept to the grosz. */
const TOLERANCE = 0.005;

export type CashShortfall = {
  currency: CurrencyCode;
  /** The first day the change makes the balance differ; a deposit on it covers every later day. */
  date: string;
  /** How much has to be paid in, rounded up to the grosz. */
  amount: number;
  /** The first day on which the cash would be below zero. */
  shortOn: string;
  /** The balance the change finds on that first day, before it. */
  balanceBefore: number;
};

/** The change of each day's cash, by currency, over all accounts of the portfolio. */
const dailyDeltas = (operations: readonly PortfolioOperation[]) => {
  const byCurrency = new Map<CurrencyCode, Map<string, number>>();
  for (const operation of operations) {
    const date = operation.date.slice(0, 10);
    for (const delta of getOperationCashDeltas(operation)) {
      const currency = toCurrencyCode(delta.currency);
      const days = byCurrency.get(currency) ?? new Map<string, number>();
      days.set(date, (days.get(date) ?? 0) + delta.amount);
      byCurrency.set(currency, days);
    }
  }
  return byCurrency;
};

const roundUpToGrosz = (value: number) => Math.ceil(value * 100 - 1e-6) / 100;

/**
 * What a change would leave unpaid. A day counts when the change lowers its balance and leaves it
 * below zero, so a portfolio already short is only stopped from going further down.
 */
export const findCashShortfalls = (
  before: readonly PortfolioOperation[],
  after: readonly PortfolioOperation[]
): CashShortfall[] => {
  const beforeDeltas = dailyDeltas(before);
  const afterDeltas = dailyDeltas(after);
  const shortfalls: CashShortfall[] = [];
  for (const [currency, days] of afterDeltas) {
    const earlier = beforeDeltas.get(currency) ?? new Map<string, number>();
    const dates = Array.from(new Set([...days.keys(), ...earlier.keys()])).sort();
    let balanceBefore = 0;
    let balanceAfter = 0;
    let firstChanged: string | null = null;
    let shortOn: string | null = null;
    let beforeAtShort = 0;
    let amount = 0;
    for (const date of dates) {
      balanceBefore += earlier.get(date) ?? 0;
      balanceAfter += days.get(date) ?? 0;
      if (!firstChanged && Math.abs(balanceAfter - balanceBefore) > TOLERANCE) firstChanged = date;
      if (balanceAfter < balanceBefore - TOLERANCE && balanceAfter < -TOLERANCE) {
        if (!shortOn) {
          shortOn = date;
          beforeAtShort = balanceBefore;
        }
        amount = Math.max(amount, -balanceAfter);
      }
    }
    if (shortOn) shortfalls.push({ currency, date: firstChanged ?? shortOn, amount: roundUpToGrosz(amount), shortOn, balanceBefore: Math.round(beforeAtShort * 100) / 100 });
  }
  // A currency with no rows left has a balance of zero, which is never short.
  return shortfalls.sort((left, right) => left.currency.localeCompare(right.currency));
};

/** The deposits that would cover a history that already runs below zero, day by day. */
export const findHistoricalShortfalls = (operations: readonly PortfolioOperation[]) => {
  const deposits: Array<{ currency: CurrencyCode; date: string; amount: number }> = [];
  for (const [currency, days] of dailyDeltas(operations)) {
    let balance = 0;
    for (const date of Array.from(days.keys()).sort()) {
      balance += days.get(date)!;
      if (balance < -TOLERANCE) {
        const amount = roundUpToGrosz(-balance);
        deposits.push({ currency, date, amount });
        balance += amount;
      }
    }
  }
  return deposits.sort((left, right) => left.date.localeCompare(right.date) || left.currency.localeCompare(right.currency));
};

export const buildAutomaticDeposit = ({
  portfolioId, accountId, currency, amount, date, id, createdAt,
}: { portfolioId: string; accountId: string; currency: CurrencyCode; amount: number; date: string; id: string; createdAt?: string }): PortfolioOperation => {
  const operation = buildCashOperation({
    id, portfolioId, accountId, operationType: "DEPOSIT", amount, currency, date,
    notes: "Dopisana brakująca wpłata", createdAt,
  });
  return { ...operation, metadata: { ...operation.metadata, addedForShortfall: true } };
};

/** The save was refused: the cash does not cover it and no deposit was added. */
export class CashDeclinedError extends Error {
  constructor() {
    super("Nie zapisano: w portfelu brakuje gotówki.");
    this.name = "CashDeclinedError";
  }
}

const cashFingerprint = (operation: PortfolioOperation) => JSON.stringify([operation.date.slice(0, 10), getOperationCashDeltas(operation)]);

/** Whether a change only takes rows away; adding a deposit would then just put back what was removed. */
export const isOnlyRemoval = (before: readonly PortfolioOperation[], after: readonly PortfolioOperation[]) => {
  const earlier = new Map(before.map((operation) => [operation.id, cashFingerprint(operation)] as const));
  return after.every((operation) => earlier.get(operation.id) === cashFingerprint(operation));
};

/** The portfolio with the given deposits added, each on the cash account of its currency. */
export const addDeposits = <T extends InvestmentPortfolio>(
  portfolio: T,
  deposits: ReadonlyArray<{ currency: CurrencyCode; date: string; amount: number }>,
  createId: () => string,
  createdAt = new Date().toISOString()
): T => {
  let accounts = portfolio.accounts ?? [];
  const operations = [...(portfolio.operations ?? [])];
  for (const deposit of deposits) {
    const ensured = ensurePortfolioCashAccount(accounts, portfolio.id, deposit.currency);
    accounts = ensured.accounts;
    operations.push(buildAutomaticDeposit({ ...deposit, id: createId(), portfolioId: portfolio.id, accountId: ensured.account.id, createdAt }));
  }
  return { ...portfolio, accounts, operations };
};

/** Cash held now in currencies other than the missing ones: it could be exchanged instead. */
export const getOtherCashBalances = (portfolio: InvestmentPortfolio, shortfalls: readonly CashShortfall[]) => {
  const missing = new Set(shortfalls.map((item) => item.currency));
  const totals = new Map<string, number>();
  for (const balance of calculateCashBalances(portfolio.operations ?? [], portfolio.accounts ?? [])) {
    if (!missing.has(balance.currency)) totals.set(balance.currency, (totals.get(balance.currency) ?? 0) + balance.amount);
  }
  return Array.from(totals, ([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })).filter((item) => item.amount > 0);
};
