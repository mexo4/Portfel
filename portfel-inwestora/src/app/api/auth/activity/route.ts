import { NextResponse } from "next/server";
import { isSameOriginMutation } from "@/lib/server/account-deletion-http";
import { recordSessionActivity } from "@/lib/server/auth";

export const runtime = "nodejs";

/** Sent only after real input in the page, so refreshing in the background does not keep a session alive. */
export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Nieprawidłowe żądanie." }, { status: 403 });
  if (!(await recordSessionActivity())) return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  return new NextResponse(null, { status: 204 });
}
