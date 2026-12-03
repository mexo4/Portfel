import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

for (const name of ["DATABASE_URL", "POSTGRES_CA_CERT_PATH", "POSTGRES_CA_CERT_BASE64"]) delete process.env[name];

const { getGroupedPortfolioAssets, getPortfolioSummary, aggregatePortfolioSummaries, getOpenTotalsAtCostBase } = await import("../src/lib/portfolio-engine.ts");
const { createBaseRateLookup, getBaseRateHistoryFrom, isValidHistoryRequest } = await import("../src/lib/base-rate-history.ts");

// 3.12.2026: in a view in dollars or euros the result since purchase was the złoty result converted
// at today's rate, so its percent was the same in every currency. Made-up lots and rates only.
const lot = (overrides = {}) => ({ id: "l1", name: "Alfa", symbol: "ALF", kind: "stock", positionDirection: "LONG", quantity: 10, purchaseDate: "2026-01-05", purchasePrice: 100, latestPrice: 110, purchaseCurrency: "USD", purchasePriceCurrency: "USD", marketCurrency: "USD", purchaseFxRateToPln: 4, provider: "yahoo", feePln: 0, createdAt: "", ...overrides });
const today = { PLN: 1, USD: 3.6, EUR: 4.2 };

test("a purchase priced in the view's currency costs what it cost then, so dollars and złoty differ", () => {
  const [inDollars] = getGroupedPortfolioAssets([lot()], today, "USD");
  // 1000 USD paid, 1100 USD now: +10% in dollars.
  assert.deepEqual([inDollars.costBasisBase, inDollars.profitLossBase, inDollars.profitLossPercent], [1000, 100, 10]);
  const [inZloty] = getGroupedPortfolioAssets([lot()], today, "PLN");
  // 4000 zł paid at 4.00, 3960 zł now at 3.60: −1% in złoty.
  assert.deepEqual([inZloty.costBasisBase, inZloty.profitLossBase, inZloty.profitLossPercent], [4000, -40, -1]);
});

test("a purchase in another currency takes the view currency's rate of its own day", () => {
  const plnLot = lot({ symbol: "XYZ.PL", purchaseCurrency: "PLN", purchasePriceCurrency: "PLN", marketCurrency: "PLN", purchaseFxRateToPln: undefined, purchasePrice: 40, latestPrice: 40 });
  const lookup = createBaseRateLookup([{ date: "2026-01-02", rate: 4 }, { date: "2026-01-07", rate: 3.9 }]);
  const [withHistory] = getGroupedPortfolioAssets([plnLot], today, "USD", undefined, lookup);
  // 400 zł paid on 5.01 when the dollar cost 4.00 (the table of 2.01): 100 USD; now 400 / 3.6 = 111.11 USD.
  assert.equal(withHistory.costBasisBase, 100);
  assert.equal(withHistory.profitLossPercent, 11.11, "the złoty's rise against the dollar is a gain in dollars");
  const [withoutHistory] = getGroupedPortfolioAssets([plnLot], today, "USD");
  assert.equal(withoutHistory.profitLossPercent, 0, "without the past rates, today's rate as before");
  // Fees paid in złoty are costed at the same day's rate.
  const [withFee] = getGroupedPortfolioAssets([{ ...plnLot, feePln: 8 }], today, "USD", undefined, lookup);
  assert.equal(withFee.costBasisBase, 102);
});

test("the summary and the all-portfolios view use the same cost", () => {
  const summary = getPortfolioSummary([lot()], [], [], today, "USD", [], undefined);
  assert.deepEqual([summary.totalInvested, summary.openProfitLoss, summary.combinedProfitLoss], [1000, 100, 100]);
  assert.equal(summary.totalInvestedPln, 4000, "the złoty totals stay as they were");
  const aggregate = aggregatePortfolioSummaries([summary], today, "USD", getOpenTotalsAtCostBase([lot()], today, "USD"));
  assert.deepEqual([aggregate.totalInvested, aggregate.totalProfitLoss], [1000, 100]);
  const inZloty = getPortfolioSummary([lot()], [], [], today, "PLN");
  assert.deepEqual([inZloty.totalInvested, inZloty.openProfitLoss], [4000, -40], "the złoty view is unchanged");
});

