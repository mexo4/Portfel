import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  parseInterestTableIndex,
  parseInterestTablePdfPath,
  parseInterestTableRate,
  parseLetterMargin,
  parseLetterRedemptionFee,
} from "../src/lib/treasury-bond-tables.ts";
import { buildRateSchedule, calculateBondQuoteSnapshot } from "../src/lib/server/treasury-bonds.ts";
import { createFallbackTreasuryBondSeries } from "../src/lib/treasury-bonds.ts";
import { buildAutomaticBondCouponAdjustments } from "../src/lib/portfolio-state.ts";

// Excerpts of the public documents as the app reads them (obligacjeskarbowe.pl, 29.11.2026).
const NEW_TABLE = `TABELA ODSETKOWA EMERYTALNYCH DZIESIĘCIOLETNICH OSZCZĘDNOŚCIOWYCH OBLIGACJI SKARBOWYCH NABYTYCH W DNIACH OD 2024-01-01 DO 2024-01-31
  Oprocentowanie w bieżącym okresie: 4,00% Okres odsetkowy: 3 EDO0134 Warszawa, 2025-12-16`;
const OLD_TABLE = `Oprocentowanie obligacji EDO1026 w drugim rocznym okresie odsetkowym wynosi 3,30 % w skali roku. 3,35 5,60
  TABELA ODSETKOWA OBLIGACJI 10-LETNICH EDO1026 Wartości skumulowanych odsetek`;
const FIRST_OLD_TABLE = `TABELA ODSETKOWA OBLIGACJI 10-LETNICH EDO1026 … wynosi 100 zł. Oprocentowanie obligacji EDO1026 w pierwszym roku wynosi 2,50 % w skali roku.`;
const INDEX = `<select><option class="choices__inner" value="218263,edo" data-id="edo"> EDO0134 </option></select>
  <select><option class="choices__inner" value="0"> Okres odsetkowy </option>
  <option class="choices__inner" value="22774,218263" data-id="218263"> 2026-01-01 -&gt; 2027-01-01 </option>
  <option class="choices__inner" value="20089,218263" data-id="218263"> 2024-01-01 -&gt; 2025-01-01 </option></select>`;

test("a table states the period's rate in either wording, and only for its own series", () => {
  assert.deepEqual(parseInterestTableRate(NEW_TABLE, "EDO0134"), { annualRate: 4, yearIndex: 3 });
  assert.deepEqual(parseInterestTableRate(OLD_TABLE, "EDO1026"), { annualRate: 3.3, yearIndex: 2 });
  assert.deepEqual(parseInterestTableRate(FIRST_OLD_TABLE, "EDO1026"), { annualRate: 2.5, yearIndex: 1 });
  assert.equal(parseInterestTableRate(NEW_TABLE, "EDO0135"), null);
  assert.equal(parseInterestTableRate(OLD_TABLE, "EDO0134"), null);
  assert.equal(parseInterestTableRate("List emisyjny EDO0134, oprocentowanie 4,00%", "EDO0134"), null);
});

test("the table list gives each series its periods, oldest first, and a table page its PDF", () => {
  assert.deepEqual(parseInterestTableIndex(INDEX).get("EDO0134"), [
    { tableId: "20089", from: "2024-01-01", to: "2025-01-01" },
    { tableId: "22774", from: "2026-01-01", to: "2027-01-01" },
  ]);
  assert.equal(parseInterestTablePdfPath('<a href="/media_files/67f7a269.pdf">Pobierz tabelę odsetkową</a>'), "/media_files/67f7a269.pdf");
});

test("the issue letter's fee and margin are read with Polish endings", () => {
  // Both failed before: "wyższą" and "stałą marżę" did not match, so every series had no redemption fee.
  assert.equal(parseLetterRedemptionFee("jest pomniejszana o kwotę narosłych odsetek, ale nie wyższą niż 2,00 zł (dwa złote); potrącenie"), "2,00");
  assert.equal(parseLetterRedemptionFee("nie wyższa niż\n0,70 zł"), "0,70");
  assert.equal(parseLetterMargin("powiększonej o stałą marżę w wysokości 1,50%. 17. Sposób"), "1,50");
});

