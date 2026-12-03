import { strFromU8, unzipSync } from "fflate";
import {
  MARKET_HEATMAPS,
  toYahooUsSymbol,
  type MarketHeatmapDefinition,
  type MarketHeatmapId,
  type MarketHeatmapMember,
  type MarketHeatmapResult,
} from "@/lib/market-heatmap";
import { getMarketCachePayload, setMarketCachePayload } from "@/lib/server/market-cache";
import { createTtlMemo } from "@/lib/server/ttl-memo";

/*
 * An index's members with their weights, from a fund that holds it, and their prices today from
 * Yahoo, twenty a request. Holdings are kept a day (they change with the fund's rebalancing),
 * prices five minutes, and both are shared by every viewer.
 */

type Holding = { symbol: string; name: string; weight: number };
type Holdings = { date: string | null; holdings: Holding[]; /** Set when the fund's own list could not be had and another source stood in. */ sourceLabel?: string };

const HOLDINGS_TTL_MS = 24 * 3_600_000;
const PRICES_TTL_MS = 5 * 60_000;
const TIMEOUT_MS = 20_000;
const SPARK_BATCH = 20;
const SPARK_AT_ONCE = 4;

const fetchWithTimeout = async (url: string, accept: string) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers: { Accept: accept, "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: controller.signal, redirect: "follow" });
    return response.ok ? response : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const decodeXml = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** Rows of the first sheet of a workbook, as text, with shared strings resolved. */
export const readFirstSheetRows = (bytes: Uint8Array): string[][] => {
  const files = unzipSync(bytes, { filter: (file) => file.name === "xl/sharedStrings.xml" || file.name === "xl/worksheets/sheet1.xml" });
  const shared = files["xl/sharedStrings.xml"]
    ? [...strFromU8(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/g)]
      .map((item) => decodeXml([...item[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => part[1]).join("")))
    : [];
  const sheet = files["xl/worksheets/sheet1.xml"] ? strFromU8(files["xl/worksheets/sheet1.xml"]) : "";
  return [...sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) => {
    const cells: string[] = [];
    for (const cell of row[1]!.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const column = [...cell[1]!].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
      const raw = /<v>([\s\S]*?)<\/v>/.exec(cell[3] ?? "")?.[1] ?? /<t[^>]*>([\s\S]*?)<\/t>/.exec(cell[3] ?? "")?.[1] ?? "";
      cells[column] = /t="s"/.test(cell[2]!) && raw !== "" ? shared[Number(raw)] ?? "" : decodeXml(raw);
    }
    return Array.from(cells, (value) => value ?? "");
  });
};

/** An SPDR holdings workbook: "Holdings: As of 02-Dec-2026", then Name, Ticker, …, Weight. */
export const parseSsgaHoldings = (rows: string[][]): Holdings => {
  const dateCell = rows.flat().find((cell) => /As of/i.test(cell)) ?? "";
  const dateMatch = /(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(dateCell);
  const date = dateMatch && MONTHS[dateMatch[2]!.toLowerCase()] ? `${dateMatch[3]}-${MONTHS[dateMatch[2]!.toLowerCase()]}-${dateMatch[1]!.padStart(2, "0")}` : null;
  const headerIndex = rows.findIndex((row) => row.some((cell) => cell.trim() === "Ticker") && row.some((cell) => cell.trim() === "Weight"));
  if (headerIndex < 0) return { date, holdings: [] };
  const header = rows[headerIndex]!.map((cell) => cell.trim());
  const [nameAt, tickerAt, weightAt] = [header.indexOf("Name"), header.indexOf("Ticker"), header.indexOf("Weight")];
  const holdings = rows.slice(headerIndex + 1).flatMap((row) => {
    const symbol = (row[tickerAt] ?? "").trim();
    const weight = Number(row[weightAt]);
    // Cash lines and the notes below the table have no ticker or no weight.
    return symbol && symbol !== "-" && /^[A-Z][A-Z0-9.\- ]{0,9}$/.test(symbol) && Number.isFinite(weight) && weight > 0
      ? [{ symbol, name: (row[nameAt] ?? symbol).trim(), weight }]
      : [];
  });
  return { date, holdings };
};

/** Invesco's holdings answer: effectiveDate and holdings with ticker, issuerName, percentageOfTotalNetAssets. */
export const parseInvescoHoldings = (payload: unknown): Holdings => {
  const data = (payload ?? {}) as { effectiveDate?: unknown; holdings?: Array<Record<string, unknown>> };
  const holdings = (Array.isArray(data.holdings) ? data.holdings : []).flatMap((item) => {
    const symbol = typeof item.ticker === "string" ? item.ticker.trim() : "";
    const weight = Number(item.percentageOfTotalNetAssets);
    // Shares, American receipts (ARM, PDD) and New York shares (ASML); not futures, cash or swaps.
    const isShare = typeof item.securityTypeCode !== "string" || ["COM", "ADR", "DRNY"].includes(item.securityTypeCode);
    return symbol && isShare && Number.isFinite(weight) && weight > 0
      ? [{ symbol, name: typeof item.issuerName === "string" ? item.issuerName.trim() : symbol, weight }]
      : [];
  });
  return { date: typeof data.effectiveDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.effectiveDate) ? data.effectiveDate : null, holdings };
};

const MONTH_NAMES: Record<string, string> = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };

