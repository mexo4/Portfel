import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  DEFAULT_SHORTCUTS,
  MAX_AVATAR_DATA_URL_LENGTH,
  getShortcutActions,
  isValidAvatar,
  normalizeUiPreferences,
  toShortcutSlots,
} from "../src/lib/ui-preferences.ts";
import { getUserProfilePersistenceFingerprint, normalizeUserProfile } from "../src/lib/profile.ts";
import { getWorkspaceRoute } from "../src/lib/workspace-routes.ts";
import { SHORTCUT_ACTIONS } from "../src/lib/ui-preferences.ts";

const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

test("an avatar is only a small raster picture in base64: no links, no SVG, nothing huge", () => {
  assert.equal(isValidAvatar(jpeg), true);
  assert.equal(isValidAvatar("data:image/png;base64,iVBORw0KGgo="), true);
  for (const value of [
    "https://example.com/a.jpg", "javascript:alert(1)", "data:image/svg+xml;base64,PHN2Zz4=", "data:text/html;base64,PGI+",
    'data:image/jpeg;base64,abc" onerror="alert(1)', `data:image/jpeg;base64,${"A".repeat(MAX_AVATAR_DATA_URL_LENGTH)}`, 42, null,
  ]) assert.equal(isValidAvatar(value), false, String(value).slice(0, 60));
});

test("preferences keep only known choices; buttons are at most six, in order, without repeats", () => {
  assert.deepEqual(normalizeUiPreferences(undefined), { theme: "light", numberStyle: "space-comma", dateStyle: "dmy-dot", displayCurrency: "portfolio", fontSize: "normal", iconSet: "outline", shortcuts: DEFAULT_SHORTCUTS });
  const preferences = normalizeUiPreferences({ fontSize: "huge", iconSet: "pastel", shortcuts: ["heatmap", "nope", "trade", "heatmap", "cash", "import", "taxes", "charts", "events"], avatar: "https://x" });
  assert.deepEqual(preferences, { theme: "light", numberStyle: "space-comma", dateStyle: "dmy-dot", displayCurrency: "portfolio", fontSize: "normal", iconSet: "pastel", shortcuts: ["heatmap", "trade", "cash", "import", "taxes", "charts"] });
  assert.deepEqual(toShortcutSlots(["cash"]), ["cash", "", "", "", "", ""]);
  // An emptied list stays empty: it is a choice, not a missing setting.
  assert.deepEqual(normalizeUiPreferences({ shortcuts: [] }).shortcuts, []);
  assert.deepEqual(getShortcutActions(["taxes", "trade"]).map((action) => action.label), ["Podatki", "Dodaj transakcję"]);
});

test("every shortcut leads to a page of the app", () => {
  for (const action of SHORTCUT_ACTIONS) {
    const path = action.href.split("?")[0];
    assert.notEqual(getWorkspaceRoute(path), "dashboard", action.href);
  }
});

test("the profile keeps the preferences through normalisation, and changing them saves the profile", () => {
  const stored = normalizeUserProfile({ displayName: "Anna", email: "a@example.invalid", uiPreferences: { fontSize: "large", iconSet: "colorful", shortcuts: ["taxes"], avatar: jpeg } });
  assert.deepEqual(stored.uiPreferences, { theme: "light", numberStyle: "space-comma", dateStyle: "dmy-dot", displayCurrency: "portfolio", fontSize: "large", iconSet: "colorful", shortcuts: ["taxes"], avatar: jpeg });
  const again = normalizeUserProfile(JSON.parse(JSON.stringify(stored)));
  assert.deepEqual(again.uiPreferences, stored.uiPreferences);
  assert.notEqual(getUserProfilePersistenceFingerprint(stored), getUserProfilePersistenceFingerprint({ ...stored, uiPreferences: { ...stored.uiPreferences, fontSize: "small" } }));
});

test("the shell applies them, and the settings page has a row of its sections", async () => {
  const [shell, app, nav, inventory] = await Promise.all([
    readFile("src/components/AppWorkspaceShell.tsx", "utf8"), readFile("src/components/PortfolioApp.tsx", "utf8"),
    readFile("src/components/SettingsSectionNav.tsx", "utf8"), readFile("../docs/privacy-data-inventory.md", "utf8"),
  ]);
  assert.match(shell, /data-font-size=\{preferences\.fontSize\} data-icon-set=\{preferences\.iconSet\}/);
  assert.match(shell, /getShortcutActions\(preferences\.shortcuts\)/);
  assert.match(app, /preferences=\{profile\.uiPreferences\}/);
  for (const id of ["avatar", "wyglad", "regionalne", "skroty", "profil", "bezpieczenstwo", "haslo", "prywatnosc", "plan"]) {
    assert.match(nav, new RegExp(`id: "${id}"`));
    assert.match(`${app}\n${await readFile("src/components/AccountPreferencesPanel.tsx", "utf8")}`, new RegExp(`id="${id}"`), id);
  }
  assert.match(inventory, /avatar/i);
});
