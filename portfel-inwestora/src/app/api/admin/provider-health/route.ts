import { NextResponse } from "next/server";
import { getCurrentAccountData } from "@/lib/server/auth";
import { checkEodhdHealth } from "@/lib/server/provider-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

/** Admins only: does EODHD answer on this server (key set, plan, daily limit, a currency quote). */
export async function GET() {
  const accountData = await getCurrentAccountData();
  if (!accountData || accountData.user.role !== "admin") {
    return NextResponse.json({ error: "Brak uprawnień admina." }, { status: 403, headers: NO_STORE });
  }
  return NextResponse.json({ eodhd: await checkEodhdHealth() }, { headers: NO_STORE });
}
