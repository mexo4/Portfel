import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { classifyInstrument, keepChosenInstrumentType, suggestExchangeProductType } from "../src/lib/instrument-classification.ts";
import { ensurePortfolioCoreModel, setExchangeProductType } from "../src/lib/operation-engine.ts";
import { createInvestmentPortfolio, normalizePortfolioBook } from "../src/lib/portfolio-state.ts";
import { groupEtfListings } from "../src/lib/server/openfigi.ts";

// 30.11.2026: ETCs (gold, silver) can be held as ETCs. The search source marks them like ETFs, so
// the user chooses, with a suggestion from the name. All figures here are made up.

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const identity = { ticker: "TGLD", name: "Test Physical Gold", instrumentType: "ETF", exchangeCode: "LN", figi: "BBG000TEST01", currency: "USD" };

test("a name or a provider's type that says ETC suggests ETC, anything else ETF", () => {
  assert.equal(suggestExchangeProductType("TEST PHYSICAL GOLD ETC"), "ETC");
  assert.equal(suggestExchangeProductType("Test Silver", "ETP", "Exchange Traded Commodity"), "ETC");
  assert.equal(suggestExchangeProductType("TEST-GOLD", "ETP", "Mutual Fund"), "ETF");
  assert.equal(suggestExchangeProductType("Betcoin Fund"), "ETF", "only the whole word");
});

test("quotes and remembered quotes never change the chosen ETF or ETC", () => {
  assert.equal(keepChosenInstrumentType("ETC", "ETF"), "ETC");
  assert.equal(keepChosenInstrumentType("ETC", "STOCK"), "ETC");
  assert.equal(keepChosenInstrumentType("ETF", "ETC"), "ETF");
  assert.equal(keepChosenInstrumentType("ETC", undefined), "ETC");
  assert.equal(keepChosenInstrumentType("ETF", undefined), "ETF");
  assert.equal(keepChosenInstrumentType("STOCK", "ETF"), "ETF");
  assert.equal(keepChosenInstrumentType(undefined, "ETF"), "ETF");
});

test("a verified exchange listing chosen as ETC is reported as ETC, and survives saving", () => {
  assert.equal(classifyInstrument({ kind: "etf", instrumentType: "ETC", instrumentIdentity: identity }), "etc");
  assert.equal(classifyInstrument({ kind: "etf", instrumentType: "ETF", instrumentIdentity: identity }), "etf");
  const lot = { id: "l1", name: "Test Physical Gold", symbol: "TGLD", kind: "etf", instrumentType: "ETC", instrumentIdentity: identity, purchaseDate: "2026-03-02", quantity: 2, purchasePrice: 100, purchaseCurrency: "USD", purchasePriceCurrency: "USD", marketCurrency: "USD", provider: "yahoo", providerId: "TGLD.L", feePln: 0, createdAt: "2026-03-02T10:00:00.000Z" };
  const portfolio = createInvestmentPortfolio("Test", { assets: [lot], sales: [], realizedAdjustments: [] });
  const saved = normalizePortfolioBook({ schemaVersion: 2, portfolios: [ensurePortfolioCoreModel(portfolio)], activePortfolioId: portfolio.id }).portfolios[0];
  assert.equal(saved.assets[0].instrumentType, "ETC");
  assert.equal(saved.instruments.find((item) => item.symbol === "TGLD").type, "ETC");
});

test("switching the kind changes the lot, its instrument and its operations, so a rebuild keeps it", () => {
  const lot = { id: "l1", name: "Test Physical Gold", symbol: "TGLD", kind: "etf", instrumentType: "ETC", instrumentIdentity: identity, purchaseDate: "2026-03-02", quantity: 2, purchasePrice: 100, purchaseCurrency: "USD", purchasePriceCurrency: "USD", marketCurrency: "USD", provider: "yahoo", providerId: "TGLD.L", feePln: 0, createdAt: "2026-03-02T10:00:00.000Z" };
  const portfolio = ensurePortfolioCoreModel(createInvestmentPortfolio("Test", { assets: [lot], sales: [], realizedAdjustments: [] }));
  assert.equal(portfolio.operations[0].metadata.instrumentType, "ETC");

  for (const type of ["ETF", "ETC"]) {
    const switched = ensurePortfolioCoreModel(setExchangeProductType(portfolio, ["l1"], type));
    assert.equal(switched.assets[0].instrumentType, type);
    assert.deepEqual(switched.instruments.map((item) => item.type), [type]);
    assert.deepEqual(switched.operations.map((item) => [item.metadata.instrumentType, item.assetId]), [[type, switched.instruments[0].id]]);
  }
  assert.equal(setExchangeProductType(portfolio, ["other"], "ETF"), portfolio, "nothing to change");
});

test("a short holding keeps its operations when its kind, and so its identifier, changes", () => {
  const lot = { id: "s1", name: "Test Physical Gold", symbol: "TGLD", kind: "etf", instrumentType: "ETF", positionDirection: "SHORT", instrumentIdentity: identity, purchaseDate: "2026-03-02", quantity: 2, purchasePrice: 100, purchaseCurrency: "USD", purchasePriceCurrency: "USD", marketCurrency: "USD", provider: "yahoo", providerId: "TGLD.L", feePln: 0, createdAt: "2026-03-02T10:00:00.000Z" };
  const portfolio = ensurePortfolioCoreModel(createInvestmentPortfolio("Test", { assets: [lot], sales: [], realizedAdjustments: [] }));
  const switched = ensurePortfolioCoreModel(setExchangeProductType(portfolio, ["s1"], "ETC"));
  assert.equal(switched.instruments.length, 1);
  assert.equal(switched.operations[0].assetId, switched.instruments[0].id);
  assert.notEqual(switched.operations[0].assetId, portfolio.operations[0].assetId);
});

test("the search keeps listings the source calls ETC, and still leaves out notes and certificates", () => {
  const row = (ticker, securityType2, figi) => ({ ticker, figi, exchCode: "LN", currency: "USD", securityType: "ETP", securityType2, name: `Test ${ticker}` });
  const listings = groupEtfListings("TEST", [row("TETC", "ETC", "BBG000TEST11"), row("TETN", "ETN", "BBG000TEST12"), row("TCRT", "Certificate", "BBG000TEST13")]);
  assert.deepEqual(listings.flatMap((group) => group.listings.map((item) => item.symbol)), ["TETC"]);
});

test("the form's ETF or ETC tab gives the kind, and every quote merge keeps it", async () => {
  // Since 3.12.2026 ETF and ETC are two tabs (etc-tab-and-bonds-page.test.mjs).
  assert.match(await source("src/lib/constants.ts"), /\[\{ value: "etf", label: "ETF" \}, \{ value: "etc", label: "ETC" \}\]/);
  for (const path of ["src/lib/api.ts", "src/lib/server/portfolio-quote-snapshots.ts", "src/components/PortfolioApp.tsx"]) {
    assert.match(await source(path), /keepChosenInstrumentType\(asset\.instrumentType, /, path);
  }
  assert.match(await source("src/components/PortfolioApp.tsx"), /draft\.kind === "etf" && draft\.fundType === "ETC"\s+\? "ETC"/);
});
