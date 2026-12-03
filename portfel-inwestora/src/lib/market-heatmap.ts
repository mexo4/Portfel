/*
 * Heat maps of a whole index: its members sized by their weight, coloured by today's change. The
 * members and weights come from a fund that holds the index (SPDR SPY and DIA, Invesco QQQ), so an
 * ETF that tracks one of these indices is drawn with the same members.
 *
 * Shared with the browser: no server code here.
 */

export type MarketHeatmapId = "SP500" | "NDX" | "DJI";

export type MarketHeatmapSource =
  | { kind: "ssga"; fund: string }
  | { kind: "invesco"; fund: string };

export type MarketHeatmapDefinition = {
  id: MarketHeatmapId;
  label: string;
  /** What a person may type: index names, CFD tickers and the funds that track it. */
  aliases: readonly string[];
  /** Words in a fund's name that say it tracks this index. */
  namePatterns: readonly RegExp[];
  source: MarketHeatmapSource;
  sourceLabel: string;
};

export const MARKET_HEATMAPS: readonly MarketHeatmapDefinition[] = [
  {
    id: "SP500",
    label: "S&P 500",
    aliases: ["sp500", "s&p500", "s&p", "snp500", "us500", "spx", "gspc", "spy", "voo", "ivv", "splg", "cspx", "sxr8", "vusa", "vuaa", "i500", "spxs", "spy5", "sppw", "500"],
    namePatterns: [/s\s*&\s*p\s*500/i, /\bsp\s*500\b/i],
    source: { kind: "ssga", fund: "spy" },
    sourceLabel: "skład funduszu SPDR S&P 500 (SPY)",
  },
  {
    id: "NDX",
    label: "Nasdaq-100",
    aliases: ["nasdaq100", "nasdaq", "ndx", "us100", "nq", "qqq", "qqqm", "eqqq", "cndx", "sxrv", "eqac", "nas100", "us100cash", "100"],
    namePatterns: [/nasdaq[\s-]*100/i],
    source: { kind: "invesco", fund: "QQQ" },
    sourceLabel: "skład funduszu Invesco QQQ",
  },
  {
    id: "DJI",
    label: "Dow Jones (30 spółek)",
    aliases: ["dowjones", "dow", "dji", "djia", "us30", "dia", "wallstreet", "ws30"],
    namePatterns: [/dow\s*jones\s*industrial/i, /\bdjia\b/i],
    source: { kind: "ssga", fund: "dia" },
    sourceLabel: "skład funduszu SPDR Dow Jones Industrial Average (DIA)",
  },
];

const normalizeQuery = (query: string) =>
  query.toLocaleLowerCase("pl-PL").replace(/[\s_^.\-/]+/g, "").replace(/indeks|index|etf|ucits/g, "");

/**
 * The index a typed text names: "sp500", "S&P 500", "us100", "nasdaq", "DIA"… Null when it names
 * none of them.
 */
export const findMarketHeatmap = (query: string): MarketHeatmapDefinition | null => {
  const key = normalizeQuery(query);
  if (!key) return null;
  const byAlias = MARKET_HEATMAPS.find((definition) => definition.aliases.includes(key));
  if (byAlias) return byAlias;
  return MARKET_HEATMAPS.find((definition) => definition.namePatterns.some((pattern) => pattern.test(query))) ?? null;
};

/** The index a fund tracks, by its name ("Vanguard S&P 500 UCITS ETF"), or null. */
export const findTrackedIndex = (fundName: string): MarketHeatmapDefinition | null =>
  MARKET_HEATMAPS.find((definition) => definition.namePatterns.some((pattern) => pattern.test(fundName))) ?? null;

/** A US ticker as Yahoo writes it: "BRK.B" is "BRK-B". */
export const toYahooUsSymbol = (ticker: string) => ticker.trim().toUpperCase().replace(/[./ ]/g, "-");

export type MarketHeatmapMember = {
  symbol: string;
  name: string;
  /** Percent of the fund. */
  weight: number;
  price: number | null;
  changePercent: number | null;
  currency: string;
};

export type MarketHeatmapResult = {
  id: MarketHeatmapId;
  label: string;
  sourceLabel: string;
  /** The day of the fund's holdings. */
  holdingsDate: string | null;
  members: MarketHeatmapMember[];
};
