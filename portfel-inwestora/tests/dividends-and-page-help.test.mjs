import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildDividendsByInstrument, MAX_COLOURED_INSTRUMENTS, OTHER_INSTRUMENTS_KEY } from "../src/lib/dividends-by-instrument.ts";
import { PAGE_HELP } from "../src/lib/page-help.ts";

// 29.11.2026: a chart of paid dividends by instrument, rows of the history on two lines, and a "?"
// that explains the page when clicked. All figures here are made up.

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const dividend = (symbol, paymentDate, netAmountPln, extra = {}) => ({ id: `${symbol}-${paymentDate}`, symbol, instrumentName: `Spółka ${symbol}`, paymentDate, netAmountPln, grossAmountPln: netAmountPln, ...extra });
const options = { today: "2026-11-29", amount: (item) => item.netAmountPln };

test("paid dividends are summed by instrument and year; future ones are left out", () => {
  const data = buildDividendsByInstrument([
    dividend("AAA.PL", "2024-06-01", 10), dividend("AAA.WA", "2026-06-01", 12), dividend("BBB", "2026-03-01", 40), dividend("BBB", "2027-01-01", 99),
  ], options);
  assert.deepEqual(data.years, ["2024", "2025", "2026"], "a year without payments keeps its place");
  assert.deepEqual(data.instruments.map((item) => [item.key, item.total]), [["BBB", 40], ["AAA", 22]], "one company with two ticker suffixes is one");
  assert.deepEqual(data.rows.map((row) => [row.year, row.AAA, row.BBB]), [["2024", 10, 0], ["2025", 0, 0], ["2026", 12, 40]]);
  assert.deepEqual(data.yearTotals, { 2024: 10, 2025: 0, 2026: 52 });
  assert.equal(data.total, 62);
  assert.deepEqual(buildDividendsByInstrument([], options).series, []);
});

test("with more instruments than colours the smallest share one column, and the table keeps all", () => {
  const many = Array.from({ length: 12 }, (_, index) => dividend(`S${index}`, "2026-02-01", 100 - index));
  const data = buildDividendsByInstrument(many, options);
  assert.equal(data.series.length, MAX_COLOURED_INSTRUMENTS);
  assert.equal(data.series.at(-1).key, OTHER_INSTRUMENTS_KEY);
  assert.equal(data.series.at(-1).label, "Pozostałe walory (5)");
  assert.equal(data.instruments.length, 12);
  const row = data.rows[0];
  assert.equal(data.series.reduce((sum, series) => sum + row[series.key], 0), data.total, "the columns add up to the total");
  assert.equal(buildDividendsByInstrument(many.slice(0, 8), options).series.some((series) => series.key === OTHER_INSTRUMENTS_KEY), false);
});

test("the dividends page has the chart, and a history row shows its three amounts side by side", async () => {
  assert.match(await source("src/components/DividendIncomeDashboard.tsx"), /<DividendsByInstrumentPanel dividends=\{received\}/);
  const rows = await source("src/components/WorkspaceRouteViews.tsx");
  for (const label of ["Netto", "Brutto", "Podatek"]) assert.ok(rows.includes(`<span className="income-aggregate-dividend-detail"><small>${label}</small>`), label);
  assert.match(await source("src/app/nowy-wyglad.css"), /\.income-aggregate-dividend-values \{ display: grid; grid-template-columns: repeat\(3,/);
});

test("every page has an explanation, and the question mark is a button that opens it", async () => {
  const routes = [...(await source("src/lib/workspace-routes.ts")).matchAll(/^\s+\| "(\w+)"/gm)].map((match) => match[1]);
  assert.ok(routes.length > 35, String(routes.length));
  for (const route of routes) assert.ok(PAGE_HELP[route]?.length > 0 && PAGE_HELP[route].every((point) => point.length > 20), route);
  assert.match(await source("src/components/AppWorkspaceShell.tsx"), /<PageHelp title=\{meta\.title\} description=\{meta\.description\} points=\{PAGE_HELP\[route\]\} \/>/);
  const help = await source("src/components/PageHelp.tsx");
  assert.match(help, /<button ref=\{buttonRef\} type="button" className="workspace-page-help"/);
  assert.match(help, /event\.key !== "Escape"/);
});
