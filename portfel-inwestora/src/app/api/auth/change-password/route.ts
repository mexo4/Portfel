import { NextResponse } from "next/server";
import { isSameOriginMutation } from "@/lib/server/account-deletion-http";
import { AccountSecurityError, changePasswordWithEmailCode, sendNewSignInCode } from "@/lib/server/account-security";
import {
  appendSessionCookie,
  changeCurrentUserPassword,
  createSessionForUser,
  getCurrentAuthenticatedUser,
} from "@/lib/server/auth";
import { applyAuthRateLimit } from "@/lib/server/auth-rate-limit-response";
import { getPublicOrigin } from "@/lib/server/public-origin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const user = await getCurrentAuthenticatedUser();

  if (!user) {
    return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  }

  if (!isSameOriginMutation(request)) {
    return NextResponse.json({ error: "Nieprawidłowe żądanie." }, { status: 403 });
  }

  try {
    const payload = (await request.json()) as {
      action?: unknown;
      currentPassword?: string;
      newPassword?: string;
      challenge?: unknown;
      code?: unknown;
    };
    const byCode = payload.challenge !== undefined;
    const sendsCode = payload.action === "send-code";
    const limited = await applyAuthRateLimit(request, sendsCode ? "signInCodeSend" : byCode ? "signInCode" : "login", user.id);
    if (limited) return limited;

    if (sendsCode) {
      return NextResponse.json(await sendNewSignInCode(user.id, "change-password", getPublicOrigin(request)));
    }

    if (byCode) {
      await changePasswordWithEmailCode(user.id, payload.challenge, payload.code, payload.newPassword);
    } else {
      await changeCurrentUserPassword({
        userId: user.id,
        currentPassword: payload.currentPassword ?? "",
        newPassword: payload.newPassword ?? "",
      });
    }

    // The change ended every session; this browser gets a new one, so only the others are signed out.
    const session = await createSessionForUser(user.id);
    const response = NextResponse.json({ success: true });
    appendSessionCookie(response, session.token, session.expiresAt);
    return response;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Nie udało się zmienić hasła.";

    return NextResponse.json({ error: message }, { status: error instanceof AccountSecurityError ? error.status : 400 });
  }
}
