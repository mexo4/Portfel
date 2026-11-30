import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { calculateOkiBelka, collectOkiBelkaRateNeeds } from "../src/lib/oki-belka.ts";
import {
  NBP_REFERENCE_RATE_ON_31_OCTOBER,
  applyLossCarryForward,
  calculateOkiYearTax,
  classifyOkiHolding,
  getOkiHoldingKey,
  getOkiSimulationRate,
} from "../src/lib/oki-simulation.ts";
import { calculateOkiTax } from "../src/lib/portfolio-account-rules.ts";
import { summarizeOkiHistoryYears } from "../src/lib/server/oki-simulation.ts";

// 1.12.2026: the "gdyby na OKI" simulation, after the act Dz.U. 2026 poz. 1098. All money is made up.

test("the rate of each year: the act for 2027, else 19% of the rate of 31 October before, rounded down", () => {
  const rates = Object.fromEntries([2014, 2016, 2021, 2022, 2023, 2024, 2025, 2026, 2027].map((year) => [year, Number((getOkiSimulationRate(year).rate * 100).toFixed(4))]));
  assert.deepEqual(rates, { 2014: 0.47, 2016: 0.28, 2021: 0.1, 2022: 0.1, 2023: 1.28, 2024: 1.09, 2025: 1.09, 2026: 0.85, 2027: 0.85 });
  assert.equal(getOkiSimulationRate(2027).basis, "statute");
  assert.equal(getOkiSimulationRate(2026).referenceRatePercent, NBP_REFERENCE_RATE_ON_31_OCTOBER[2025]);
  assert.equal(getOkiSimulationRate(2013), null);
  assert.equal(getOkiSimulationRate(2029), null, "no rate is guessed for a year not yet announced");
});

test("each walor goes to the group the act gives, and only unprovable ones may be changed", () => {
  const group = (holding) => { const found = classifyOkiHolding(holding); return [found.group, found.basis, found.adjustable]; };
  assert.deepEqual(group({ kind: "stock", isin: "PLTEST000015" }), ["INVESTMENT", "polish-company", false]);
  assert.deepEqual(group({ kind: "stock", isin: "US0000000002" }), ["NON_EXEMPT", "foreign-company", false]);
  assert.deepEqual(group({ kind: "stock" }), ["NON_EXEMPT", "unknown-company", true]);
  assert.deepEqual(group({ kind: "stock", isWarsawListing: false }), ["NON_EXEMPT", "foreign-listing", true]);
  assert.deepEqual(group({ kind: "etf", isin: "PLTEST000023" }), ["NON_EXEMPT", "fund", true], "a Polish fund still needs the 70% check");
  assert.deepEqual(group({ kind: "etf", instrumentType: "ETC" }), ["NON_EXEMPT", "etc", false]);
  assert.deepEqual(group({ kind: "bond" }), ["SAVINGS", "treasury-bond", false]);
  assert.deepEqual(group({ kind: "crypto" }), ["NOT_ALLOWED", "crypto", false]);
  assert.deepEqual(group({ kind: "stock", instrumentType: "CFD", isin: "PLTEST000015" }), ["NOT_ALLOWED", "derivative", false]);
  assert.deepEqual(group({ kind: "stock", positionDirection: "SHORT" }), ["NOT_ALLOWED", "derivative", false]);
  assert.notEqual(getOkiHoldingKey({ kind: "stock", symbol: "abc" }), getOkiHoldingKey({ kind: "stock", symbol: "ABC", instrumentType: "CFD" }));
});

test("for 2027 the year's tax is the same as the day-by-day calculator of the act", () => {
  const days = (count, value) => Array.from({ length: count }, (_, index) => ({ date: new Date(Date.UTC(2027, 0, index + 1)).toISOString().slice(0, 10), ...value }));
  const accounts = [
    { portfolioId: "a", daysHeld: 365, dailyValuations: days(365, { savingsPln: 40_000, investmentPln: 90_000, nonExemptPln: 30_000 }), dailyCashFlows: [{ date: "2027-03-01", contributionsPln: 3650, withdrawalsPln: 3650 }] },
    { portfolioId: "b", daysHeld: 100, dailyValuations: days(100, { savingsPln: 0, investmentPln: 20_000, nonExemptPln: 5_000 }), dailyCashFlows: [] },
  ];
  const statutory = calculateOkiTax({ year: 2027, accounts });
  const simulated = calculateOkiYearTax(accounts.map((account) => ({
    daysHeld: account.daysHeld,
    savingsSum: account.dailyValuations.reduce((sum, day) => sum + day.savingsPln, 0),
    investmentSum: account.dailyValuations.reduce((sum, day) => sum + day.investmentPln, 0),
    nonExemptSum: account.dailyValuations.reduce((sum, day) => sum + day.nonExemptPln, 0),
    redepositedPln: account.dailyCashFlows.reduce((sum, flow) => sum + Math.min(flow.contributionsPln, flow.withdrawalsPln), 0),
  })), 0.0085);
  assert.equal(simulated.taxableBasePln, statutory.taxableBasePln);
  assert.equal(simulated.exemptPln, statutory.exemptPln);
  assert.equal(simulated.taxPln, Math.round(statutory.taxPln));
  // 25 000 of savings and 75 000 of the investments are free: 100 000 together.
  assert.equal(simulated.exemptPln, 100_000);
});

