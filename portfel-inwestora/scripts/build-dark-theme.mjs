/**
 * Builds the dark appearance from the light style sheets.
 *
 *   npm run theme:build
 *
 * Every rule that sets a colour gets a copy under `html[data-theme="dark"]`, with the colours
 * translated by their role (background, text, border, shadow). Copying every such rule, the ones
 * that use variables too, keeps the cascade of the light sheets: each copy gains the same
 * specificity, so whichever rule won in the light theme wins in the dark one.
 * Only colours are copied: a shorthand such as `border: 1px solid …` becomes `border-color`.
 *
 * Hand-written choices (the variables, charts) live in src/app/dark-theme-manual.css.
 * tests/dark-theme.test.mjs fails when a light sheet changed and this was not run again.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import postcss from "postcss";

const root = new URL("../", import.meta.url);

/** In the order app/layout.tsx imports them: the later sheet wins in both themes. */
export const GLOBAL_SOURCES = ["src/app/globals.css", "src/app/nowy-wyglad.css"];
export const GLOBAL_OUTPUT = "src/app/dark-theme.css";
/** CSS modules shown inside the signed-in app, and the public tool pages drawn like it. Their class names are local, so the copy sits in the file itself. */
export const MODULE_SOURCES = [
  "src/components/PrivacyDataPanel.module.css",
  "src/components/PublicCalendarSubscription.module.css",
  "src/components/PublicToolShell.module.css",
  "src/components/PublicLegalPage.module.css",
  "src/components/PricingPlans.module.css",
  "src/app/home.module.css",
  "src/app/kalendarz-gpw/page.module.css",
  "src/app/narzedzia/kalkulator-fire/page.module.css",
  "src/app/narzedzia/procent-skladany/page.module.css",
];
export const MODULE_START = "/* dark theme: written by scripts/build-dark-theme.mjs, do not edit below */";

const PREFIX = 'html[data-theme="dark"]';

/* ---- colour arithmetic (OKLab: equal steps of L look equally different) ---- */

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

const rgbToOklab = ([r, g, b]) => {
  const [R, G, B] = [r, g, b].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const oklabToRgb = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, v))))) * 255));
};

const hslToRgb = (h, s, l) => {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))));
};

