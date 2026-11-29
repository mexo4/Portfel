import assert from "node:assert/strict";
import test from "node:test";
import * as history from "../src/lib/server/portfolio-history.ts";
import { getPortfolioInstrumentId } from "../src/lib/operation-engine.ts";
import { buildCalendarResultAmounts } from "../src/lib/portfolio-risk-analytics.ts";

// 29.11.2026: the periods page was empty. Any sale without its own cash row marked the returns as
// incomplete, and a sold CFD never has one. All figures here are made up.

const sale = (extra = {}) => ({
  id: "s1", saleDate: "2026-03-09", symbol: "TEST.PL", kind: "stock", quantity: 10,
  realizedInvestedPln: 1_000, realizedProfitLossPln: 150, allocations: [], ...extra,
});
const cashSell = (extra = {}) => ({
  id: "op-1", portfolioId: "p", operationType: "SELL", assetId: getPortfolioInstrumentId("p", sale()), quantity: 10,
  date: "2026-03-09", metadata: { cashImpact: true }, ...extra,
});

test("a sold CFD or short has no cash row by design and hides nothing", () => {
  for (const extra of [{ instrumentType: "CFD" }, { positionDirection: "SHORT" }]) {
    const flows = history.buildBuyCashflowEvents([], [sale(extra)], new Map(), []);
    assert.equal(flows.hasUnmirroredSale, false);
    assert.equal(flows.salesWithoutCashRecord, 0);
    assert.equal(flows.events.size, 0);
  }
});

test("a cash row that names no sale is matched by instrument, day and quantity", () => {
  const flows = history.buildBuyCashflowEvents([], [sale()], new Map(), [cashSell()]);
  assert.equal(flows.hasUnmirroredSale, false);
  assert.equal(flows.salesWithoutCashRecord, 0);
  assert.equal(flows.events.size, 0, "the money is in the cash, nothing leaves the portfolio");
});

test("a leftover cash row of the instrument on another day keeps the returns withheld", () => {
  const flows = history.buildBuyCashflowEvents([], [sale()], new Map(), [cashSell({ date: "2026-03-11" })]);
  assert.equal(flows.hasUnmirroredSale, true);
  assert.equal(flows.events.get("2026-03-09"), -1_000);
});

test("a sold CFD without a cash row keeps its result and marks nothing", async () => {
  const account = { id: "p:account:cash:PLN", portfolioId: "p", name: "Gotówka PLN", kind: "cash", currency: "PLN", isDefault: true, metadata: {}, createdAt: "", updatedAt: "" };
  const deposit = {
    id: "in", portfolioId: "p", accountId: account.id, assetId: null, operationType: "DEPOSIT", quantity: null, price: null,
    currency: "PLN", exchangeRate: 1, fee: 0, tax: 0, amount: 500, date: "2026-03-02", notes: "", createdAt: "2026-03-02T10:00:00.000Z",
    updatedAt: "2026-03-02T10:00:00.000Z", metadata: { cashImpact: true, kind: "cash" },
  };
  const built = await history.buildPortfolioHistory({
    assets: [], accounts: [account], operations: [deposit], realizedAdjustments: [],
    // A CFD without a quote source, so that nothing is fetched; its lot is bought and sold on one day.
    sales: [sale({
      instrumentType: "CFD", symbol: "TESTCFD", marketCurrency: "PLN", salePrice: 115, createdAt: "2026-03-09T10:00:00.000Z",
      allocations: [],
    })],
  });
  assert.equal(built.points.at(-1).profitLossPln, 150);
  assert.equal(built.salesWithoutCashRecord, undefined);
  assert.doesNotMatch(built.twrStatusReason ?? "", /sprzeda/i);
});

test("a sale the ledger knows nothing about keeps its result in the profit", async (t) => {
  // No quote source answers here: the days before the sale are valued at the purchase price.
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 404 }));
  const built = await history.buildPortfolioHistory({
    assets: [], accounts: [], operations: [], realizedAdjustments: [],
    sales: [sale({
      symbol: "ZZTEST.PL", name: "Test", marketCurrency: "PLN", salePrice: 115, provider: "manual", createdAt: "2026-03-09T10:00:00.000Z",
      allocations: [{ lotId: "l1", quantity: 10, purchaseDate: "2026-03-02", purchasePrice: 100, purchaseCurrency: "PLN", allocatedBuyFeePln: 0, symbol: "ZZTEST.PL", name: "Test", kind: "stock", marketCurrency: "PLN", provider: "manual" }],
    })],
  });
  const last = built.points.at(-1);
  assert.equal(last.portfolioValuePln, 0);
  assert.equal(last.netInvestedPln, -150, "1 000 put in, 1 150 taken out");
  assert.equal(last.profitLossPln, 150);
  assert.equal(built.salesWithoutCashRecord, 1);
});

const point = (date, profitLossPln) => ({ date, profitLossPln, portfolioValuePln: 1_000 + profitLossPln, netInvestedPln: 1_000, timeWeightedReturnPercent: null });
const points = [point("2025-12-30", 10), point("2025-12-31", 40), point("2026-01-02", 25), point("2026-01-30", 100), point("2026-02-27", 70)];

test("the monthly results in money add up to the total profit", () => {
  const months = buildCalendarResultAmounts(points, "MAX");
  assert.deepEqual(months.map(({ year, month, amount }) => [year, month, amount]), [[2025, 12, 40], [2026, 1, 60], [2026, 2, -30]]);
  assert.equal(months.reduce((total, item) => total + item.amount, 0), 70);
});

test("a shorter range counts from the last point before it", () => {
  assert.deepEqual(buildCalendarResultAmounts(points, "YTD").map((item) => item.amount), [60, -30]);
  assert.deepEqual(buildCalendarResultAmounts([], "MAX"), []);
});
