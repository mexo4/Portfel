import { applyLossCarryForward, type OkiBelkaParts, type OkiSimulationResult } from "@/lib/oki-simulation";
import { buildAutomaticBondCouponAdjustments } from "@/lib/portfolio-state";
import { PIT38_TAX_RATE, buildPit38Report, isForeignDividend, roundToWholeZloty, type NbpRateBefore } from "@/lib/tax-pit38";
import { round } from "@/lib/utils";
import type { CurrencyCode, InvestmentPortfolio, PortfolioDividend, PortfolioOperation, PortfolioSale } from "@/types/portfolio";

/**
 * The capital gains tax the same portfolios would have paid on an ordinary account, year by year:
 * the PIT-38 method of tax-pit38.ts for shares and funds with losses carried forward, 19% on
 * dividends less the tax withheld abroad, on interest and on treasury bond interest. What an OKI
 * cannot hold (crypto, CFD, short sales) is left out here too, so both sides cover the same assets.
 */

const isDerivativeShape = (record: { instrumentType?: string; positionDirection?: string }) =>
  record.instrumentType === "CFD" || record.positionDirection === "SHORT";

const isComparableSale = (sale: PortfolioSale) => sale.kind !== "crypto" && !isDerivativeShape(sale);

const isBondSale = (sale: PortfolioSale) => sale.kind === "bond" || sale.transactionKind !== "sale";

/** Cash interest and coupons recorded as operations; the copies of saved bond coupons are left out. */
const isInterestOperation = (operation: PortfolioOperation) =>
  (operation.operationType === "INTEREST" || (operation.operationType === "COUPON" && !operation.metadata.legacySource)) &&
  operation.amount > 0;

const asOrdinaryAccounts = (portfolios: InvestmentPortfolio[]): InvestmentPortfolio[] =>
  portfolios.map((portfolio) => ({
    ...portfolio,
    accountType: "STANDARD",
    sales: (portfolio.sales ?? []).filter(isComparableSale),
  }));

/** The open shares and funds, as if all were sold today at their last price. */
const getSaleOfEverything = (portfolio: InvestmentPortfolio, today: string) => {
  const sales: PortfolioSale[] = [];
  let skippedPositions = 0;
  for (const asset of portfolio.assets ?? []) {
    if (asset.kind === "crypto" || asset.kind === "bond" || isDerivativeShape(asset)) continue;
    if (!(typeof asset.latestPrice === "number" && asset.latestPrice > 0)) {
      skippedPositions += 1;
      continue;
    }
    sales.push({
      id: `unrealized:${asset.id}`,
      assetKey: asset.id,
      name: asset.name,
      symbol: asset.symbol,
      kind: asset.kind,
      instrumentType: asset.instrumentType,
      contractMultiplier: asset.contractMultiplier,
      transactionKind: "sale",
      quantity: asset.quantity,
      salePrice: asset.latestPrice,
      saleDate: today,
      feePln: 0,
      marketCurrency: asset.marketCurrency,
      provider: asset.provider,
      realizedInvestedPln: 0,
      realizedProceedsPln: 0,
      realizedProfitLossPln: 0,
      allocations: [{
        lotId: asset.id,
        quantity: asset.quantity,
        purchaseDate: asset.purchaseDate,
        purchasePrice: asset.purchasePrice,
        purchaseCurrency: asset.purchaseCurrency,
        purchasePriceCurrency: asset.purchasePriceCurrency,
        contractMultiplier: asset.contractMultiplier,
        allocatedBuyFeePln: asset.feePln ?? 0,
        investedPln: 0,
      }],
      createdAt: asset.createdAt,
    });
  }
  return { sales, skippedPositions };
};

/** Every currency and date for which an NBP rate is needed, to fetch each series once. */
export const collectOkiBelkaRateNeeds = (
  portfolios: InvestmentPortfolio[],
  dividendsByPortfolio: Map<string, PortfolioDividend[]>,
  today: string
) => {
  const needs = new Map<CurrencyCode, Set<string>>();
  const add = (currency: CurrencyCode | undefined, date: string | undefined) => {
    if (!currency || currency === "PLN" || !date) return;
    needs.set(currency, (needs.get(currency) ?? new Set()).add(date.slice(0, 10)));
  };
  for (const portfolio of portfolios) {
    const everything = getSaleOfEverything(portfolio, today).sales;
    for (const sale of [...(portfolio.sales ?? []).filter(isComparableSale), ...everything]) {
      if (isBondSale(sale)) continue;
      add(sale.marketCurrency, sale.saleDate);
      for (const allocation of sale.allocations ?? []) add(allocation.purchasePriceCurrency ?? allocation.purchaseCurrency ?? sale.marketCurrency, allocation.purchaseDate);
    }
    for (const dividend of dividendsByPortfolio.get(portfolio.id) ?? []) add(dividend.currency, dividend.paymentDate);
    for (const operation of portfolio.operations ?? []) {
      if (isInterestOperation(operation)) add(operation.currency, operation.date);
    }
  }
  return needs;
};