const edo = { ...createFallbackTreasuryBondSeries("EDO0134"), firstYearRate: 6.9, marginRate: 1.5 };
const periods = [1, 2, 3].map((yearIndex) => ({ tableId: `t${yearIndex}`, from: `${2023 + yearIndex}-01-01`, to: `${2024 + yearIndex}-01-01` }));
const rates = { t1: { yearIndex: 1, annualRate: 6.9 }, t2: { yearIndex: 2, annualRate: 6.2 }, t3: { yearIndex: 3, annualRate: 4 } };

test("every published period takes its table's rate; a started period without one is marked", async () => {
  const full = await buildRateSchedule(edo, { periods: async () => periods, rate: async (_code, id) => rates[id] }, "2026-11-29");
  assert.deepEqual(full.rateSchedule.map((entry) => [entry.yearIndex, entry.annualRate, entry.source]),
    [[1, 6.9, "official-table"], [2, 6.2, "official-table"], [3, 4, "official-table"]]);
  assert.equal(full.complete, true);
  const missing = await buildRateSchedule(edo, { periods: async () => periods, rate: async (_code, id) => (id === "t3" ? null : rates[id]) }, "2026-11-29");
  assert.equal(missing.complete, false);
  assert.deepEqual(missing.rateSchedule.map((entry) => [entry.annualRate, entry.source]), [[6.9, "official-table"], [6.2, "official-table"], [6.2, "fallback"]]);
  // Nothing published at all: only the first year's rate from the offer, and the series says it is incomplete.
  const none = await buildRateSchedule(edo, { periods: async () => [], rate: async () => null }, "2026-11-29");
  assert.deepEqual([none.complete, none.rateSchedule[0].annualRate, none.rateSchedule.at(-1).source], [false, 6.9, "fallback"]);
});

test("with the official rates the value matches the official table to the grosz", () => {
  const series = { ...edo, rateSchedule: [1, 2, 3].map((yearIndex) => ({ yearIndex, annualRate: rates[`t${yearIndex}`].annualRate, source: "official-table" })) };
  // EDO0134 bought 1.01.2024, interest per bond from the table of its third period.
  for (const [asOf, interest] of [["2026-01-02", 13.54], ["2026-02-01", 13.91], ["2026-06-01", 15.41], ["2027-01-01", 18.07]]) {
    const { price } = calculateBondQuoteSnapshot({ series, purchaseDate: "2024-01-01", asOfDate: asOf });
    assert.equal(Math.round((price - 100) * 100) / 100, interest, asOf);
  }
});

test("a coupon counts only from its payment day", () => {
  const bondMeta = { ...createFallbackTreasuryBondSeries("COI0329"), firstYearRate: 6.3, marginRate: 1.5,
    rateSchedule: [{ yearIndex: 1, annualRate: 6.3, source: "official-table" }, { yearIndex: 2, annualRate: 3.7, source: "official-table" }] };
  const asset = { id: "a1", kind: "bond", symbol: "COI0329", quantity: 10, purchaseDate: "2025-03-10", bondMeta };
  // Until 29.11.2026 the coupons of 2027 and 2028 were already part of the realised result.
  assert.deepEqual(buildAutomaticBondCouponAdjustments([asset], [], "STANDARD", "2026-11-29").map((item) => [item.date, item.amount]),
    [["2026-03-10", 51.03]]);
  assert.deepEqual(buildAutomaticBondCouponAdjustments([asset], [], "STANDARD", "2026-03-09"), []);
  assert.deepEqual(buildAutomaticBondCouponAdjustments([asset], [], "STANDARD", "2027-03-10").map((item) => [item.date, item.amount]),
    [["2027-03-10", 29.97], ["2026-03-10", 51.03]]);
});

