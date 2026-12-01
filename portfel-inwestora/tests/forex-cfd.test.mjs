import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { COMMON_FOREX_PAIRS, formatUnitPrice, getCfdQuoteSource, getForexPair, getRateDigits } from "../src/lib/cfd.ts";
import { fetchCfdQuoteServer } from "../src/lib/server/cfd-quotes.ts";

// 30.11.2026: an open currency-pair CFD from a broker's file had no chart, its price came only
// from the file and was labelled with the account's currency. All figures here are made up.

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const flat = (text) => text.replace(/[  ]/g, " ");

test("a six-letter ticker of two currencies is a currency pair; other tickers are not", () => {
  assert.deepEqual(getForexPair(" usdpln "), { symbol: "USDPLN", base: "USD", quote: "PLN" });
  for (const symbol of ["US100", "GOLD", "XAUUSD", "BTCUSD", "USDUSD", "GOOGLE", "EURUSD.PRO", "PKN.WA"]) assert.equal(getForexPair(symbol), null, symbol);
  for (const pair of COMMON_FOREX_PAIRS) assert.ok(getForexPair(pair), pair);
});

test("a currency pair CFD is quoted from the market, in its second currency", () => {
  const found = getCfdQuoteSource({ instrumentType: "CFD", symbol: "USDPLN" });
  assert.deepEqual([found.yahooSymbol, found.quoteCurrency], ["USDPLN=X", "PLN"]);
  assert.equal(getCfdQuoteSource({ instrumentType: "CFD", symbol: "US100" }).quoteCurrency, "USD");
  assert.equal(getCfdQuoteSource({ symbol: "USDPLN" }), null, "only a CFD");
});

test("the quote keeps the position's own currency, and an answer in another currency is refused", async () => {
  const position = { symbol: "USDPLN", marketCurrency: "USD", provider: "catalog" };
  const answer = (marketCurrency) => ({
    quote: async () => ({ symbol: "USDPLN=X", price: 4.0123, marketCurrency, provider: "yahoo", fetchedAt: "2026-03-03T12:00:00.000Z", priceDate: "2026-03-03" }),
    history: async () => ({ points: [{ date: "2026-03-02", close: 4.0001 }, { date: "2026-03-03", close: 4.0123 }] }),
  });
  const source_ = getCfdQuoteSource({ instrumentType: "CFD", symbol: "USDPLN" });
  const quote = await fetchCfdQuoteServer(source_, position, answer("PLN"));
  assert.deepEqual([quote.price, quote.previousClose, quote.marketCurrency, quote.symbol], [4.0123, 4.0001, "USD", "USDPLN"]);
  assert.equal(await fetchCfdQuoteServer(source_, position, answer("USD")), null);
});

test("a rate keeps four decimals and is written in the pair's own currency", () => {
  const position = { instrumentType: "CFD", symbol: "USDPLN" };
  assert.equal(flat(formatUnitPrice(4.0123, "USD", position)), "4,0123 PLN");
  assert.equal(flat(formatUnitPrice(151.2, "PLN", { instrumentType: "CFD", symbol: "USDJPY" })), "151,20 JPY");
  assert.equal(getRateDigits({ symbol: "USDPLN" }), null);
  assert.match(flat(formatUnitPrice(4.0123, "PLN", { symbol: "USDPLN" })), /^4,01 zł$/);
});

test("the form quotes a CFD only from its own source and checks the currency of a standard lot", async () => {
  const app = await source("src/components/PortfolioApp.tsx");
  assert.match(app, /if \(instrumentType && !getCfdQuoteSource\(\{ instrumentType, symbol: normalizedSymbol \}\)\) \{\s+return null;/);
  assert.match(app, /if \(draft\.instrumentType === "CFD" && !getCfdQuoteSource\(\{ instrumentType: "CFD", symbol: normalizedSymbol \}\)\) \{\s+return null;/);
  assert.match(app, /forexPair && contractMultiplier === FOREX_LOT_SIZE && toCurrencyCode\(draft\.marketCurrency, "PLN"\) !== forexPair\.quote/);
  const form = await source("src/components/AddAssetForm.tsx");
  assert.match(form, /Para walutowa \(forex\)/);
});

test("the history and the chart read a pair's prices only in the source's currency", async () => {
  assert.match(await source("src/lib/server/portfolio-history.ts"), /await fetchCfdHistory\(source, /);
  assert.match(await source("src/app/api/instrument-history/route.ts"), /await fetchCfdHistory\(source, /);
  assert.match(await source("src/lib/server/cfd-quotes.ts"), /if \(unit\.currency !== source\.sourceCurrency\) return null;/);
});
