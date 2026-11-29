import { after, NextResponse } from "next/server";
import { AccountSecurityError, notifySignIn, redeemSignInCode } from "@/lib/server/account-security";
import { appendSessionCookie, createSessionForUser } from "@/lib/server/auth";
import { applyAuthRateLimit } from "@/lib/server/auth-rate-limit-response";
import { getPublicOrigin } from "@/lib/server/public-origin";

export const runtime = "nodejs";

/** The second step of a sign-in: the code from the mailbox, with the token the first step gave. */
export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as { challenge?: unknown; code?: unknown };
    const limited = await applyAuthRateLimit(request, "signInCode", typeof payload.challenge === "string" ? payload.challenge : "");
    if (limited) return limited;
    const userId = await redeemSignInCode(payload.challenge, "login", payload.code);
    const session = await createSessionForUser(userId);
    const response = NextResponse.json({ success: true });
    appendSessionCookie(response, session.token, session.expiresAt);
    const details = { userAgent: request.headers.get("user-agent"), method: "password" as const, origin: getPublicOrigin(request) };
    after(() => notifySignIn(userId, details));
    return response;
  } catch (error) {
    if (error instanceof AccountSecurityError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Nie udało się sprawdzić kodu." }, { status: 400 });
  }
}
