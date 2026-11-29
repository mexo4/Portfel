import { NextResponse } from "next/server";
import { isSameOriginMutation } from "@/lib/server/account-deletion-http";
import { AccountSecurityError, getSecuritySettings, updateSecuritySettings } from "@/lib/server/account-security";
import { getCurrentAuthenticatedUser } from "@/lib/server/auth";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  const user = await getCurrentAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  return NextResponse.json({ security: await getSecuritySettings(user.id) }, { headers: NO_STORE });
}

export async function PUT(request: Request) {
  const user = await getCurrentAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Nieprawidłowe żądanie." }, { status: 403 });
  try {
    const payload = (await request.json()) as { idleLogoutMinutes?: unknown; loginNotice?: unknown };
    return NextResponse.json({ security: await updateSecuritySettings(user.id, payload) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof AccountSecurityError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Nie udało się zapisać ustawień." }, { status: 400 });
  }
}
