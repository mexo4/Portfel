import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildAll, buildDarkRules, darkColor, darkDeclarations, parseColor } from "../scripts/build-dark-theme.mjs";
import { getThemeBootScript, resolveTheme } from "../src/lib/theme.ts";
import { normalizeUiPreferences } from "../src/lib/ui-preferences.ts";

const read = async (file) => (await readFile(new URL(`../${file}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");

const luminance = (color) => {
  const [r, g, b] = parseColor(color).rgb.map((v) => v / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (first, second) => {
  const [high, low] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
};

test("the dark sheets are built from the light ones as they are now (npm run theme:build)", async () => {
  for (const file of await buildAll()) {
    assert.equal(await read(file.path), file.content, `${file.path} is out of date: run npm run theme:build`);
  }
});

test("a white panel turns dark, dark text light, and light text and solid buttons stay", () => {
  assert.ok(luminance(darkColor("#ffffff", "background")) < 0.03);
  assert.ok(luminance(darkColor("#16202a", "text")) > 0.7);
  assert.equal(darkColor("#ffffff", "text"), "#ffffff");
  assert.equal(darkColor("#11804c", "background"), "#11804c");
  // A hover veil on white becomes a light veil; a faint light edge on the navy menu is left alone.
  assert.match(darkColor("rgba(16, 24, 40, 0.05)", "background"), /^rgba\(255, 255, 255, /);
  assert.equal(darkColor("rgba(255, 255, 255, 0.18)", "border"), "rgba(255, 255, 255, 0.18)");
  // A see-through pale box (the meeting registration day) turns dark too, keeping its tint.
  const veil = darkColor("rgba(212, 241, 234, 0.42)", "background");
  assert.match(veil, /, 0\.42\)$/);
  assert.ok(luminance(veil) < 0.08, veil);
  assert.equal(darkColor("rgba(212, 241, 234, 0.12)", "background"), "rgba(212, 241, 234, 0.12)", "a faint tint stays");
  // A pale green badge stays green, and readable under its dark green text.
  const badge = darkColor("#e7f4ed", "background");
  const [r, g] = parseColor(badge).rgb;
  assert.ok(g > r + 8, badge);
  assert.ok(contrast(darkColor("#0e6b42", "text"), badge) >= 4.5);
});

test("only colour is copied, so a later light rule keeps its sizes in the dark too", () => {
  const dark = (prop, value) => darkDeclarations({ prop, value, important: false }).map((d) => `${d.prop}: ${d.value}`);
  assert.deepEqual(dark("border", "1px solid var(--line)"), ["border-color: var(--line)"]);
  assert.deepEqual(dark("border-bottom", "0"), ["border-bottom-color: currentcolor"]);
  assert.deepEqual(dark("background", "var(--accent)"), ["background-color: var(--accent-fill)", "background-image: none"]);
  assert.deepEqual(dark("color", "var(--accent)"), ["color: var(--accent)"]);
  assert.deepEqual(dark("padding", "4px"), []);
  const rules = buildDarkRules("@media (max-width: 10px) { :root { --x: 1px } .a, .b { color: #000000; margin: 0 } .c { width: 1px } }");
  assert.equal(rules.length, 1);
  assert.match(rules[0], /^@media \(max-width: 10px\) \{\nhtml\[data-theme="dark"\] \.a,\nhtml\[data-theme="dark"\] \.b \{ color: #[0-9a-f]{6}; \}\n\}$/);
  assert.match(buildDarkRules(".card h2 { color: #111111 } h2 { color: #111111 }", true).join("\n"), /^:global\(html\[data-theme="dark"\]\) \.card h2 \{[^}]+\}$/);
});

test("the main pairs of text and background can be read", async () => {
  const manual = await read("src/app/dark-theme-manual.css");
  const value = (name) => manual.match(new RegExp(`^  ${name}: (#[0-9a-f]{6});`, "m"))?.[1];
  for (const surface of ["--surface", "--canvas", "--surface-soft"]) {
    for (const text of ["--text", "--muted", "--accent", "--positive", "--negative"]) {
      assert.ok(contrast(value(text), value(surface)) >= 4.5, `${text} on ${surface}: ${contrast(value(text), value(surface)).toFixed(2)}`);
    }
  }
  for (const fill of ["--accent-fill", "--accent-hover-fill"]) assert.ok(contrast("#ffffff", value(fill)) >= 4.5, fill);
  for (const kind of ["buy", "sell", "dividend"]) assert.ok(contrast(value(`--${kind}-text`), value(`--${kind}-bg-hover`)) >= 4.5, kind);
  // The panel is lighter than the page behind it, as white panels are on the grey page.
  assert.ok(luminance(value("--surface")) > luminance(value("--canvas")));
});

test("light stays the default; the automatic choice follows the system", () => {
  assert.equal(normalizeUiPreferences({}).theme, "light");
  assert.equal(normalizeUiPreferences({ theme: "sepia" }).theme, "light");
  assert.equal(normalizeUiPreferences({ theme: "auto" }).theme, "auto");
  assert.equal(resolveTheme("auto", true), "dark");
  assert.equal(resolveTheme("auto", false), "light");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
});

test("a dark account is dark before the first paint, and the public pages are not touched", async () => {
  assert.equal(getThemeBootScript("light"), null);
  assert.equal(getThemeBootScript(undefined), null);
  assert.equal(getThemeBootScript('"></script><script>alert(1)'), null);
  const run = (theme, prefersDark) => {
    let set = null;
    new Function("window", "document", getThemeBootScript(theme))(
      { matchMedia: () => ({ matches: prefersDark }) }, { documentElement: { setAttribute: (name, v) => { set = `${name}=${v}`; } } });
    return set;
  };
  assert.equal(run("dark", false), "data-theme=dark");
  assert.equal(run("auto", true), "data-theme=dark");
  assert.equal(run("auto", false), null);
  const [workspace, layout, shell] = await Promise.all([
    read("src/app/(workspace)/layout.tsx"), read("src/app/layout.tsx"), read("src/components/AppWorkspaceShell.tsx"),
  ]);
  assert.match(workspace, /getThemeBootScript\(accountData\.profile\.uiPreferences\?\.theme\)/);
  assert.match(layout, /<html lang="pl" suppressHydrationWarning>/);
  assert.match(layout, /"\.\/globals\.css";[\s\S]*"\.\/nowy-wyglad\.css";[\s\S]*"\.\/dark-theme\.css";\nimport "\.\/dark-theme-manual\.css";/);
  assert.match(shell, /system\.removeEventListener\("change", apply\); applyTheme\("light"\);/);
});
