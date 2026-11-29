import assert from "node:assert/strict";
import test from "node:test";
import * as history from "../src/lib/server/portfolio-history.ts";

// 29.11.2026: the chart showed another value, capital and result than the current view. Two causes:
// a result imported from the broker was added to the profit although its money was already in the
// cash, and an open CFD was counted like a bought share (its whole contract as value and capital).
// All figures here are made up. The CFD has no checked quote source, so nothing is fetched.

const account = { id: "p:account:cash:PLN", portfolioId: "p", name: "Gotówka PLN", kind: "cash", currency: "PLN", isDefault: true, metadata: {}, createdAt: "", updatedAt: "" };
const operation = (id, operationType, date, amount, extra = {}) => ({
  id, portfolioId: "p", accountId: account.id, assetId: null, operationType, quantity: null, price: null,
  currency: "PLN", exchangeRate: 1, fee: 0, tax: 0, amount, date, notes: "", createdAt: `${date}T10:00:00.000Z`, updatedAt: `${date}T10:00:00.000Z`,
  ...extra, metadata: { cashImpact: true, kind: "cash", ...extra.metadata },
});
const saved = (id, date, amount, extra = {}) => ({
  id, amount, currency: "PLN", amountPlnSnapshot: amount, date, source: "broker-import", createdAt: `${date}T10:00:00.000Z`, ...extra,
});
// 2 lots × contract size 10, opened at 100, quoted now at 101.5: result 30, contract value 2 030.
const openCfd = {
  id: "cfd-lot", kind: "stock", instrumentType: "CFD", symbol: "TESTCFD", name: "Test CFD", quantity: 2, contractMultiplier: 10,
  purchaseDate: "2026-03-10", purchasePrice: 100, latestPrice: 101.5, purchaseCurrency: "PLN", purchasePriceCurrency: "PLN",
  marketCurrency: "PLN", feePln: 0, provider: "manual", createdAt: "2026-03-10T10:00:00.000Z",
};
const operations = [
  operation("in", "DEPOSIT", "2026-03-02", 5_000),
  // A closed CFD: the broker's cash row, and below it the same result saved for the current view.
  operation("close", "CUSTOM", "2026-03-05", 300, { metadata: { importKey: "xtb:close:1" } }),
];

test("a result that is already in the cash is not added to the profit again; an open CFD adds only its result", async () => {
  const built = await history.buildPortfolioHistory({
    assets: [openCfd], sales: [], accounts: [account], operations,
    realizedAdjustments: [saved("a1", "2026-03-05", 300, { importKey: "xtb:close:1:result" })],
  });
  const last = built.points.at(-1);
  assert.equal(last.portfolioValuePln, 5_330, "cash 5 300 + the CFD's result 30, not its contract of 2 030");
  assert.equal(last.netInvestedPln, 5_000, "only the deposit is capital");
  assert.equal(last.profitLossPln, 330, "300 closed + 30 open, each once");
  const closed = built.points.find((point) => point.date === "2026-03-05");
  assert.equal(closed.profitLossPln, 300);
  // Before its quote is known (no checked source) the CFD neither adds money nor loses it.
  assert.equal(built.points.find((point) => point.date === "2026-03-10").portfolioValuePln, 5_300);
});

test("results the cash does not hold are still added", async () => {
  const built = await history.buildPortfolioHistory({
    assets: [], sales: [], accounts: [account], operations: [operations[0]],
    // Entered by hand, and an import whose cash row does not move money.
    realizedAdjustments: [saved("m1", "2026-03-04", 40, { source: "manual" }), saved("a2", "2026-03-06", 25, { importKey: "xtb:unmatched:2:result" })],
  });
  assert.equal(built.points.at(-1).profitLossPln, 65);
});

