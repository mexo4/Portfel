import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { getMovedViewHref, MOVED_VIEWS } from "../src/lib/moved-views.ts";
import { getPageViews } from "../src/lib/page-views.ts";
import { getWorkspaceRoute } from "../src/lib/workspace-routes.ts";

const shell = await readFile(new URL("../src/components/AppWorkspaceShell.tsx", import.meta.url), "utf8");
const menu = [...shell.slice(shell.indexOf("const navigationGroups"), shell.indexOf("const routeMeta"))
  .matchAll(/\{ key: "(\w+)", href: "([^"]+)", label: "([^"]+)", icon: "(\w+)"/g)]
  .map(([, key, href, label, icon]) => ({ key, href, label, icon }));
const pageFile = (href) => new URL(`../src/app/(workspace)${href}/page.tsx`, import.meta.url);

// One function, one menu entry (29.11.2026, "rozbijmy te funkcje na więcej").
test("every menu entry has a page of its own, with a title, an icon and a unique name", () => {
  assert.ok(menu.length >= 32, `menu entries: ${menu.length}`);
  for (const field of ["key", "href", "label", "icon"]) {
    assert.equal(new Set(menu.map((item) => item[field])).size, menu.length, `two entries share a ${field}`);
  }
  for (const item of menu) {
    assert.ok(existsSync(pageFile(item.href)), `${item.label}: no page at ${item.href}`);
    assert.equal(getWorkspaceRoute(item.href), item.key, `${item.href} is not recognised as ${item.key}`);
    assert.match(shell, new RegExp(`^  ${item.key}: \\{ eyebrow: `, "m"), `${item.key}: no title`);
    assert.match(shell, new RegExp(`^  ${item.icon}: <`, "m"), `${item.icon}: no icon drawing`);
  }
});

test("the functions that were hidden inside pages are in the menu", () => {
  const labels = menu.map((item) => item.label);
  for (const label of ["Mapa cieplna", "Porównanie walorów", "Notowania i zwroty", "Zyski i straty", "Skąd wynik", "Ryzyko",
    "Ekspozycja walutowa", "Kalendarz dywidend", "Subskrypcje kalendarza", "Operacje cykliczne", "Kalkulator FIRE", "Procent składany"]) {
    assert.ok(labels.includes(label), label);
  }
});

test("old addresses of moved functions lead to their new pages and keep the portfolio", () => {
  assert.equal(getMovedViewHref("/analytics/reports", { widok: "mapa", portfolio: "all", currency: "PLN" }), "/analytics/heatmap?portfolio=all&currency=PLN");
  assert.equal(getMovedViewHref("/analytics/assets", { widok: "porownanie" }), "/analytics/compare");
  assert.equal(getMovedViewHref("/analytics/performance", { widok: "okresy" }), null);
  assert.equal(getMovedViewHref("/analytics/reports", { widok: "okresy" }), "/analytics/returns");
  assert.equal(getMovedViewHref("/analytics/reports", {}), null);
  assert.equal(getMovedViewHref("/analytics/reports", { widok: "toString" }), null);
  const routeOfPage = { "/analytics/performance": "performance", "/analytics/structure": "structure", "/analytics/reports": "reports", "/analytics/assets": "assetCharts" };
  for (const [page, views] of Object.entries(MOVED_VIEWS)) {
    for (const [view, target] of Object.entries(views)) {
      assert.ok(menu.some((item) => item.href === target), `${target} is not in the menu`);
      assert.ok(existsSync(pageFile(target)));
      // A view that moved away is not also still a tab of the old page.
      assert.ok(!getPageViews(routeOfPage[page]).some((tab) => tab.id === view), `${page} still has the tab ${view}`);
    }
  }
});

// The HTTP check of the GPW workflow needs a built app and a database, so a renamed title only failed there.
test("the title that the GPW HTTP check looks for is the events page's title", async () => {
  const script = await readFile(new URL("../scripts/run-gpw-quality-http-e2e.mjs", import.meta.url), "utf8");
  const expected = script.match(/\(await appPage\.text\(\)\)\.includes\("([^"]+)"\)/)?.[1];
  assert.ok(expected, "the check was rewritten; update this test with it");
  assert.equal(shell.match(/^  events: \{ eyebrow: "[^"]*", title: "([^"]+)"/m)?.[1], expected);
});

test("the old pages redirect before showing anything", async () => {
  for (const page of Object.keys(MOVED_VIEWS)) {
    const source = await readFile(pageFile(page), "utf8");
    assert.match(source, new RegExp(`getMovedViewHref\\("${page}", await searchParams\\)`));
    assert.match(source, /if \(moved\) redirect\(moved\);/);
  }
});

test("a due recurring operation is still announced on the cash page", async () => {
  const cash = await readFile(new URL("../src/components/CashWorkspace.tsx", import.meta.url), "utf8");
  assert.match(cash, /getDueRecurringOccurrences\(selectedPortfolio/);
  assert.match(cash, /\/portfolio\/recurring\?portfolio=/);
});

test("the remembered folded menu is read after the first render, and not overwritten before that", () => {
  assert.match(shell, /const \[isSidebarCollapsed, setIsSidebarCollapsed\] = useState\(false\);/);
  assert.match(shell, /const \[expandedNavGroups, setExpandedNavGroups\] = useState\(DEFAULT_NAV_GROUP_STATE\);/);
  assert.match(shell, /if \(hasReadMenuPreferences\) window\.localStorage\.setItem\(SIDEBAR_COLLAPSED_STORAGE_KEY/);
  assert.match(shell, /if \(hasReadMenuPreferences\) window\.localStorage\.setItem\(NAV_GROUPS_STORAGE_KEY/);
});
