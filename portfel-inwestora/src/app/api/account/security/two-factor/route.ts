import { NextResponse } from "next/server";
import { isSameOriginMutation } from "@/lib/server/account-deletion-http";
import { AccountSecurityError, confirmTwoFactorEnrolment, disableTwoFactor, startTwoFactorEnrolment } from "@/lib/server/account-security";
import { getCurrentAuthenticatedUser } from "@/lib/server/auth";
import { applyAuthRateLimit } from "@/lib/server/auth-rate-limit-response";
import { getPublicOrigin } from "@/lib/server/public-origin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const user = await getCurrentAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Nieprawidłowe żądanie." }, { status: 403 });
  const limited = await applyAuthRateLimit(request, "signInCode", user.id);
  if (limited) return limited;
  try {
    const payload = (await request.json()) as { action?: unknown; challenge?: unknown; code?: unknown; password?: unknown };
    if (payload.action === "start") return NextResponse.json(await startTwoFactorEnrolment(user.id, getPublicOrigin(request)));
    if (payload.action === "confirm") return NextResponse.json({ security: await confirmTwoFactorEnrolment(user.id, payload.challenge, payload.code) });
    if (payload.action === "disable") return NextResponse.json({ security: await disableTwoFactor(user.id, payload.password) });
    return NextResponse.json({ error: "Nieprawidłowe żądanie." }, { status: 400 });
  } catch (error) {
    if (error instanceof AccountSecurityError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Nie udało się zmienić ustawienia." }, { status: 400 });
  }
}
