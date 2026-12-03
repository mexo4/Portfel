import assert from "node:assert/strict";
import test from "node:test";

for (const name of ["DATABASE_URL", "POSTGRES_CA_CERT_PATH", "POSTGRES_CA_CERT_BASE64"]) delete process.env[name];
process.env.EODHD_API_KEY = "test-eodhd-key";

const { getPreviousSessionClose } = await import("../src/lib/server/yahoo.ts");
const { getPreviousCloseForQuote, mergeQuoteIntoPortfolioAsset } = await import("../src/lib/api.ts");
const { getGroupedPortfolioAssets } = await import("../src/lib/portfolio-engine.ts");
const { describeFxPair } = await import("../src/lib/fx-pair.ts");
const { fetchEodhdFxRatesDetailed } = await import("../src/lib/server/eodhd.ts");

// Made-up instruments and prices: the repository is public.
const seconds = (iso) => Date.parse(iso) / 1_000;
const chart = (days, marketTime, gmtoffset = 3_600, openUtc = "08:00") => ({
  meta: { regularMarketPrice: days.at(-1)[1], regularMarketTime: seconds(marketTime), gmtoffset, chartPreviousClose: 50 },
  timestamp: days.map(([day]) => seconds(`${day}T${openUtc}:00Z`)),
  indicators: { quote: [{ close: days.map(([, close]) => close) }] },
});

test("the previous close is the session before the price's own, never the close before the chart's range", () => {
  const days = [["2026-11-27", 60], ["2026-11-30", 61], ["2026-12-01", 62], ["2026-12-02", 66], ["2026-12-03", 62]];
  // During the session of 3.12 the last candle is today's: yesterday's close, not 50 from before the range.
  assert.equal(getPreviousSessionClose(chart(days, "2026-12-03T15:00:00Z")), 66);
  // On a Saturday the price is Friday's, so the previous close is Thursday's.
  const week = [["2026-12-02", 66], ["2026-12-03", 62], ["2026-12-04", 64]];
  assert.equal(getPreviousSessionClose(chart(week, "2026-12-04T16:30:00Z")), 62);
  // A US listing: candles open at 14:30 UTC and the day is read in New York time.
  const us = [["2026-12-02", 100], ["2026-12-03", 103]];
  assert.equal(getPreviousSessionClose(chart(us, "2026-12-04T00:30:00Z", -18_000, "14:30")), 100,
    "half past midnight UTC is still the evening of 3.12 in New York");
  // A price newer than every candle (the day's candle is not in yet): the last candle is the previous session.
  assert.equal(getPreviousSessionClose(chart([["2026-12-01", 62], ["2026-12-02", 66]], "2026-12-03T09:30:00Z")), 66);
  assert.equal(getPreviousSessionClose({ meta: { chartPreviousClose: 50, regularMarketTime: seconds("2026-12-03T10:00:00Z") } }), null,
    "without candles there is no previous close rather than a wrong one");
  assert.equal(getPreviousSessionClose(chart([["2026-12-03", 62]], "2026-12-03T10:00:00Z")), null);
});

test("a stored previous close stays only with a price of the same session", () => {
  const stored = { latestPriceDate: "2026-11-27", previousClose: 59 };
  assert.equal(getPreviousCloseForQuote(stored, { priceDate: "2026-12-03", previousClose: 66 }), 66);
  assert.equal(getPreviousCloseForQuote(stored, { priceDate: "2026-12-03" }), undefined, "an older session's close is dropped");
  assert.equal(getPreviousCloseForQuote(stored, { priceDate: "2026-11-27" }), 59, "the same session keeps it");
  assert.equal(getPreviousCloseForQuote(stored, {}), undefined, "without the price's date it cannot be told");

  const asset = { id: "a", symbol: "ABC.PL", name: "ABC", kind: "stock", quantity: 1, purchaseDate: "2026-01-02", purchasePrice: 50,
    purchaseCurrency: "PLN", feePln: 0, marketCurrency: "PLN", provider: "stooq", createdAt: "2026-01-02T00:00:00.000Z",
    latestPrice: 60, latestPriceDate: "2026-11-27", previousClose: 59 };
  const next = mergeQuoteIntoPortfolioAsset(asset, { symbol: "ABC.PL", price: 62, marketCurrency: "PLN", provider: "yahoo", fetchedAt: "2026-12-03T10:00:00.000Z", priceDate: "2026-12-03" });
  assert.deepEqual([next.latestPrice, next.previousClose], [62, undefined]);
});

const lot = (overrides = {}) => ({
  id: "lot", symbol: "FUND.US", name: "Fundusz", kind: "etf", quantity: 1, purchaseDate: "2026-12-02",
  purchasePrice: 100, purchaseCurrency: "USD", purchasePriceCurrency: "USD", purchaseFxRateToPln: 4, feePln: 0,
  marketCurrency: "USD", provider: "yahoo", createdAt: "2026-12-02T00:00:00.000Z", latestPrice: 105, previousClose: 100,
  ...overrides,
});

