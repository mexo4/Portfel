import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { strToU8, zipSync } from "fflate";

for (const name of ["DATABASE_URL", "POSTGRES_CA_CERT_PATH", "POSTGRES_CA_CERT_BASE64"]) delete process.env[name];

const { findMarketHeatmap, findTrackedIndex, toYahooUsSymbol } = await import("../src/lib/market-heatmap.ts");
const { fetchSparkQuotes, parseInvescoHoldings, parseNasdaq100List, parseSsgaHoldings, readFirstSheetRows } = await import("../src/lib/server/market-heatmap.ts");

// Made-up weights and prices: the repository is public.
test("what a person types names an index: index names, CFD tickers and tracking funds", () => {
  for (const text of ["sp500", "S&P 500", "s&p500", "US500", "SPX", "^GSPC", "VUSA", "CSPX", "spy"]) assert.equal(findMarketHeatmap(text)?.id, "SP500", text);
  for (const text of ["us100", "US 100", "Nasdaq-100", "nasdaq", "NDX", "QQQ", "EQQQ", "CNDX"]) assert.equal(findMarketHeatmap(text)?.id, "NDX", text);
  for (const text of ["us30", "Dow Jones", "DJIA", "DIA"]) assert.equal(findMarketHeatmap(text)?.id, "DJI", text);
  for (const text of ["", "wig20", "MSCI World", "VWCE"]) assert.equal(findMarketHeatmap(text), null, text);
  assert.equal(findTrackedIndex("Vanguard S&P 500 UCITS ETF")?.id, "SP500");
  assert.equal(findTrackedIndex("iShares NASDAQ 100 UCITS ETF")?.id, "NDX");
  assert.equal(findTrackedIndex("Vanguard FTSE All-World UCITS ETF"), null);
  assert.equal(toYahooUsSymbol("BRK.B"), "BRK-B");
});

