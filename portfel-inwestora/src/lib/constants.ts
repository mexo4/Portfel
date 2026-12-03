import type {
  AssetEntryMode,
  AssetCatalogItem,
  AssetDraft,
  AssetKind,
  AssetSearchMode,
  CurrencyCode,
  InvestorExperience,
  QuoteProvider,
} from "@/types/portfolio";

export const APP_NAME = "Portfel inwestora";
export const APP_DESCRIPTION =
  "Prywatny panel do śledzenia akcji, ETF-ów, obligacji i kryptowalut z wyceną w PLN.";

/**
 * Product capability switch, deliberately kept in one place.  It gates only
 * entry/search/import UI for new crypto activity; it never alters persisted
 * holdings, operations, valuation or historical performance.  On since
 * 2026-11-23, when the add-asset search got a catalogue of coins that all have
 * a price source (`crypto-catalog.ts`); set to `false` to hide crypto again.
 */
export const CRYPTO_UI_ENABLED = true;

export const BASE_CURRENCY: CurrencyCode = "PLN";
export const AUTO_REFRESH_INTERVAL_MS = 30_000;
// Continuous markets need a shorter UI revalidation cadence than listed assets,
// without increasing the refresh traffic for stocks, ETFs or bonds.
export const CRYPTO_AUTO_REFRESH_INTERVAL_MS = 15_000;
export const SEARCH_DEBOUNCE_MS = 300;
export const FREE_PLAN_ASSET_LIMIT = 99;
export const FREE_PLAN_PORTFOLIO_LIMIT = 1;

export const SUPPORTED_CURRENCIES: CurrencyCode[] = [
  "PLN",
  "USD",
  "EUR",
  "GBP",
  "CHF",
  "CAD",
  "JPY",
  "DKK",
];

export const INVESTOR_EXPERIENCE_OPTIONS: Array<{
  value: InvestorExperience;
  label: string;
}> = [
  { value: "beginner", label: "Początkujący" },
  { value: "intermediate", label: "Średniozaawansowany" },
  { value: "advanced", label: "Zaawansowany" },
];

export const KIND_LABELS: Record<AssetKind, string> = {
  stock: "Akcje",
  etf: "ETF",
  crypto: "Krypto",
  bond: "Obligacje",
};

export const SEARCH_MODE_OPTIONS: Array<{
  value: AssetSearchMode;
  label: string;
  kind: AssetKind;
  provider: QuoteProvider;
  purchaseCurrency: CurrencyCode;
  marketCurrency: CurrencyCode;
}> = [
  {
    value: "stock-global",
    label: "Akcje amerykańskie",
    kind: "stock",
    provider: "finnhub",
    purchaseCurrency: "USD",
    marketCurrency: "USD",
  },
  {
    value: "stock-gpw",
    label: "Akcje GPW",
    kind: "stock",
    provider: "stooq",
    purchaseCurrency: "PLN",
    marketCurrency: "PLN",
  },
  {
    value: "stock-international",
    label: "Akcje międzynarodowe",
    kind: "stock",
    provider: "yahoo",
    purchaseCurrency: "USD",
    marketCurrency: "USD",
  },
  {
    value: "etf",
    label: "ETF i ETC",
    kind: "etf",
    provider: "eodhd",
    purchaseCurrency: "USD",
    marketCurrency: "USD",
  },
  {
    value: "crypto",
    label: "Krypto",
    kind: "crypto",
    provider: "coingecko",
    purchaseCurrency: "USD",
    marketCurrency: "USD",
  },
];

/**
 * The tabs of the add-transaction form. ETF and ETC are separate tabs over one search; treasury
 * bonds are not here: they have their own page in Majątek (BOND_ENTRY_PATH).
 */
export const ASSET_ENTRY_MODE_OPTIONS: Array<{
  value: AssetEntryMode;
  label: string;
}> = SEARCH_MODE_OPTIONS.flatMap((option): Array<{ value: AssetEntryMode; label: string }> =>
  option.value === "etf"
    ? [{ value: "etf", label: "ETF" }, { value: "etc", label: "ETC" }]
    : [{ value: option.value, label: option.label }]
);

/** The search behind a form tab: an ETC is looked up among exchange-traded products, like an ETF. */
export const toAssetSearchMode = (mode: Exclude<AssetEntryMode, "bond">): AssetSearchMode =>
  mode === "etc" ? "etf" : mode;

