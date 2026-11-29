import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { getCalculatorStartValue, getSliderTrack } from "../src/lib/calculator-start.ts";
import { findComparedInstrument, getComparisonLabels, toComparedInstrument } from "../src/lib/instrument-chart.ts";

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const result = (extra = {}) => ({ name: "Test SA", symbol: "TST.PL", kind: "stock", marketCurrency: "PLN", provider: "stooq", source: "catalog", ...extra });

test("an instrument added by search is not held and has no purchases", () => {
  const added = toComparedInstrument(result());
  assert.equal(added.isOpen, false);
  assert.equal(added.quantity, 0);
  assert.equal(added.firstTradeDate, "");
  assert.equal(added.isCfd, undefined);
});

test("searching for a holding picks the holding, with or without the GPW suffix", () => {
  const holding = { ...toComparedInstrument(result({ symbol: "TST" })), key: "holding", isOpen: true };
  assert.equal(findComparedInstrument([holding], toComparedInstrument(result()))?.key, "holding");
  // Another currency is another listing, and a CFD is not the share.
  assert.equal(findComparedInstrument([holding], toComparedInstrument(result({ marketCurrency: "EUR" }))), undefined);
  assert.equal(findComparedInstrument([{ ...holding, isCfd: true }], toComparedInstrument(result())), undefined);
});

test("two listings with one ticker are told apart by their currency", () => {
  const first = toComparedInstrument(result({ symbol: "VWCE", kind: "etf", marketCurrency: "EUR", providerId: "a" }));
  const second = toComparedInstrument(result({ symbol: "VWCE", kind: "etf", marketCurrency: "USD", providerId: "b" }));
  const alone = toComparedInstrument(result());
  assert.deepEqual([...getComparisonLabels([first, second, alone]).values()], ["VWCE (EUR)", "VWCE (USD)", "TST"]);
});

test("the comparison is open to someone with no holdings, and finds instruments like the add form", async () => {
  const charts = await source("src/components/InstrumentChartsWorkspace.tsx");
  assert.match(charts, /instruments\.length === 0 && view !== "compare"/);
  assert.match(charts, /<InstrumentSearchPicker onPick=\{addFound\} \/>/);
  const picker = await source("src/components/InstrumentSearchPicker.tsx");
  assert.match(picker, /VISIBLE_SEARCH_MODE_OPTIONS/);
  assert.match(picker, /searchEtfInstruments/);
});

test("the calculators start from the portfolio's value in złoty, in whole złoty", () => {
  assert.equal(getCalculatorStartValue(12_345.67, 10_000), 12_346);
  assert.equal(getCalculatorStartValue(undefined, 10_000), 10_000);
  // Nothing held, or a value that cannot be a starting amount, keeps the example.
  for (const value of [0, 0.4, -50, Number.NaN]) assert.equal(getCalculatorStartValue(value, 10_000), 10_000);
  assert.equal(getCalculatorStartValue(5e9, 10_000), 100_000_000);
});

test("inside the app both calculators get the portfolio value; the public pages keep the example", async () => {
  const views = await source("src/components/WorkspaceRouteViews.tsx");
  assert.match(views, /<FireCalculator portfolioValuePln=\{workspace\.summaryTotalValuePln\} \/>/);
  assert.match(views, /<CompoundInterestCalculator portfolioValuePln=\{workspace\.summaryTotalValuePln\} \/>/);
});

test("a slider draws its filled part itself", () => {
  assert.match(getSliderTrack(25, 0, 100).background, /var\(--accent\) 25%, var\(--line-strong\) 25%/);
  assert.match(getSliderTrack(500, 0, 100).background, /100%/);
  assert.match(getSliderTrack(1, 5, 5).background, / 0%/);
});

test("an instrument with a single quote is left off the comparison instead of cutting every line to that day", async () => {
  const charts = await source("src/components/InstrumentChartsWorkspace.tsx");
  assert.match(charts, /const ready = selected\.filter\(\(key\) => \(loaded\.get\(key\)\?\.points\.length \?\? 0\) > 1\);/);
});

test("a watchlist with unreadable event dates does not claim the list failed", async () => {
  const watchlist = await source("src/components/WatchlistWorkspace.tsx");
  assert.match(watchlist, /Nie udało się pobrać terminów wydarzeń i dywidend/);
  assert.doesNotMatch(watchlist, /watchlist-intro/);
});
