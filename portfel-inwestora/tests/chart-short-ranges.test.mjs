import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

for (const name of ["DATABASE_URL", "POSTGRES_CA_CERT_PATH", "POSTGRES_CA_CERT_BASE64"]) delete process.env[name];

const { fetchInstrumentIntraday, getIntradaySource } = await import("../src/lib/server/instrument-candles.ts");
const { fetchCfdIntraday } = await import("../src/lib/server/cfd-quotes.ts");

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
// Made-up prices: the repository is public.
const bars = [
  { t: Date.parse("2026-12-03T08:00:00Z"), open: 50, high: 51, low: 49.5, close: 50.5 },
  { t: Date.parse("2026-12-03T08:05:00Z"), open: 50.5, high: 50.8, low: 50.1, close: 50.2 },
];

test("bars of the day come only in the holding's own currency, scaled like its daily candles", async () => {
  const asked = [];
  const intraday = async ({ symbol, span }) => {
    asked.push(`${symbol}|${span}`);
    if (symbol === "AAA.WA") return { bars, previousClose: 52, currency: "PLN" };
    return null;
  };
  const source = { yahooSymbols: ["AAA.WA"], currency: "PLN" };
  const result = await fetchInstrumentIntraday(source, "1D", { fetchIntraday: intraday });
  assert.deepEqual([result.bars.length, result.bars[1].close, result.previousClose], [2, 50.2, 52]);

  // A London listing in pence is turned into pounds; one in another currency is refused.
  const pence = async () => ({ bars, currency: "GBp" });
  const london = await fetchInstrumentIntraday({ yahooSymbols: ["BBB.L"], currency: "GBP" }, "7D", { fetchIntraday: pence });
  assert.equal(london.bars[0].close, 0.505);
  const other = await fetchInstrumentIntraday({ yahooSymbols: ["CCC.DE"], currency: "USD" }, "7D", { fetchIntraday: async () => ({ bars, currency: "EUR" }) });
  assert.deepEqual(other.bars, []);
});

test("a Warsaw share is asked for under its .WA spelling; a bond has no bars of the day", () => {
  const share = getIntradaySource({ kind: "stock", symbol: "XTB.PL", marketCurrency: "PLN", provider: "stooq" });
  assert.ok(share?.yahooSymbols.includes("XTB.WA"), JSON.stringify(share));
  assert.equal(share.currency, "PLN");
  assert.equal(getIntradaySource({ kind: "bond", symbol: "EDO0136", marketCurrency: "PLN", provider: "catalog" }), null);
});

test("a CFD's bars come from its source only when the source fits its trade prices", async () => {
  const source = { yahooSymbol: "XX=F", label: "kontraktu", quoteCurrency: "USD", sourceCurrency: "USD", scales: [1], tolerance: 0.02 };
  const daily = async () => ({ points: [], candles: [{ date: "2026-12-01", open: 50, high: 51, low: 49, close: 50.5 }], currency: "USD" });
  const fits = await fetchCfdIntraday(source, [{ date: "2026-12-01", price: 50.2 }], "1D", { fetchIntraday: async () => ({ bars, previousClose: 49, currency: "USD" }), fetchHistory: daily });
  assert.deepEqual([fits.bars.length, fits.previousClose], [2, 49]);
  const misfit = await fetchCfdIntraday(source, [{ date: "2026-12-01", price: 80 }], "1D", { fetchIntraday: async () => ({ bars, currency: "USD" }), fetchHistory: daily });
  assert.deepEqual(misfit.bars, []);
});

test("the chart offers 1D, 7D, 1M and 3M; a comparison only the ranges of daily closes", () => {
  const chart = read("../src/components/InstrumentChartsWorkspace.tsx");
  assert.match(chart, /type RangeKey = "1D" \| "7D" \| "1M" \| "3M" \| "6M" \| "1Y" \| "3Y" \| "5Y" \| "ALL";/);
  assert.match(chart, /"1D": "1D", "7D": "7D", "1M": "1M", "3M": "3M"/);
  assert.match(chart, /const DAILY_RANGES: RangeKey\[\] = \["1M", "3M", "6M", "1Y", "3Y", "5Y", "ALL"\];/);
  assert.match(chart, /label="Zakres porównania" ranges=\{DAILY_RANGES\}/);
  assert.match(chart, /case "1M": return shiftIso\(today, \{ months: -1 \}\);/);
  assert.match(chart, /case "3M": return shiftIso\(today, \{ months: -3 \}\);/);
  const route = read("../src/app/api/instrument-intraday/route.ts");
  assert.match(route, /getCurrentAuthenticatedUser\(\)/);
  assert.match(route, /"Cache-Control": "private, no-store, max-age=0"/);
  // A day's chart must not use the close before a longer range as yesterday's.
  const yahoo = read("../src/lib/server/yahoo.ts");
  assert.match(yahoo, /const previousClose = span === "1D" \? positive\(result\.meta\?\.chartPreviousClose\)/);
});
