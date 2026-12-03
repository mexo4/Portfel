"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import PageViewTabs from "@/components/PageViewTabs";
import { getPageViews, withPageView } from "@/lib/page-views";
import { getWorkspaceRoute, type WorkspaceRouteKey } from "@/lib/workspace-routes";
import PageHelp from "@/components/PageHelp";
import { PAGE_HELP } from "@/lib/page-help";
import { getPortfolioScopeIds, getWorkspaceReadHref, type PortfolioScopeSelection } from "@/lib/portfolio-selection";
import { findOperationsHeldTwice } from "@/lib/xtb-import-valuation";
import PortfolioScopePicker from "@/components/PortfolioScopePicker";
import { DEFAULT_UI_PREFERENCES, getShortcutActions, type ShortcutId, type UiPreferences } from "@/lib/ui-preferences";
import { DARK_SCHEME_QUERY, applyTheme, resolveTheme } from "@/lib/theme";
import type { AuthenticatedUser, CurrencyCode, InvestmentPortfolio } from "@/types/portfolio";
import { canAccessFeature, type EntitlementFeature } from "@/lib/entitlements";

export type { WorkspaceRouteKey } from "@/lib/workspace-routes";

type AppWorkspaceShellProps = {
  account: AuthenticatedUser;
  portfolios: InvestmentPortfolio[];
  selectedPortfolioId: string;
  portfolioScope: PortfolioScopeSelection;
  activeBaseCurrency: CurrencyCode;
  isPortfolioMutationPending: boolean;
  isLoggingOut: boolean;
  isAdmin: boolean;
  preferences?: UiPreferences;
  onPortfolioScopeChange: (selection: PortfolioScopeSelection) => void;
  onBaseCurrencyChange: (currency: string) => void;
  onQuickAdd: () => void;
  onLogout: () => void;
  children: ReactNode;
};

type WorkspaceIconName =
  | "dashboard"
  | "portfolios"
  | "wealth"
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
  | "settings"
  | "admin"
  | "search"
  | "plus"
  | "more";

const WORKSPACE_ICON_DRAWINGS: Record<WorkspaceIconName, ReactNode> = {
  dashboard: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
  portfolios: <><rect x="3" y="6" width="18" height="14" rx="2" /><path d="M8 6V4h8v2M3 11h18" /></>,
  wealth: <><path d="M4 19V9l8-5 8 5v10" /><path d="M8 19v-6h8v6M2 20h20" /></>,
  positions: <><path d="M4 7h16M4 12h16M4 17h16" /><circle cx="7" cy="7" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="17" cy="17" r="1" /></>,
  operations: <><path d="M7 7h13M16 3l4 4-4 4M17 17H4M8 13l-4 4 4 4" /></>,
  cash: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M16 14.5h2" /></>,
  dividends: <><circle cx="12" cy="12" r="8" /><path d="M9 9.5c0-1 1.2-1.8 3-1.8s3 .8 3 1.8-1 1.6-3 2-3 1-3 2 1.2 1.8 3 1.8 3-.8 3-1.8M12 6v12" /></>,
  import: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 18v3h16v-3" /></>,
  performance: <><path d="M4 18V9M10 18V5M16 18v-7M22 18V3" /></>,
  health: <><path d="M12 3 4 6v6c0 5 3.5 7.6 8 9 4.500-1.400 8-4 8-9V6z" /><path d="M8.5 12h2l1.5-3 2 6 1-3h1.5" /></>,
  charts: <><path d="M3 18l5-6 4 3 7-9" /><path d="M16 6h3v3" /></>,
  structure: <><circle cx="12" cy="12" r="3" /><path d="M12 3v6M12 15v6M3 12h6M15 12h6" /></>,
  closed: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="m8 12 3 3 5-6" /></>,
  reports: <><rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="3" width="8" height="5" rx="1" /><rect x="13" y="10" width="8" height="11" rx="1" /><rect x="3" y="13" width="8" height="8" rx="1" /></>,
  assetCharts: <><path d="M3 20h18" /><path d="M4 16l5-6 4 4 7-9" /><circle cx="9" cy="10" r="1.6" /><circle cx="13" cy="14" r="1.6" /></>,
  taxes: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  oki: <><path d="M12 4v16M5 7h14M8 20h8" /><path d="M5 7 2.5 13h5zM19 7l-2.500 6h5z" /></>,
  instruments: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></>,
  watchlist: <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />,
  espi: <><path d="M6 3h9l4 4v14H6z" /><path d="M15 3v5h4M9 12h6M9 16h6" /></>,
  events: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M8 3v4M16 3v4M3 10h18" /></>,
  meetings: <><path d="M4 20h16M6 20v-9h12v9M8 11V7h8v4" /><path d="M9 15h6M12 13v4" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6 1.7 1.7 0 0 0 10 3v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" /></>,
  sources: <><path d="M4 20h16" /><path d="M5 16v-5h3v5M10.5 11V6h3v5M16 14V9h3v5" /></>,
  risk: <><path d="M12 4 3 20h18L12 4Z" /><path d="M12 10v4M12 17h.01" /></>,
  currencies: <><circle cx="9" cy="9" r="6" /><path d="M14.5 9.3a6 6 0 1 1-5.2 5.2" /><path d="M7.5 9h3M9 7.5v3" /></>,
  periodReturns: <><path d="M3 12h18" /><path d="M6 12V6M10 12v5M14 12V8M18 12v7" /></>,
  heatmap: <><rect x="3" y="3" width="10" height="11" rx="1" /><rect x="15" y="3" width="6" height="7" rx="1" /><rect x="15" y="12" width="6" height="9" rx="1" /><rect x="3" y="16" width="10" height="5" rx="1" /></>,
  assetQuotes: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M3 14.500h18M10 9v11" /></>,
  assetCompare: <><path d="M3 20h18" /><path d="m4 15 5-5 4 3 7-8" /><path d="m4 18 5-2 4 1 7-5" /></>,
  dividendCalendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M8 3v4M16 3v4M3 10h18" /><circle cx="12" cy="15.500" r="2.500" /></>,
  calendarFeeds: <><path d="M5 5a14 14 0 0 1 14 14M5 11a8 8 0 0 1 8 8" /><circle cx="6" cy="18" r="1.500" /></>,
  recurring: <><path d="M4 11a8 8 0 0 1 14-5l2 2M20 4v4h-4" /><path d="M20 13a8 8 0 0 1-14 5l-2-2M4 20v-4h4" /></>,
  cfd: <><path d="M3 17l6-6 4 4 8-9" /><path d="M15 6h6v6" /><path d="M3 21h18" /></>,
  shortSelling: <><path d="M3 7l6 6 4-4 8 9" /><path d="M15 18h6v-6" /></>,
  deposits: <><rect x="3" y="4" width="18" height="15" rx="2" /><circle cx="12" cy="11.500" r="3.500" /><path d="M12 8v1.500M12 13.500V15M6 19v2M18 19v2" /></>,
  loans: <><path d="M3 9 12 4l9 5H3Z" /><path d="M6 9v8M10 9v8M14 9v8M18 9v8M3 20h18" /></>,
  realEstate: <><path d="M4 21V4h10v17" /><path d="M14 10h6v11M2 21h20M7 8h1M10 8h1M7 12h1M10 12h1M7 16h1M10 16h1" /></>,
  movables: <><path d="M5 16v2M19 16v2" /><path d="M3 16v-4l2-5h14l2 5v4H3Z" /><path d="M3 12h18M7 14h1M16 14h1" /></>,
  bonds: <><path d="M6 3h12v18H6z" /><path d="M9 7h6M9 11h6" /><circle cx="12" cy="16" r="2" /></>,
  fire: <path d="M12 3c1 4 6 5.500 6 11a6 6 0 0 1-12 0c0-2.500 1.200-4 2.500-5 .200 2 1.300 3 2.500 3-.500-3 .000-6 1-9Z" />,
  compoundInterest: <><path d="M6 18 18 6" /><circle cx="7.500" cy="7.500" r="2.500" /><circle cx="16.500" cy="16.500" r="2.500" /></>,
  admin: <><path d="M12 3 4 6v5c0 5 3.4 8.6 8 10 4.6-1.4 8-5 8-10V6z" /><path d="m9 12 2 2 4-4" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  more: <><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" /></>,
};

