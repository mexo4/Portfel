/** How the account looks: appearance, text size, menu icons, the quick action buttons and the avatar. Pure, client-safe. */
import { DATE_STYLES, NUMBER_STYLES, type DateStyle, type NumberStyle } from "@/lib/regional-format";
import { THEMES, type Theme } from "@/lib/theme";

export const FONT_SIZES = [
  { id: "small", label: "Mała" },
  { id: "normal", label: "Podstawowa" },
  { id: "large", label: "Duża" },
] as const;
export type FontSize = (typeof FONT_SIZES)[number]["id"];

export const ICON_SETS = [
  { id: "outline", label: "Konturowe" },
  { id: "colorful", label: "Kolorowe" },
  { id: "pastel", label: "Pastelowe" },
] as const;
export type IconSet = (typeof ICON_SETS)[number]["id"];

/** What a quick action button can do: a page to open, with the label on the button. */
export const SHORTCUT_ACTIONS = [
  { id: "trade", label: "Dodaj transakcję", note: "Kup, sprzedaj lub dodaj zapis", href: "/portfolio/positions?add=asset" },
  { id: "cash", label: "Wpłata lub wypłata", note: "Gotówka: wpłata, wypłata, przelew", href: "/portfolio/cash" },
  { id: "dividend", label: "Dodaj dywidendę", note: "Wypłata od spółki", href: "/portfolio/dividends?widok=dodaj" },
  { id: "import", label: "Importuj operacje", note: "Dodaj historię z pliku", href: "/portfolio/import" },
  { id: "portfolios", label: "Portfele", note: "Dodaj lub edytuj portfel", href: "/portfolios" },
  { id: "operations", label: "Historia operacji", note: "Wszystkie transakcje", href: "/portfolio/operations" },
  { id: "positions", label: "Pozycje", note: "Lista z podglądem", href: "/portfolio/positions" },
  { id: "charts", label: "Wykresy portfela", note: "Wartość i wynik w czasie", href: "/analytics/charts" },
  { id: "heatmap", label: "Mapa cieplna", note: "Portfel na jednym obrazku", href: "/analytics/heatmap" },
  { id: "performance", label: "Wyniki", note: "Stopa zwrotu i okresy", href: "/analytics/performance" },
  { id: "events", label: "Kalendarz raportów", note: "Najbliższe raporty spółek", href: "/market/events" },
  { id: "taxes", label: "Podatki", note: "Zestawienie do PIT-38", href: "/tools/taxes" },
] as const;
export type ShortcutId = (typeof SHORTCUT_ACTIONS)[number]["id"];

/** The currency amounts are shown in until another one is picked in the top bar. */
export const DISPLAY_CURRENCIES = [
  { id: "portfolio", label: "Waluta portfela" },
  { id: "PLN", label: "PLN" },
  { id: "USD", label: "USD" },
  { id: "EUR", label: "EUR" },
  { id: "GBP", label: "GBP" },
] as const;
export type DisplayCurrency = (typeof DISPLAY_CURRENCIES)[number]["id"];

export const SHORTCUT_SLOTS = 6;
export const DEFAULT_SHORTCUTS: ShortcutId[] = ["trade", "cash", "import"];

export type UiPreferences = {
  theme: Theme;
  numberStyle: NumberStyle;
  dateStyle: DateStyle;
  displayCurrency: DisplayCurrency;
  fontSize: FontSize;
  iconSet: IconSet;
  /** Up to six, in order, without repeats. */
  shortcuts: ShortcutId[];
  /** A small picture as a data URL, resized in the browser before it is saved. */
  avatar?: string;
};

export const DEFAULT_UI_PREFERENCES: UiPreferences = { theme: "light", numberStyle: "space-comma", dateStyle: "dmy-dot", displayCurrency: "portfolio", fontSize: "normal", iconSet: "outline", shortcuts: DEFAULT_SHORTCUTS };

/** The resized picture is a few kilobytes; anything much bigger is refused. */
export const MAX_AVATAR_DATA_URL_LENGTH = 80_000;
// Only raster images in base64: never a link, never SVG (which can carry script).
const AVATAR_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export const isValidAvatar = (value: unknown): value is string =>
  typeof value === "string" && value.length <= MAX_AVATAR_DATA_URL_LENGTH && AVATAR_PATTERN.test(value);

const pick = <T extends string>(value: unknown, allowed: ReadonlyArray<{ id: T }>, fallback: T): T =>
  allowed.some((item) => item.id === value) ? (value as T) : fallback;

export const normalizeUiPreferences = (value: unknown): UiPreferences => {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const shortcuts = Array.isArray(raw.shortcuts)
    ? [...new Set(raw.shortcuts.filter((id): id is ShortcutId => SHORTCUT_ACTIONS.some((action) => action.id === id)))].slice(0, SHORTCUT_SLOTS)
    : DEFAULT_SHORTCUTS;
  return {
    theme: pick(raw.theme, THEMES, "light"),
    numberStyle: pick(raw.numberStyle, NUMBER_STYLES, "space-comma"),
    dateStyle: pick(raw.dateStyle, DATE_STYLES, "dmy-dot"),
    displayCurrency: pick(raw.displayCurrency, DISPLAY_CURRENCIES, "portfolio"),
    fontSize: pick(raw.fontSize, FONT_SIZES, "normal"),
    iconSet: pick(raw.iconSet, ICON_SETS, "outline"),
    shortcuts,
    ...(isValidAvatar(raw.avatar) ? { avatar: raw.avatar } : {}),
  };
};

/** The six selects: the saved buttons, then empty places. */
export const toShortcutSlots = (shortcuts: ShortcutId[]): Array<ShortcutId | ""> =>
  Array.from({ length: SHORTCUT_SLOTS }, (_, index) => shortcuts[index] ?? "");

export const getShortcutActions = (shortcuts: ShortcutId[]) =>
  shortcuts.map((id) => SHORTCUT_ACTIONS.find((action) => action.id === id)!).filter(Boolean);