const COLOR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b|(?:rgba?|hsla?)\([^()]*\)|(?<![-\w.#])(?:white|black)(?![-\w(])/gi;

export const parseColor = (text) => {
  const value = text.toLowerCase();
  if (value === "white") return { rgb: [255, 255, 255], alpha: 1 };
  if (value === "black") return { rgb: [0, 0, 0], alpha: 1 };
  if (value.startsWith("#")) {
    let hex = value.slice(1);
    if (hex.length <= 4) hex = [...hex].map((c) => c + c).join("");
    return { rgb: [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)), alpha: hex.length === 8 ? parseInt(hex.slice(6), 16) / 255 : 1 };
  }
  const parts = value.slice(value.indexOf("(") + 1, -1).split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const number = (part, scale = 1) => (part.endsWith("%") ? (parseFloat(part) / 100) * scale : parseFloat(part));
  const rgb = value.startsWith("hsl")
    ? hslToRgb(parseFloat(parts[0]), number(parts[1]), number(parts[2]))
    : parts.slice(0, 3).map((part) => number(part, 255));
  const alpha = parts[3] === undefined ? 1 : number(parts[3]);
  return [...rgb, alpha].every(Number.isFinite) ? { rgb, alpha } : null;
};

const printColor = (rgb, alpha) => (alpha >= 0.999
  ? `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`
  : `rgba(${rgb.join(", ")}, ${Number(alpha.toFixed(3))})`);

/** The dark panel's tint (#171e29): neutral greys lean this way, like the navy menu. */
const [PANEL_L, PANEL_A, PANEL_B] = rgbToOklab([23, 30, 41]);
/** Below this chroma a colour counts as grey. A pale green badge has little chroma, a slate grey text more. */
const NEUTRAL_CHROMA = { background: 0.0095, border: 0.025, text: 0.045, shadow: 0.025 };

export const darkColor = (text, role) => {
  const color = parseColor(text);
  if (!color) return text;
  const { rgb, alpha } = color;
  const [L, a, b] = rgbToOklab(rgb);
  const chroma = Math.hypot(a, b);
  // The old look's warm beiges are greys by intent; as tints they would turn brown.
  const hue = (Math.atan2(b, a) * 180) / Math.PI;
  const neutral = chroma < NEUTRAL_CHROMA[role] || (hue > 60 && hue < 100 && chroma < 0.0145);
  const at = (lightness, A = a, B = b, opacity = alpha) => printColor(oklabToRgb([lightness, A, B]), opacity);
  // A pale tint needs more colour to stay a tint once it is dark.
  const boost = Math.max(1, Math.min(2.5, 0.055 / (chroma || 1)));
  const surface = (lightness, opacity = alpha) => (neutral
    ? at(lightness, PANEL_A, PANEL_B, opacity)
    : at(lightness, a * boost, b * boost, opacity));
  if (alpha === 0) return text;

  if (role === "background") {
    if (alpha < 0.5) {
      // A faint dark veil marks hover on white; on a dark panel the veil has to be light.
      // Slate and navy veils count too; a teal or red one is a tint and stays.
      if (L < 0.45 && chroma < 0.065 && alpha <= 0.2) return printColor([255, 255, 255], alpha * 0.9);
      // A see-through light fill (a pale mint box) would read as a grey patch on a dark panel.
      if (L >= 0.85 && alpha > 0.25) return surface(neutral ? PANEL_L : PANEL_L + 0.07, alpha);
      return text;
    }
    if (L >= 0.985) return surface(PANEL_L);
    if (L >= 0.9) return surface(PANEL_L + 0.025 + (0.985 - L) * 1);
    if (L >= 0.75) return surface(0.38 + (0.9 - L) * 0.4);
    // Solid buttons, chart swatches and the navy menu already read well with light text.
    return text;
  }

  if (role === "text") {
    if (L >= 0.8) return text;
    if (neutral) return at(L <= 0.35 ? 0.94 - L * 0.12 : Math.min(0.86, Math.max(0.7, 1.12 - L * 0.75)));
    return L >= 0.74 ? text : at(Math.min(0.84, Math.max(0.76, L + 0.3)), a * 0.9, b * 0.9);
  }

  if (role === "border") {
    if (L < 0.5 && alpha <= 0.35) return printColor([255, 255, 255], alpha * 0.9);
    // A faint light edge is a highlight on the navy menu or on a solid button.
    if (L >= 0.9 && alpha <= 0.5) return text;
    if (L >= 0.75) return surface(neutral ? 0.34 + Math.max(0, 0.97 - L) * 0.35 : 0.46);
    if (L < 0.45) return neutral ? surface(0.58) : at(0.65);
    return text;
  }

  // Shadows stay dark; a light highlight or ring would glow, so it all but disappears.
  return L >= 0.7 ? printColor([255, 255, 255], alpha * 0.08) : text;
};

const translate = (value, role) => value.replace(COLOR, (match) => darkColor(match, role));

/** As a background, the accent has to stay deep enough for white text; as text it is light. */
const solidAccents = (value) => value.replace(/var\(--accent(-hover)?\)/g, "var(--accent$1-fill)");

/* ---- which declarations carry colour ---- */

const splitTop = (value, separator) => {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth === 0 && (separator === " " ? /\s/.test(char) : char === separator)) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
};

const NOT_A_COLOR = /^(?:-?[\d.]+(?:px|rem|em|ch|vh|vw|%)?|calc\(.*\)|thin|medium|thick|none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset|auto)$/i;

/** The colour part of `border: 1px solid X`; the shorthand without one resets it to the text colour. */
const shorthandColor = (value) => splitTop(value, " ").find((part) => !NOT_A_COLOR.test(part)) ?? "currentcolor";

const ROLE_OF_PROPERTY = [
  [/^(?:background(?:-color|-image)?)$/, "background"],
  [/^(?:color|-webkit-text-fill-color|caret-color|fill|text-decoration-color|accent-color|scrollbar-color)$/, "text"],
  [/^(?:border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?-color|outline-color|column-rule-color|stroke)$/, "border"],
  [/^(?:box-shadow|text-shadow|filter)$/, "shadow"],
];

const roleOfVariable = (name, value) => {
  if (/shadow|elevation/.test(name)) return "shadow";
  if (/line|border|stroke|ring/.test(name)) return "border";
  if (/text|ink|muted|-fg|foreground/.test(name)) return "text";
  if (/bg|surface|canvas|fill|soft|solid|paper|background|tint/.test(name)) return "background";
  const color = value.match(COLOR)?.[0];
  const parsed = color ? parseColor(color) : null;
  return parsed && rgbToOklab(parsed.rgb)[0] >= 0.75 ? "background" : "text";
};