/**
 * Nasdaq's own list of the Nasdaq-100 with market values ("Dec 3, 2026"). The index caps its largest
 * members, so the share of market value is only close to the weight: used when Invesco refuses.
 */
export const parseNasdaq100List = (payload: unknown): Holdings => {
  const data = ((payload ?? {}) as { data?: { date?: unknown; data?: { rows?: Array<Record<string, unknown>> } } }).data;
  const rows = Array.isArray(data?.data?.rows) ? data.data.rows : [];
  const members = rows.flatMap((row) => {
    const symbol = typeof row.symbol === "string" ? row.symbol.trim() : "";
    const cap = Number(String(row.marketCap ?? "").replace(/[,$\s]/g, ""));
    const name = typeof row.companyName === "string" ? row.companyName.replace(/\s+(Common Stock|Class [A-C] .*|American Depositary Shares.*|Ordinary Shares.*)$/i, "").trim() : symbol;
    return symbol && Number.isFinite(cap) && cap > 0 ? [{ symbol, name: name || symbol, cap }] : [];
  });
  // Each share class (GOOGL, GOOG) is listed with the whole company's value: it is shared between them.
  const classes = new Map<string, number>();
  for (const member of members) classes.set(member.name, (classes.get(member.name) ?? 0) + 1);
  for (const member of members) member.cap /= classes.get(member.name) ?? 1;
  const total = members.reduce((sum, member) => sum + member.cap, 0);
  const dateMatch = typeof data?.date === "string" ? /([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/.exec(data.date) : null;
  return {
    date: dateMatch && MONTH_NAMES[dateMatch[1]!] ? `${dateMatch[3]}-${MONTH_NAMES[dateMatch[1]!]}-${dateMatch[2]!.padStart(2, "0")}` : null,
    holdings: total > 0 ? members.map((member) => ({ symbol: member.symbol, name: member.name, weight: (member.cap / total) * 100 })) : [],
    sourceLabel: "udział w kapitalizacji spółek Nasdaq-100 (lista Nasdaq), przybliżenie wagi",
  };
};

const downloadHoldings = async (source: MarketHeatmapDefinition["source"]): Promise<Holdings | null> => {
  if (source.kind === "ssga") {
    const response = await fetchWithTimeout(`https://www.ssga.com/library-content/products/fund-data/etfs/us/holdings-daily-us-en-${source.fund}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    if (!response) return null;
    try {
      return parseSsgaHoldings(readFirstSheetRows(new Uint8Array(await response.arrayBuffer())));
    } catch {
      return null;
    }
  }
  const response = await fetchWithTimeout(`https://dng-api.invesco.com/cache/v1/accounts/en_US/shareclasses/${encodeURIComponent(source.fund)}/holdings/fund?idType=ticker&interval=monthly&productType=ETF`, "*/*");
  try {
    const holdings = response ? parseInvescoHoldings(JSON.parse(await response.text())) : null;
    if (holdings?.holdings.length) return holdings;
  } catch {
    // Read below from Nasdaq instead.
  }
  // Invesco's service refuses repeated requests at times (HTTP 406); Nasdaq lists the same companies.
  if (source.fund !== "QQQ") return null;
  const nasdaq = await fetchWithTimeout("https://api.nasdaq.com/api/quote/list-type/nasdaq100", "application/json");
  if (!nasdaq) return null;
  try {
    return parseNasdaq100List(JSON.parse(await nasdaq.text()));
  } catch {
    return null;
  }
};

const getHoldings = async (definition: MarketHeatmapDefinition): Promise<Holdings | null> => {
  const key = `market-heatmap:holdings:v1:${definition.id}`;
  const cached = await getMarketCachePayload<Holdings>(key, HOLDINGS_TTL_MS).catch(() => null);
  if (cached?.holdings?.length) return cached;
  const fresh = await downloadHoldings(definition.source);
  if (fresh && fresh.holdings.length > 0) {
    await setMarketCachePayload(key, fresh).catch(() => undefined);
    return fresh;
  }
  // The fund's file is unreachable: an older copy is still a fair picture of the index.
  return getMarketCachePayload<Holdings>(key, 30 * HOLDINGS_TTL_MS).catch(() => null);
};

type SparkQuote = { price: number; changePercent: number | null; currency: string };

/** Today's price and change of up to twenty Yahoo symbols in one request. */
export const fetchSparkQuotes = async (symbols: string[], fetchJson = async (url: string) => {
  const response = await fetchWithTimeout(url, "application/json");
  return response ? response.json() as Promise<unknown> : null;
}): Promise<Map<string, SparkQuote>> => {
  const result = new Map<string, SparkQuote>();
  const batches: string[][] = [];
  for (let start = 0; start < symbols.length; start += SPARK_BATCH) batches.push(symbols.slice(start, start + SPARK_BATCH));
  for (let start = 0; start < batches.length; start += SPARK_AT_ONCE) {
    await Promise.all(batches.slice(start, start + SPARK_AT_ONCE).map(async (batch) => {
      const payload = await fetchJson(`https://query1.finance.yahoo.com/v7/finance/spark?symbols=${batch.map(encodeURIComponent).join(",")}&range=1d&interval=1d`).catch(() => null) as
        { spark?: { result?: Array<{ symbol?: string; response?: Array<{ meta?: Record<string, unknown> }> }> | null } } | null;
      for (const item of payload?.spark?.result ?? []) {
        const meta = item.response?.[0]?.meta;
        const price = Number(meta?.regularMarketPrice);
        // With range=1d the chart's previous close is the previous session's.
        const previous = Number(meta?.chartPreviousClose ?? meta?.previousClose);
        if (!item.symbol || !Number.isFinite(price) || price <= 0) continue;
        const changePercent = Number.isFinite(previous) && previous > 0 ? Math.round((price / previous - 1) * 10_000) / 100 : null;
        result.set(item.symbol.toUpperCase(), { price, changePercent, currency: typeof meta?.currency === "string" ? meta.currency : "USD" });
      }
    }));
  }
  return result;
};

const resultMemo = createTtlMemo<MarketHeatmapResult>({ ttlMs: PRICES_TTL_MS, maxEntries: 10 });
const inFlight = new Map<MarketHeatmapId, Promise<MarketHeatmapResult | null>>();

/** The index's members with today's prices; null when the fund's holdings cannot be had. */
export const getMarketHeatmap = (id: MarketHeatmapId): Promise<MarketHeatmapResult | null> => {
  const cached = resultMemo.get(id);
  if (cached) return Promise.resolve(cached);
  const running = inFlight.get(id);
  if (running) return running;
  const request = (async () => {
    const definition = MARKET_HEATMAPS.find((item) => item.id === id);
    if (!definition) return null;
    const holdings = await getHoldings(definition);
    if (!holdings?.holdings.length) return null;
    const quotes = await fetchSparkQuotes(holdings.holdings.map((holding) => toYahooUsSymbol(holding.symbol)));
    const members: MarketHeatmapMember[] = holdings.holdings.map((holding) => {
      const quote = quotes.get(toYahooUsSymbol(holding.symbol));
      return { symbol: holding.symbol, name: holding.name, weight: holding.weight, price: quote?.price ?? null, changePercent: quote?.changePercent ?? null, currency: quote?.currency ?? "USD" };
    }).sort((left, right) => right.weight - left.weight);
    const result = { id, label: definition.label, sourceLabel: holdings.sourceLabel ?? definition.sourceLabel, holdingsDate: holdings.date, members };
    // Without any price (Yahoo down) the next viewer asks again instead of reading the empty answer.
    if (members.some((member) => member.price !== null)) resultMemo.set(id, result);
    return result;
  })().finally(() => inFlight.delete(id));
  inFlight.set(id, request);
  return request;
};
