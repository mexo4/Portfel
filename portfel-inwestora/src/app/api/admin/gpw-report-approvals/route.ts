import { NextResponse } from "next/server";
import { isSameOriginMutation } from "@/lib/server/account-deletion-http";
import { getCurrentAuthenticatedUser } from "@/lib/server/auth";
import {
  ReportApprovalError,
  confirmReportCalendar,
  getReportApprovalDraft,
  publishReportDates,
} from "@/lib/server/report-date-approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store, max-age=0" };

const failure = (error: unknown, fallback: string) => {
  if (error instanceof ReportApprovalError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
  return NextResponse.json({ error: fallback }, { status: 500, headers });
};

/** How the parser reads one report date notice, the issuer's calendar rows and the decisions so far (admins only). */
export async function GET(request: Request) {
  const admin = await getCurrentAuthenticatedUser();
  if (!admin || admin.role !== "admin") return NextResponse.json({ error: "Brak uprawnień admina." }, { status: 403, headers });
  try {
    const draft = await getReportApprovalDraft(new URL(request.url).searchParams.get("url") ?? "");
    return NextResponse.json({ draft }, { headers });
  } catch (error) {
    return failure(error, "Nie udało się odczytać komunikatu.");
  }
}

/**
 * The administrator's decision about one notice: publish these report dates in the calendar now, or say that
 * the calendar is right as it stands. Both are kept with the notice.
 */
export async function POST(request: Request) {
  const admin = await getCurrentAuthenticatedUser();
  if (!admin || admin.role !== "admin") return NextResponse.json({ error: "Brak uprawnień admina." }, { status: 403, headers });
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Nieprawidłowe żądanie." }, { status: 403, headers });
  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Niepoprawne żądanie." }, { status: 400, headers });
  }
  const sourceUrl = typeof payload.url === "string" ? payload.url : "";
  try {
    if (payload.action === "publish") {
      const result = await publishReportDates({
        sourceUrl, adminId: admin.id, reports: payload.reports, replaceRowIds: payload.replaceRowIds,
      });
      return NextResponse.json({ success: true, ...result }, { headers });
    }
    if (payload.action === "confirm") {
      await confirmReportCalendar({ sourceUrl, adminId: admin.id });
      return NextResponse.json({ success: true }, { headers });
    }
    return NextResponse.json({ error: "Niepoprawna czynność." }, { status: 400, headers });
  } catch (error) {
    return failure(error, "Nie udało się zapisać zatwierdzenia.");
  }
}
