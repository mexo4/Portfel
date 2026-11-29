import { NextResponse } from "next/server";
import { isSameOriginMutation } from "@/lib/server/account-deletion-http";
import { AccountSecurityError, disableTwoFactorByAdmin } from "@/lib/server/account-security";
import { getCurrentAuthenticatedUser } from "@/lib/server/auth";

export const runtime = "nodejs";

export async function DELETE(request: Request, context: { params: Promise<{ userId: string }> }) {
  const admin = await getCurrentAuthenticatedUser();
  if (!admin || admin.role !== "admin") return NextResponse.json({ error: "Brak uprawnień admina." }, { status: 403 });
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Nieprawidłowe żądanie." }, { status: 403 });
  try {
    const { userId } = await context.params;
    await disableTwoFactorByAdmin(admin.id, userId);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof AccountSecurityError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Nie udało się wyłączyć kodu." }, { status: 400 });
  }
}
