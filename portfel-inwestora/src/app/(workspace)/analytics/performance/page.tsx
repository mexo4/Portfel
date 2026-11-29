import { redirect } from "next/navigation";
import { WorkspacePerformancePage } from "@/components/WorkspaceRouteViews";
import { getMovedViewHref } from "@/lib/moved-views";

export default async function PerformancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const moved = getMovedViewHref("/analytics/performance", await searchParams);
  if (moved) redirect(moved);
  return <WorkspacePerformancePage />;
}
