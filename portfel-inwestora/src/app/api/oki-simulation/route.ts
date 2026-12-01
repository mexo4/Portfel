import { NextResponse } from "next/server";
import { normalizePortfolioBook } from "@/lib/portfolio-state";
import { isSameOriginMutation } from "@/lib/server/account-deletion-http";
import { getCurrentAccountData } from "@/lib/server/auth";
import { buildOkiSimulation } from "@/lib/server/oki-simulation";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };
const MAX_OVERRIDES = 500;

/**
 * The OKI simulation. The portfolios are read from the account on the server; the request only names
 * which of them to include and which groups the user chose for walors Mexo cannot classify.
 */
export async function POST(request: Request) {
  const accountData = await getCurrentAccountData({ enrichIssuerCountries: false });
  if (!accountData) return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401, headers: NO_STORE });
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Nieprawidłowe żądanie." }, { status: 403, headers: NO_STORE });

  try {
    const payload = (await request.json()) as { portfolioIds?: unknown; overrides?: unknown };
    const requestedIds = Array.isArray(payload.portfolioIds) ? payload.portfolioIds.filter((id): id is string => typeof id === "string") : [];
    const overrides = payload.overrides && typeof payload.overrides === "object" && !Array.isArray(payload.overrides)
      ? Object.fromEntries(Object.entries(payload.overrides as Record<string, unknown>).slice(0, MAX_OVERRIDES))
      : {};
    const book = normalizePortfolioBook({ portfolios: accountData.portfolios, activePortfolioId: accountData.activePortfolioId });
    const portfolios = requestedIds.length > 0 ? book.portfolios.filter((portfolio) => requestedIds.includes(portfolio.id)) : book.portfolios;
    if (portfolios.length === 0) {
      return NextResponse.json({ error: "Nie znaleziono wybranych portfeli." }, { status: 404, headers: NO_STORE });
    }
    const simulation = await buildOkiSimulation({ portfolios, overrides });
    return NextResponse.json({ simulation }, { headers: NO_STORE });
  } catch (error) {
    console.error("[oki-simulation] Nie udało się policzyć symulacji.", { message: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "Nie udało się policzyć symulacji. Spróbuj ponownie." }, { status: 502, headers: NO_STORE });
  }
}
