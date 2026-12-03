import { NextResponse } from "next/server";
import { MARKET_HEATMAPS, type MarketHeatmapId } from "@/lib/market-heatmap";
import { getCurrentAuthenticatedUser } from "@/lib/server/auth";
import { getMarketHeatmap } from "@/lib/server/market-heatmap";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

/** The members of one index with today's change, for the heat map (signed-in users). */
export async function GET(request: Request) {
  if (!(await getCurrentAuthenticatedUser())) {
    return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401, headers: NO_STORE });
  }
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!MARKET_HEATMAPS.some((definition) => definition.id === id)) {
    return NextResponse.json({ error: "Nieznany indeks." }, { status: 400, headers: NO_STORE });
  }
  const result = await getMarketHeatmap(id as MarketHeatmapId).catch(() => null);
  if (!result) {
    return NextResponse.json({ error: "Nie udało się pobrać składu indeksu. Spróbuj ponownie za chwilę." }, { status: 502, headers: NO_STORE });
  }
  return NextResponse.json(result, { headers: NO_STORE });
}
