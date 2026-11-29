import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { addDeposits, applyCashFreeMode, findCashShortfalls, findHistoricalShortfalls, getCashMode, getLedgerOperations, getOtherCashBalances, isOnlyRemoval, withCashMode } from "../src/lib/cash-mode.ts";
import { calculateCashBalances } from "../src/lib/operation-engine.ts";
import * as history from "../src/lib/server/portfolio-history.ts";

// 29.11.2026: Mexo let a purchase take the cash below zero. Each portfolio now tracks cash (and
// refuses to run short) or keeps none (a purchase is money paid in, a sale money taken out).
// All figures here are made up.

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const account = (currency) => ({ id: `p:account:${currency === "PLN" ? "cash" : "currency"}:${currency}`, portfolioId: "p", name: currency, kind: currency === "PLN" ? "cash" : "currency", currency, isDefault: true, metadata: { defaultCashAccount: true }, createdAt: "", updatedAt: "" });
const op = (id, operationType, date, amount, extra = {}) => ({
  id, portfolioId: "p", accountId: account(extra.currency ?? "PLN").id, assetId: null, operationType, quantity: null, price: null,
  currency: "PLN", exchangeRate: 1, fee: 0, tax: 0, amount, date, notes: "", createdAt: `${date}T10:00:00.000Z`, updatedAt: `${date}T10:00:00.000Z`,
  ...extra, metadata: { kind: "cash", cashImpact: true, ...extra.metadata },
});

const deposit = op("d1", "DEPOSIT", "2026-03-02", 1_000);
const buy = (id, date, amount) => op(id, "BUY", date, amount);

test("a portfolio from before the choice existed has no mode and keeps its operations as they are", () => {
  assert.equal(getCashMode({ metadata: {} }), "unset");
  assert.equal(getCashMode({ metadata: { cashMode: "something" } }), "unset");
  const portfolio = { metadata: {}, operations: [deposit] };
  assert.equal(getLedgerOperations(portfolio), portfolio.operations);
  assert.equal(getCashMode(withCashMode({ ...portfolio, id: "p" }, "tracked")), "tracked");
});

test("a purchase covered by the cash is let through; one that is not names what is missing", () => {
  assert.deepEqual(findCashShortfalls([deposit], [deposit, buy("b1", "2026-03-05", 1_000)]), []);
  const [shortfall] = findCashShortfalls([deposit], [deposit, buy("b1", "2026-03-05", 1_250.5)]);
  assert.deepEqual(shortfall, { currency: "PLN", date: "2026-03-05", amount: 250.5, shortOn: "2026-03-05", balanceBefore: 1_000 });
});

test("the balance is checked on every later day too, not only on the day of the purchase", () => {
  // The money is there on 3 March, but spending it then leaves a later withdrawal uncovered.
  const before = [deposit, op("w", "WITHDRAW", "2026-03-20", 800)];
  const [shortfall] = findCashShortfalls(before, [...before, buy("b1", "2026-03-03", 500)]);
  assert.deepEqual([shortfall.date, shortfall.shortOn, shortfall.amount], ["2026-03-03", "2026-03-20", 300]);
  // Money that arrives later does not pay for an earlier purchase.
  const [early] = findCashShortfalls([deposit], [deposit, buy("b2", "2026-02-27", 100)]);
  assert.deepEqual([early.shortOn, early.amount], ["2026-02-27", 100]);
});

test("each currency is counted by itself, over all its accounts", () => {
  const eur = op("d-eur", "DEPOSIT", "2026-03-02", 100, { currency: "EUR" });
  const shortfalls = findCashShortfalls([deposit, eur], [deposit, eur, op("b", "BUY", "2026-03-04", 150, { currency: "EUR" })]);
  assert.deepEqual(shortfalls.map((item) => [item.currency, item.amount]), [["EUR", 50]]);
  // A deposit on another account of the same currency covers the purchase.
  const broker = op("d-broker", "DEPOSIT", "2026-03-02", 500, { accountId: "p:account:broker:PLN" });
  assert.deepEqual(findCashShortfalls([deposit, broker], [deposit, broker, buy("b", "2026-03-04", 1_400)]), []);
});

