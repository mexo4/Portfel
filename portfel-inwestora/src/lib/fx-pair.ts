import { createNumberFormat } from "@/lib/regional-format";
import type { CurrencyCode } from "@/types/portfolio";

const rate = createNumberFormat({ minimumFractionDigits: 4, maximumFractionDigits: 4 });

/**
 * The exchange rate between a price's currency and the portfolio's, written the usual way round:
 * a currency against the złoty ("USD/PLN 3,6512"), whichever of the two the portfolio counts in.
 * `conversionRate` turns one unit of `market` into `base`; `changePercent` is its move today,
 * turned round with the pair.
 */
export const describeFxPair = (market: CurrencyCode, base: CurrencyCode, conversionRate?: number, changePercent?: number) => {
  if (market === base || !conversionRate || !(conversionRate > 0)) return null;
  const flip = market === "PLN";
  const value = flip ? 1 / conversionRate : conversionRate;
  const change = typeof changePercent === "number" && Number.isFinite(changePercent)
    ? (flip ? (1 / (1 + changePercent / 100) - 1) * 100 : changePercent)
    : undefined;
  return { label: flip ? `${base}/${market}` : `${market}/${base}`, value, text: rate.format(value), change };
};
