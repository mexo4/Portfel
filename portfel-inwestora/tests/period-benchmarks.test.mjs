import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { BUILT_IN_PERIOD_BENCHMARKS, listPeriodBenchmarkOptions, NO_PERIOD_BENCHMARK, resolvePeriodBenchmark } from "../src/lib/period-benchmarks.ts";
import { buildBenchmarkCalendarReturns } from "../src/lib/portfolio-risk-analytics.ts";

// 29.11.2026: the yearly table had the columns "Benchmark" and "Różnica" but nothing to fill them
// with and nothing to choose from; in the view of all portfolios they could never be filled.

const own = { id: "own:etf", name: "Mój ETF", symbol: "TEST", kind: "etf", marketCurrency: "EUR", provider: "yahoo" };

test("the periods page offers inflation, a deposit and indices, after the portfolio's own", () => {
  const names = BUILT_IN_PERIOD_BENCHMARKS.map((item) => item.name);
  assert.ok(names.includes("Inflacja w Polsce (HICP)") && names.includes("Lokata overnight (POLONIA)") && names.includes("S&P 500") && names.includes("DAX"));
  assert.equal(listPeriodBenchmarkOptions([own])[0].id, "own:etf");
  const once = listPeriodBenchmarkOptions([BUILT_IN_PERIOD_BENCHMARKS[0], own]);
  assert.equal(once.length, BUILT_IN_PERIOD_BENCHMARKS.length + 1);
});

test("the choice is respected, and without one the portfolio's own benchmark is used", () => {
  const index = BUILT_IN_PERIOD_BENCHMARKS.find((item) => item.name === "S&P 500");
  assert.equal(resolvePeriodBenchmark(index.id, [own])?.id, index.id);
  assert.equal(resolvePeriodBenchmark(NO_PERIOD_BENCHMARK, [own]), undefined);
  assert.equal(resolvePeriodBenchmark(null, [own])?.id, "own:etf");
  assert.equal(resolvePeriodBenchmark(null, []), undefined);
  assert.equal(resolvePeriodBenchmark("gone", []), undefined);
});

const series = { id: "b", label: "B", points: [
  ["2025-12-30", 100], ["2025-12-31", 110], ["2026-01-01", 99], ["2026-01-02", 108.9], ["2026-01-03", 200],
].map(([date, pricePln]) => ({ date, price: pricePln, pricePln, returnPercent: 0 })) };
const day = (startDate, endDate) => ({ startDate, endDate, returnDecimal: 0, resultPln: 0, previousValuePln: 1, valuePln: 1 });

test("the benchmark's years cover the same days as the portfolio's", () => {
  const years = buildBenchmarkCalendarReturns(series, [day("2025-12-30", "2025-12-31"), day("2025-12-31", "2026-01-01"), day("2026-01-01", "2026-01-02")]);
  assert.deepEqual(years.map((item) => [item.year, Math.round(item.returnDecimal * 1000) / 1000]), [[2025, 0.1], [2026, -0.01]]);
  assert.deepEqual(buildBenchmarkCalendarReturns(undefined, [day("2025-12-30", "2025-12-31")]), []);
  assert.deepEqual(buildBenchmarkCalendarReturns(series, []), []);
});

test("the benchmark columns appear only when there is something in them", async () => {
  const results = await readFile(new URL("../src/components/PortfolioPerformanceResults.tsx", import.meta.url), "utf8");
  assert.match(results, /\{showBenchmarkColumns \? <><th>\{periodBenchmark\?\.name\}<\/th><th>Różnica<\/th><\/> : null\}/);
  assert.doesNotMatch(results, /<th>Benchmark<\/th><th>Różnica<\/th>/);
  assert.match(results, /Porównaj lata z/);
});
