import { NextResponse } from "next/server";
import { isValidHistoryRequest } from "@/lib/base-rate-history";
import { getCurrentAuthenticatedUser } from "@/lib/server/auth";
import { fetchHistoricalFxPoints } from "@/lib/server/portfolio-history";

export const runtime = "nodejs";

/**
 * NBP average rates of one currency from a day until today (cached with the portfolio history), so
 * the purchases can be costed in the portfolio currency at the rate of their own day.
 */
export async function GET(request: Request) {
  if (!(await getCurrentAuthenticatedUser())) {
    return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  }
  const url = new URL(request.url);
  const code = (url.searchParams.get("code") ?? "").trim().toUpperCase();
  const from = (url.searchParams.get("from") ?? "").trim();
  const today = new Date().toISOString().slice(0, 10);
  if (!isValidHistoryRequest(code, from, today)) {
    return NextResponse.json({ error: "Podaj walutę i datę początkową." }, { status: 400 });
  }
  try {
    const points = await fetchHistoricalFxPoints(code, from, today);
    return NextResponse.json({ code, points: points.filter((point) => point.rate > 0) });
  } catch (error) {
    console.error("GET /api/fx/history failed", error);
    return NextResponse.json({ error: "Nie udało się pobrać kursów walut." }, { status: 502 });
  }
}
