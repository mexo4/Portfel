import { NextResponse } from "next/server";
import { getCfdQuoteSource } from "@/lib/cfd";
import { getCurrentAuthenticatedUser } from "@/lib/server/auth";
import { fetchCfdIntraday, readCfdReferences } from "@/lib/server/cfd-quotes";
import { fetchInstrumentIntraday, getIntradaySource } from "@/lib/server/instrument-candles";
import { toCurrencyCode } from "@/lib/utils";
import type { AssetKind, QuoteProvider } from "@/types/portfolio";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };
const PRICE_KINDS = new Set<AssetKind>(["stock", "etf", "crypto"]);
const PROVIDERS = new Set<QuoteProvider>(["binance", "finnhub", "stooq", "yahoo", "eodhd", "coingecko", "catalog"]);
const SPANS = new Set(["1D", "7D"]);

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/**
 * Prices through the day of one instrument the signed-in user looks at, for the 1D and 7D chart
 * ranges, in its quote currency. A CFD gets them only from a source that fits its trade prices.
 */
export async function POST(request: Request) {
  if (!(await getCurrentAuthenticatedUser())) {
    return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401, headers: NO_STORE });
  }
  let body: { instrument?: Record<string, unknown>; span?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Nieprawidłowe zapytanie." }, { status: 400, headers: NO_STORE });
  }
  const span = text(body.span, 3);
  const item = body.instrument ?? {};
  const kind = text(item.kind, 10) as AssetKind;
  const symbol = text(item.symbol, 40);
  if (!SPANS.has(span) || !symbol || !PRICE_KINDS.has(kind)) {
    return NextResponse.json({ error: "Podaj walor (akcja, ETF lub kryptowaluta) i zakres 1D albo 7D." }, { status: 400, headers: NO_STORE });
  }
  const provider = text(item.provider, 20) as QuoteProvider;
  const definition = {
    symbol,
    kind,
    marketCurrency: toCurrencyCode(text(item.marketCurrency, 5), "USD"),
    provider: PROVIDERS.has(provider) ? provider : "catalog" as QuoteProvider,
    providerId: text(item.providerId, 120) || undefined,
    priceScale: typeof item.priceScale === "number" && Number.isFinite(item.priceScale) && item.priceScale > 0 ? item.priceScale : undefined,
  };
  const intradaySpan = span as "1D" | "7D";
  try {
    if (item.isCfd === true) {
      const source = getCfdQuoteSource({ instrumentType: "CFD", symbol, marketCurrency: definition.marketCurrency });
      const references = readCfdReferences(Array.isArray(item.cfdReferences) ? item.cfdReferences.slice(0, 200) : []);
      const result = source ? await fetchCfdIntraday(source, references, intradaySpan) : { bars: [] };
      return NextResponse.json(result, { headers: NO_STORE });
    }
    const source = getIntradaySource(definition);
    const result = source ? await fetchInstrumentIntraday(source, intradaySpan) : { bars: [] };
    return NextResponse.json(result, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać notowań z dnia." }, { status: 502, headers: NO_STORE });
  }
}
