import assert from "node:assert/strict";
import test from "node:test";
import { resolveHistoryDefinition } from "../src/lib/server/portfolio-history.ts";
import { fetchYahooQuote } from "../src/lib/server/yahoo.ts";
import { withoutBareTickers } from "../src/lib/ticker-normalizer.ts";

// 30.11.2026: a listing chosen with its venue (SGLD.AS) was priced as whatever trades under the
// bare letters, when that answer came first. Names are public listings; the prices are made up.

const chart = (symbol, name, currency, price) => JSON.stringify({ chart: { result: [{
  meta: { symbol, currency, regularMarketPrice: price, regularMarketTime: 1_790_000_000, chartPreviousClose: price - 1, longName: name, instrumentType: "ETF" },
  timestamp: [1_790_000_000],
  indicators: { quote: [{ close: [price] }] },
}] } });
const json = (body, status = 200) => new Response(body, { status, headers: { "Content-Type": "application/json" } });

const withFetch = async (answer, run) => {
  const original = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    asked.push(url);
    if (url.includes("/v7/finance/quote?")) return json("{}", 401);
    return answer(decodeURIComponent(url.match(/\/chart\/([^?]+)/)?.[1] ?? ""));
  };
  try {
    return { result: await run(), asked: asked.map((url) => decodeURIComponent(url.match(/\/chart\/([^?]+)/)?.[1] ?? "")).filter(Boolean) };
  } finally {
    globalThis.fetch = original;
  }
};

test("a listing with a venue is never priced as the bare letters, even when they answer first", async () => {
  const { result, asked } = await withFetch(async (symbol) => {
    if (symbol === "TSTA") return json(chart("TSTA", "Another Company", "USD", 3));
    await new Promise((resolve) => setTimeout(resolve, 25));
    return json(chart("TSTA.AS", "Test Physical Gold ETC", "EUR", 300));
  }, () => fetchYahooQuote({ symbol: "TSTA", providerId: "TSTA.AS", fallbackCurrency: "EUR" }));
  assert.deepEqual([result.name, result.marketCurrency, result.price, result.providerId], ["Test Physical Gold ETC", "EUR", 300, "TSTA.AS"]);
  assert.deepEqual(asked, ["TSTA.AS"]);
});

test("when the listing has no quote, nothing else is shown in its place", async () => {
  const { result, asked } = await withFetch(async (symbol) => (symbol === "TSTB" ? json(chart("TSTB", "Another Company", "USD", 3)) : json("{}", 404)),
    () => fetchYahooQuote({ symbol: "TSTB", providerId: "TSTB.AS", fallbackCurrency: "EUR" }));
  assert.equal(result, null);
  assert.deepEqual(asked, ["TSTB.AS"]);
});

test("a US id still falls back to the bare ticker, which means the same listing", async () => {
  const { result, asked } = await withFetch(async (symbol) => (symbol === "TSTC" ? json(chart("TSTC", "Test Corp", "USD", 10)) : json("{}", 404)),
    () => fetchYahooQuote({ symbol: "TSTC", providerId: "TSTC.US", fallbackCurrency: "USD" }));
  assert.equal(result.name, "Test Corp");
  assert.deepEqual(asked, ["TSTC.US", "TSTC"]);
});

test("price history asks for the listing, not for the bare letters", () => {
  const gold = resolveHistoryDefinition({ kind: "etf", symbol: "SGLD", marketCurrency: "EUR", provider: "yahoo", providerId: "SGLD.AS" });
  assert.deepEqual(gold.lookupSymbols, ["SGLD.AS"]);
  const share = resolveHistoryDefinition({ kind: "stock", symbol: "SAP.DE", marketCurrency: "EUR", provider: "yahoo", providerId: "SAP.DE" });
  assert.equal(share.historyLookupSymbols[0], "SAP.DE");
  assert.ok(!share.historyLookupSymbols.includes("SAP"));
});

test("Warsaw and US spellings are kept, because their sources know them by the bare ticker", () => {
  assert.deepEqual(withoutBareTickers(["PKN", "PKN.WA"], "PKN.WA"), ["PKN", "PKN.WA"]);
  assert.deepEqual(withoutBareTickers(["AAPL", "AAPL.US"], "AAPL.US"), ["AAPL", "AAPL.US"]);
  assert.deepEqual(withoutBareTickers(["ISLN.L", "ISLN.UK", "ISLN"], "ISLN.UK"), ["ISLN.L", "ISLN.UK"]);
  assert.deepEqual(withoutBareTickers(["SGLD", "SGLD.AS"], undefined), ["SGLD", "SGLD.AS"]);
});
