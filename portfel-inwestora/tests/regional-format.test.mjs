import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test, { afterEach } from "node:test";
import {
  DEFAULT_REGIONAL_FORMAT,
  createDateFormat,
  createNumberFormat,
  formatFixed,
  isDefaultRegionalFormat,
  setRegionalFormat,
} from "../src/lib/regional-format.ts";
import { formatCurrency, formatDate, formatNumber } from "../src/lib/utils.ts";
import { normalizeUiPreferences } from "../src/lib/ui-preferences.ts";

afterEach(() => setRegionalFormat(DEFAULT_REGIONAL_FORMAT));

const choose = (numberStyle, dateStyle = "dmy-dot") => setRegionalFormat({ numberStyle, dateStyle });
/** Intl writes narrow and non-breaking spaces; compare with ordinary ones. */
const plain = (text) => text.replace(/[  ]/g, " ");

test("the default is exactly what Polish formatting printed before", () => {
  for (const value of [0, 12.5, 1234.5, -1234567.891]) {
    assert.equal(createNumberFormat({ maximumFractionDigits: 2 }).format(value), new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 }).format(value));
  }
  assert.equal(formatCurrency(1234567.89, "PLN"), new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN", maximumFractionDigits: 2 }).format(1234567.89));
  assert.equal(formatDate("2026-12-31"), "31.12.2026");
});

test("each number notation sets its own separators, from four digits on, and keeps the currency", () => {
  const expected = { "space-dot": "1 234 567.89", "comma-dot": "1,234,567.89", "dot-comma": "1.234.567,89" };
  for (const [style, text] of Object.entries(expected)) {
    choose(style);
    assert.equal(plain(formatNumber(1234567.89, 2)), text, style);
  }
  choose("comma-dot");
  assert.equal(formatNumber(1234.5, 2), "1,234.5");
  assert.equal(plain(formatCurrency(1234.5, "PLN")), "1,234.50 zł");
  assert.match(plain(formatCurrency(0.00001234, "PLN")), /^0\.0000123 zł$/);
  assert.equal(formatFixed(-3.456, 1), "-3.5");
  choose("space-comma");
  assert.equal(formatFixed(12, 2), "12,00");
});

test("a formatter made before the choice follows it: it is read when printing", () => {
  const made = createNumberFormat({ maximumFractionDigits: 2 });
  const dates = createDateFormat({ day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
  assert.equal(made.format(0.5), "0,5");
  choose("comma-dot", "iso");
  assert.equal(made.format(0.5), "0.5");
  assert.equal(dates.format(new Date("2026-01-05T12:00:00Z")), "2026-01-05");
});

test("dates in digits take the chosen order, with their time; dates in words stay Polish", () => {
  const moment = new Date("2026-03-07T09:05:00Z");
  const digits = { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" };
  const expected = { iso: "2026-03-07, 09:05", "dmy-slash": "07/03/2026, 09:05", "mdy-slash": "03/07/2026, 09:05" };
  for (const [style, text] of Object.entries(expected)) {
    choose("space-comma", style);
    assert.equal(createDateFormat(digits).format(moment), text, style);
  }
  choose("space-comma", "iso");
  assert.equal(formatDate("2026-12-31"), "2026-12-31");
  assert.equal(createDateFormat({ timeZone: "UTC" }).format(moment), "2026-03-07");
  assert.match(createDateFormat({ day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(moment), /^7 marca 2026$/);
  assert.match(createDateFormat({ month: "short" }).format(moment), /^mar/);
});

test("unknown saved choices fall back to the Polish defaults and the portfolio's currency", () => {
  const preferences = normalizeUiPreferences({ numberStyle: "roman", dateStyle: "julian", displayCurrency: "DOGE" });
  assert.deepEqual([preferences.numberStyle, preferences.dateStyle, preferences.displayCurrency], ["space-comma", "dmy-dot", "portfolio"]);
  assert.equal(isDefaultRegionalFormat(preferences), true);
  assert.equal(normalizeUiPreferences({ displayCurrency: "EUR" }).displayCurrency, "EUR");
});

test("the server never takes a user's choice: the app sets it only in the browser", async () => {
  const app = await readFile("src/components/PortfolioApp.tsx", "utf8");
  const hook = await readFile("src/components/useRegionalSettings.ts", "utf8");
  assert.match(hook, /const isInBrowser = useSyncExternalStore\(subscribeToNothing, \(\) => true, \(\) => false\);/);
  assert.match(hook, /if \(isInBrowser\) setRegionalFormat\(\{ numberStyle, dateStyle \}\);/);
  assert.equal(hook.match(/setRegionalFormat\(/g).length, 1);
  // In the large component the call itself would stop React's compiler from keeping its memos.
  assert.doesNotMatch(app, /setRegionalFormat/);
  assert.match(app, /useRegionalSettings\(profile\.uiPreferences\)/);
  assert.match(app, /searchParams\.get\("currency"\) \?\? \(displayCurrency === "portfolio" \? undefined : displayCurrency\)/);
});

test("the app's screens do not format numbers or dates on their own", async () => {
  const offenders = [];
  for (const folder of ["src/components", "src/app/narzedzia"]) {
    for (const entry of await readdir(folder, { recursive: true })) {
      // The field for typing amounts keeps the Polish notation it can read back.
      if (!/\.tsx?$/.test(entry) || entry.endsWith("FormattedNumberInput.tsx")) continue;
      const source = await readFile(`${folder}/${entry}`, "utf8");
      if (/Intl\.(?:NumberFormat|DateTimeFormat)\("pl-PL"|toLocale(?:Date|Time)?String\("pl-PL"|\.toFixed\(\d\)\}?%/.test(source)) offenders.push(`${folder}/${entry}`);
    }
  }
  assert.deepEqual(offenders, [], "use createNumberFormat, createDateFormat or formatFixed from @/lib/regional-format");
});
