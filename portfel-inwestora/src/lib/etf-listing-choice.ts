import type { AssetSearchResult, EtfListing } from "@/types/portfolio";

/**
 * Exchange codes of the main venues, best first. The search lists every exchange a fund is traded
 * on, in alphabetical order, so without this a small German exchange with no price history is on top.
 */
const MAIN_VENUES = ["GR", "NA", "LN", "IM", "SW", "FP", "US"];
/** The same small exchanges, where a source names them instead of giving a code. */
const THIN_VENUE_NAME = /d(u|ü)sseldorf|m(u|ü)nich|stuttgart|frankfurt|hamburg|berlin|hanover|hannover|tradegate|gettex/i;

const venueRank = (listing: EtfListing) => {
  if (THIN_VENUE_NAME.test(listing.exchange ?? "")) return MAIN_VENUES.length + 1;
  const index = MAIN_VENUES.indexOf((listing.exchangeCode ?? "").toUpperCase());
  return index === -1 ? MAIN_VENUES.length : index;
};

/** Main venues first; otherwise the order of the search is kept. */
export const sortEtfListings = (listings: EtfListing[]) => [...listings].sort((left, right) => venueRank(left) - venueRank(right));

/**
 * The line under a result's name. For a fund it says where the listing is traded; its currency is
 * shown only when the source gave one, because until the listing is checked it is only a guess.
 */
export const describeSearchResult = (result: AssetSearchResult) => {
  const listing = result as Partial<EtfListing>;
  if (!listing.listingId) return result.symbol;
  const exchange = listing.exchange || listing.exchangeCode;
  const venue = listing.subtitle && !listing.subtitle.startsWith("Rynek do potwierdzenia")
    ? listing.subtitle
    : exchange ? `giełda ${exchange}` : undefined;
  return [result.symbol, venue, listing.instrumentIdentity?.currency].filter(Boolean).join(" · ");
};
