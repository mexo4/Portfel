/**
 * How the signed-in app prints numbers and dates. Pure, client-safe.
 *
 * The choice is applied in the browser only (see PortfolioApp). The server, the public pages' first
 * render, the calendar feeds and the CSV files keep the Polish default, and the number fields in
 * forms read what is typed as before.
 */

export const NUMBER_STYLES = [
  { id: "space-comma", label: "1 234 567,89", group: " ", decimal: "," },
  { id: "space-dot", label: "1 234 567.89", group: " ", decimal: "." },
  { id: "comma-dot", label: "1,234,567.89", group: ",", decimal: "." },
  { id: "dot-comma", label: "1.234.567,89", group: ".", decimal: "," },
] as const;
export type NumberStyle = (typeof NUMBER_STYLES)[number]["id"];

export const DATE_STYLES = [
  { id: "dmy-dot", label: "31.12.2026" },
  { id: "iso", label: "2026-12-31" },
  { id: "dmy-slash", label: "31/12/2026" },
  { id: "mdy-slash", label: "12/31/2026" },
] as const;
export type DateStyle = (typeof DATE_STYLES)[number]["id"];

export type RegionalFormat = { numberStyle: NumberStyle; dateStyle: DateStyle };

export const DEFAULT_REGIONAL_FORMAT: RegionalFormat = { numberStyle: "space-comma", dateStyle: "dmy-dot" };

let active: RegionalFormat = DEFAULT_REGIONAL_FORMAT;

export const setRegionalFormat = ({ numberStyle, dateStyle }: RegionalFormat) => {
  active = { numberStyle, dateStyle };
};

export const getRegionalFormat = () => active;

export const isDefaultRegionalFormat = ({ numberStyle, dateStyle }: RegionalFormat) =>
  numberStyle === DEFAULT_REGIONAL_FORMAT.numberStyle && dateStyle === DEFAULT_REGIONAL_FORMAT.dateStyle;

/**
 * `new Intl.NumberFormat("pl-PL", options)` that follows the chosen separators. It may be made once
 * at the top of a file: the choice is read each time a number is printed.
 */
export const createNumberFormat = (options: Intl.NumberFormatOptions = {}) => {
  const polish = new Intl.NumberFormat("pl-PL", options);
  let grouped: Intl.NumberFormat | undefined;
  return {
    format: (value: number) => {
      if (active.numberStyle === DEFAULT_REGIONAL_FORMAT.numberStyle) return polish.format(value);
      const style = NUMBER_STYLES.find((item) => item.id === active.numberStyle)!;
      // Polish writes 1234 without a space; the other notations separate thousands from four digits on.
      grouped ??= new Intl.NumberFormat("pl-PL", { useGrouping: "always", ...options } as Intl.NumberFormatOptions);
      return grouped.formatToParts(value)
        .map((part) => (part.type === "group" ? style.group : part.type === "decimal" ? style.decimal : part.value))
        .join("");
    },
  };
};

const orderDate = (day: string, month: string, year: string) => {
  if (active.dateStyle === "iso") return `${year}-${month}-${day}`;
  if (active.dateStyle === "mdy-slash") return `${month}/${day}/${year}`;
  return [day, month, year].join(active.dateStyle === "dmy-slash" ? "/" : ".");
};

/**
 * `new Intl.DateTimeFormat("pl-PL", options)` for dates written in digits. A date with a month name
 * ("31 grudnia 2026") reads the same in every setting and is left as Polish writes it.
 */
export const createDateFormat = (options: Intl.DateTimeFormatOptions = {}) => {
  const polish = new Intl.DateTimeFormat("pl-PL", options);
  return {
    format: (value: Date | number) => {
      const text = polish.format(value);
      if (active.dateStyle === DEFAULT_REGIONAL_FORMAT.dateStyle) return text;
      const parts = polish.formatToParts(value);
      const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
      const day = part("day");
      const month = part("month");
      const year = part("year");
      if (!day || !month || !year || !/^\d+$/.test(month) || parts.some((item) => item.type === "weekday")) return text;
      const date = orderDate(day.padStart(2, "0"), month.padStart(2, "0"), year);
      const hour = part("hour");
      if (!hour) return date;
      const time = [hour, part("minute"), part("second")].filter(Boolean).join(":");
      return `${date}, ${time}`;
    },
  };
};

const fixed = new Map<number, ReturnType<typeof createNumberFormat>>();

/** `value.toFixed(digits)` for the screen: always that many decimals, in the chosen notation. */
export const formatFixed = (value: number, digits: number) => {
  let format = fixed.get(digits);
  if (!format) {
    format = createNumberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits });
    fixed.set(digits, format);
  }
  return format.format(value);
};
