import { isGpwSymbol } from "@/lib/ticker";
import type { AssetDraft, AssetEntryMode, PortfolioAsset } from "@/types/portfolio";

/**
 * Starts the add-transaction form from a holding the user already has: the row actions in
 * Pozycje ("Kup", "Sprzedaj") open the form with that instrument, so a purchase joins the same
 * position and a sale finds it.
 */

export type AssetEntrySide = "buy" | "sell";

/**
 * The transaction forms, each on its own page: an ordinary instrument, a CFD, a short sale and a
 * treasury bond (in Majątek).
 */
export type EntryVariant = "asset" | "cfd" | "short" | "bond";

export const BOND_ENTRY_PATH = "/wealth/bonds";

export const ENTRY_VARIANT_PATHS: Record<Exclude<EntryVariant, "asset">, string> = {
  cfd: "/portfolio/cfd",
  short: "/portfolio/short",
  bond: BOND_ENTRY_PATH,
};

/** Which form a holding belongs to. A short CFD is a CFD. */
export const getEntryVariant = (position: { kind?: string; instrumentType?: string; positionDirection?: string }): EntryVariant =>
  position.kind === "bond" ? "bond" : position.instrumentType === "CFD" ? "cfd" : position.positionDirection === "SHORT" ? "short" : "asset";

/** What a form fixes about a draft; only the CFD form lets the direction be chosen. */
export const applyEntryVariant = (draft: AssetDraft, variant: EntryVariant): AssetDraft => {
  if (variant === "cfd") return { ...draft, instrumentType: "CFD" };
  return {
    ...draft,
    instrumentType: undefined,
    positionDirection: variant === "short" ? "SHORT" : "LONG",
    contractMultiplier: undefined,
    contractMultiplierInput: "",
  };
};

export const getAssetEntryHref = (lotId: string, side: AssetEntrySide, targetPortfolioId?: string, variant: EntryVariant = "asset") => {
  const params = new URLSearchParams({ ...(variant === "asset" ? { add: "asset" } : {}), walor: lotId, strona: side === "sell" ? "sprzedaj" : "kup" });
  if (targetPortfolioId) params.set("cel", targetPortfolioId);
  return `${variant === "asset" ? "/portfolio/positions" : ENTRY_VARIANT_PATHS[variant]}?${params.toString()}`;
};

export const getDividendEntryHref = (lotId: string, targetPortfolioId?: string) => {
  const params = new URLSearchParams({ walor: lotId });
  if (targetPortfolioId) params.set("cel", targetPortfolioId);
  return `/portfolio/dividends?${params.toString()}`;
};

/** The newest purchase carries the freshest provider data about the instrument. */
export const getLatestLot = (lots: readonly PortfolioAsset[]) =>
  [...lots].sort((left, right) => right.purchaseDate.localeCompare(left.purchaseDate) || right.createdAt.localeCompare(left.createdAt))[0];

export const getAssetEntryMode = (asset: Pick<PortfolioAsset, "kind" | "symbol" | "marketCurrency" | "provider"> & { instrumentType?: string }): AssetEntryMode => {
  if (asset.kind === "etf") return asset.instrumentType === "ETC" ? "etc" : "etf";
  if (asset.kind === "bond" || asset.kind === "crypto") return asset.kind;
  if (asset.provider === "stooq" || (asset.marketCurrency === "PLN" && isGpwSymbol(asset.symbol))) return "stock-gpw";
  return asset.marketCurrency === "USD" ? "stock-global" : "stock-international";
};

/** Instrument fields of a held lot; quantity, price and date stay as in an empty form. */
export const getHeldInstrumentDraftFields = (asset: PortfolioAsset): Partial<AssetDraft> => ({
  kind: asset.kind,
  query: asset.name,
  name: asset.name,
  symbol: asset.symbol,
  provider: asset.provider,
  providerId: asset.providerId,
  priceScale: asset.priceScale,
  marketCurrency: asset.marketCurrency,
  purchaseCurrency: asset.purchaseCurrency,
  isin: asset.isin,
  issuerCountry: asset.issuerCountry,
  issuerCountrySource: asset.issuerCountrySource,
  instrumentIdentity: asset.instrumentIdentity,
  marketCurrencyConfirmed: asset.instrumentIdentity?.currency ? true : undefined,
  instrumentType: asset.instrumentType === "CFD" ? "CFD" : undefined,
  fundType: asset.kind === "etf" ? (asset.instrumentType === "ETC" ? "ETC" : "ETF") : undefined,
  positionDirection: asset.positionDirection === "SHORT" ? "SHORT" : "LONG",
  contractMultiplier: asset.instrumentType === "CFD" ? asset.contractMultiplier : undefined,
  contractMultiplierInput: asset.instrumentType === "CFD" && asset.contractMultiplier ? String(asset.contractMultiplier) : "",
});