test("a CFD's return on its deposit shows the currency's move since it was opened", () => {
  // Margin 200 USD (4000 of contract at 1:20) deposited at 4.00 zł; result −40 USD.
  const cfd = lot({ instrumentType: "CFD", contractMultiplier: 20, leverage: 20, quantity: 0.01, purchasePrice: 20000, latestPrice: 19800 });
  const [inDollars] = getGroupedPortfolioAssets([cfd], today, "USD");
  assert.equal(inDollars.marginReturnPercent, -20);
  const [inZloty] = getGroupedPortfolioAssets([cfd], today, "PLN");
  // Deposited 800 zł; now (200 − 40) × 3.6 = 576 zł: −28%.
  assert.equal(inZloty.marginReturnPercent, -28);
  assert.equal(getGroupedPortfolioAssets([{ ...cfd, leverage: undefined }], today, "PLN")[0].marginReturnPercent, undefined);
});

test("the past rates are asked for from a week before the earliest purchase, and looked up by day", () => {
  assert.equal(getBaseRateHistoryFrom([{ purchaseDate: "2026-03-10" }, { purchaseDate: "2025-01-08T10:00:00.000Z" }]), "2025-01-01");
  assert.equal(getBaseRateHistoryFrom([{ purchaseDate: "2001-05-01" }]), "2002-01-02");
  assert.equal(getBaseRateHistoryFrom([]), null);
  const lookup = createBaseRateLookup([{ date: "2026-01-07", rate: 3.9 }, { date: "2026-01-02", rate: 4 }]);
  assert.equal(lookup("2026-01-02"), 4);
  assert.equal(lookup("2026-01-06"), 4, "a day without a table takes the one before");
  assert.equal(lookup("2026-12-31"), 3.9);
  assert.equal(lookup("2025-12-31"), undefined);
  assert.equal(createBaseRateLookup([]), undefined);
  assert.equal(isValidHistoryRequest("USD", "2025-01-01", "2026-12-03"), true);
  for (const [code, from] of [["PLN", "2025-01-01"], ["usd", "2025-01-01"], ["USD", "2025-02-30"], ["USD", "1999-01-01"], ["USD", "2027-01-01"]]) {
    assert.equal(isValidHistoryRequest(code, from, "2026-12-03"), false, `${code} ${from}`);
  }
});

test("the app loads the past rates only for a view in another currency, and the route needs a sign-in", async () => {
  const app = await readFile(new URL("../src/components/PortfolioApp.tsx", import.meta.url), "utf8");
  assert.match(app, /const baseRateHistoryFrom = activeBaseCurrency !== "PLN" \? getBaseRateHistoryFrom\(viewedAssets\) : null;/);
  assert.match(app, /getGroupedPortfolioAssets\(assets, fxRates, activeBaseCurrency, previousFxRates, baseRateAt\)/);
  const route = await readFile(new URL("../src/app/api/fx/history/route.ts", import.meta.url), "utf8");
  assert.match(route, /getCurrentAuthenticatedUser\(\)/);
});

test("the result since purchase splits into the price's move, the currency's move and the fees", () => {
  // 10 × 100 USD bought at 4.00 zł with a 10 zł fee, now 110 USD at 3.60 zł.
  const [group] = getGroupedPortfolioAssets([lot({ feePln: 10 })], today, "PLN");
  // Price: 10 × 10 USD × 4.00 = 400 zł; currency: 10 × 110 × (3.60 − 4.00) = −440 zł; fee −10 zł.
  assert.deepEqual(group.resultSplit, { price: 400, currency: -440, fees: -10 });
  assert.equal(group.resultSplit.price + group.resultSplit.currency + group.resultSplit.fees, group.profitLossBase);
  const [inDollars] = getGroupedPortfolioAssets([lot({ feePln: 10 })], today, "USD");
  // In its own currency nothing comes from the rate; the fee was 10 / 4.00 = 2.50 USD.
  assert.deepEqual(inDollars.resultSplit, { price: 100, currency: 0, fees: -2.5 });
  const cfd = lot({ instrumentType: "CFD", contractMultiplier: 20, leverage: 20, quantity: 0.01, purchasePrice: 20000, latestPrice: 19800 });
  assert.equal(getGroupedPortfolioAssets([cfd], today, "PLN")[0].resultSplit, undefined, "a CFD has no value to split");
});

test("amounts in another currency have two decimals, prices under one unit keep four", async () => {
  const { formatCurrency } = await import("../src/lib/utils.ts");
  assert.match(formatCurrency(19053.9047, "USD"), /^19\s053,90\sUSD$/);
  assert.match(formatCurrency(-8.5313, "USD"), /^-8,53\sUSD$/);
  assert.match(formatCurrency(0.4567, "USD"), /^0,4567\sUSD$/);
  assert.match(formatCurrency(12345.5, "PLN"), /^12\s345,50\szł$/);
});
