import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { applyEntryVariant, getAssetEntryHref, getEntryVariant } from "../src/lib/asset-entry-prefill.ts";
import { getPageViews } from "../src/lib/page-views.ts";
import { buildWealthSectionTotals, getWealthSectionOf, WEALTH_SECTION_IDS, WEALTH_SECTIONS } from "../src/lib/wealth-sections.ts";

// 29.11.2026: CFD (with forex) and short sales got pages of their own, so the add-transaction form
// lost "Typ pozycji" and "Kierunek"; "Majątek" was split into deposits, loans, real estate and movables.

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const draft = { instrumentType: "CFD", positionDirection: "SHORT", contractMultiplier: 20, contractMultiplierInput: "20", symbol: "X" };

test("a holding belongs to one of three forms; a short CFD is a CFD", () => {
  assert.equal(getEntryVariant({ instrumentType: "CFD", positionDirection: "SHORT" }), "cfd");
  assert.equal(getEntryVariant({ instrumentType: "STOCK", positionDirection: "SHORT" }), "short");
  assert.equal(getEntryVariant({ instrumentType: "ETF", positionDirection: "LONG" }), "asset");
  assert.equal(getEntryVariant({}), "asset");
});

test("the ordinary form cannot make a CFD or a short, whatever the draft carried", () => {
  const ordinary = applyEntryVariant(draft, "asset");
  assert.deepEqual([ordinary.instrumentType, ordinary.positionDirection, ordinary.contractMultiplier, ordinary.contractMultiplierInput], [undefined, "LONG", undefined, ""]);
  const short = applyEntryVariant(draft, "short");
  assert.deepEqual([short.instrumentType, short.positionDirection, short.contractMultiplier], [undefined, "SHORT", undefined]);
  const cfd = applyEntryVariant({ ...draft, instrumentType: undefined }, "cfd");
  assert.deepEqual([cfd.instrumentType, cfd.positionDirection, cfd.contractMultiplier], ["CFD", "SHORT", 20]);
});

test("a position's actions lead to the form of its kind", () => {
  assert.equal(getAssetEntryHref("l", "sell", undefined, "cfd"), "/portfolio/cfd?walor=l&strona=sprzedaj");
  assert.equal(getAssetEntryHref("l", "buy", "p", "short"), "/portfolio/short?walor=l&strona=kup&cel=p");
  assert.equal(getAssetEntryHref("l", "buy"), "/portfolio/positions?add=asset&walor=l&strona=kup");
});

test("the form has no position type, and the direction only on the CFD page", async () => {
  const form = await source("src/components/AddAssetForm.tsx");
  assert.doesNotMatch(form, /Typ pozycji/);
  // Inside the block that only the CFD page shows (the pair chooser comes before it there).
  assert.match(form, /\{variant === "cfd" \? \(\s*<div[\s\S]{0,1200}<span>Kierunek<\/span>/);
  assert.equal(form.match(/<span>Kierunek<\/span>/g).length, 1);
  for (const route of ["cfd", "shortSelling"]) assert.deepEqual(getPageViews(route).map((view) => view.id), ["dodaj", "otwarte"]);
});

const today = "2026-11-29";
const item = (kind, category, extra = {}) => ({ id: `${kind}-${category}`, kind, category, name: category, value: 1_000, currency: "PLN", addedAt: "2026-01-01", description: "", annualChangePercent: 10, createdAt: "", updatedAt: "", ...extra });

test("every kind of holding has exactly one section", async () => {
  const wealth = await source("src/components/WealthWorkspace.tsx");
  const listed = [...wealth.matchAll(/\{ value: "([a-z-]+)", label: "[^"]+" \}/g)].map((match) => match[1]);
  const inSections = WEALTH_SECTION_IDS.flatMap((id) => [...WEALTH_SECTIONS[id].categories]);
  assert.deepEqual([...inSections].sort(), [...listed].sort(), "the form's categories and the sections must match");
  assert.equal(getWealthSectionOf(item("asset", "deposit")), "deposits");
  assert.equal(getWealthSectionOf(item("asset", "apartment")), "realEstate");
  assert.equal(getWealthSectionOf(item("asset", "gold")), "movables");
  assert.equal(getWealthSectionOf(item("liability", "mortgage")), "loans");
  // An unknown category is still shown somewhere.
  assert.equal(getWealthSectionOf(item("asset", "unknown")), "movables");
  assert.equal(getWealthSectionOf(item("liability", "unknown")), "loans");
});

test("a section counts only its own items, in złoty", () => {
  const items = [item("asset", "apartment", { value: 2_000, currency: "EUR" }), item("asset", "car")];
  const totals = buildWealthSectionTotals(items, "realEstate", today, (currency) => (currency === "EUR" ? 4 : 1));
  assert.deepEqual([totals.count, totals.valuePln, totals.nextYearPln, totals.nextDate], [1, 8_000, 8_800, null]);
});

test("deposits show their interest and nearest end; loans their next installment", () => {
  const deposit = item("asset", "deposit", { deposit: { principal: 10_000, startDate: "2026-06-01", termMonths: 12, annualRatePercent: 5, capitalization: "maturity", taxed: false } });
  const deposits = buildWealthSectionTotals([deposit], "deposits", today, () => 1);
  assert.equal(deposits.principalPln, 10_000);
  assert.equal(deposits.interestAtMaturityPln, 500);
  assert.ok(deposits.interestPln > 240 && deposits.interestPln < 260, String(deposits.interestPln));
  assert.equal(deposits.nextDate, "2027-06-01");
  const loan = item("liability", "loan", { loan: { principal: 12_000, startDate: "2026-11-10", termMonths: 12, annualRatePercent: 0, installment: "equal" } });
  const loans = buildWealthSectionTotals([loan], "loans", today, () => 1);
  assert.deepEqual([loans.valuePln, loans.nextInstallmentsPln, loans.remainingInterestPln, loans.nextDate], [12_000, 1_000, 0, "2026-12-10"]);
});