const workbook = (rows) => {
  const strings = [];
  const index = (text) => { const at = strings.indexOf(text); if (at >= 0) return at; strings.push(text); return strings.length - 1; };
  const sheetRows = rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => {
    const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
    return typeof value === "number" ? `<c r="${ref}"><v>${value}</v></c>` : `<c r="${ref}" t="s"><v>${index(value)}</v></c>`;
  }).join("")}</row>`).join("");
  return zipSync({
    "xl/worksheets/sheet1.xml": strToU8(`<?xml version="1.0"?><worksheet><sheetData>${sheetRows}</sheetData></worksheet>`),
    "xl/sharedStrings.xml": strToU8(`<?xml version="1.0"?><sst>${strings.map((text) => `<si><t>${text.replace(/&/g, "&amp;")}</t></si>`).join("")}</sst>`),
  });
};

test("an SPDR holdings workbook gives the members, their weights and the day", () => {
  const rows = readFirstSheetRows(workbook([
    ["Fund Name:", "SPDR S&P 500 ETF Trust"],
    ["Holdings:", "As of 02-Dec-2026"],
    ["Name", "Ticker", "Identifier", "SEDOL", "Weight", "Sector"],
    ["ALFA CORP", "AAA", "000", "111", 6.5, "-"],
    ["BETA HOLDINGS CL B", "BBB.B", "001", "112", 2.25, "-"],
    ["US DOLLAR", "-", "", "", 0.1, "-"],
    ["Before investing, read the prospectus."],
  ]));
  assert.deepEqual(parseSsgaHoldings(rows), {
    date: "2026-12-02",
    holdings: [{ symbol: "AAA", name: "ALFA CORP", weight: 6.5 }, { symbol: "BBB.B", name: "BETA HOLDINGS CL B", weight: 2.25 }],
  });
  assert.deepEqual(parseSsgaHoldings([["nothing"]]).holdings, []);
});

test("Invesco's holdings keep shares and receipts, not futures, cash or swaps", () => {
  const result = parseInvescoHoldings({ effectiveDate: "2026-12-02", holdings: [
    { ticker: "AAA", issuerName: "Alfa Inc", percentageOfTotalNetAssets: 8.1, securityTypeCode: "COM" },
    { ticker: "RRR", issuerName: "Receipt plc", percentageOfTotalNetAssets: 0.3, securityTypeCode: "ADR" },
    { ticker: "NNN", issuerName: "Netherlands NV", percentageOfTotalNetAssets: 0.5, securityTypeCode: "DRNY" },
    { ticker: "NQZ6", percentageOfTotalNetAssets: 0.1, securityTypeCode: "IFUT" },
    { ticker: "USD", percentageOfTotalNetAssets: 0.03, securityTypeCode: "CURR" },
    { ticker: null, percentageOfTotalNetAssets: -0.1, securityTypeCode: "SYN" },
  ] });
  assert.equal(result.date, "2026-12-02");
  assert.deepEqual(result.holdings.map((holding) => holding.symbol), ["AAA", "RRR", "NNN"]);
});

test("prices are asked twenty symbols at a time, today's change from the previous session's close", async () => {
  const asked = [];
  const symbols = Array.from({ length: 45 }, (_, index) => `S${index}`);
  const quotes = await fetchSparkQuotes(symbols, async (url) => {
    const batch = new URL(url).searchParams.get("symbols").split(",");
    asked.push(batch.length);
    return { spark: { result: batch.map((symbol, index) => ({ symbol, response: [{ meta: { regularMarketPrice: 102, chartPreviousClose: index === 0 ? 100 : undefined, currency: "USD" } }] })) } };
  });
  assert.deepEqual(asked.sort((a, b) => b - a), [20, 20, 5]);
  assert.equal(quotes.size, 45);
  assert.deepEqual(quotes.get("S0"), { price: 102, changePercent: 2, currency: "USD" });
  assert.equal(quotes.get("S1").changePercent, null, "without the previous close there is no change, not a made-up one");
});

test("the heat map offers an index or an ETF beside the portfolio and the watched companies", () => {
  const page = readFileSync(new URL("../src/components/ReportsWorkspace.tsx", import.meta.url), "utf8");
  assert.match(page, /<option value="index">Indeks lub ETF<\/option>/);
  assert.match(page, /group === "index" \? <MarketHeatmap \/>/);
  const route = readFileSync(new URL("../src/app/api/market-heatmap/route.ts", import.meta.url), "utf8");
  assert.match(route, /getCurrentAuthenticatedUser\(\)/);
});

test("when Invesco refuses, Nasdaq's list gives the members weighted by market value", () => {
  const result = parseNasdaq100List({ data: { date: "Dec 3, 2026 12:34 PM", data: { rows: [
    { symbol: "AAA", companyName: "Alfa Inc. Common Stock", marketCap: "3,000,000,000" },
    { symbol: "BBB", companyName: "Beta plc American Depositary Shares", marketCap: "1,000,000,000" },
    { symbol: "CCC", companyName: "Gamma", marketCap: "" },
  ] } } });
  // Two classes of one company each carry its whole value.
  const classes = parseNasdaq100List({ data: { data: { rows: [
    { symbol: "DDA", companyName: "Delta Inc. Class A Common Stock", marketCap: "2,000" },
    { symbol: "DDC", companyName: "Delta Inc. Class C Capital Stock", marketCap: "2,000" },
    { symbol: "EEE", companyName: "Epsilon Corp. Common Stock", marketCap: "2,000" },
  ] } } });
  assert.deepEqual(classes.holdings.map((holding) => [holding.symbol, holding.weight]), [["DDA", 25], ["DDC", 25], ["EEE", 50]]);
  assert.equal(result.date, "2026-12-03");
  assert.deepEqual(result.holdings, [{ symbol: "AAA", name: "Alfa Inc.", weight: 75 }, { symbol: "BBB", name: "Beta plc", weight: 25 }]);
  assert.match(result.sourceLabel, /przybliżenie wagi/);
  assert.deepEqual(parseNasdaq100List(null).holdings, []);
});