/** Which product a fund tab records; other tabs record none. */
export const getEntryModeFundType = (mode: AssetEntryMode): "ETF" | "ETC" | undefined =>
  mode === "etc" ? "ETC" : mode === "etf" ? "ETF" : undefined;

/** Options exposed by user-facing add/search controls. */
export const VISIBLE_SEARCH_MODE_OPTIONS = SEARCH_MODE_OPTIONS.filter(
  (option) => CRYPTO_UI_ENABLED || option.kind !== "crypto"
);

export const VISIBLE_ASSET_ENTRY_MODE_OPTIONS = ASSET_ENTRY_MODE_OPTIONS.filter(
  (option) => CRYPTO_UI_ENABLED || option.value !== "crypto"
);

export const isAssetEntryModeEnabled = (mode: AssetEntryMode) =>
  CRYPTO_UI_ENABLED || mode !== "crypto";

export const LOCAL_STOCK_CATALOG: AssetCatalogItem[] = [
  {
    symbol: "AAPL",
    name: "Apple",
    kind: "stock",
    marketCurrency: "USD",
    provider: "finnhub",
    issuerCountry: "USA",
    searchTerms: ["apple", "aapl", "iphone", "nasdaq"],
    subtitle: "NASDAQ",
  },
  {
    symbol: "MSFT",
    name: "Microsoft",
    kind: "stock",
    marketCurrency: "USD",
    provider: "finnhub",
    searchTerms: ["microsoft", "msft", "azure", "windows"],
    subtitle: "NASDAQ",
  },
  {
    symbol: "NVDA",
    name: "NVIDIA",
    kind: "stock",
    marketCurrency: "USD",
    provider: "finnhub",
    searchTerms: ["nvidia", "nvda", "gpu", "ai"],
    subtitle: "NASDAQ",
  },
  {
    symbol: "TM",
    name: "Toyota Motor Corporation",
    kind: "stock",
    marketCurrency: "USD",
    provider: "yahoo",
    providerId: "TM",
    searchTerms: ["toyota", "toyota motor", "tm", "japonia", "adr"],
    subtitle: "NYSE / Yahoo",
  },
  {
    symbol: "7203.T",
    name: "Toyota Motor Corporation",
    kind: "stock",
    marketCurrency: "JPY",
    provider: "yahoo",
    providerId: "7203.T",
    searchTerms: ["toyota", "toyota motor", "7203", "tokyo", "japonia"],
    subtitle: "Tokyo Stock Exchange / Yahoo",
  },
  {
    symbol: "SIE.DE",
    name: "Siemens Aktiengesellschaft",
    kind: "stock",
    marketCurrency: "EUR",
    provider: "yahoo",
    providerId: "SIE.DE",
    searchTerms: ["siemens", "sie", "xetra", "niemcy"],
    subtitle: "XETRA / Yahoo",
  },
  {
    symbol: "NESN.SW",
    name: "Nestle S.A.",
    kind: "stock",
    marketCurrency: "CHF",
    provider: "yahoo",
    providerId: "NESN.SW",
    searchTerms: ["nestle", "nestlé", "nesn", "swiss", "szwajcaria"],
    subtitle: "Swiss / Yahoo",
  },
  {
    symbol: "ASML.AS",
    name: "ASML Holding N.V.",
    kind: "stock",
    marketCurrency: "EUR",
    provider: "yahoo",
    providerId: "ASML.AS",
    searchTerms: ["asml", "semiconductors", "amsterdam", "holandia"],
    subtitle: "Amsterdam / Yahoo",
  },
  {
    symbol: "SAP.DE",
    name: "SAP SE",
    kind: "stock",
    marketCurrency: "EUR",
    provider: "yahoo",
    providerId: "SAP.DE",
    issuerCountry: "Niemcy",
    searchTerms: ["sap", "software", "xetra", "niemcy"],
    subtitle: "XETRA / Yahoo",
  },
  {
    symbol: "TSM",
    name: "Taiwan Semiconductor Manufacturing Company",
    kind: "stock",
    marketCurrency: "USD",
    provider: "yahoo",
    providerId: "TSM",
    searchTerms: ["tsmc", "taiwan semiconductor", "tsm", "adr"],
    subtitle: "NYSE / Yahoo",
  },
  {
    symbol: "SONY",
    name: "Sony Group Corporation",
    kind: "stock",
    marketCurrency: "USD",
    provider: "yahoo",
    providerId: "SONY",
    searchTerms: ["sony", "playstation", "japonia", "adr"],
    subtitle: "NYSE / Yahoo",
  },
  {
    symbol: "BABA",
    name: "Alibaba Group Holding Limited",
    kind: "stock",
    marketCurrency: "USD",
    provider: "yahoo",
    providerId: "BABA",
    searchTerms: ["alibaba", "baba", "china", "adr"],
    subtitle: "NYSE / Yahoo",
  },
  {
    symbol: "MC.PA",
    name: "LVMH Moet Hennessy Louis Vuitton",
    kind: "stock",
    marketCurrency: "EUR",
    provider: "yahoo",
    providerId: "MC.PA",
    searchTerms: ["lvmh", "moet", "louis vuitton", "mc", "paris", "francja"],
    subtitle: "Euronext Paris / Yahoo",
  },
  {
    symbol: "SHEL.L",
    name: "Shell plc",
    kind: "stock",
    marketCurrency: "GBP",
    provider: "yahoo",
    providerId: "SHEL.L",
    searchTerms: ["shell", "shel", "london", "uk"],
    subtitle: "London / Yahoo",
  },
  {
    symbol: "RIO.L",
    name: "Rio Tinto Group",
    kind: "stock",
    marketCurrency: "GBP",
    provider: "yahoo",
    providerId: "RIO.L",
    searchTerms: ["rio tinto", "rio", "mining", "london", "uk"],
    subtitle: "London / Yahoo",
  },
  {
    symbol: "ULVR.L",
    name: "Unilever PLC",
    kind: "stock",
    marketCurrency: "GBP",
    provider: "yahoo",
    providerId: "ULVR.L",
    searchTerms: ["unilever", "ulvr", "london", "uk"],
    subtitle: "London / Yahoo",
  },
  {
    symbol: "NOVO-B.CO",
    name: "Novo Nordisk A/S",
    kind: "stock",
    marketCurrency: "DKK",
    provider: "yahoo",
    providerId: "NOVO-B.CO",
    issuerCountry: "Dania",
    searchTerms: ["novo nordisk", "novo", "denmark", "copenhagen"],
    subtitle: "Copenhagen / Yahoo",
  },
  {
    symbol: "AZN.L",
    name: "AstraZeneca PLC",
    kind: "stock",
    marketCurrency: "GBP",
    provider: "yahoo",
    providerId: "AZN.L",
    searchTerms: ["astrazeneca", "azn", "london", "uk"],
    subtitle: "London / Yahoo",
  },
  {
    symbol: "ROG.SW",
    name: "Roche Holding AG",
    kind: "stock",
    marketCurrency: "CHF",
    provider: "yahoo",
    providerId: "ROG.SW",
    searchTerms: ["roche", "rog", "swiss", "szwajcaria"],
    subtitle: "Swiss / Yahoo",
  },
  {
    symbol: "NOVN.SW",
    name: "Novartis AG",
    kind: "stock",
    marketCurrency: "CHF",
    provider: "yahoo",
    providerId: "NOVN.SW",
    searchTerms: ["novartis", "novn", "swiss", "szwajcaria"],
    subtitle: "Swiss / Yahoo",
  },
  {
    symbol: "0700.HK",
    name: "Tencent Holdings Limited",
    kind: "stock",
    marketCurrency: "HKD",
    provider: "yahoo",
    providerId: "0700.HK",
    searchTerms: ["tencent", "0700", "hong kong", "china"],
    subtitle: "Hong Kong / Yahoo",
  },
  {
    symbol: "PKN.WA",
    name: "Orlen",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["orlen", "pkn", "pkn.wa", "orlen sa", "wse"],
    subtitle: "GPW · PKN",
  },
  {
    symbol: "CDR.WA",
    name: "CD Projekt",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["cd projekt", "cdr", "cyberpunk", "wiedzmin"],
    subtitle: "GPW",
  },
  {
    symbol: "KGH.WA",
    name: "KGHM",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["kghm", "miedz", "kopalnie"],
    subtitle: "GPW",
  },
  {
    symbol: "KRU.WA",
    name: "Kruk",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["kruk", "kru", "kruk sa", "windykacja", "wierzytelnosci"],
    subtitle: "GPW",
  },
  {
    symbol: "XTB.WA",
    name: "XTB",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["xtb", "xtb.wa", "xtb sa", "broker", "trading"],
    subtitle: "GPW",
  },
  {
    symbol: "ALE.WA",
    name: "Allegro",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["allegro", "ale", "ecommerce"],
    subtitle: "GPW",
  },
  {
    symbol: "PZU.WA",
    name: "PZU",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["pzu", "ubezpieczenia"],
    subtitle: "GPW",
  },
  {
    symbol: "DNP.WA",
    name: "Dino Polska",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    issuerCountry: "Polska",
    searchTerms: ["dino", "dnp", "dino polska"],
    subtitle: "GPW",
  },
  {
    symbol: "PEO.WA",
    name: "Bank Pekao",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["pekao", "peo", "bank pekao"],
    subtitle: "GPW",
  },
  {
    symbol: "SPL.WA",
    name: "Santander Bank Polska",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["santander", "spl", "bank zachodni"],
    subtitle: "GPW",
  },
  {
    symbol: "MBK.WA",
    name: "mBank",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["mbank", "mbk", "bank"],
    subtitle: "GPW",
  },
  {
    symbol: "PKO.WA",
    name: "PKO BP",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["pko", "pkobp", "bank"],
    subtitle: "GPW",
  },
    {
    symbol: "EEE.PL",
    name: "Ekipa",
    kind: "stock",
    marketCurrency: "PLN",
    provider: "stooq",
    searchTerms: ["ekipa"],
    subtitle: "GPW",
  },
];

