import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

for (const name of ["DATABASE_URL", "POSTGRES_CA_CERT_PATH", "POSTGRES_CA_CERT_BASE64"]) delete process.env[name];

const { ASSET_ENTRY_MODE_OPTIONS, getEntryModeFundType, toAssetSearchMode } = await import("../src/lib/constants.ts");
const { BOND_ENTRY_PATH, getAssetEntryHref, getAssetEntryMode, getEntryVariant, getHeldInstrumentDraftFields } = await import("../src/lib/asset-entry-prefill.ts");
const { getPageViews, resolvePageView } = await import("../src/lib/page-views.ts");
const { getWorkspaceRoute } = await import("../src/lib/workspace-routes.ts");

// 3.12.2026: ETF and ETC became two tabs of the add-transaction form, and treasury bonds left it
// for a page of their own in Majątek ("Obligacje Skarbowe").

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("the form's tabs: ETF and ETC apart, no bonds", () => {
  const values = ASSET_ENTRY_MODE_OPTIONS.map((option) => option.value);
  assert.deepEqual(values.filter((value) => value === "etf" || value === "etc"), ["etf", "etc"]);
  assert.equal(values.includes("bond"), false);
  assert.deepEqual(ASSET_ENTRY_MODE_OPTIONS.filter((option) => option.value === "etf" || option.value === "etc").map((option) => option.label), ["ETF", "ETC"]);
  // Both search the same exchange-traded products; only what is recorded differs.
  assert.equal(toAssetSearchMode("etc"), "etf");
  assert.equal(toAssetSearchMode("etf"), "etf");
  assert.equal(toAssetSearchMode("stock-gpw"), "stock-gpw");
  assert.equal(getEntryModeFundType("etc"), "ETC");
  assert.equal(getEntryModeFundType("etf"), "ETF");
  assert.equal(getEntryModeFundType("stock-global"), undefined);
});

const lot = (extra) => ({ id: "l", kind: "etf", name: "Made-up Physical Gold", symbol: "MGLD", marketCurrency: "USD", purchaseCurrency: "USD", provider: "eodhd", purchaseDate: "2026-01-02", createdAt: "", ...extra });

test("a held ETC opens on the ETC tab, an ETF on the ETF tab", () => {
  assert.equal(getAssetEntryMode(lot({ instrumentType: "ETC" })), "etc");
  assert.equal(getAssetEntryMode(lot({ instrumentType: "ETF" })), "etf");
  assert.equal(getAssetEntryMode(lot({})), "etf");
  assert.equal(getHeldInstrumentDraftFields(lot({ instrumentType: "ETC" })).fundType, "ETC");
});

test("the tab decides ETF or ETC; the old chooser is gone and a name saying ETC gets a hint", async () => {
  const form = await source("src/components/AddAssetForm.tsx");
  assert.doesNotMatch(form, /ETC \(surowce, np\. złoto\)/);
  assert.doesNotMatch(form, /<span>Rodzaj<\/span>/);
  assert.match(form, /Nazwa wskazuje na ETC/);
  const app = await source("src/components/PortfolioApp.tsx");
  // A picked product keeps the tab's choice; only a draft without one falls back to the name.
  assert.match(app, /fundType: selectedEtf \? currentDraft\.fundType \?\? suggestExchangeProductType\(/);
  // Switching between ETF and ETC keeps the product found.
  assert.match(app, /if \(fundType && searchMode === "etf" && getEntryModeFundType\(entryMode\)\) \{\s*setEntryMode\(mode\);\s*setDraft\(\(currentDraft\) => \(\{ \.\.\.currentDraft, fundType \}\)\);\s*return;/);
});

test("bonds have their own page in Majątek, and a held bond's actions lead there", async () => {
  assert.equal(BOND_ENTRY_PATH, "/wealth/bonds");
  assert.equal(getWorkspaceRoute("/wealth/bonds"), "bonds");
  assert.equal(getWorkspaceRoute("/wealth"), "wealth");
  assert.equal(getEntryVariant({ kind: "bond" }), "bond");
  assert.equal(getEntryVariant({ kind: "etf", positionDirection: "LONG" }), "asset");
  assert.equal(getAssetEntryHref("l", "sell", undefined, "bond"), "/wealth/bonds?walor=l&strona=sprzedaj");
  assert.equal(getAssetEntryHref("l", "buy", "p", "bond"), "/wealth/bonds?walor=l&strona=kup&cel=p");
  assert.deepEqual(getPageViews("bonds").map((view) => view.id), ["dodaj", "posiadane"]);
  assert.equal(resolvePageView("bonds", new URLSearchParams("walor=l&strona=kup")), "dodaj");
  assert.equal(resolvePageView("bonds", new URLSearchParams("widok=posiadane")), "posiadane");

  const shell = await source("src/components/AppWorkspaceShell.tsx");
  assert.match(shell, /\{ key: "bonds", href: "\/wealth\/bonds", label: "Obligacje Skarbowe"/);
  const page = await source("src/app/(workspace)/wealth/bonds/page.tsx");
  assert.match(page, /WorkspaceBondsPage/);
  const app = await source("src/components/PortfolioApp.tsx");
  // The add-transaction form shows the asset form only; the bond form is handed to the bond page.
  assert.doesNotMatch(app, /entryMode === "bond" \? <TreasuryBondForm/);
  assert.match(app, /const bondEntryForm = <TreasuryBondForm/);
  const bonds = await source("src/components/BondsWorkspace.tsx");
  assert.match(bonds, /reset\("bond"\)/);
  assert.match(bonds, /workspace\.bondEntryForm/);
});

test("the positions column is headed only Dziś, and the price stays under the day's change", async () => {
  // The user asked to drop the word "kurs" from the header, not the price itself.
  const positions = await source("src/components/PositionsWorkspace.tsx");
  assert.match(positions, /<th className="num">Dziś<\/th>/);
  assert.doesNotMatch(positions, /Dziś · kurs/);
  assert.match(positions, /formatPercent\(getRowDailyPercent\(group\)\) : "—"\}<small className="positions-row-price">\{typeof group\.currentUnitPrice === "number" \? formatUnitPrice\(/);
});
