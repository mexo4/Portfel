import { after, NextResponse } from "next/server";
import {
  appendSessionCookie,
  createSessionForUser,
  EmailVerificationRequiredError,
  loginAccount,
  sendEmailVerificationForUser,
} from "@/lib/server/auth";
import { AccountSecurityError, notifySignIn, sendNewSignInCode } from "@/lib/server/account-security";
import { applyAuthRateLimit } from "@/lib/server/auth-rate-limit-response";
import { getPublicOrigin } from "@/lib/server/public-origin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as {
      email?: string;
      password?: string;
    };

    const limited = await applyAuthRateLimit(request, "login", payload.email ?? "");
    if (limited) return limited;

    const user = await loginAccount({
      email: payload.email ?? "",
      password: payload.password ?? "",
    });

    // The password was right, but this account also wants the code from its mailbox.
    if (user.security?.twoFactorEmail) {
      const tooMany = await applyAuthRateLimit(request, "signInCodeSend", user.id);
      if (tooMany) return tooMany;
      const pending = await sendNewSignInCode(user.id, "login", getPublicOrigin(request));
      return NextResponse.json({ twoFactorRequired: true, ...pending });
    }

    const session = await createSessionForUser(user.id);
    const response = NextResponse.json({ user });
    appendSessionCookie(response, session.token, session.expiresAt);
    const details = { userAgent: request.headers.get("user-agent"), method: "password" as const, origin: getPublicOrigin(request) };
    after(() => notifySignIn(user.id, details));

    return response;
  } catch (error) {
    if (error instanceof AccountSecurityError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof EmailVerificationRequiredError) {
      const limited = await applyAuthRateLimit(request, "verification", error.userId);
      if (limited) return limited;
      await sendEmailVerificationForUser(error.userId, getPublicOrigin(request));

      return NextResponse.json(
        {
          // Keep the public response indistinguishable from an invalid
          // credential pair. The verification message is still sent, but the
          // API does not confirm that this address owns an account.
          error: "Niepoprawny email lub hasło.",
        },
        { status: 401 }
      );
    }

    return NextResponse.json({ error: "Niepoprawny email lub hasło." }, { status: 401 });
  }
}