export function WorkspaceIcon({ name }: { name: WorkspaceIconName }) {
  return <svg aria-hidden="true" className="workspace-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">{WORKSPACE_ICON_DRAWINGS[name]}</svg>;
}

type NavigationItem = { key: WorkspaceRouteKey; href: string; label: string; icon: WorkspaceIconName; keywords?: string; featureGate?: EntitlementFeature };
type NavigationGroupId = "portfolio" | "wealth" | "analysis" | "instruments" | "market" | "tools";
type NavigationGroup = { id: NavigationGroupId; label: string; items: NavigationItem[] };

const NAV_GROUPS_STORAGE_KEY = "mexo.workspace.nav-groups";
const DEFAULT_NAV_GROUP_STATE: Record<NavigationGroupId, boolean> = {
  portfolio: true,
  wealth: true,
  analysis: true,
  instruments: true,
  market: true,
  tools: true,
};

const SIDEBAR_COLLAPSED_STORAGE_KEY = "mexo.workspace.sidebar-collapsed";

const readStoredNavGroupState = (): Record<NavigationGroupId, boolean> => {
  try {
    const stored = JSON.parse(window.localStorage.getItem(NAV_GROUPS_STORAGE_KEY) ?? "{}") as Partial<Record<NavigationGroupId, unknown>>;
    return Object.fromEntries(
      Object.entries(DEFAULT_NAV_GROUP_STATE).map(([key, defaultValue]) => [
        key,
        typeof stored[key as NavigationGroupId] === "boolean" ? stored[key as NavigationGroupId] : defaultValue,
      ])
    ) as Record<NavigationGroupId, boolean>;
  } catch {
    return DEFAULT_NAV_GROUP_STATE;
  }
};

const directNavigation: NavigationItem[] = [
  { key: "dashboard", href: "/dashboard", label: "Pulpit", icon: "dashboard", keywords: "start dashboard centrum" },
];

