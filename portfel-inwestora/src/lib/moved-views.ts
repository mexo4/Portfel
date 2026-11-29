/**
 * Functions that were tabs inside a page and now have a page and a menu entry of their own
 * (29.11.2026). Their old addresses (`?widok=…`) keep working: saved links and bookmarks lead on.
 */
export const MOVED_VIEWS: Record<string, Record<string, string>> = {
  "/analytics/performance": { zrodla: "/analytics/sources", ryzyko: "/analytics/risk" },
  "/analytics/structure": { waluty: "/analytics/currencies" },
  "/analytics/reports": { mapa: "/analytics/heatmap", okresy: "/analytics/returns" },
  "/analytics/assets": { okresy: "/analytics/quotes", porownanie: "/analytics/compare" },
};

/** The new address of an old one, keeping every other parameter (portfolio, currency); null when nothing moved. */
export const getMovedViewHref = (pathname: string, params: Record<string, string | string[] | undefined>) => {
  const view = typeof params.widok === "string" ? params.widok : "";
  const targets = MOVED_VIEWS[pathname];
  const target = targets && Object.hasOwn(targets, view) ? targets[view] : undefined;
  if (!target) return null;
  const rest = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (name === "widok" || value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) rest.append(name, item);
  }
  const query = rest.toString();
  return query ? `${target}?${query}` : target;
};
