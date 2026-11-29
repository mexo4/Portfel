import assert from "node:assert/strict";
import test from "node:test";
import { buildClassLookup } from "../src/lib/server/portfolio-structure.ts";
import { buildProfitByType } from "../src/lib/portfolio-reports.ts";
import { FALLBACK_FX_RATES } from "../src/lib/constants.ts";

// 29.11.2026: funds an XTB import had saved as shares showed as "Niezweryfikowany typ" in the structure
// over time and as shares in the type report. The held lots were confirmed as ETF by the quote
// provider; an old sold lot with only the generic "stock" made it look like a contradiction.
const held = {
  id: "l1", kind: "stock", symbol: "TESTF.UK", name: "Test World UCITS ETF", instrumentType: "ETF", quantity: 2,
  purchaseDate: "2026-01-05", purchasePrice: 100, purchaseCurrency: "PLN", marketCurrency: "PLN", latestPrice: 110, feePln: 0, provider: "yahoo",
};
const sale = {
  id: "s1", kind: "stock", symbol: "TESTF.UK", name: "TESTF.UK", saleDate: "2026-03-01", marketCurrency: "PLN", provider: "yahoo",
  realizedProfitLossPln: 15, realizedInvestedPln: 100,
  allocations: [{ lotId: "gone", kind: "stock", symbol: "TESTF.UK", name: "TESTF.UK", quantity: 1, purchaseDate: "2026-01-05" }],
};

test("the structure judges a held instrument by its held lots, a sold one by its sales", () => {
  const classOf = buildClassLookup([held], [sale]);
  assert.equal(classOf("stock:TESTF.UK", { kind: "stock", label: "x" }).id, "etf:foreign");
  // Sold in full: only the sale is left to say what it was, as before.
  assert.equal(buildClassLookup([], [sale])("stock:TESTF.UK", { kind: "stock", label: "x" }).id.startsWith("stock"), true);
});

test("the type report puts the fund, its sales and its dividends with the ETFs", () => {
  const portfolio = { id: "p", assets: [held], sales: [sale], realizedAdjustments: [], operations: [], accounts: [], instruments: [] };
  const { rows } = buildProfitByType([portfolio], { ...FALLBACK_FX_RATES, PLN: 1 });
  assert.deepEqual(rows.map((row) => row.key), ["etf"]);
  assert.equal(rows[0].openProfitPln, 20);
  assert.equal(rows[0].realizedProfitPln, 15);
});

test("the report shows a CFD as deposit plus result and counts its return on the deposit", () => {
  const cfd = { ...held, id: "c1", symbol: "TESTCFD", name: "Test CFD", instrumentType: "CFD", quantity: 2, contractMultiplier: 10, leverage: 20, purchasePrice: 100, latestPrice: 101.5 };
  const report = buildProfitByType([{ id: "p", assets: [cfd], sales: [], realizedAdjustments: [], operations: [], accounts: [], instruments: [] }], { ...FALLBACK_FX_RATES, PLN: 1 });
  const [row] = report.rows;
  assert.equal(row.key, "cfd");
  assert.equal(row.valuePln, 30, "the portfolio counts the result");
  assert.equal(row.heldValuePln, 130, "shown: deposit 2 000 / 20 = 100, plus 30");
  assert.equal(row.returnPercent, 30, "30 on a deposit of 100, not on the contract of 2 000");
  const unknown = buildProfitByType([{ id: "p", assets: [{ ...cfd, leverage: undefined }], sales: [], realizedAdjustments: [], operations: [], accounts: [], instruments: [] }], { ...FALLBACK_FX_RATES, PLN: 1 });
  assert.equal(unknown.rows[0].heldValuePln, null);
});