test("a portfolio already short may still be repaired, but not taken further down", () => {
  const short = [buy("old", "2026-01-10", 300), deposit];
  assert.deepEqual(findCashShortfalls(short, [...short, op("fix", "DEPOSIT", "2026-01-10", 100)]), []);
  assert.deepEqual(findCashShortfalls(short, [...short, buy("later", "2026-03-10", 200)]), [], "after the deposit there is money for it");
  const [deeper] = findCashShortfalls(short, [...short, buy("worse", "2026-01-11", 50)]);
  assert.equal(deeper.amount, 350);
});

test("removing a deposit that later purchases rest on is a removal: no deposit is offered for it", () => {
  const before = [deposit, buy("b1", "2026-03-05", 900)];
  const after = [before[1]];
  assert.equal(findCashShortfalls(before, after)[0].amount, 900);
  assert.equal(isOnlyRemoval(before, after), true);
  assert.equal(isOnlyRemoval(before, [...before, buy("b2", "2026-03-06", 200)]), false);
  assert.equal(isOnlyRemoval(before, [{ ...deposit, amount: 10 }, before[1]]), false, "a changed amount is not a removal");
});

test("the offered deposits cover the change, and the history that already runs short", () => {
  const portfolio = { id: "p", accounts: [account("PLN")], operations: [deposit, buy("b1", "2026-03-05", 1_200)], metadata: {} };
  let next = 0;
  const fixed = addDeposits(portfolio, findCashShortfalls([deposit], portfolio.operations), () => `auto-${next++}`);
  assert.deepEqual(calculateCashBalances(fixed.operations, fixed.accounts), []);
  assert.equal(fixed.operations.at(-1).metadata.addedForShortfall, true);
  assert.equal(fixed.operations.at(-1).date, "2026-03-05");

  const history3 = [buy("a", "2026-01-05", 100), buy("b", "2026-02-05", 40.005), deposit, buy("c", "2026-04-05", 1_001)];
  assert.deepEqual(findHistoricalShortfalls(history3).map((item) => [item.date, item.amount]), [["2026-01-05", 100], ["2026-02-05", 40.01], ["2026-04-05", 1]]);
  const repaired = addDeposits({ id: "p", accounts: [], operations: history3 }, findHistoricalShortfalls(history3), () => `auto-${next++}`);
  assert.deepEqual(findHistoricalShortfalls(repaired.operations), []);
  assert.ok(repaired.accounts.some((item) => item.currency === "PLN"), "the cash account is created when missing");
});

test("cash in another currency is pointed out, so it can be exchanged instead", () => {
  const portfolio = { id: "p", accounts: [account("PLN"), account("EUR")], operations: [deposit, op("e", "DEPOSIT", "2026-03-02", 40, { currency: "EUR" })] };
  assert.deepEqual(getOtherCashBalances(portfolio, [{ currency: "EUR" }]), [{ currency: "PLN", amount: 1_000 }]);
});

const without = [
  deposit,
  buy("b1", "2026-03-04", 600),
  op("s1", "SELL", "2026-03-10", 700),
  op("div", "DIVIDEND", "2026-03-11", 25),
  op("fee", "FEE", "2026-03-12", 5),
  op("conv", "CONVERSION", "2026-03-13", 40, { metadata: { targetAccountId: account("EUR").id, targetCurrency: "EUR", targetAmount: 9 } }),
  op("out", "WITHDRAW", "2026-03-14", 100),
];

