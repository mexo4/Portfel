import { redirect } from "next/navigation";
import { WorkspaceStructurePage } from "@/components/WorkspaceRouteViews";
import { getMovedViewHref } from "@/lib/moved-views";

export default async function StructurePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const moved = getMovedViewHref("/analytics/structure", await searchParams);
  if (moved) redirect(moved);
  return <WorkspaceStructurePage />;
}