/** One source of truth for desktop, section tabs, mobile navigation and command search. */
const navigationGroups: NavigationGroup[] = [
  { id: "portfolio", label: "Portfel", items: [
    { key: "portfolios", href: "/portfolios", label: "Portfele", icon: "portfolios", keywords: "rachunki konta" },
    { key: "positions", href: "/portfolio/positions", label: "Pozycje", icon: "positions", keywords: "aktywa bieżące" },
    { key: "cfd", href: "/portfolio/cfd", label: "Forex / CFD", icon: "cfd", keywords: "forex cfd kontrakty dźwignia lot indeksy waluty surowce" },
    { key: "shortSelling", href: "/portfolio/short", label: "Krótka sprzedaż", icon: "shortSelling", keywords: "short pozycja krótka odkup spadki" },
    { key: "operations", href: "/portfolio/operations", label: "Operacje", icon: "operations", keywords: "historia transakcje" },
    { key: "dividends", href: "/portfolio/dividends", label: "Dywidendy", icon: "dividends", keywords: "dywidendy dochód wypłaty spółek" },
    { key: "cash", href: "/portfolio/cash", label: "Gotówka", icon: "cash", keywords: "gotówka saldo wpłaty wypłaty przelewy" },
    { key: "recurring", href: "/portfolio/recurring", label: "Operacje cykliczne", icon: "recurring", keywords: "stałe wpłaty plan dca ike co miesiąc" },
  ] },
  { id: "wealth", label: "Majątek", items: [
    { key: "wealth", href: "/wealth", label: "Przegląd majątku", icon: "wealth", keywords: "majątek netto aktywa pasywa raport" },
    { key: "bonds", href: "/wealth/bonds", label: "Obligacje Skarbowe", icon: "bonds", keywords: "obligacje skarbowe edo coi ros wykup zamiana inflacja" },
    { key: "deposits", href: "/wealth/deposits", label: "Lokaty", icon: "deposits", keywords: "lokata bankowa oszczędności odsetki kapitalizacja" },
    { key: "loans", href: "/wealth/loans", label: "Kredyty", icon: "loans", keywords: "kredyt hipoteczny pożyczka zobowiązania raty harmonogram" },
    { key: "realEstate", href: "/wealth/real-estate", label: "Nieruchomości", icon: "realEstate", keywords: "mieszkanie dom działka" },
    { key: "movables", href: "/wealth/movables", label: "Ruchomości", icon: "movables", keywords: "samochód motocykl złoto sztuka kolekcje" },
  ] },
  { id: "analysis", label: "Analiza", items: [
    { key: "performance", href: "/analytics/performance", label: "Wyniki", icon: "performance", keywords: "wynik stopa zwrotu xirr cagr" },
    { key: "sources", href: "/analytics/sources", label: "Skąd wynik", icon: "sources", keywords: "kaskada źródła zysku waluty prowizje podatki dywidendy" },
    { key: "risk", href: "/analytics/risk", label: "Ryzyko", icon: "risk", keywords: "obsunięcie zmienność sharpe sortino beta alfa" },
    { key: "health", href: "/analytics/health", label: "Kondycja", icon: "health", keywords: "kondycja koncentracja dywersyfikacja ocena portfela uwagi" },
    { key: "charts", href: "/analytics/charts", label: "Wykresy", icon: "charts", keywords: "historia benchmark" },
    { key: "structure", href: "/analytics/structure", label: "Struktura", icon: "structure", keywords: "alokacja klasy aktywów" },
    { key: "currencies", href: "/analytics/currencies", label: "Ekspozycja walutowa", icon: "currencies", keywords: "waluty usd eur etf" },
    { key: "periodReturns", href: "/analytics/returns", label: "Zyski i straty", icon: "periodReturns", keywords: "plusy minusy zmienność stopy zwrotu dni tygodnie miesiące lata" },
    { key: "closed", href: "/analytics/closed", label: "Zamknięte", icon: "closed", keywords: "zamknięte inwestycje sprzedaże fifo wynik zrealizowany" },
    { key: "reports", href: "/analytics/reports", label: "Raporty", icon: "reports", keywords: "zysk typ konto udział walorów" },
  ] },
  { id: "instruments", label: "Walory", items: [
    { key: "assetCharts", href: "/analytics/assets", label: "Wykresy walorów", icon: "assetCharts", keywords: "wykres waloru kurs świece kupno sprzedaż średnia cena" },
    { key: "heatmap", href: "/analytics/heatmap", label: "Mapa cieplna", icon: "heatmap", keywords: "heatmapa dzisiejsza zmiana" },
    { key: "assetQuotes", href: "/analytics/quotes", label: "Notowania i zwroty", icon: "assetQuotes", keywords: "zwroty w okresach 7 dni 30 dni rok ostatni kurs" },
    { key: "assetCompare", href: "/analytics/compare", label: "Porównanie walorów", icon: "assetCompare", keywords: "porównaj stopy zwrotu na jednym wykresie" },
    { key: "watchlist", href: "/market/watchlist", label: "Obserwowane", icon: "watchlist", keywords: "watchlista spółki ulubione" },
    { key: "instruments", href: "/market/instruments", label: "Instrumenty", icon: "instruments", keywords: "wyszukaj akcje etf" },
  ] },
  { id: "market", label: "Rynek", items: [
    { key: "events", href: "/market/events", label: "Kalendarz raportów", icon: "events", keywords: "wydarzenia gpw kalendarium raporty okresowe" },
    { key: "dividendCalendar", href: "/market/dividend-calendar", label: "Kalendarz dywidend", icon: "dividendCalendar", keywords: "dzień dywidendy wypłata spółki gpw" },
    { key: "meetings", href: "/market/general-meetings", label: "WZA — Walne zgromadzenia", icon: "meetings", keywords: "WZA ZWZ NWZ akcjonariusze walne zgromadzenie" },
    { key: "espi", href: "/market/espi", label: "Raporty ESPI", icon: "espi", keywords: "komunikaty emitentów spółek", featureGate: "espi" },
    { key: "calendarFeeds", href: "/market/calendar-subscriptions", label: "Subskrypcje kalendarza", icon: "calendarFeeds", keywords: "google outlook ics telefon" },
  ] },
  { id: "tools", label: "Narzędzia", items: [
    { key: "import", href: "/portfolio/import", label: "Import", icon: "import", keywords: "broker plik historia" },
    { key: "taxes", href: "/tools/taxes", label: "Podatki", icon: "taxes", keywords: "pit-38 pit podatek belka dywidendy zagraniczne" },
    { key: "oki", href: "/tools/oki", label: "Symulacja OKI", icon: "oki", keywords: "oki osobiste konto inwestycyjne podatek belka 2027 symulacja" },
    { key: "fire", href: "/tools/fire", label: "Kalkulator FIRE", icon: "fire", keywords: "wolność finansowa emerytura niezależność" },
    { key: "compoundInterest", href: "/tools/compound-interest", label: "Procent składany", icon: "compoundInterest", keywords: "kalkulator oszczędzanie symulacja" },
  ] },
];

