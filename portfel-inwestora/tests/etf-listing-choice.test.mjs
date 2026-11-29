import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { describeSearchResult, sortEtfListings } from "../src/lib/etf-listing-choice.ts";

// 29.11.2026, found on the deployed app: the ETF search returns unchecked listings (an exchange
// code, no price source, and USD as a stand-in currency), and the comparison used them as they were,
// so no ETF added there could be drawn.

const listing = (exchangeCode, extra = {}) => ({
  listingId: `id-${exchangeCode}`, symbol: "TEST", name: "Test UCITS ETF", kind: "etf", marketCurrency: "USD", provider: "eodhd",
  exchange: exchangeCode, exchangeCode, priceStatus: "unchecked", instrumentIdentity: { ticker: "TEST", exchangeCode }, ...extra,
});

test("main venues come first, the rest keep the order of the search", () => {
  const sorted = sortEtfListings(["GD", "GF", "IM", "LA", "NA", "GR"].map((code) => listing(code)));
  assert.deepEqual(sorted.map((item) => item.exchangeCode), ["GR", "NA", "IM", "GD", "GF", "LA"]);
});

test("a small exchange given by name goes last", () => {
  const sorted = sortEtfListings([listing("DU", { exchange: "Dusseldorf Stock Exchange" }), listing("XX", { exchange: "Amsterdam" })]);
  assert.deepEqual(sorted.map((item) => item.exchangeCode), ["XX", "DU"]);
});

test("an unchecked listing does not show a guessed currency", () => {
  assert.equal(describeSearchResult(listing("GD", { subtitle: "Rynek do potwierdzenia" })), "TEST · giełda GD");
  assert.equal(
    describeSearchResult(listing("NA", { subtitle: "Euronext Amsterdam", instrumentIdentity: { ticker: "TEST", currency: "EUR" } })),
    "TEST · Euronext Amsterdam · EUR"
  );
  assert.equal(describeSearchResult({ symbol: "MSFT", name: "Microsoft", kind: "stock", marketCurrency: "USD", provider: "finnhub", source: "catalog" }), "MSFT");
});

test("a picked ETF listing gets its price source before it is compared", async () => {
  const picker = await readFile(new URL("../src/components/InstrumentSearchPicker.tsx", import.meta.url), "utf8");
  assert.match(picker, /const listing = await resolveEtfListingPrice\(result as EtfListing\);/);
  assert.match(picker, /listing\.priceStatus === "unavailable"/);
  assert.match(picker, /onPick\(listing, mode\);/);
});
