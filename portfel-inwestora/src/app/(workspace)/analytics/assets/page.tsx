import { redirect } from "next/navigation";
import { WorkspaceAssetChartsPage } from "@/components/WorkspaceRouteViews";
import { getMovedViewHref } from "@/lib/moved-views";

export default async function AssetChartsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const moved = getMovedViewHref("/analytics/assets", await searchParams);
  if (moved) redirect(moved);
  return <WorkspaceAssetChartsPage />;
}