const routeMeta: Record<WorkspaceRouteKey, { eyebrow: string; title: string; breadcrumb: string; description: string }> = {
  dashboard: { eyebrow: "Przestrzeń inwestora", title: "Pulpit", breadcrumb: "Pulpit", description: "Najważniejsze dane wybranego portfela w jednym miejscu." },
  positions: { eyebrow: "Portfel", title: "Pozycje", breadcrumb: "Portfel / Pozycje", description: "Aktualna struktura, wycena i wynik otwartych pozycji." },
  operations: { eyebrow: "Portfel", title: "Operacje", breadcrumb: "Portfel / Operacje", description: "Chronologiczny zapis transakcji i korekt portfela." },
  dividends: { eyebrow: "Portfel", title: "Dywidendy", breadcrumb: "Portfel / Dywidendy", description: "Otrzymane i nadchodzące dywidendy, podatek u źródła i dochód w czasie." },
  cash: { eyebrow: "Portfel", title: "Gotówka", breadcrumb: "Portfel / Gotówka", description: "Salda kont, wpłaty, wypłaty, przelewy i operacje cykliczne." },
  import: { eyebrow: "Narzędzia", title: "Import operacji", breadcrumb: "Narzędzia / Import", description: "Dodaj historię rachunku z obsługiwanego pliku brokera." },
  performance: { eyebrow: "Analiza", title: "Wyniki portfela", breadcrumb: "Analiza / Wyniki", description: "Wynik, ryzyko i jakość zwrotu w wybranym okresie." },
  health: { eyebrow: "Analiza", title: "Kondycja portfela", breadcrumb: "Analiza / Kondycja", description: "Koncentracja, waluty, gotówka i jakość danych według stałych reguł." },
  charts: { eyebrow: "Analiza", title: "Wykresy", breadcrumb: "Analiza / Wykresy", description: "Historia wartości, wyniku i porównanie z benchmarkiem." },
  structure: { eyebrow: "Analiza", title: "Struktura portfela", breadcrumb: "Analiza / Struktura", description: "Rozkład aktywów, rynków i koncentracji portfela." },
  closed: { eyebrow: "Analiza", title: "Zamknięte inwestycje", breadcrumb: "Analiza / Zamknięte", description: "Sprzedaże z zamkniętymi zakupami (FIFO), wynik i skuteczność." },
  reports: { eyebrow: "Analiza", title: "Raporty", breadcrumb: "Analiza / Raporty", description: "Zysk według typu inwestycji i konta oraz walory na każdym koncie." },
  assetCharts: { eyebrow: "Walory", title: "Wykresy walorów", breadcrumb: "Walory / Wykresy", description: "Kurs waloru z Twoimi zakupami, sprzedażami i średnią ceną." },
  sources: { eyebrow: "Analiza", title: "Skąd wynik", breadcrumb: "Analiza / Skąd wynik", description: "Z czego składa się wynik: kursy, waluty, dywidendy, odsetki i koszty." },
  risk: { eyebrow: "Analiza", title: "Ryzyko", breadcrumb: "Analiza / Ryzyko", description: "Obsunięcie, zmienność, efektywność i relacja do benchmarku." },
  currencies: { eyebrow: "Analiza", title: "Ekspozycja walutowa", breadcrumb: "Analiza / Waluty", description: "W jakich walutach naprawdę trzymasz pieniądze, także wewnątrz ETF-ów." },
  periodReturns: { eyebrow: "Analiza", title: "Zyski i straty", breadcrumb: "Analiza / Zyski i straty", description: "Stopa zwrotu w kolejnych dniach, tygodniach, miesiącach i latach." },
  heatmap: { eyebrow: "Walory", title: "Mapa cieplna", breadcrumb: "Walory / Mapa cieplna", description: "Portfel na jednym obrazku: wielkość pola to wartość, kolor to zmiana." },
  assetQuotes: { eyebrow: "Walory", title: "Notowania i zwroty", breadcrumb: "Walory / Notowania", description: "Ostatnie kursy Twoich walorów i ich zmiany w różnych okresach." },
  assetCompare: { eyebrow: "Walory", title: "Porównanie walorów", breadcrumb: "Walory / Porównanie", description: "Zmiany kursów kilku walorów na jednym wykresie." },
  dividendCalendar: { eyebrow: "Rynek", title: "Kalendarz dywidend", breadcrumb: "Rynek / Kalendarz dywidend", description: "Dni dywidendy i wypłaty spółek z GPW." },
  calendarFeeds: { eyebrow: "Rynek", title: "Subskrypcje kalendarza", breadcrumb: "Rynek / Subskrypcje", description: "Wydarzenia GPW w Twoim kalendarzu w telefonie lub na komputerze." },
  recurring: { eyebrow: "Portfel", title: "Operacje cykliczne", breadcrumb: "Portfel / Operacje cykliczne", description: "Zaplanowane wpłaty, wypłaty i opłaty do zaksięgowania jednym kliknięciem." },
  fire: { eyebrow: "Narzędzia", title: "Kalkulator FIRE", breadcrumb: "Narzędzia / Kalkulator FIRE", description: "Jaki kapitał daje finansową niezależność i kiedy możesz go mieć." },
  compoundInterest: { eyebrow: "Narzędzia", title: "Procent składany", breadcrumb: "Narzędzia / Procent składany", description: "Jak rośnie kapitał przy regularnych wpłatach." },
  taxes: { eyebrow: "Narzędzia", title: "Podatki", breadcrumb: "Narzędzia / Podatki", description: "Zestawienie do PIT-38: sprzedaże i dywidendy zagraniczne po kursach NBP." },
  oki: { eyebrow: "Narzędzia", title: "Symulacja OKI", breadcrumb: "Narzędzia / Symulacja OKI", description: "Podatek OKI obok podatku Belki, rok po roku, dla Twoich portfeli." },
  instruments: { eyebrow: "Walory", title: "Znajdź instrument", breadcrumb: "Walory / Instrumenty", description: "Wyszukaj instrument i przejdź do istniejącego procesu dodawania." },
  watchlist: { eyebrow: "Walory", title: "Obserwowane", breadcrumb: "Walory / Obserwowane", description: "Spółki śledzone niezależnie od aktualnych pozycji." },
  espi: { eyebrow: "Rynek", title: "Raporty ESPI", breadcrumb: "Rynek / Raporty ESPI", description: "Oficjalne komunikaty emitentów GPW." },
  events: { eyebrow: "Rynek", title: "Kalendarz raportów", breadcrumb: "Rynek / Kalendarz raportów", description: "Nadchodzące raporty okresowe spółek GPW." },
  meetings: { eyebrow: "Rynek", title: "Walne zgromadzenia", breadcrumb: "Rynek / Walne zgromadzenia", description: "Nadchodzące zwyczajne i nadzwyczajne walne zgromadzenia spółek GPW." },
  portfolios: { eyebrow: "Portfel", title: "Portfele", breadcrumb: "Portfel / Portfele", description: "Zarządzaj realnymi portfelami i typami rachunków." },
  wealth: { eyebrow: "Majątek", title: "Przegląd majątku", breadcrumb: "Majątek / Przegląd", description: "Portfele inwestycyjne, lokaty, nieruchomości, ruchomości i kredyty razem." },
  cfd: { eyebrow: "Portfel", title: "Forex i CFD", breadcrumb: "Portfel / Forex i CFD", description: "Otwieranie i zamykanie kontraktów CFD, także na pary walutowe." },
  shortSelling: { eyebrow: "Portfel", title: "Krótka sprzedaż", breadcrumb: "Portfel / Krótka sprzedaż", description: "Sprzedaż pożyczonych walorów i ich późniejszy odkup." },
  bonds: { eyebrow: "Majątek", title: "Obligacje Skarbowe", breadcrumb: "Majątek / Obligacje Skarbowe", description: "Zakup, sprzedaż, wykup i zamiana obligacji skarbowych oraz te, które masz." },
  deposits: { eyebrow: "Majątek", title: "Lokaty", breadcrumb: "Majątek / Lokaty", description: "Lokaty z narosłymi odsetkami i terminem zakończenia." },
  loans: { eyebrow: "Majątek", title: "Kredyty", breadcrumb: "Majątek / Kredyty", description: "Kredyty i pożyczki: saldo, raty i odsetki." },
  realEstate: { eyebrow: "Majątek", title: "Nieruchomości", breadcrumb: "Majątek / Nieruchomości", description: "Mieszkania, domy i działki z ich wartością w czasie." },
  movables: { eyebrow: "Majątek", title: "Ruchomości", breadcrumb: "Majątek / Ruchomości", description: "Samochody, złoto, kolekcje i inne rzeczy o wartości." },
  settings: { eyebrow: "Ustawienia", title: "Konto i preferencje", breadcrumb: "Ustawienia", description: "Ustawienia konta i preferencje aplikacji." },
};