test("below the limits there is no tax; foreign shares are taxed from the first złoty", () => {
  const account = (investment, nonExempt) => [{ daysHeld: 10, savingsSum: 0, investmentSum: investment * 10, nonExemptSum: nonExempt * 10, redepositedPln: 0 }];
  assert.equal(calculateOkiYearTax(account(99_000, 0), 0.0085).taxPln, 0);
  assert.equal(calculateOkiYearTax(account(0, 10_000), 0.0085).taxPln, 85);
  assert.equal(calculateOkiYearTax(account(150_000, 10_000), 0.0085).taxPln, 510);
});

test("a loss is deducted from the next five years' income, a loss before 2019 at most half a year", () => {
  const result = applyLossCarryForward([
    { year: 2020, incomePln: 0, lossPln: 1000 },
    { year: 2021, incomePln: 300, lossPln: 0 },
    { year: 2022, incomePln: 900, lossPln: 0 },
    { year: 2026, incomePln: 500, lossPln: 0 },
  ]);
  assert.deepEqual(result.get(2021), { deductedPln: 300, taxableIncomePln: 0 });
  assert.deepEqual(result.get(2022), { deductedPln: 700, taxableIncomePln: 200 });
  const old = applyLossCarryForward([{ year: 2017, incomePln: 0, lossPln: 1000 }, { year: 2018, incomePln: 900, lossPln: 0 }, { year: 2019, incomePln: 900, lossPln: 0 }]);
  assert.deepEqual(old.get(2018), { deductedPln: 500, taxableIncomePln: 400 });
  assert.deepEqual(old.get(2019), { deductedPln: 500, taxableIncomePln: 400 });
  const late = applyLossCarryForward([{ year: 2020, incomePln: 0, lossPln: 1000 }, { year: 2026, incomePln: 800, lossPln: 0 }]);
  assert.deepEqual(late.get(2026), { deductedPln: 0, taxableIncomePln: 800 }, "the sixth year is too late");
});

const sale = (id, kind, saleDate, salePrice, purchasePrice, extra = {}) => ({
  id, assetKey: id, name: id, symbol: id, kind, transactionKind: "sale", quantity: 10, salePrice, saleDate, feePln: 0, marketCurrency: "PLN", provider: "catalog",
  realizedInvestedPln: 0, realizedProceedsPln: 0, realizedProfitLossPln: 0, createdAt: `${saleDate}T00:00:00.000Z`,
  allocations: [{ lotId: `${id}-lot`, quantity: 10, purchaseDate: "2023-01-10", purchasePrice, purchaseCurrency: "PLN", allocatedBuyFeePln: 0, investedPln: 0 }],
  ...extra,
});

