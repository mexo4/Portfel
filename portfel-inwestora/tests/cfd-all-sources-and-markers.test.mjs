import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { formatUnitPrice, getCfdQuoteSource, getForexPair, matchCfdScale } from "../src/lib/cfd.ts";
import { buildInstrumentTimeline, listChartInstruments } from "../src/lib/instrument-chart.ts";
import { fetchCfdHistory, fetchCfdQuoteServer, readCfdReferences } from "../src/lib/server/cfd-quotes.ts";
import { reconcileXtbOpenCfds } from "../src/lib/xtb-open-cfd.ts";

// 1.12.2026: charts for every CFD, not only US100 and currency pairs; a closed CFD's markers stay
// after a newer file; a short CFD is listed among the shorts. All prices here are made up.

const source = (symbol, marketCurrency = "USD") => getCfdQuoteSource({ instrumentType: "CFD", symbol, marketCurrency });

test("indices, commodities, metals, crypto, share CFDs and forex each have their source", () => {
  assert.deepEqual([source("US500").yahooSymbol, source("DE40").yahooSymbol, source("OIL.WTI").yahooSymbol, source("BITCOIN").yahooSymbol], ["ES=F", "^GDAXI", "CL=F", "BTC-USD"]);
  assert.deepEqual([source("SAP.DE").yahooSymbol, source("SAP.DE").quoteCurrency, source("SAP.DE").tolerance], ["SAP.DE", "EUR", 0.0075]);
  assert.equal(source("TSTA.PL", "PLN").yahooSymbol, "TSTA.WA");
  assert.equal(source("TSTA", "USD").yahooSymbol, "TSTA", "on a dollar account the import takes .US off");
  assert.equal(source("TSTA", "PLN"), null, "bare letters on another account name no market");
  assert.equal(source("BUND10Y"), null);
  assert.deepEqual(getForexPair("USDTRY"), { symbol: "USDTRY", base: "USD", quote: "TRY" });
  assert.deepEqual(getForexPair("EURINR"), { symbol: "EURINR", base: "EUR", quote: "INR" });
});

test("a złoty account saves CFD tickers with .WA added; they are still the broker's tickers", () => {
  assert.equal(source("US500.WA", "PLN").yahooSymbol, "ES=F");
  assert.equal(source("USDPLN.WA", "PLN").yahooSymbol, "USDPLN=X");
  assert.deepEqual(getForexPair("USDPLN.WA"), { symbol: "USDPLN", base: "USD", quote: "PLN" });
  assert.equal(getForexPair("PKN.WA"), null);
  assert.match(formatUnitPrice(19500, "PLN", { instrumentType: "CFD", symbol: "DE40.WA" }), /€/, "DAX points are in euro on any account");
});

const days = (entries) => entries.map(([date, low, high]) => ({ date, low, high }));

test("a source is used only when the trade prices fit its days, in one of its units", () => {
  const gold = source("GOLD");
  const week = days([["2026-03-02", 2900, 2950], ["2026-03-03", 2920, 2960], ["2026-03-04", 2955, 3000]]);
  assert.equal(matchCfdScale(gold, [{ date: "2026-03-03", price: 2945 }], week), 1);
  assert.equal(matchCfdScale(gold, [{ date: "2026-03-03", price: 2300 }], week), null, "another instrument or unit");
  assert.equal(matchCfdScale(gold, [{ date: "2026-01-05", price: 2945 }], week), null, "nothing to compare with");
  const copper = source("COPPER");
  const pounds = days([["2026-03-03", 4.5, 4.6]]);
  assert.equal(matchCfdScale(copper, [{ date: "2026-03-03", price: 10_020 }], pounds), 2204.62262, "XTB counts copper by the tonne");
  assert.equal(matchCfdScale(source("WHEAT"), [{ date: "2026-03-03", price: 5.52 }], days([["2026-03-03", 548, 556]])), 0.01);
  const five = [2945, 2930, 2950, 2940, 2000].map((price) => ({ date: "2026-03-03", price }));
  assert.equal(matchCfdScale(gold, five, week), 1, "one odd price in five is let pass");
  assert.equal(matchCfdScale(gold, five.slice(3), week), null, "one in two is not");
  assert.equal(matchCfdScale(source("US100"), [], []), 1, "a compared source needs no check");
});