const normalizeSearchText = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pl-PL").trim();
const isGroupActive = (route: WorkspaceRouteKey, group: NavigationGroup) => group.items.some((item) => item.key === route);

function NavigationLink({ item, active, compact = false }: { item: NavigationItem; active: boolean; compact?: boolean }) {
  // The always-mounted navigation spans every section; let clicks fetch one route instead of preloading all of them at workspace startup.
  return <Link href={item.href} prefetch={false} className={active ? "workspace-nav-link is-active" : "workspace-nav-link"} aria-current={active ? "page" : undefined} title={compact ? item.label : undefined}><span className="workspace-nav-glyph"><WorkspaceIcon name={item.icon} /></span><span>{item.label}</span></Link>;
}

export default function AppWorkspaceShell({ account, portfolios, selectedPortfolioId, portfolioScope, activeBaseCurrency, isPortfolioMutationPending, isLoggingOut, isAdmin, preferences = DEFAULT_UI_PREFERENCES, onPortfolioScopeChange, onBaseCurrencyChange, onQuickAdd, onLogout, children }: AppWorkspaceShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const route = getWorkspaceRoute(pathname);
  // The server cannot know what this browser remembers, so the first render is the default menu and the
  // remembered one follows it. Reading it during the first render left the page and React disagreeing.
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [expandedNavGroups, setExpandedNavGroups] = useState(DEFAULT_NAV_GROUP_STATE);
  const [hasReadMenuPreferences, setHasReadMenuPreferences] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [isQuickActionsOpen, setIsQuickActionsOpen] = useState(false);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [activeCommandIndex, setActiveCommandIndex] = useState(0);
  const moreDialogRef = useRef<HTMLElement | null>(null);
  const quickAddDialogRef = useRef<HTMLElement | null>(null);
  const quickActionsDialogRef = useRef<HTMLElement | null>(null);
  const commandDialogRef = useRef<HTMLElement | null>(null);
  const commandInputRef = useRef<HTMLInputElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const quickAddTriggerRef = useRef<HTMLButtonElement | null>(null);
  const quickActionsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const commandTriggerRef = useRef<HTMLButtonElement | null>(null);
  const sidebarNavRef = useRef<HTMLElement | null>(null);
  const sectionTabsRef = useRef<HTMLElement | null>(null);
  const meta = routeMeta[route];
  const hasAllPortfoliosSelected = portfolioScope.mode !== "SINGLE";
  // The same broker operations in two selected portfolios would be counted twice in the combined view.
  const doubleCounted = useMemo(() => {
    if (!hasAllPortfoliosSelected) return null;
    const ids = new Set(getPortfolioScopeIds(portfolioScope, portfolios.map((portfolio) => portfolio.id)));
    const result = findOperationsHeldTwice(portfolios.filter((portfolio) => ids.has(portfolio.id)));
    return result.count > 0 ? result : null;
  }, [hasAllPortfoliosSelected, portfolioScope, portfolios]);
  const visibleNavigationGroups = navigationGroups.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.featureGate || canAccessFeature(account, item.featureGate)),
  }));
  const currentNavigationGroup = visibleNavigationGroups.find((group) => isGroupActive(route, group));
  const showSectionTabs = currentNavigationGroup && currentNavigationGroup.id !== "tools";
  // The phone's bottom bar has one button for two groups: the instruments belong to "Rynek" there.
  const groupById = (id: NavigationGroupId) => visibleNavigationGroups.find((group) => group.id === id)!;

  // The virtual aggregate is URL state, not a persisted portfolio. Preserve it on read routes.
  const getWorkspaceHref = (href: string) => getWorkspaceReadHref(href, selectedPortfolioId, activeBaseCurrency, portfolioScope);
  const withWorkspaceContext = (item: NavigationItem): NavigationItem => ({ ...item, href: getWorkspaceHref(item.href) });

  const pageCommands = [...directNavigation, ...visibleNavigationGroups.flatMap((group) => group.items), { key: "settings" as const, href: "/settings", label: "Ustawienia", icon: "settings" as const, keywords: "konto preferencje" }].map((item) => ({
    id: `page:${item.key}`,
    label: item.label,
    description: routeMeta[item.key]?.breadcrumb ?? "Nawigacja",
    icon: item.icon,
    href: getWorkspaceHref(item.href),
    searchText: `${item.label} ${item.keywords ?? ""} ${routeMeta[item.key]?.breadcrumb ?? ""}`,
    action: undefined as "quick-add" | undefined,
  }));
  // Each function with a tab of its own can be searched for by name.
  const viewCommands = visibleNavigationGroups.flatMap((group) => group.items).flatMap((item) => getPageViews(item.key).slice(1).map((view) => ({
    id: `view:${item.key}:${view.id}`,
    label: view.label,
    description: `${routeMeta[item.key].breadcrumb} / ${view.label}`,
    icon: item.icon,
    href: getWorkspaceHref(withPageView(item.href, item.key, view.id)),
    searchText: `${view.label} ${view.keywords ?? ""} ${item.label}`,
    action: undefined as "quick-add" | undefined,
  })));
  const commandEntries = [...pageCommands, ...viewCommands, {
    id: "action:quick-add", label: "Dodaj transakcję", description: hasAllPortfoliosSelected ? "Najpierw wybierz realny portfel" : "Kup, sprzedaj lub dodaj zapis ręcznie", icon: "plus" as const, href: undefined, searchText: "dodaj transakcję kup sprzedaj operacja", action: "quick-add" as const,
  }];
  const normalizedCommandQuery = normalizeSearchText(commandQuery);
  const commandResults = commandEntries.filter((entry) => !normalizedCommandQuery || normalizeSearchText(`${entry.label} ${entry.searchText}`).includes(normalizedCommandQuery)).slice(0, 9);

  const closeAllOverlays = () => { setIsMoreOpen(false); setIsQuickAddOpen(false); setIsQuickActionsOpen(false); setIsCommandOpen(false); };
  const openCommand = () => { setCommandQuery(""); setActiveCommandIndex(0); setIsMoreOpen(false); setIsQuickAddOpen(false); setIsQuickActionsOpen(false); setIsCommandOpen(true); };
  const openQuickActions = (mobile: boolean) => { setIsMoreOpen(false); setIsCommandOpen(false); if (mobile) setIsQuickAddOpen(true); else setIsQuickActionsOpen(true); };
  const runCommand = (entry: (typeof commandEntries)[number]) => { closeAllOverlays(); if (entry.action === "quick-add") onQuickAdd(); else if (entry.href) router.push(entry.href); };

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try { setIsSidebarCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true"); } catch { /* the menu stays open */ }
      setExpandedNavGroups(readStoredNavGroupState());
      setHasReadMenuPreferences(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  // Saved only after reading, so the defaults of the first render never overwrite what was remembered.
  useEffect(() => { if (hasReadMenuPreferences) window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(isSidebarCollapsed)); }, [hasReadMenuPreferences, isSidebarCollapsed]);
  useEffect(() => { if (hasReadMenuPreferences) window.localStorage.setItem(NAV_GROUPS_STORAGE_KEY, JSON.stringify(expandedNavGroups)); }, [expandedNavGroups, hasReadMenuPreferences]);
  // The chosen appearance, following the system's in the automatic one. Public pages stay light,
  // so leaving the app takes it off again.
  useEffect(() => {
    const system = window.matchMedia(DARK_SCHEME_QUERY);
    const apply = () => applyTheme(resolveTheme(preferences.theme, system.matches));
    apply();
    system.addEventListener("change", apply);
    return () => { system.removeEventListener("change", apply); applyTheme("light"); };
  }, [preferences.theme]);
  useEffect(() => {
    const activeGroup = navigationGroups.find((group) => isGroupActive(route, group));
    if (!activeGroup) return;
    const frame = window.requestAnimationFrame(() => {
      setExpandedNavGroups((current) => current[activeGroup.id] ? current : { ...current, [activeGroup.id]: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [route]);
  // The open page's entry stays in sight in the long menu. Only the menu scrolls, never the page.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const nav = sidebarNavRef.current;
      const active = nav?.querySelector<HTMLElement>(".workspace-nav-link.is-active");
      if (!nav || !active) return;
      const box = nav.getBoundingClientRect();
      const entry = active.getBoundingClientRect();
      if (entry.top < box.top) nav.scrollTop -= box.top - entry.top + 40;
      else if (entry.bottom > box.bottom) nav.scrollTop += entry.bottom - box.bottom + 40;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [route, expandedNavGroups]);
  // The same for the row of tabs, which scrolls sideways on a phone.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const row = sectionTabsRef.current;
      const active = row?.querySelector<HTMLElement>("a.is-active");
      if (!row || !active) return;
      const box = row.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      if (tab.left < box.left || tab.right > box.right) row.scrollLeft += tab.left - box.left - (box.width - tab.width) / 2;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [route]);
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === "k") { event.preventDefault(); openCommand(); }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  });
  useEffect(() => {
    const activeOverlay = isCommandOpen
      ? { dialog: commandDialogRef.current, trigger: commandTriggerRef.current, initial: commandInputRef.current }
      : isQuickActionsOpen
        ? { dialog: quickActionsDialogRef.current, trigger: quickActionsTriggerRef.current, initial: null }
        : isQuickAddOpen
          ? { dialog: quickAddDialogRef.current, trigger: quickAddTriggerRef.current, initial: null }
          : isMoreOpen
            ? { dialog: moreDialogRef.current, trigger: moreTriggerRef.current, initial: null }
            : null;
    if (!activeOverlay?.dialog) return;
    const { dialog, trigger, initial } = activeOverlay;
    const focusableSelector = "a[href], button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])";
    const getFocusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector)).filter((item) => !item.hasAttribute("hidden"));
    const frame = window.requestAnimationFrame(() => (initial ?? getFocusable()[0] ?? dialog).focus());
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeAllOverlays(); return; }
      if (event.key !== "Tab") return;
      const focusable = getFocusable();
      if (focusable.length === 0) { event.preventDefault(); dialog.focus(); return; }
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => { window.cancelAnimationFrame(frame); document.removeEventListener("keydown", handleKeyDown); window.requestAnimationFrame(() => trigger?.focus()); };
  }, [isCommandOpen, isMoreOpen, isQuickActionsOpen, isQuickAddOpen]);

  const handleCommandKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (!commandResults.length) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setActiveCommandIndex((current) => (current + 1) % commandResults.length); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActiveCommandIndex((current) => (current - 1 + commandResults.length) % commandResults.length); }
    else if (event.key === "Enter") { event.preventDefault(); const entry = commandResults[activeCommandIndex] ?? commandResults[0]; if (entry) runCommand(entry); }
  };

  const quickActions = getShortcutActions(preferences.shortcuts);
  const avatar = preferences.avatar
    // A data URL checked by isValidAvatar, so next/image has nothing to optimise.
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={preferences.avatar} alt="" className="workspace-avatar-image" />
    : (account.email[0] ?? "M").toUpperCase();
  const quickActionIcons: Record<ShortcutId, WorkspaceIconName> = { trade: "operations", cash: "cash", dividend: "dividends", import: "import", portfolios: "portfolios", operations: "operations", positions: "positions", charts: "charts", heatmap: "heatmap", performance: "performance", events: "events", taxes: "taxes" };

  return <div className={isSidebarCollapsed ? "workspace-shell is-sidebar-collapsed" : "workspace-shell"} data-font-size={preferences.fontSize} data-icon-set={preferences.iconSet}>
    <aside className="workspace-sidebar" aria-label="Główna nawigacja">
      <div className="workspace-brand-row"><Link href={getWorkspaceHref("/dashboard")} prefetch={false} className="workspace-brand" aria-label="Mexo — pulpit"><Image src="/mexo-mark-transparent.png" className="workspace-brand-mark" alt="" width={34} height={34} priority /><span className="workspace-brand-name">Mexo</span></Link><button type="button" className="workspace-sidebar-toggle" onClick={() => setIsSidebarCollapsed((current) => !current)} aria-label={isSidebarCollapsed ? "Rozwiń menu" : "Zwiń menu"} title={isSidebarCollapsed ? "Rozwiń menu" : "Zwiń menu"}><span aria-hidden="true">‹</span></button></div>
      <nav ref={sidebarNavRef} className="workspace-sidebar-nav" aria-label="Sekcje aplikacji">
        {directNavigation.map((item) => <NavigationLink key={item.key} item={withWorkspaceContext(item)} active={route === item.key} compact={isSidebarCollapsed} />)}
        {visibleNavigationGroups.map((group) => {
          const isExpanded = isSidebarCollapsed || expandedNavGroups[group.id];
          const linksId = `workspace-nav-${group.id}-links`;
          return <section key={group.id} className="workspace-nav-group" data-group={group.id}>
            <h2>
              <button
                type="button"
                className="workspace-nav-group-toggle"
                aria-expanded={isExpanded}
                aria-controls={linksId}
                onClick={() => setExpandedNavGroups((current) => ({ ...current, [group.id]: !current[group.id] }))}
              >
                <span>{group.label}</span>
                <svg className="workspace-nav-group-chevron" aria-hidden="true" viewBox="0 0 16 16" fill="none"><path d="m4 6 4 4 4-4" /></svg>
              </button>
            </h2>
            <div id={linksId} className="workspace-nav-group-links" hidden={!isExpanded}>{group.items.map((item) => <NavigationLink key={item.key} item={withWorkspaceContext(item)} active={route === item.key} compact={isSidebarCollapsed} />)}</div>
          </section>;
        })}
      </nav>
      <div className="workspace-sidebar-bottom">
        {isAdmin ? <Link href="/admin" prefetch={false} className="workspace-nav-link" title={isSidebarCollapsed ? "Panel admina" : undefined}><span className="workspace-nav-glyph"><WorkspaceIcon name="admin" /></span><span>Panel admina</span></Link> : null}
        <NavigationLink item={withWorkspaceContext({ key: "settings", href: "/settings", label: "Ustawienia", icon: "settings" })} active={route === "settings"} compact={isSidebarCollapsed} />
        <div className="workspace-user-card"><span className="workspace-user-avatar" aria-hidden="true">{avatar}</span><span className="workspace-user-copy"><strong>{account.email.split("@")[0]}</strong><small>{account.testerAccess ? "Tester · " : ""}Mexo {account.subscriptionPlan}</small></span></div>
      </div>
    </aside>

    <header className="workspace-mobile-header">
      <Link href={getWorkspaceHref("/dashboard")} prefetch={false} className="workspace-mobile-brand" aria-label="Mexo — pulpit"><Image src="/mexo-mark-transparent.png" alt="" width={34} height={34} priority /></Link>
      <PortfolioScopePicker portfolios={portfolios} selection={portfolioScope} disabled={isPortfolioMutationPending} mobile onApply={onPortfolioScopeChange} />
      <label className="workspace-mobile-header-currency"><span className="sr-only">Waluta prezentacji</span><select aria-label="Waluta prezentacji" value={activeBaseCurrency} onChange={(event) => onBaseCurrencyChange(event.target.value)} disabled={isPortfolioMutationPending}><option value="PLN">PLN</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="GBP">GBP</option></select></label>
      <button ref={quickAddTriggerRef} type="button" className="workspace-mobile-quick-action" onClick={() => openQuickActions(true)} aria-label="Otwórz szybkie działania" aria-haspopup="dialog" aria-expanded={isQuickAddOpen}><WorkspaceIcon name="plus" /></button>
    </header>

    <div className="workspace-main-shell">
      <header className="workspace-topbar">
        <button ref={commandTriggerRef} type="button" className="workspace-global-search-trigger" onClick={openCommand} aria-haspopup="dialog" aria-expanded={isCommandOpen}><WorkspaceIcon name="search" /><span>Przejdź do…</span><kbd>Ctrl K</kbd></button>
        <div className="workspace-topbar-actions">
          <PortfolioScopePicker portfolios={portfolios} selection={portfolioScope} disabled={isPortfolioMutationPending} onApply={onPortfolioScopeChange} />
          <label className="workspace-currency-select"><span>Waluta prezentacji</span><select aria-label="Waluta prezentacji" value={activeBaseCurrency} onChange={(event) => onBaseCurrencyChange(event.target.value)} disabled={isPortfolioMutationPending}><option value="PLN">PLN</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="GBP">GBP</option></select></label>
          <button ref={quickActionsTriggerRef} type="button" className="workspace-topbar-add" onClick={() => openQuickActions(false)} aria-label="Otwórz szybkie działania" aria-haspopup="dialog" aria-expanded={isQuickActionsOpen}><WorkspaceIcon name="plus" /><span>Szybkie działania</span></button>
          <Link href={getWorkspaceHref("/settings")} prefetch={false} className="workspace-profile-link" aria-label="Ustawienia konta">{avatar}</Link>
        </div>
      </header>
      <main className="workspace-content" id="workspace-content" tabIndex={-1}>
        <div className="workspace-page-bar">
          <header className="workspace-page-header"><div><span className="workspace-breadcrumb">{meta.breadcrumb}</span><h1>{meta.title} <PageHelp title={meta.title} description={meta.description} points={PAGE_HELP[route]} /></h1><p>{meta.description}</p></div></header>
          {showSectionTabs ? <nav ref={sectionTabsRef} className="workspace-section-tabs" aria-label={`Sekcja ${currentNavigationGroup.label}`}>{currentNavigationGroup.items.map((item) => <Link key={item.key} href={getWorkspaceHref(item.href)} prefetch={false} className={route === item.key ? "is-active" : undefined} aria-current={route === item.key ? "page" : undefined}>{item.label}</Link>)}</nav> : null}
        </div>
        <Suspense fallback={null}><PageViewTabs route={route} getHref={getWorkspaceHref} label={meta.title} /></Suspense>
        {doubleCounted ? <div className="workspace-warning"><p role="alert">W portfelach {doubleCounted.portfolioNames.map((name) => `„${name}”`).join(" i ")} są te same operacje brokera (liczba: {doubleCounted.count}). Widok łączny liczy je dwa razy, więc zysk i wartość są zawyżone. Usuń jeden z tych portfeli albo oglądaj je osobno.</p><Link href={getWorkspaceHref("/portfolios")} prefetch={false}>Przejdź do portfeli</Link></div> : null}
        {children}
      </main>
    </div>

    <nav className="workspace-bottom-nav" aria-label="Nawigacja mobilna">
      <NavigationLink item={withWorkspaceContext(directNavigation[0]!)} active={route === "dashboard"} />
      <NavigationLink item={withWorkspaceContext({ key: "positions", href: "/portfolio/positions", label: "Portfel", icon: "positions" })} active={isGroupActive(route, groupById("portfolio")) || isGroupActive(route, groupById("wealth"))} />
      <NavigationLink item={withWorkspaceContext({ key: "watchlist", href: "/market/watchlist", label: "Rynek", icon: "watchlist" })} active={isGroupActive(route, groupById("market")) || isGroupActive(route, groupById("instruments"))} />
      <NavigationLink item={withWorkspaceContext({ key: "performance", href: "/analytics/performance", label: "Analiza", icon: "performance" })} active={isGroupActive(route, groupById("analysis"))} />
      <button ref={moreTriggerRef} type="button" className={isMoreOpen || route === "settings" || currentNavigationGroup?.id === "tools" ? "workspace-mobile-more is-active" : "workspace-mobile-more"} onClick={() => { closeAllOverlays(); setIsMoreOpen(true); }} aria-haspopup="dialog" aria-expanded={isMoreOpen}><WorkspaceIcon name="more" /><small>Więcej</small></button>
    </nav>

    {isCommandOpen ? <div className="workspace-command-backdrop" role="presentation" onMouseDown={closeAllOverlays}><section ref={commandDialogRef} tabIndex={-1} className="workspace-command-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-command-title" onMouseDown={(event) => event.stopPropagation()}><header><span><WorkspaceIcon name="search" /></span><div><p className="eyebrow">Nawigacja Mexo</p><h2 id="workspace-command-title">Dokąd chcesz przejść?</h2></div><button type="button" onClick={closeAllOverlays} aria-label="Zamknij wyszukiwarkę">×</button></header><label className="workspace-command-input"><span className="sr-only">Szukaj strony lub działania</span><WorkspaceIcon name="search" /><input ref={commandInputRef} type="search" value={commandQuery} onChange={(event) => { setCommandQuery(event.target.value); setActiveCommandIndex(0); }} onKeyDown={handleCommandKeyDown} placeholder="Wpisz np. wykresy, dywidendy, import…" autoComplete="off" /></label><div className="workspace-command-results" role="listbox" aria-label="Wyniki wyszukiwania">{commandResults.length ? commandResults.map((entry, index) => <button key={entry.id} type="button" role="option" aria-selected={index === activeCommandIndex} className={index === activeCommandIndex ? "is-active" : undefined} onMouseEnter={() => setActiveCommandIndex(index)} onClick={() => runCommand(entry)}><span><WorkspaceIcon name={entry.icon} /></span><span><strong>{entry.label}</strong><small>{entry.description}</small></span><kbd>↵</kbd></button>) : <div className="workspace-command-empty"><strong>Brak pasujących miejsc</strong><span>Spróbuj krótszej nazwy modułu lub działania.</span></div>}</div><footer><span>↑↓ wybór</span><span>Enter otwiera</span><span>Esc zamyka</span></footer></section></div> : null}

    {isQuickActionsOpen ? <div className="workspace-popover-scrim" role="presentation" onMouseDown={closeAllOverlays}><section ref={quickActionsDialogRef} tabIndex={-1} className="workspace-quick-actions-popover" role="dialog" aria-modal="true" aria-label="Szybkie działania" onMouseDown={(event) => event.stopPropagation()}><p className="eyebrow">Szybkie działania</p>{quickActions.map((action) => action.id === "trade"
      ? <button key={action.id} type="button" onClick={() => { closeAllOverlays(); onQuickAdd(); }}><span><WorkspaceIcon name={quickActionIcons[action.id]} /></span><span><strong>{action.label}</strong><small>{hasAllPortfoliosSelected ? "Wymaga wyboru realnego portfela" : action.note}</small></span></button>
      : <Link key={action.id} href={getWorkspaceHref(action.href)} prefetch={false} onClick={closeAllOverlays}><span><WorkspaceIcon name={quickActionIcons[action.id]} /></span><span><strong>{action.label}</strong><small>{action.note}</small></span></Link>)}<Link href={getWorkspaceHref("/settings#skroty")} prefetch={false} className="workspace-quick-actions-edit" onClick={closeAllOverlays}><span><WorkspaceIcon name="settings" /></span><span><strong>Zmień przyciski</strong><small>Ustawienia: przyciski skrótów</small></span></Link></section></div> : null}

    {isQuickAddOpen ? <div className="workspace-sheet-backdrop" role="presentation" onMouseDown={closeAllOverlays}><section ref={quickAddDialogRef} tabIndex={-1} className="workspace-mobile-sheet" role="dialog" aria-modal="true" aria-label="Szybkie działania" onMouseDown={(event) => event.stopPropagation()}><div className="workspace-sheet-handle" aria-hidden="true" /><p className="eyebrow">Szybkie działania</p><h2>Co chcesz zrobić?</h2>{quickActions.map((action) => action.id === "trade"
      ? <button key={action.id} type="button" className="workspace-sheet-action" onClick={() => { closeAllOverlays(); onQuickAdd(); }}>{action.label} <span aria-hidden="true">→</span></button>
      : <Link key={action.id} href={getWorkspaceHref(action.href)} prefetch={false} onClick={closeAllOverlays}>{action.label} <span aria-hidden="true">→</span></Link>)}<Link href={getWorkspaceHref("/settings#skroty")} prefetch={false} onClick={closeAllOverlays}>Zmień przyciski <span aria-hidden="true">→</span></Link><button type="button" onClick={closeAllOverlays}>Anuluj</button></section></div> : null}

    {isMoreOpen ? <div className="workspace-sheet-backdrop" role="presentation" onMouseDown={closeAllOverlays}><section ref={moreDialogRef} tabIndex={-1} className="workspace-mobile-sheet workspace-more-sheet" role="dialog" aria-modal="true" aria-label="Więcej sekcji" onMouseDown={(event) => event.stopPropagation()}><div className="workspace-sheet-handle" aria-hidden="true" /><p className="eyebrow">Mexo</p><h2>Więcej</h2><button type="button" className="workspace-more-quick-action" onClick={() => { setIsMoreOpen(false); setIsQuickAddOpen(true); }}><WorkspaceIcon name="plus" />Szybkie działania</button><div className="workspace-sheet-links">{visibleNavigationGroups.map((group) => <section className="workspace-more-section" key={group.id}><h3>{group.label}</h3>{group.items.map((item) => <Link key={item.key} href={getWorkspaceHref(item.href)} onClick={closeAllOverlays}><span><WorkspaceIcon name={item.icon} /></span>{item.label}</Link>)}</section>)}<section className="workspace-more-section"><h3>Konto</h3><Link href={getWorkspaceHref("/settings")} onClick={closeAllOverlays}><span><WorkspaceIcon name="settings" /></span>Ustawienia</Link></section></div><button type="button" className="workspace-logout-link" onClick={onLogout} disabled={isLoggingOut}>{isLoggingOut ? "Wylogowywanie…" : "Wyloguj"}</button></section></div> : null}
  </div>;
}