test("Belka year by year: losses carried, dividends less foreign tax, interest, and what OKI cannot hold left out", () => {
  const portfolio = {
    id: "p1", name: "Test", accountType: "STANDARD", assets: [
      { id: "open1", name: "Open", symbol: "OPEN", kind: "stock", quantity: 5, purchasePrice: 100, purchaseCurrency: "PLN", purchaseDate: "2024-02-01", marketCurrency: "PLN", latestPrice: 140, feePln: 0, provider: "catalog", createdAt: "2024-02-01T00:00:00.000Z" },
      { id: "coin", name: "Coin", symbol: "BTC", kind: "crypto", quantity: 1, purchasePrice: 100, purchaseCurrency: "PLN", purchaseDate: "2024-02-01", marketCurrency: "PLN", latestPrice: 900, feePln: 0, provider: "coingecko", createdAt: "2024-02-01T00:00:00.000Z" },
    ],
    sales: [
      sale("loss", "stock", "2023-06-01", 60, 100),
      sale("gain", "stock", "2024-06-01", 200, 100),
      sale("coin-sale", "crypto", "2024-07-01", 900, 100),
      sale("cfd", "stock", "2024-07-01", 900, 100, { instrumentType: "CFD" }),
    ],
    operations: [
      { id: "i1", operationType: "INTEREST", amount: 100, currency: "PLN", date: "2024-03-01", exchangeRate: 1, metadata: {} },
      { id: "c1", operationType: "COUPON", amount: 500, currency: "PLN", date: "2024-03-01", exchangeRate: 1, metadata: { legacySource: "realizedAdjustment" } },
    ],
    realizedAdjustments: [],
  };
  const dividends = new Map([["p1", [
    { id: "d1", paymentDate: "2024-05-10", currency: "USD", grossAmount: 100, withholdingTax: 15, domesticTax: 0, country: "US", grossAmountPln: 400 },
    { id: "d2", paymentDate: "2024-05-11", currency: "PLN", grossAmount: 200, withholdingTax: 0, domesticTax: 38, country: "PL", grossAmountPln: 200 },
  ]]]);
  const rateBefore = () => ({ rate: 4, rateDate: "2024-05-09" });
  const result = calculateOkiBelka({ portfolios: [portfolio], dividendsByPortfolio: dividends, years: [2023, 2024], today: "2024-12-01", rateBefore });
  assert.deepEqual(result.byYear.get(2023), { securitiesPln: 0, lossDeductedPln: 0, dividendsPln: 0, interestPln: 0, bondsPln: 0 });
  // 2024: gain 1000 less the 2023 loss of 400 = 600, 19% = 114. Dividends: 400 gross: 76 less 60 = 16, plus 38 on 200 zł.
  assert.deepEqual(result.byYear.get(2024), { securitiesPln: 114, lossDeductedPln: 400, dividendsPln: 54, interestPln: 19, bondsPln: 0 });
  // Selling the open shares today: 5 × 40 = 200 more income, 19% = 38. The coin is not counted.
  assert.deepEqual(result.unrealized, { gainPln: 200, belkaPln: 38, skippedPositions: 0 });
  assert.deepEqual([...collectOkiBelkaRateNeeds([portfolio], dividends, "2024-12-01").keys()], ["USD"]);
});

test("the history's days become yearly sums: złoty counts within the limit, other money does not", () => {
  const point = (date, value, profit) => ({ date, portfolioValuePln: value, netInvestedPln: 0, profitLossPln: profit });
  const history = {
    points: [point("2025-12-31", 300, 10), point("2026-01-01", 360, 30), point("2026-01-02", 360, 25)],
    dailyBuckets: [
      { date: "2025-12-31", values: { INVESTMENT: 100, "cash:PLN": 200 } },
      { date: "2026-01-01", values: { INVESTMENT: 100, "cash:PLN": 200, NON_EXEMPT: 50, "cash:foreign": 10, NOT_ALLOWED: -5 } },
      { date: "2026-01-02", values: { SAVINGS: 40, INVESTMENT: 300, NOT_ALLOWED: 20 } },
    ],
    externalCashFlows: [
      { date: "2026-01-02", amountPln: 70, kind: "DEPOSIT" },
      { date: "2026-01-02", amountPln: -30, kind: "WITHDRAW" },
    ],
  };
  const years = summarizeOkiHistoryYears(history, true);
  assert.deepEqual(years[1], { year: 2026, daysHeld: 2, savingsSum: 40, investmentSum: 600, nonExemptSum: 60, redepositedPln: 30, valuePln: 360, notAllowedValuePln: 20, endProfitPln: 25 });
  assert.equal(years[0].investmentSum, 300);
  assert.equal(summarizeOkiHistoryYears(history, false)[1].redepositedPln, 0, "without cash a trade is not money paid in again");
});

test("the page is reachable, explains itself and reads only the account's own portfolios", async () => {
  const read = (file) => readFile(`src/${file}`, "utf8");
  assert.match(await read("components/AppWorkspaceShell.tsx"), /href: "\/tools\/oki", label: "Symulacja OKI"/);
  assert.match(await read("lib/page-help.ts"), /\n {2}oki: \[/);
  const route = await read("app/api/oki-simulation/route.ts");
  assert.match(route, /isSameOriginMutation\(request\)/);
  assert.match(route, /accountData\.portfolios/);
  assert.doesNotMatch(route, /payload\.(assets|sales|operations)/);
  // The history without the option is unchanged: the parts are added only when asked for.
  const history = await read("lib/server/portfolio-history.ts");
  assert.match(history, /if \(bucketOfSegment\) addToBucket\(date, bucketOfSegment\(segment\.id\), convertedValue\);/);
  assert.match(history, /\.\.\.\(bucketOfSegment \? \{ dailyBuckets/);
});
