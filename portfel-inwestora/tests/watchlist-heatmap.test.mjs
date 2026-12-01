import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildWatchlistHeatmapCells } from "../src/lib/portfolio-reports.ts";

// 1.12.2026: the heat map may show the watched companies; the portfolio stays the default.
// Whole-market groups are left out: showing them would redistribute GPW's data. Prices made up.

const item = (symbol, name) => ({ canonicalKey: `gpw:ticker:${symbol}`, symbol: `${symbol}.WA`, name, marketCurrency: "PLN" });

test("the day's move is the last price against the previous close, and unquoted companies stay grey and last", () => {
  const cells = buildWatchlistHeatmapCells(
    [item("AAA", "Alfa"), item("BBB", "Beta"), item("CCC", "Ceta"), item("DDD", "Delta")],
    new Map([
      ["gpw:ticker:AAA", { price: 99, previousClose: 100, marketCurrency: "PLN", priceDate: "2026-11-30" }],
      ["gpw:ticker:BBB", { price: 52.5, previousClose: 50, marketCurrency: "PLN" }],
      ["gpw:ticker:CCC", { price: 10, marketCurrency: "PLN" }],
      ["gpw:ticker:DDD", null],
    ])
  );
  assert.deepEqual(cells.map((cell) => [cell.symbol, cell.dailyChangePercent, cell.price]), [
    ["BBB.WA", 5, 52.5],
    ["AAA.WA", -1, 99],
    ["CCC.WA", null, 10],
    ["DDD.WA", null, null],
  ]);
});

test("the map opens on the portfolio, and the watched companies are the only other choice", async () => {
  const page = await readFile("src/components/ReportsWorkspace.tsx", "utf8");
  assert.match(page, /useState<HeatGroup>\("portfolio"\)/);
  assert.deepEqual([...page.matchAll(/<option value="(portfolio|watchlist)">/g)].map((match) => match[1]), ["portfolio", "watchlist"]);
  const watched = await readFile("src/components/WatchlistHeatmap.tsx", "utf8");
  assert.match(watched, /fetchQuotePreview\(/, "the same quote route as everywhere else");
  assert.match(watched, /const AT_ONCE = 4;/);
  assert.match(watched, /getReadHref\("\/market\/watchlist"\)/);
});

test("the tiles keep the company's name: the chart library writes its name key over the name", async () => {
  for (const file of ["src/components/ReportsWorkspace.tsx", "src/components/WatchlistHeatmap.tsx"]) {
    assert.match(await readFile(file, "utf8"), /<Treemap data=\{data\} dataKey="size" nameKey="name"/, file);
  }
});