test("which saved results count as booked in cash", () => {
  const row = (extra) => operation("r1", "CUSTOM", "2026-03-05", 10, extra);
  const events = (adjustments, rows, sales = []) => Object.fromEntries(history.buildAdjustmentEvents(adjustments, rows, sales));
  // Linked by the import key, or by the cash row's own id when the file gave no key.
  assert.deepEqual(events([saved("x", "2026-03-05", 10, { importKey: "k:result" })], [row({ metadata: { importKey: "k" } })]), {});
  assert.deepEqual(events([saved("x", "2026-03-05", 10, { importKey: "r1:result" })], [row({})]), {});
  assert.deepEqual(events([saved("x", "2026-03-05", 10, { importKey: "k:result" })], [row({ metadata: { importKey: "k", cashImpact: false } })]), { "2026-03-05": 10 });
  assert.deepEqual(events([saved("x", "2026-03-05", 10, { importKey: "other:result" })], [row({ metadata: { importKey: "k" } })]), { "2026-03-05": 10 });
  // A sold CFD or short with no cash row: its result is nowhere else.
  const sale = (extra) => ({ id: "s1", saleDate: "2026-03-07", realizedProfitLossPln: -12, ...extra });
  assert.deepEqual(events([], [], [sale({ instrumentType: "CFD" })]), { "2026-03-07": -12 });
  assert.deepEqual(events([], [], [sale({ positionDirection: "SHORT" })]), { "2026-03-07": -12 });
  assert.deepEqual(events([], [], [sale({ instrumentType: "STOCK" })]), {});
  assert.deepEqual(events([], [operation("o", "SELL", "2026-03-07", 5, { metadata: { saleId: "s1" } })], [sale({ instrumentType: "CFD" })]), {});
});

test("a CFD or a short is never capital", () => {
  const lot = { allocations: [{ lotId: "l1", quantity: 1, purchaseDate: "2026-03-03", purchasePrice: 500, purchaseCurrency: "PLN", allocatedBuyFeePln: 0, symbol: "TESTCFD", kind: "stock", instrumentType: "CFD" }] };
  const events = history.buildBuyCashflowEvents(
    [openCfd, { ...openCfd, id: "short-lot", instrumentType: "STOCK", positionDirection: "SHORT" }],
    [{ id: "s1", saleDate: "2026-03-08", symbol: "TESTCFD", kind: "stock", instrumentType: "CFD", realizedInvestedPln: 500, ...lot }],
    new Map(), []).events;
  assert.equal(events.size, 0);
});

// Found in a production-build run: prices are left out of history requests, and the combined view
// reads an older stored one. Only a CFD without any quote source keeps its price.
test("the browser sends no live prices, except the file price of a CFD without a quote source", async () => {
  const { createPortfolioHistoryRequestDescriptor } = await import("../src/lib/portfolio-history-client-cache.ts");
  const assets = [openCfd, { ...openCfd, id: "nq", symbol: "US100" }, { ...openCfd, id: "share", instrumentType: "STOCK" }];
  const { payload } = createPortfolioHistoryRequestDescriptor({ userId: "u", refreshRevision: 0, payload: { assets, sales: [], realizedAdjustments: [] } });
  assert.deepEqual(payload.assets.map((asset) => asset.latestPrice), [101.5, undefined, undefined]);
});

test("a CFD with a quote history is priced from it, not from a stored price", async () => {
  const source = await (await import("node:fs/promises")).readFile(new URL("../src/lib/server/portfolio-history.ts", import.meta.url), "utf8");
  assert.match(source, /const filePrice = date === today && !historyPoints\.length \? segment\.resultOnly\?\.filePrice : undefined;/);
});

test("the sources of the result list an imported result once", async () => {
  const { buildProfitBreakdown } = await import("../src/lib/profit-breakdown.ts");
  const portfolio = {
    id: "p", assets: [], sales: [], accounts: [account], instruments: [],
    realizedAdjustments: [saved("a1", "2026-03-05", 300, { importKey: "xtb:close:1:result" }), saved("a3", "2026-03-06", -7, { importKey: "fee-row:result" })],
    operations: [...operations, operation("fee-row", "FEE", "2026-03-06", 7), operation("own-fee", "FEE", "2026-03-07", 2)],
  };
  const breakdown = buildProfitBreakdown({ portfolios: [portfolio], fxRates: { PLN: 1 }, flowsProfitLossPln: 291 });
  assert.deepEqual(Object.fromEntries(breakdown.sources.map((item) => [item.key, item.amountPln])), { "manual-results": 293, "cash-fees": -2 });
});