/** The dark declarations that one light declaration stands for; none when it says nothing about colour. */
export const darkDeclarations = ({ prop, value, important }) => {
  const make = (property, next) => ({ prop: property, value: next, important });
  if (prop.startsWith("--")) {
    return value.match(COLOR) ? [make(prop, translate(value, roleOfVariable(prop, value)))] : [];
  }
  const name = prop.toLowerCase();
  const border = name.match(/^(border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|outline)$/);
  if (border) {
    if (/^(?:inherit|initial|unset|revert)$/.test(value)) return [make(`${name}-color`, value)];
    return [make(`${name}-color`, translate(shorthandColor(value), "border"))];
  }
  if (name === "background") {
    const next = solidAccents(translate(value, "background"));
    if (/url\(/.test(value) || splitTop(value, ",").length > 1 && !/gradient\(/.test(value)) return [make("background", next)];
    if (/^(?:inherit|initial|unset|revert)$/.test(value)) return [make("background", value)];
    if (/gradient\(/.test(value)) {
      const layers = splitTop(next, ",");
      const last = layers.at(-1);
      const color = /gradient\(/.test(last) ? "transparent" : last;
      const images = /gradient\(/.test(last) ? layers : layers.slice(0, -1);
      return [make("background-color", color), make("background-image", images.join(", "))];
    }
    return [make("background-color", value === "none" ? "transparent" : next), make("background-image", "none")];
  }
  const role = ROLE_OF_PROPERTY.find(([pattern]) => pattern.test(name))?.[1];
  if (!role) return [];
  if (name === "filter" && !value.match(COLOR)) return [];
  const next = translate(value, role);
  return [make(name, role === "background" ? solidAccents(next) : next)];
};

/* ---- rules ---- */

export const darkSelector = (selector, isModule) => {
  const trimmed = selector.trim();
  if (isModule) return `:global(${PREFIX}) ${trimmed}`;
  if (trimmed === ":root") return PREFIX;
  if (/^html(?![-\w])/.test(trimmed)) return `${PREFIX}${trimmed.slice(4)}`;
  if (trimmed.startsWith(":root")) return `${PREFIX}${trimmed.slice(5)}`;
  return `${PREFIX} ${trimmed}`;
};

const WRAPPERS = new Set(["media", "supports", "container", "layer"]);

const copyNodes = (nodes, isModule) => {
  const out = [];
  for (const node of nodes) {
    if (node.type === "rule") {
      if (node.nodes.some((child) => child.type === "rule" || child.type === "atrule")) {
        throw new Error(`Nested CSS is not handled: ${node.selector}`);
      }
      // A module's rule without a local class would not be allowed next to :global.
      if (isModule && !node.selectors.every((selector) => /\.[A-Za-z_]/.test(selector) && !selector.includes(":global"))) continue;
      const declarations = node.nodes.filter((child) => child.type === "decl").flatMap(darkDeclarations);
      if (!declarations.length) continue;
      const body = declarations.map((d) => `${d.prop}: ${d.value.replace(/\s+/g, " ")}${d.important ? " !important" : ""};`);
      out.push(`${node.selectors.map((selector) => darkSelector(selector, isModule)).join(",\n")} { ${body.join(" ")} }`);
    } else if (node.type === "atrule" && WRAPPERS.has(node.name) && node.nodes) {
      const inner = copyNodes(node.nodes, isModule);
      if (inner.length) out.push(`@${node.name} ${node.params} {\n${inner.join("\n")}\n}`);
    }
    // @font-face, @keyframes and @import carry no theme.
  }
  return out;
};

export const buildDarkRules = (css, isModule = false) => copyNodes(postcss.parse(css).nodes, isModule);

const read = async (file) => (await readFile(new URL(file, root), "utf8")).replace(/\r\n/g, "\n");

/** Every generated file as {path, content}, from the light sheets as they are now. */
export const buildAll = async () => {
  const sections = [];
  for (const source of GLOBAL_SOURCES) sections.push(`/* from ${source} */`, ...buildDarkRules(await read(source)));
  // Screen only: a printed report stays black on white.
  const files = [{
    path: GLOBAL_OUTPUT,
    content: `/* Written by scripts/build-dark-theme.mjs (npm run theme:build). Do not edit. */\n@media screen {\n${sections.join("\n")}\n}\n`,
  }];
  for (const source of MODULE_SOURCES) {
    const css = await read(source);
    const marker = css.indexOf(MODULE_START);
    const light = `${(marker < 0 ? css : css.slice(0, marker)).trimEnd()}\n`;
    files.push({ path: source, content: `${light}\n${MODULE_START}\n@media screen {\n${buildDarkRules(light, true).join("\n")}\n}\n` });
  }
  return files;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const file of await buildAll()) {
    await writeFile(new URL(file.path, root), file.content, "utf8");
    console.log(`${fileURLToPath(new URL(file.path, root))}: ${file.content.split("\n").length} lines`);
  }
}
