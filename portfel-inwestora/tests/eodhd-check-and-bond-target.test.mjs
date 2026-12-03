import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const { describeEodhdHealth } = await import("../src/lib/provider-health.ts");
const { getDefaultOperationTarget, resolvePortfolioOperationTarget } = await import("../src/lib/portfolio-operation-target.ts");

// 3.12.2026: on the server every price fell to Yahoo and every currency to NBP, so EODHD did not
// answer there. The admin page now says why; the bond form no longer asks to choose the only portfolio.
const base = { configured: true, userStatus: 200, quoteStatus: 200, plan: "All-In-One", requests: 10, dailyLimit: 100000, quoteWorks: true };

test("the EODHD check says what is wrong and what to do", () => {
  assert.match(describeEodhdHealth({ ...base, configured: false, userStatus: null, quoteStatus: null }), /nie ma klucza EODHD_API_KEY/);
  assert.match(describeEodhdHealth({ ...base, userStatus: 401, quoteStatus: 401, quoteWorks: false }), /odrzuca klucz/);
  assert.match(describeEodhdHealth({ ...base, userStatus: 200, quoteStatus: 402, quoteWorks: false, requests: 20, dailyLimit: 20 }), /Wyczerpany dzienny limit EODHD \(20 zapytań\)/);
  assert.match(describeEodhdHealth({ ...base, userStatus: null, quoteStatus: null, quoteWorks: false }), /nie odpowiada/);
  assert.match(describeEodhdHealth({ ...base, quoteStatus: 200, quoteWorks: false, plan: "EOD" }), /nie daje kursu USD\/PLN.*plan EOD/);
  assert.equal(describeEodhdHealth(base), "EODHD działa (plan All-In-One, dziś 10 z 100000 zapytań).");
});

test("the check is for admins only and never returns the key", async () => {
  const route = await readFile(new URL("../src/app/api/admin/provider-health/route.ts", import.meta.url), "utf8");
  assert.match(route, /accountData\.user\.role !== "admin"/);
  const server = await readFile(new URL("../src/lib/server/provider-health.ts", import.meta.url), "utf8");
  assert.doesNotMatch(server, /key:\s|apiKey:|token:/, "the result has no key field");
});

test("a scope with one portfolio writes to it without asking; several still need a choice", () => {
  assert.equal(getDefaultOperationTarget(["p1"]), "p1");
  assert.equal(getDefaultOperationTarget(["p1", "p2"]), "");
  assert.equal(getDefaultOperationTarget([]), "");
  const portfolios = [{ id: "p1" }, { id: "p2" }];
  assert.equal(resolvePortfolioOperationTarget({ portfolios, selectedPortfolioIds: ["p1"], isAggregate: true, targetPortfolioId: getDefaultOperationTarget(["p1"]), activePortfolioId: "" }).ok, true);
  assert.equal(resolvePortfolioOperationTarget({ portfolios, selectedPortfolioIds: ["p1", "p2"], isAggregate: true, targetPortfolioId: getDefaultOperationTarget(["p1", "p2"]), activePortfolioId: "" }).ok, false);
});