const answer = (currency, rows) => async () => ({
  currency,
  points: rows.map(([date, close]) => ({ date, close })),
  candles: rows.map(([date, close]) => ({ date, open: close, high: close + 1, low: close - 1, close })),
});

test("history and quotes come in the broker's unit, or not at all", async () => {
  const pence = await fetchCfdHistory(source("TSTB.UK", "GBP"), [{ date: "2026-03-02", price: 5 }], "2026-03-02", "2026-03-03", answer("GBp", [["2026-03-02", 500], ["2026-03-03", 510]]));
  assert.deepEqual([pence.status, pence.candles.map((candle) => candle.close.toFixed(2))], ["ok", ["5.00", "5.10"]], "pence are turned into pounds");
  const other = await fetchCfdHistory(source("US500"), [{ date: "2026-03-02", price: 100 }], "2026-03-02", "2026-03-03", answer("USD", [["2026-03-02", 6000]]));
  assert.equal(other.status, "mismatch");
  assert.equal((await fetchCfdHistory(source("US500"), [], "2026-03-02", "2026-03-03", answer("EUR", [["2026-03-02", 1]]))).status, "unavailable");

  const position = { symbol: "WHEAT", marketCurrency: "USD", provider: "catalog" };
  const fetchers = {
    quote: async () => ({ symbol: "ZW=F", price: 560, marketCurrency: "USX", provider: "yahoo", fetchedAt: "2026-03-04T12:00:00.000Z", priceDate: "2026-03-04" }),
    history: answer("USX", [["2026-03-02", 550], ["2026-03-03", 552]]),
  };
  const quote = await fetchCfdQuoteServer(source("WHEAT"), position, fetchers, [{ date: "2026-03-02", price: 5.5 }]);
  assert.deepEqual([quote.price.toFixed(2), quote.previousClose.toFixed(2), quote.marketCurrency], ["5.60", "5.52", "USD"]);
  assert.equal(await fetchCfdQuoteServer(source("WHEAT"), position, fetchers, []), null, "nothing to compare with: no quote");
  assert.deepEqual(readCfdReferences([{ date: "2026-03-02", price: 5 }, { date: "x", price: 1 }, { date: "2026-03-01", price: -1 }, null]), [{ date: "2026-03-02", price: 5 }]);
});

const cfdLot = (id, direction, date, price, extra = {}) => ({ id, name: "USDPLN", symbol: "USDPLN", kind: "stock", instrumentType: "CFD", positionDirection: direction, contractMultiplier: 1000, quantity: 0.01, purchaseDate: date, purchasePrice: price, purchaseCurrency: "USD", marketCurrency: "USD", provider: "catalog", feePln: 0, createdAt: `${date}T00:00:00.000Z`, ...extra });
const closeRow = (id, positionId, side, openDate, openPrice, closeDate, closePrice) => ({
  id, operationType: "CUSTOM", date: closeDate, amount: 1, currency: "USD", metadata: { cfdTrade: { positionId, ticker: "USDPLN", name: "USDPLN", side, volume: 0.01, openDate, openPrice, closeDate, closePrice, contractMultiplier: 1000, grossResult: 1, currency: "USD" } },
});
const book = (overrides) => ({ id: "p1", name: "Test", assets: [], sales: [], operations: [], ...overrides });

test("a CFD the file shows as closed keeps both its markers after the position is gone", () => {
  const portfolio = book({
    // The position closed earlier is no longer in the lots; a newer, short one is open.
    assets: [cfdLot("new", "SHORT", "2026-03-05", 4.1)],
    operations: [closeRow("row-1", "111", "BUY", "2026-03-02", 4.05, "2026-03-04", 4.08)],
  });
  const [instrument] = listChartInstruments([portfolio]);
  assert.equal(instrument.key.endsWith(":SHORT"), true);
  assert.deepEqual(instrument.cfdReferences, [{ date: "2026-03-02", price: 4.05 }, { date: "2026-03-04", price: 4.08 }, { date: "2026-03-05", price: 4.1 }]);
  const { trades, averagePriceSteps } = buildInstrumentTimeline([portfolio], instrument);
  assert.deepEqual(trades.map((trade) => [trade.date, trade.side, trade.price]), [
    ["2026-03-02", "buy", 4.05],
    ["2026-03-04", "sell", 4.08],
    ["2026-03-05", "sell", 4.1],
  ], "the closed long is a buy and a sale; the open short began with a sale");
  assert.equal(averagePriceSteps.at(-1).averagePrice, 4.1, "the average counts the open short only");
});