export const calculateOkiBelka = ({
  portfolios,
  dividendsByPortfolio,
  years,
  today,
  rateBefore,
}: {
  portfolios: InvestmentPortfolio[];
  dividendsByPortfolio: Map<string, PortfolioDividend[]>;
  years: number[];
  today: string;
  rateBefore: NbpRateBefore;
}): { byYear: Map<number, OkiBelkaParts>; unrealized: OkiSimulationResult["unrealized"]; missingRates: Array<{ currency: CurrencyCode; date: string }> } => {
  const ordinary = asOrdinaryAccounts(portfolios);
  const noDividends = new Map<string, PortfolioDividend[]>();
  const missing = new Map<string, { currency: CurrencyCode; date: string }>();
  const noteMissing = (currency: CurrencyCode, date: string) => missing.set(`${currency}:${date}`, { currency, date });
  const toPln = (amount: number, currency: CurrencyCode, date: string) => {
    if (currency === "PLN") return amount;
    const found = rateBefore(currency, date);
    if (!found) {
      noteMissing(currency, date);
      return null;
    }
    return amount * found.rate;
  };

  // Losses of earlier years count too, so the securities are read from the first recorded sale on.
  const saleYears = ordinary.flatMap((portfolio) => portfolio.sales.map((sale) => Number(sale.saleDate.slice(0, 4))));
  const securityYears = [...new Set([...saleYears, ...years])].filter(Number.isInteger).sort((left, right) => left - right);
  const securities = securityYears.map((year) => {
    const report = buildPit38Report({ portfolios: ordinary, dividendsByPortfolio: noDividends, year, rateBefore });
    for (const item of report.missingRates) noteMissing(item.currency, item.date);
    return { year, incomePln: report.securities.incomePln, lossPln: report.securities.lossPln };
  });
  const carried = applyLossCarryForward(securities);
  const securitiesTax = (taxableIncomePln: number) => roundToWholeZloty(roundToWholeZloty(taxableIncomePln) * PIT38_TAX_RATE);

  const byYear = new Map<number, OkiBelkaParts>();
  for (const year of years) {
    const inYear = (date: string | undefined) => Boolean(date?.startsWith(`${year}-`));
    let dividends = 0;
    let interest = 0;
    let bonds = 0;

    for (const portfolio of portfolios) {
      for (const dividend of dividendsByPortfolio.get(portfolio.id) ?? []) {
        if (!inYear(dividend.paymentDate)) continue;
        const rate = dividend.currency === "PLN" ? 1 : toPln(1, dividend.currency, dividend.paymentDate);
        const grossPln = rate === null ? dividend.grossAmountPln : dividend.grossAmount * rate;
        const polish = grossPln * PIT38_TAX_RATE;
        // Tax withheld abroad is paid on an OKI as well, so only the Polish part differs.
        const creditable = isForeignDividend(dividend) && rate !== null ? Math.min(dividend.withholdingTax * rate, polish) : 0;
        dividends += polish - creditable;
      }
      for (const operation of portfolio.operations ?? []) {
        if (!isInterestOperation(operation) || !inYear(operation.date)) continue;
        const amountPln = toPln(operation.amount, operation.currency, operation.date) ??
          operation.amount * (operation.exchangeRate ?? 0);
        interest += amountPln * PIT38_TAX_RATE;
      }
      const isOrdinary = (portfolio.accountType ?? "STANDARD") === "STANDARD";
      for (const sale of portfolio.sales ?? []) {
        if (!isBondSale(sale) || sale.kind !== "bond" || !inYear(sale.saleDate)) continue;
        // An ordinary account saved the tax withheld at redemption; elsewhere it is 19% of the gain.
        bonds += isOrdinary && sale.taxTotalPln !== undefined
          ? sale.taxTotalPln
          : Math.max(0, sale.grossProfitLossPln ?? sale.realizedProfitLossPln) * PIT38_TAX_RATE;
      }
      // IKE has no tax, so its coupons are the gross ones.
      for (const coupon of buildAutomaticBondCouponAdjustments(portfolio.assets ?? [], portfolio.sales ?? [], "IKE", today)) {
        if (inYear(coupon.date)) bonds += coupon.amountPlnSnapshot * PIT38_TAX_RATE;
      }
    }

    const securityYear = carried.get(year);
    byYear.set(year, {
      securitiesPln: securitiesTax(securityYear?.taxableIncomePln ?? 0),
      lossDeductedPln: round(securityYear?.deductedPln ?? 0, 2),
      dividendsPln: roundToWholeZloty(dividends),
      interestPln: roundToWholeZloty(interest),
      bondsPln: roundToWholeZloty(bonds),
    });
  }

  // What selling everything today would add to this year's tax, losses included.
  const currentYear = Number(today.slice(0, 4));
  const everything = portfolios.map((portfolio) => getSaleOfEverything(portfolio, today));
  const withSales = ordinary.map((portfolio, index) => ({ ...portfolio, sales: [...portfolio.sales, ...everything[index].sales] }));
  const afterSales = buildPit38Report({ portfolios: withSales, dividendsByPortfolio: noDividends, year: currentYear, rateBefore });
  for (const item of afterSales.missingRates) noteMissing(item.currency, item.date);
  const carriedAfterSales = applyLossCarryForward(
    securities.filter((entry) => entry.year !== currentYear).concat({
      year: currentYear,
      incomePln: afterSales.securities.incomePln,
      lossPln: afterSales.securities.lossPln,
    })
  );
  const unrealizedGain = afterSales.securities.transactions
    .filter((transaction) => transaction.id.startsWith("unrealized:"))
    .reduce((total, transaction) => total + transaction.incomePln, 0);

  return {
    byYear,
    unrealized: {
      gainPln: round(unrealizedGain, 2),
      belkaPln: securitiesTax(carriedAfterSales.get(currentYear)?.taxableIncomePln ?? 0) -
        securitiesTax(carried.get(currentYear)?.taxableIncomePln ?? 0),
      skippedPositions: everything.reduce((total, item) => total + item.skippedPositions, 0),
    },
    missingRates: [...missing.values()],
  };
};