test("the made-up inflation lookup is gone", async () => {
  const source = await readFile(new URL("../src/lib/server/treasury-bonds.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /bdl\.stat\.gov\.pl|GUS_VARIABLE/);
  assert.match(source, /SERIES_CACHE_PREFIX = "treasury-bond-series-v3:"/);
});

test("the chart values the holding with the same calculation, from each purchase", async () => {
  const { buildBondValueSeries } = await import("../src/lib/bond-value-series.ts");
  const series = { ...edo, rateSchedule: [1, 2, 3].map((yearIndex) => ({ yearIndex, annualRate: rates[`t${yearIndex}`].annualRate, source: "official-table" })) };
  const points = buildBondValueSeries([{ purchaseDate: "2024-01-01", quantity: 10, purchasePrice: 100 }, { purchaseDate: "2025-06-01", quantity: 5, purchasePrice: 99.9 }], series, "2026-02-01");
  assert.deepEqual([points[0].date, points[0].value, points[0].paidIn], ["2024-01-01", 1000, 1000]);
  const last = points.at(-1);
  // 10 bonds at 113.91 (official table) and 5 of the second purchase.
  const second = calculateBondQuoteSnapshot({ series, purchaseDate: "2025-06-01", asOfDate: "2026-02-01" }).price;
  assert.deepEqual([last.date, last.value, last.paidIn, last.couponsPaid], ["2026-02-01", Math.round((1139.1 + 5 * Math.round(second * 100) / 100) * 100) / 100, 1499.5, 0]);
  assert.ok(points.length <= 450);
  assert.ok(points.some((point) => point.date === "2025-12-31") && points.some((point) => point.date === "2025-06-01"));
  assert.deepEqual(buildBondValueSeries([], series, "2026-02-01"), []);
  // COI pays its interest out: the value falls back to the nominal and the paid coupon is kept apart.
  const coi = { ...createFallbackTreasuryBondSeries("COI0329"), firstYearRate: 6.3, rateSchedule: [{ yearIndex: 1, annualRate: 6.3, source: "official-table" }, { yearIndex: 2, annualRate: 3.7, source: "official-table" }] };
  const coiPoints = buildBondValueSeries([{ purchaseDate: "2025-03-10", quantity: 10, purchasePrice: 100 }], coi, "2026-04-10");
  assert.equal(coiPoints.find((point) => point.date === "2026-03-10").value, 1000);
  assert.equal(coiPoints.at(-1).couponsPaid, 63);
});

test("adding a bond keeps the bond form open with its confirmation", async () => {
  const app = await readFile(new URL("../src/components/PortfolioApp.tsx", import.meta.url), "utf8");
  // Since 3.12.2026 the bond form has a page of its own and is always shown there, so clearing the
  // form leaves it open; the confirmation is set after the clearing.
  assert.match(app, /resetAssetEntryForm\(\);\r?\n.*\r?\n\s*setBondSuccess\(`Obligacja została dodana/);
  const page = await readFile(new URL("../src/components/BondsWorkspace.tsx", import.meta.url), "utf8");
  assert.match(page, /\{workspace\.bondEntryForm\}/);
});

test("an old series is said to be sold in its month only, and a rate that was not read is not 0%", async () => {
  const { describeTreasuryBondSaleMonth, getCurrentSeriesRate, isTreasuryBondPurchaseDateInIssueWindow } = await import("../src/lib/treasury-bonds.ts");
  assert.equal(describeTreasuryBondSaleMonth("EDO0528"), "w maju 2018");
  assert.equal(isTreasuryBondPurchaseDateInIssueWindow("EDO0528", "2018-05-15"), true);
  assert.equal(isTreasuryBondPurchaseDateInIssueWindow("EDO0528", "2026-11-29"), false);
  const entry = (yearIndex, annualRate, source = "official-table") => ({ yearIndex, annualRate, source });
  assert.equal(getCurrentSeriesRate({ rateSchedule: [entry(1, 2.7), entry(9, 4.5)] }), 4.5);
  assert.equal(getCurrentSeriesRate({ rateSchedule: [entry(1, 0, "fallback"), entry(2, 0, "fallback")], ratesIncomplete: true }), null);
  assert.equal(getCurrentSeriesRate({ rateSchedule: [] }), null);
  const app = await readFile(new URL("../src/components/PortfolioApp.tsx", import.meta.url), "utf8");
  assert.ok(app.indexOf("!isTreasuryBondPurchaseDateInIssueWindow(normalizedCode, purchaseDate)") > 0);
  const server = await readFile(new URL("../src/lib/server/treasury-bonds.ts", import.meta.url), "utf8");
  assert.match(server, /\.\.\.\(letterUrl && !letterText \? \{ ratesIncomplete: true \} : \{\}\)/);
});

// Seen only in a production build: the bundled library could not find its worker, so no PDF was read.
test("the PDF library stays outside the server bundle", async () => {
  const config = await readFile(new URL("../next.config.ts", import.meta.url), "utf8");
  assert.match(config, /serverExternalPackages: \["pdfjs-dist"\]/);
});