test("a CFD closed in full, with nothing open, still has its chart", () => {
  const portfolio = book({ operations: [closeRow("row-1", "111", "SELL", "2026-03-02", 4.1, "2026-03-04", 4.02)] });
  const [instrument] = listChartInstruments([portfolio]);
  assert.deepEqual([instrument.isCfd, instrument.isOpen, instrument.symbol, instrument.firstTradeDate], [true, false, "USDPLN", "2026-03-02"]);
  assert.deepEqual(buildInstrumentTimeline([portfolio], instrument).trades.map((trade) => trade.side), ["sell", "buy"]);
});

const sale = { id: "s1", assetKey: "stock:USDPLN:CFD:LONG", name: "USDPLN", symbol: "USDPLN", kind: "stock", instrumentType: "CFD", positionDirection: "LONG", contractMultiplier: 1000, quantity: 0.01, salePrice: 4.07, saleDate: "2026-03-04", marketCurrency: "USD", provider: "catalog", allocations: [{ lotId: "old", quantity: 0.01, purchaseDate: "2026-03-02", purchasePrice: 4.05, purchaseCurrency: "USD" }] };
const openedFromFile = { id: "buy-old", operationType: "BUY", metadata: { lotId: "old", cfdPositionKey: "acc:111" } };

test("a closing entered by hand and then listed by the file is drawn once", () => {
  const portfolio = book({ sales: [sale], operations: [openedFromFile, closeRow("row-1", "111", "BUY", "2026-03-02", 4.05, "2026-03-04", 4.08)] });
  const [instrument] = listChartInstruments([portfolio]);
  assert.deepEqual(buildInstrumentTimeline([portfolio], instrument).trades.map((trade) => [trade.side, trade.price]), [["buy", 4.05], ["sell", 4.07]]);
});

test("at the next import the file's closing replaces the one entered by hand, so the result counts once", () => {
  const operations = [openedFromFile, { id: "op-manual-position-close-pnl-s1", operationType: "CUSTOM", metadata: {} }, { id: "op-manual-position-close-fee-s1", operationType: "FEE", metadata: {} }];
  const closing = { accountNumber: "acc", brokerPositionId: "111", positionSnapshotAt: "2026-03-05T10:00:00.000Z", operationType: "CUSTOM" };
  const result = reconcileXtbOpenCfds({ assets: [], operations, imported: [closing], sales: [sale] });
  assert.deepEqual([result.replacedManualCloses, result.sales.length, result.operations.map((operation) => operation.id)], [1, 0, ["buy-old"]]);
  // A sale that did not come from the "close" button, or a position the file still shows open, stays.
  const imported = reconcileXtbOpenCfds({ assets: [], operations: [openedFromFile], imported: [closing], sales: [sale] });
  assert.deepEqual([imported.replacedManualCloses, imported.sales.length], [0, 1]);
  const stillOpen = { ...closing, operationType: "BUY", importKey: "xtb-open-cfd:acc:111", quantity: 0.01 };
  const partly = reconcileXtbOpenCfds({ assets: [], operations, imported: [closing, stillOpen], sales: [sale] });
  assert.deepEqual([partly.replacedManualCloses, partly.sales.length], [0, 1]);
});

test("the short sales page lists short CFDs too, and sends them to the CFD form", async () => {
  const page = await readFile("src/components/DerivativeWorkspace.tsx", "utf8");
  assert.match(page, /getEntryVariant\(group\) === variant \|\| \(variant === "short" && group\.positionDirection === "SHORT"\)/);
  assert.match(page, /const rowVariant: DerivativeVariant = getEntryVariant\(group\) === "cfd" \? "cfd" : "short";/);
  assert.match(page, /getAssetEntryHref\(lotId, side, targetId, rowVariant\)/);
});
