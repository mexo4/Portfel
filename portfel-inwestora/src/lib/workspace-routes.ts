export type WorkspaceRouteKey =
  | "dashboard"
  | "positions"
  | "operations"
  | "dividends"
  | "cash"
  | "import"
  | "performance"
  | "health"
  | "charts"
  | "structure"
  | "closed"
  | "reports"
  | "assetCharts"
  | "taxes"
  | "oki"
  | "instruments"
  | "watchlist"
  | "espi"
  | "events"
  | "meetings"
  | "portfolios"
  | "wealth"
  | "sources"
  | "risk"
  | "currencies"
  | "periodReturns"
  | "heatmap"
  | "assetQuotes"
  | "assetCompare"
  | "dividendCalendar"
  | "calendarFeeds"
  | "recurring"
  | "cfd"
  | "shortSelling"
  | "deposits"
  | "loans"
  | "realEstate"
  | "movables"
  | "bonds"
  | "fire"
  | "compoundInterest"
  | "settings";

/** Maps public workspace URLs without sharing state between unrelated pages. */
export const getWorkspaceRoute = (pathname: string | null): WorkspaceRouteKey => {
  if (!pathname || pathname === "/" || pathname === "/app") return "dashboard";
  if (pathname.startsWith("/portfolio/positions")) return "positions";
  if (pathname.startsWith("/portfolio/operations")) return "operations";
  if (pathname.startsWith("/portfolio/dividends")) return "dividends";
  if (pathname.startsWith("/portfolio/cash")) return "cash";
  if (pathname.startsWith("/portfolio/recurring")) return "recurring";
  if (pathname.startsWith("/portfolio/cfd")) return "cfd";
  if (pathname.startsWith("/portfolio/short")) return "shortSelling";
  if (pathname.startsWith("/portfolio/import")) return "import";
  if (pathname.startsWith("/analytics/performance")) return "performance";
  if (pathname.startsWith("/analytics/health")) return "health";
  if (pathname.startsWith("/analytics/charts")) return "charts";
  if (pathname.startsWith("/analytics/structure")) return "structure";
  if (pathname.startsWith("/analytics/closed")) return "closed";
  if (pathname.startsWith("/analytics/reports")) return "reports";
  if (pathname.startsWith("/analytics/assets")) return "assetCharts";
  if (pathname.startsWith("/analytics/sources")) return "sources";
  if (pathname.startsWith("/analytics/risk")) return "risk";
  if (pathname.startsWith("/analytics/currencies")) return "currencies";
  if (pathname.startsWith("/analytics/returns")) return "periodReturns";
  if (pathname.startsWith("/analytics/heatmap")) return "heatmap";
  if (pathname.startsWith("/analytics/quotes")) return "assetQuotes";
  if (pathname.startsWith("/analytics/compare")) return "assetCompare";
  if (pathname.startsWith("/tools/fire")) return "fire";
  if (pathname.startsWith("/tools/compound-interest")) return "compoundInterest";
  if (pathname.startsWith("/market/dividend-calendar")) return "dividendCalendar";
  if (pathname.startsWith("/market/calendar-subscriptions")) return "calendarFeeds";
  if (pathname.startsWith("/tools/taxes")) return "taxes";
  if (pathname.startsWith("/tools/oki")) return "oki";
  if (pathname.startsWith("/analytics/benchmarks")) return "charts";
  if (pathname.startsWith("/market/instruments")) return "instruments";
  if (pathname.startsWith("/market/watchlist")) return "watchlist";
  if (pathname.startsWith("/market/espi")) return "espi";
  if (pathname.startsWith("/market/general-meetings")) return "meetings";
  if (pathname.startsWith("/market/events")) return "events";
  if (pathname.startsWith("/portfolios")) return "portfolios";
  if (pathname.startsWith("/wealth/deposits")) return "deposits";
  if (pathname.startsWith("/wealth/loans")) return "loans";
  if (pathname.startsWith("/wealth/real-estate")) return "realEstate";
  if (pathname.startsWith("/wealth/movables")) return "movables";
  if (pathname.startsWith("/wealth/bonds")) return "bonds";
  if (pathname.startsWith("/wealth")) return "wealth";
  if (pathname.startsWith("/settings")) return "settings";
  return "dashboard";
};