export const LOCAL_ETF_CATALOG: AssetCatalogItem[] = [
  {
    symbol: "SPY",
    name: "SPDR S&P 500 ETF Trust",
    kind: "etf",
    marketCurrency: "USD",
    provider: "finnhub",
    searchTerms: ["spy", "sp500", "s&p 500", "spdr"],
    subtitle: "USA",
  },
  {
    symbol: "VWCE.DE",
    name: "Vanguard FTSE All-World UCITS ETF",
    kind: "etf",
    marketCurrency: "EUR",
    provider: "stooq",
    searchTerms: ["vwce", "all world", "vanguard", "ucits"],
    subtitle: "Xetra",
  },
  {
    symbol: "SXR8.DE",
    name: "iShares Core S&P 500 UCITS ETF",
    kind: "etf",
    marketCurrency: "EUR",
    provider: "stooq",
    searchTerms: ["sxr8", "sp500", "ishares", "ucits"],
    subtitle: "Xetra",
  },
  {
    symbol: "IWDA.AS",
    name: "iShares Core MSCI World UCITS ETF",
    kind: "etf",
    marketCurrency: "EUR",
    provider: "stooq",
    searchTerms: ["iwda", "msci world", "ishares", "ucits"],
    subtitle: "Amsterdam",
  },
  {
    symbol: "QQQ",
    name: "Invesco QQQ Trust",
    kind: "etf",
    marketCurrency: "USD",
    provider: "finnhub",
    searchTerms: ["qqq", "nasdaq 100", "invesco"],
    subtitle: "USA",
  },
];

