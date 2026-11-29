import { redirect } from "next/navigation";
import { WorkspaceReportsPage } from "@/components/WorkspaceRouteViews";
import { getMovedViewHref } from "@/lib/moved-views";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const moved = getMovedViewHref("/analytics/reports", await searchParams);
  if (moved) redirect(moved);
  return <WorkspaceReportsPage />;
}
