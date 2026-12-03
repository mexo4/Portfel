import type { Metadata } from "next";
import PublicToolShell, { PublicInvite } from "@/components/PublicToolShell";
import {
  getCalendarMonth,
  normalizeCompanySearch,
  parseCalendarCategory,
  type PublicGpwCalendarEvent,
} from "@/lib/public-gpw-calendar";
import { getPublicGpwCalendarMonth } from "@/lib/server/public-gpw-calendar";
import {
  getGlobalDividendSourceState,
  getGlobalGeneralMeetingSourceState,
  getGlobalReportScheduleSourceState,
} from "@/lib/server/corporate-events";
import { queuePublicGpwCalendarSync } from "@/lib/server/public-gpw-sync";
import PublicCalendarClient from "./PublicCalendarClient";
import styles from "./page.module.css";

const SITE_URL = "https://mexo.com.pl";
const PAGE_PATH = "/kalendarz-gpw";

// Enable indexing only after reviewing public-data redistribution rights and source completeness.
export const metadata: Metadata = {
  title: "Kalendarz GPW – raporty, dywidendy, WZA i NWZA | Mexo",
  description: "Kalendarz wydarzeń spółek GPW. Terminy raportów okresowych, dywidend i walnych zgromadzeń z odnośnikami do źródeł. Sprawdź nadchodzące wydarzenia w Mexo.",
  alternates: { canonical: `${SITE_URL}${PAGE_PATH}` },
  robots: { index: process.env.MEXO_PUBLIC_GPW_CALENDAR_INDEXABLE === "true", follow: true },
  openGraph: {
    title: "Kalendarz GPW | Mexo",
    description: "Raporty okresowe, dywidendy, ZWZ i NWZ na jednym kalendarzu. Terminy i linki do źródeł.",
    url: `${SITE_URL}${PAGE_PATH}`,
    siteName: "Mexo",
    locale: "pl_PL",
    type: "website",
  },
};

const formatPublishedAt = (date: string) => {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? "nieznana" :
    new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeZone: "Europe/Warsaw" }).format(parsed);
};

type PageProps = {
  searchParams: Promise<{ miesiac?: string | string[]; typ?: string | string[]; spolka?: string | string[] }>;
};
const pickFirst = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;

export default async function PublicGpwCalendarPage({ searchParams }: PageProps) {
  queuePublicGpwCalendarSync();
  const params = await searchParams;
  const month = getCalendarMonth(pickFirst(params.miesiac));
  const category = parseCalendarCategory(pickFirst(params.typ));
  const company = normalizeCompanySearch(pickFirst(params.spolka));

  let events: PublicGpwCalendarEvent[] = [];
  let lastUpdated: string | undefined;
  let truncated = false;
  let sourceUnavailable = false;
  let coverageNotice: string | null = null;
  try {
    const result = await getPublicGpwCalendarMonth(month.start, month.end, category, company);
    events = result.events;
    lastUpdated = result.latestRecordUpdatedAt;
    truncated = result.truncated;
    try {
      const sourceStates = await Promise.all([
        getGlobalReportScheduleSourceState(),
        getGlobalGeneralMeetingSourceState(),
        getGlobalDividendSourceState(),
      ]);
      if (sourceStates.some((state) => !state.backfillComplete)) {
        coverageNotice = "Uzupełniamy archiwum oficjalnych ogłoszeń. Kalendarz może jeszcze nie zawierać wszystkich terminów.";
      } else if (sourceStates.some((state) => state.status !== "SUCCESS")) {
        coverageNotice = "Co najmniej jedno źródło jest chwilowo niedostępne. Pokazujemy ostatnie zapisane wydarzenia.";
      }
    } catch {
      coverageNotice = "Nie można teraz potwierdzić kompletności danych. Pokazujemy ostatnie zapisane wydarzenia.";
    }
  } catch (error) {
    sourceUnavailable = true;
    console.error("[public-gpw-calendar] unable to read public GPW events", error instanceof Error ? error.name : "unknown");
  }

  return (
    <PublicToolShell
      active="calendar"
      title="Kalendarz GPW"
      lead="Raporty okresowe, dywidendy i walne zgromadzenia spółek z komunikatów ESPI publikowanych przez GPW. Bez logowania."
      help={{
        description: "Terminy z publicznych komunikatów spółek i źródeł giełdowych.",
        points: [
          "Kliknij dzień w kalendarzu, żeby zobaczyć tylko jego wydarzenia.",
          "Filtruj po nazwie lub tickerze spółki i po typie wydarzenia.",
          "Przy każdym wydarzeniu jest odnośnik do komunikatu źródłowego.",
        ],
      }}
      note="Informacje wyłącznie edukacyjne i informacyjne. Nie stanowią rekomendacji inwestycyjnej."
    >
      <section id="kalendarz" aria-label="Kalendarz wydarzeń">
        <PublicCalendarClient key={`${month.key}:${category}:${company}`} month={month} category={category} company={company} events={events} sourceUnavailable={sourceUnavailable} />
        <div className={styles.dataNote}>
          <div><strong>Skąd te dane</strong><p>Terminy pochodzą z publicznych komunikatów spółek i źródeł giełdowych, do których prowadzą linki. Zestawienie obejmuje spółki, których komunikaty ESPI publikuje GPW (także część spółek z NewConnect), i nie rozróżnia jeszcze rynku głównego od NewConnect. To zestawienie pomocnicze: nie gwarantuje kompletności wszystkich ogłoszeń emitentów ani zmian.</p></div>
          <div className={styles.dataMeta}>{lastUpdated ? `Ostatnia zmiana zapisanych wydarzeń: ${formatPublishedAt(lastUpdated)}` : "Brak potwierdzonej daty aktualizacji"}{coverageNotice ? <span>{coverageNotice}</span> : null}{truncated ? <span>Wyniki częściowe — zawęź filtry.</span> : null}</div>
        </div>
      </section>

      <PublicInvite title="Te wydarzenia dla Twoich spółek" text="W Mexo śledzisz pozycje, transakcje, dywidendy i wyniki, a kalendarz możesz zawęzić do swojego portfela." />
    </PublicToolShell>
  );
}