test("without cash every balance stays zero, and applying the mode twice changes nothing", () => {
  const ledger = applyCashFreeMode(without);
  assert.deepEqual(calculateCashBalances(ledger, [account("PLN"), account("EUR")]), []);
  assert.deepEqual(applyCashFreeMode(ledger).map((item) => item.id).sort(), ledger.map((item) => item.id).sort());
  assert.equal(without.length, 7, "the stored operations are left alone");
  // A purchase is money paid in; a sale and a dividend money taken out. Typed deposits do not count.
  const mirrors = ledger.filter((item) => item.metadata.cashModeMirror);
  assert.deepEqual(mirrors.filter((item) => item.id.startsWith("b1:")).map((item) => [item.operationType, item.amount]), [["DEPOSIT", 600]]);
  assert.deepEqual(mirrors.filter((item) => item.id.startsWith("s1:")).map((item) => item.operationType), ["WITHDRAW"]);
  assert.deepEqual(mirrors.filter((item) => item.id.startsWith("div:")).map((item) => item.operationType), ["WITHDRAW"]);
  assert.equal(ledger.find((item) => item.id === "d1").metadata.cashImpact, false);
});

test("the history of a portfolio without cash: capital is what the trades put in, for XIRR as well", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 404 }));
  // A lot bought and sold before cash rows existed, and a deposit typed by hand.
  const built = await history.buildPortfolioHistory({
    cashMode: "off", assets: [], accounts: [account("PLN")], operations: [deposit], realizedAdjustments: [],
    sales: [{
      id: "s1", saleDate: "2026-03-09", symbol: "ZZTEST.PL", name: "Test", kind: "stock", quantity: 10, marketCurrency: "PLN", salePrice: 115, provider: "manual",
      realizedInvestedPln: 1_000, realizedProfitLossPln: 150, createdAt: "2026-03-09T10:00:00.000Z",
      allocations: [{ lotId: "l1", quantity: 10, purchaseDate: "2026-03-03", purchasePrice: 100, purchaseCurrency: "PLN", allocatedBuyFeePln: 0, symbol: "ZZTEST.PL", name: "Test", kind: "stock", marketCurrency: "PLN", provider: "manual" }],
    }],
  });
  const last = built.points.at(-1);
  assert.deepEqual([last.portfolioValuePln, last.netInvestedPln, last.profitLossPln], [0, -150, 150]);
  assert.deepEqual(built.externalCashFlows.map((flow) => [flow.date, flow.amountPln, flow.kind]), [["2026-03-03", 1_000, "DEPOSIT"], ["2026-03-09", -1_150, "WITHDRAW"]]);
  assert.equal(built.salesWithoutCashRecord, undefined);
  assert.equal(built.cashShortfallSince, undefined);
});

test("every way to spend money goes through the check, and imports do not", async () => {
  const app = await source("src/components/PortfolioApp.tsx");
  // The cash page, dividends, recurring operations and edits save through one function.
  assert.match(app, /const approved = await approveCash\(currentTarget, \{ \.\.\.currentTarget, \.\.\.nextPortfolio \}\);\s+if \(!approved\) throw new CashDeclinedError\(\);/);
  // A purchase, a bond purchase, a bond swap and undoing a sale.
  assert.equal(app.match(/await approveCash\(currentTarget, nextPortfolio\)/g).length, 3);
  assert.match(app, /await approveCash\(activePortfolioForEngine, portfolioWithoutSaleCash\)/);
  const importStart = app.indexOf("const handleImportBrokerOperations");
  assert.doesNotMatch(app.slice(importStart, app.indexOf("const handleAddRealizedAdjustment")), /approveCash/);
  // Closing a position is never refused: a loss is a fact, not a choice.
  const sellStart = app.indexOf("const handleSellAsset = async");
  assert.doesNotMatch(app.slice(sellStart, importStart), /approveCash/);
});

test("the mode of a history request comes from the stored portfolio", async () => {
  const route = await source("src/app/api/portfolio-history/route.ts");
  assert.match(route, /cashMode: getCashMode\(corePortfolio\),/);
  assert.doesNotMatch(route, /payload\.cashMode/);
});