test("today's change of a holding in another currency holds the currency's move", () => {
  // Up 5% in dollars while the dollar fell from 4 to 3 złoty: 400 zł became 315 zł.
  const [inPln] = getGroupedPortfolioAssets([lot()], { PLN: 1, USD: 3 }, "PLN", { PLN: 1, USD: 4 });
  assert.deepEqual([inPln.dailyChangeBase, inPln.dailyChangePercent, inPln.priceChangePercent, inPln.fxChangePercent, inPln.conversionRate],
    [-85, -21.25, 5, -25, 3]);
  const [inUsd] = getGroupedPortfolioAssets([lot()], { PLN: 1, USD: 3 }, "USD", { PLN: 1, USD: 4 });
  assert.deepEqual([inUsd.dailyChangeBase, inUsd.dailyChangePercent, inUsd.fxChangePercent], [5, 5, 0]);

  // A Warsaw share in a dollar portfolio moves with the złoty too.
  const share = lot({ symbol: "ABC.PL", kind: "stock", purchaseCurrency: "PLN", purchasePriceCurrency: "PLN", purchaseFxRateToPln: undefined,
    marketCurrency: "PLN", quantity: 10, latestPrice: 95, previousClose: 100 });
  const [shareInUsd] = getGroupedPortfolioAssets([share], { PLN: 1, USD: 4 }, "USD", { PLN: 1, USD: 4.2 });
  assert.equal(shareInUsd.priceChangePercent, -5);
  assert.equal(shareInUsd.dailyChangeBase, -0.6, "1000 zł at 4.20 = 238.10 USD yesterday, 950 zł at 4.00 = 237.50 USD today");
  assert.equal(shareInUsd.dailyChangePercent, -0.25);
});

test("without the previous rates, or for a currency without one, only the price moves", () => {
  const [plain] = getGroupedPortfolioAssets([lot()], { PLN: 1, USD: 3 }, "PLN");
  assert.deepEqual([plain.dailyChangeBase, plain.dailyChangePercent, plain.fxChangePercent], [15, 5, 0]);
  const [missing] = getGroupedPortfolioAssets([lot()], { PLN: 1, USD: 3 }, "PLN", { PLN: 1, EUR: 4.2 });
  assert.deepEqual([missing.dailyChangeBase, missing.dailyChangePercent], [15, 5]);
  const [broken] = getGroupedPortfolioAssets([lot()], { PLN: 1, USD: 3 }, "PLN", { PLN: 1, USD: 0 });
  assert.deepEqual([broken.dailyChangeBase, broken.dailyChangePercent], [15, 5]);
});

test("a CFD's change is the change of its result, and its percent is that change against the contract", () => {
  const cfd = lot({ symbol: "US500", kind: "stock", instrumentType: "CFD", purchasePrice: 5000, latestPrice: 5100, previousClose: 5050,
    contractMultiplier: 1, purchaseFxRateToPln: 4 });
  const [group] = getGroupedPortfolioAssets([cfd], { PLN: 1, USD: 3.9 }, "PLN", { PLN: 1, USD: 4 });
  // Result now 100 USD × 3.9 = 390 zł, yesterday 50 USD × 4 = 200 zł: +190 zł against a contract of
  // 5050 × 4 = 20 200 zł. (The price alone rose 0.99%; the weaker dollar shrank the result's gain.)
  assert.deepEqual([group.dailyChangeBase, group.dailyChangePercent], [190, 0.94]);
  const [inDollars] = getGroupedPortfolioAssets([cfd], { PLN: 1, USD: 3.9 }, "USD", { PLN: 1, USD: 4 });
  assert.equal(inDollars.dailyChangePercent, 0.99, "in its own currency it is the price move");
  const short = lot({ symbol: "XYZ", kind: "stock", positionDirection: "SHORT", purchasePrice: 110, latestPrice: 105, previousClose: 100 });
  const [shortGroup] = getGroupedPortfolioAssets([short], { PLN: 1, USD: 3 }, "PLN", { PLN: 1, USD: 4 });
  // Result now (110 − 105) × 3 = 15 zł, yesterday (110 − 100) × 4 = 40 zł: −25 zł against 400 zł.
  // Told from the side of what it follows (+6.25%), the list turns it round to the short's −6.25%.
  assert.deepEqual([shortGroup.dailyChangeBase, shortGroup.dailyChangePercent], [-25, 6.25]);
});

test("a currency pair is written against the złoty, whichever the portfolio counts in", () => {
  assert.deepEqual(describeFxPair("USD", "PLN", 3.6512, -0.5), { label: "USD/PLN", value: 3.6512, text: "3,6512", change: -0.5 });
  const flipped = describeFxPair("PLN", "USD", 1 / 4, 5);
  assert.equal(flipped.label, "USD/PLN");
  assert.equal(flipped.text, "4,0000");
  assert.ok(Math.abs(flipped.change - (1 / 1.05 - 1) * 100) < 1e-9, "the złoty up 5% against the dollar is the dollar down 4.76%");
  assert.equal(describeFxPair("EUR", "USD", 1.08).label, "EUR/USD");
  assert.equal(describeFxPair("PLN", "PLN", 1), null);
  assert.equal(describeFxPair("USD", "PLN", 0), null);
});

test("EODHD's previous close of a currency pair comes back as the previous rate", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/USDPLN.FOREX")) return new Response(JSON.stringify({ close: 3.65, previousClose: 3.7, timestamp: seconds("2026-12-03T10:00:00Z") }), { status: 200 });
    if (path.endsWith("/CHFPLN.FOREX")) return new Response("missing", { status: 404 });
    if (path.endsWith("/CHFUSD.FOREX")) return new Response(JSON.stringify({ close: 1.25, previousClose: 1.2, timestamp: seconds("2026-12-03T10:00:00Z") }), { status: 200 });
    return new Response("missing", { status: 404 });
  };
  try {
    const result = await fetchEodhdFxRatesDetailed(["USD", "CHF"]);
    assert.deepEqual([result.rates.USD, result.previousRates.USD], [3.65, 3.7]);
    assert.deepEqual([result.rates.CHF, result.previousRates.CHF], [4.5625, 4.44], "through the dollar, both legs at the previous close");
  } finally {
    globalThis.fetch = original;
  }
});
