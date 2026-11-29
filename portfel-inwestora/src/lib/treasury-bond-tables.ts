/**
 * The Ministry of Finance publishes an interest table for every series of retail treasury bonds and every
 * interest period (obligacjeskarbowe.pl/tabela-odsetkowa/). Its PDF states the period's rate, so the
 * rates after the first year come from there and not from an inflation figure computed by Mexo.
 */

export const INTEREST_TABLE_PAGE_URL = "https://www.obligacjeskarbowe.pl/tabela-odsetkowa/";

export type InterestTablePeriod = { tableId: string; from: string; to: string };

const OPTION_PATTERN = /<option\b[^>]*?\bvalue="([^"]*)"[^>]*>\s*([^<]*?)\s*</gi;

/**
 * The table page's two lists: series ("218263,edo" → "EDO0134") and periods
 * ("22774,218263" → "2026-01-01 -> 2027-01-01"). Result: series code → its published periods, oldest first.
 */
export const parseInterestTableIndex = (html: string) => {
  const issues = new Map<string, string>();
  const periodsByIssue = new Map<string, InterestTablePeriod[]>();
  for (const match of html.matchAll(OPTION_PATTERN)) {
    const [first = "", second = ""] = (match[1] ?? "").split(",");
    const label = (match[2] ?? "").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
    if (/^[A-Z]{3}\d{4}$/.test(label) && /^\d+$/.test(first)) {
      issues.set(first, label);
      continue;
    }
    const range = /^(\d{4}-\d{2}-\d{2})\s*->\s*(\d{4}-\d{2}-\d{2})$/.exec(label);
    if (range && /^\d+$/.test(first) && /^\d+$/.test(second)) {
      const list = periodsByIssue.get(second) ?? [];
      list.push({ tableId: first, from: range[1]!, to: range[2]! });
      periodsByIssue.set(second, list);
    }
  }
  const bySeries = new Map<string, InterestTablePeriod[]>();
  for (const [issueId, code] of issues) {
    const periods = periodsByIssue.get(issueId);
    if (periods) bySeries.set(code, [...periods].sort((left, right) => left.from.localeCompare(right.from)));
  }
  return bySeries;
};

/** The PDF a table page links to. */
export const parseInterestTablePdfPath = (html: string) =>
  /href="(\/media_files\/[^"]+\.pdf)"/i.exec(html)?.[1];

/** "w drugim rocznym okresie odsetkowym", the wording of the tables published until about 2022. */
const PERIOD_ORDINALS = ["pierwsz", "drugi", "trzeci", "czwart", "piąt", "szóst", "siódm", "ósm", "dziewiąt", "dziesiąt", "jedenast", "dwunast"];
const ORDINAL_SENTENCE = new RegExp(
  String.raw`Oprocentowanie obligacji\s+([A-Z]{3}\d{4})\s+w\s+(\p{L}+)\s+(?:rocznym okresie odsetkowym|roku)\s+wynosi\s+(\d{1,2}(?:[,.]\d{1,4})?)\s*%`,
  "iu"
);

const toRate = (rate: string, yearIndex: number) => {
  const annualRate = Number(rate.replace(",", "."));
  return Number.isFinite(annualRate) && annualRate >= 0 && yearIndex >= 1 ? { annualRate, yearIndex } : null;
};

/**
 * The rate a table states, in either wording: "Oprocentowanie w bieżącym okresie: 4,00% Okres odsetkowy: 3 …
 * EDO0134" or "Oprocentowanie obligacji EDO1026 w drugim rocznym okresie odsetkowym wynosi 3,30 %".
 * Anything else (another series, a different document) gives nothing, never a guessed rate.
 */
export const parseInterestTableRate = (text: string, code: string) => {
  const flat = text.replace(/\s+/g, " ");
  if (!/TABELA\s*ODSETKOWA/i.test(flat) || !flat.replace(/\s+/g, "").includes(code)) return null;
  const rate = /Oprocentowanie w bie[żz][ąa]cym okresie\s*:\s*(\d{1,2}(?:[,.]\d{1,4})?)\s*%/i.exec(flat)?.[1];
  const period = /Okres odsetkowy\s*:\s*(\d{1,2})/i.exec(flat)?.[1];
  if (rate && period) return toRate(rate, Number(period));
  const sentence = ORDINAL_SENTENCE.exec(flat);
  if (!sentence || sentence[1] !== code) return null;
  const ordinal = sentence[2]!.toLocaleLowerCase("pl-PL");
  const index = PERIOD_ORDINALS.findIndex((stem) => ordinal.startsWith(stem));
  return index >= 0 ? toRate(sentence[3]!, index + 1) : null;
};

/** The early redemption fee per bond the issue letter sets ("nie wyższą niż 2,00 zł"). */
export const parseLetterRedemptionFee = (text: string) =>
  /nie\s+wy[żz]sz\p{L}*\s+ni[żz]\s+(\d{1,2}(?:[,.]\d{1,2})?)\s*zł/iu.exec(text.replace(/\s+/g, " "))?.[1];

/** The fixed margin added to inflation from the second period ("stałą marżę w wysokości 2,00%"). */
export const parseLetterMargin = (text: string) =>
  /sta[łl]\p{L}*\s+mar[żz]\p{L}*\s+w\s+wysoko[śs]ci\s+(\d{1,2}(?:[,.]\d{1,4})?)\s*%/iu.exec(text.replace(/\s+/g, " "))?.[1];