export const FALLBACK_FX_RATES = {
  PLN: 1,
  USD: 4.0,
  EUR: 4.3,
  DKK: 0.58,
} satisfies Record<CurrencyCode, number>;

export const DEFAULT_DRAFT_BY_KIND: Record<AssetKind, AssetDraft> = {
  stock: {
    kind: "stock",
    query: "",
    name: "",
    symbol: "",
    purchaseDate: "",
    quantity: 0,
    quantityInput: "",
    purchasePrice: 0,
    purchasePriceInput: "",
    purchaseCurrency: "PLN",
    feePln: 0,
    marketCurrency: "PLN",
    provider: "catalog",
  },
  etf: {
    kind: "etf",
    query: "",
    name: "",
    symbol: "",
    purchaseDate: "",
    quantity: 0,
    quantityInput: "",
    purchasePrice: 0,
    purchasePriceInput: "",
    purchaseCurrency: "USD",
    feePln: 0,
    marketCurrency: "USD",
    provider: "eodhd",
  },
  crypto: {
    kind: "crypto",
    query: "",
    name: "",
    symbol: "",
    purchaseDate: "",
    quantity: 0,
    quantityInput: "",
    purchasePrice: 0,
    purchasePriceInput: "",
    purchaseCurrency: "USD",
    feePln: 0,
    marketCurrency: "USD",
    provider: "coingecko",
  },
  bond: {
    kind: "bond",
    query: "",
    name: "",
    symbol: "",
    purchaseDate: "",
    quantity: 0,
    quantityInput: "",
    purchasePrice: 0,
    purchasePriceInput: "",
    purchaseCurrency: "PLN",
    feePln: 0,
    marketCurrency: "PLN",
    provider: "obligacjeskarbowe",
  },
};
