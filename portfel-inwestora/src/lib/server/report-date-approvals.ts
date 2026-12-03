import { randomUUID } from "node:crypto";
import { parseCorporateEventDocument, type CorporateEventSourceStatus } from "@/lib/corporate-events";
import { getDatesInText } from "@/lib/gpw-calendar-integrity";
import { REPORT_SCHEDULE_PROJECTION_VERSION } from "@/lib/gpw-projection-versions";
import { buildApprovedEvent } from "@/lib/report-date-approval-events";
import {
  checkApprovedReports,
  describeApprovedReport,
  type ApprovableReportType,
  type ReportApprovalDraft,
} from "@/lib/report-date-approvals";
import { assessReportPublicationBatch } from "@/lib/report-schedule-publication";
import {
  deactivateEventProjection,
  getKnownReportRows,
  getReportDateApprovals,
  upsertParsedEvents,
  type CanonicalInstrument,
} from "@/lib/server/corporate-events";
import { query, withTransaction, type DatabaseTransaction } from "@/lib/server/db";
import { invalidatePublicGpwEventsCache } from "@/lib/server/public-gpw-cache";

/*
 * What the administrator's approval does on the server. Every write is one transaction under the same
 * advisory lock as the calendar's own projection, so an approval and a projection never interleave.
 * The decision is stored with the notice, and the projection applies it again on every later reading of
 * that notice (see getReportDateApprovals in corporate-events.ts).
 */

export class ReportApprovalError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ReportApprovalError";
    this.status = status;
  }
}

type NoticeRow = {
  id: string; source_url: string; source_title: string; title: string; body_text: string; published_at: string;
  issuer_id: string; issuer_name: string; projection_status: string | null;
  canonical_key: string; ticker: string; company_name: string; isin: string | null;
  last_checked_at: string | null; last_source_status: CorporateEventSourceStatus | null;
};

const REPORT_TYPES: ApprovableReportType[] = ["QUARTERLY_REPORT", "HALF_YEAR_REPORT", "ANNUAL_REPORT"];

const warsawDay = (value: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw" }).format(value);

const loadNotice = async (sourceUrl: string): Promise<NoticeRow> => {
  if (typeof sourceUrl !== "string" || sourceUrl.length === 0 || sourceUrl.length > 2_000) {
    throw new ReportApprovalError("Niepoprawny adres komunikatu.", 400);
  }
  const [notice] = await query<NoticeRow>(
    `SELECT report.id, report.source_url, report.source_title, report.title, report.body_text, report.published_at,
            report.issuer_id, report.issuer_name, report.report_schedule_projection_status AS projection_status,
            instrument.canonical_key, instrument.ticker, instrument.company_name, instrument.isin,
            instrument.last_checked_at, instrument.last_source_status
     FROM espi_reports AS report
     JOIN corporate_event_instruments AS instrument ON instrument.id = report.issuer_id AND instrument.market = 'GPW'
     WHERE report.source = 'PAP_ESPI' AND report.source_url = $1`,
    [sourceUrl]
  );
  if (!notice) throw new ReportApprovalError("Nie znaleziono tego komunikatu w kalendarzu GPW.", 404);
  return notice;
};

const toInstrument = (notice: NoticeRow): CanonicalInstrument => ({
  id: notice.issuer_id, canonical_key: notice.canonical_key, ticker: notice.ticker, company_name: notice.company_name,
  isin: notice.isin, last_checked_at: notice.last_checked_at, last_source_status: notice.last_source_status,
});

/** The issuer's advisory lock, the one the calendar's projection takes for it. */
const lockIssuer = (transaction: DatabaseTransaction, instrument: CanonicalInstrument) =>
  transaction.query<{ locked: number }>("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked", [`corporate-events:${instrument.canonical_key}`]);

/** What the window shows: the notice, how the parser reads it, the issuer's rows, the decisions so far. */
export const getReportApprovalDraft = async (sourceUrl: string): Promise<ReportApprovalDraft> => {
  const notice = await loadNotice(sourceUrl);
  const text = `${notice.source_title}\n${notice.title}\n${notice.body_text}`;
  const knownRows = await getKnownReportRows(notice.issuer_id);
  const parsed = parseCorporateEventDocument(text)
    .filter((event) => REPORT_TYPES.includes(event.eventType as ApprovableReportType));
  const proposals = assessReportPublicationBatch(parsed, { sourcePublishedAt: notice.published_at, knownRows })
    .filter((decision) => decision.event.fiscalPeriod)
    .map((decision) => ({
      eventType: decision.event.eventType as ApprovableReportType,
      fiscalPeriod: decision.event.fiscalPeriod!,
      fiscalYearLabel: decision.event.fiscalYearLabel ?? (decision.event.fiscalYear ? String(decision.event.fiscalYear) : ""),
      eventDate: decision.event.eventDate,
      heldReasons: decision.reasons,
    }));
  const rows = await query<{
    id: string; event_type: ApprovableReportType; fiscal_period: string | null; fiscal_year_label: string | null;
    fiscal_year: number | null; event_date: string; cites_notice: boolean;
  }>(
    `SELECT event.id, event.event_type, event.fiscal_period, event.fiscal_year_label, event.fiscal_year, event.event_date,
            EXISTS (SELECT 1 FROM corporate_event_sources AS source
                    WHERE source.corporate_event_id = event.id AND source.source_url = $2) AS cites_notice
     FROM corporate_events AS event
     WHERE event.instrument_id = $1 AND event.active = TRUE AND event.status <> 'CANCELLED'
       AND event.event_type IN ('QUARTERLY_REPORT', 'HALF_YEAR_REPORT', 'ANNUAL_REPORT')
       AND (event.event_date >= $3 OR EXISTS (SELECT 1 FROM corporate_event_sources AS source
                                              WHERE source.corporate_event_id = event.id AND source.source_url = $2))
     ORDER BY event.event_date, event.event_identity LIMIT 40`,
    [notice.issuer_id, notice.source_url, warsawDay(new Date(Date.now() - 45 * 86_400_000))]
  );
  return {
    notice: {
      issuer: notice.issuer_name, title: notice.title, publishedAt: notice.published_at, sourceUrl: notice.source_url,
      projectionStatus: notice.projection_status,
      noticeDates: getDatesInText(text, warsawDay(new Date(Date.parse(notice.published_at)))),
    },
    proposals,
    calendarRows: rows.map((row) => ({
      id: row.id, eventType: row.event_type, fiscalPeriod: row.fiscal_period,
      fiscalYearLabel: row.fiscal_year_label ?? (row.fiscal_year ? String(row.fiscal_year) : null),
      eventDate: row.event_date, citesNotice: row.cites_notice,
    })),
    approvals: await getReportDateApprovals(notice.id),
  };
};

export type ApprovalResult = { published: string[]; retired: number };

/**
 * Puts the approved reports into the calendar now and remembers the decision with the notice. Nothing is
 * kept when the calendar does not take a date (a newer notice already moved the row): the transaction ends
 * with an error instead.
 */
export const publishReportDates = async ({ sourceUrl, adminId, reports, replaceRowIds = [] }: {
  sourceUrl: string; adminId: string; reports: unknown; replaceRowIds?: unknown;
}): Promise<ApprovalResult> => {
  const notice = await loadNotice(sourceUrl);
  const checked = checkApprovedReports(reports, notice.published_at);
  if (!checked.ok) throw new ReportApprovalError(checked.error, 400);
  const approved = checked.value;
  const replace = Array.isArray(replaceRowIds) ? replaceRowIds : [];
  if (replace.length > 20 || replace.some((id) => typeof id !== "string" || id.length === 0 || id.length > 200)) {
    throw new ReportApprovalError("Niepoprawna lista wpisów do zastąpienia.", 400);
  }
  const instrument = toInstrument(notice);
  const now = new Date().toISOString();
  const retired = await withTransaction(async (transaction) => {
    await lockIssuer(transaction, instrument);
    const knownRows = await getKnownReportRows(instrument.id, transaction.query);
    await upsertParsedEvents(transaction, instrument, {
      events: approved.map((report) => buildApprovedEvent(report, knownRows)),
      source: { sourceType: "ISSUER_CURRENT_REPORT", sourceUrl: notice.source_url, sourcePublishedAt: notice.published_at,
        sourceTitle: notice.source_title || notice.title },
      reportSourceComplete: true,
      knownReportRows: knownRows,
    });
    // The calendar must stand on the approved day afterwards, or the decision would promise what it did not do.
    const standing: string[] = [];
    for (const report of approved) {
      const [row] = await transaction.query<{ id: string; event_date: string }>(
        `SELECT id, event_date FROM corporate_events
         WHERE instrument_id = $1 AND event_type = $2 AND event_identity = $3 AND active = TRUE
         ORDER BY updated_at DESC LIMIT 1`,
        [instrument.id, report.eventType, [report.eventType, report.fiscalPeriod, report.fiscalYearLabel].join(":")]
      );
      if (!row || row.event_date !== report.eventDate) {
        throw new ReportApprovalError(
          `Kalendarz nie przyjął daty ${report.eventDate} (${describeApprovedReport(report)}): ${row ? `stoi na ${row.event_date} z nowszego komunikatu` : "wpis nie powstał"}.`,
          409
        );
      }
      standing.push(row.id);
    }
    // Rows the administrator named as replaced (an old date, a duplicate under another year). Only active report
    // rows of this very issuer count, and never a row that now stands for an approved report.
    let retiredCount = 0;
    if (replace.length > 0) {
      const candidates = await transaction.query<{ id: string }>(
        `SELECT id FROM corporate_events
         WHERE instrument_id = $1 AND active = TRUE AND id = ANY($2::text[])
           AND event_type IN ('QUARTERLY_REPORT', 'HALF_YEAR_REPORT', 'ANNUAL_REPORT')`,
        [instrument.id, replace as string[]]
      );
      if (candidates.length !== new Set(replace).size) {
        throw new ReportApprovalError("Wpis do zastąpienia nie należy do tej spółki albo już nie jest aktywny.", 400);
      }
      retiredCount = await deactivateEventProjection(
        transaction, candidates.map((row) => row.id).filter((id) => !standing.includes(id)),
        "ADMIN_REPLACED_BY_APPROVED_DATE", notice.source_url
      );
    }
    await transaction.execute("DELETE FROM report_date_approvals WHERE espi_report_id = $1", [notice.id]);
    for (const report of approved) {
      await transaction.execute(
        `INSERT INTO report_date_approvals
           (id, espi_report_id, action, event_type, fiscal_period, fiscal_year_label, event_date, approved_by, approved_at)
         VALUES ($1, $2, 'PUBLISH', $3, $4, $5, $6, $7, $8)`,
        [randomUUID(), notice.id, report.eventType, report.fiscalPeriod, report.fiscalYearLabel, report.eventDate, adminId, now]
      );
    }
    // The approval answers the notice's review items.
    await transaction.execute(
      `UPDATE espi_reports SET report_schedule_projection_status = 'SUCCESS', report_schedule_projected_at = $2,
              report_schedule_projection_version = $3, report_schedule_review_reasons = '[]'::jsonb
       WHERE id = $1`,
      [notice.id, now, REPORT_SCHEDULE_PROJECTION_VERSION]
    );
    return retiredCount;
  });
  await invalidatePublicGpwEventsCache();
  return { published: approved.map(describeApprovedReport), retired };
};

/** "The calendar is right as it stands": closes the notice's review items without touching any row. */
export const confirmReportCalendar = async ({ sourceUrl, adminId }: { sourceUrl: string; adminId: string }) => {
  const notice = await loadNotice(sourceUrl);
  const now = new Date().toISOString();
  await withTransaction(async (transaction) => {
    await lockIssuer(transaction, toInstrument(notice));
    await transaction.execute("DELETE FROM report_date_approvals WHERE espi_report_id = $1", [notice.id]);
    await transaction.execute(
      `INSERT INTO report_date_approvals (id, espi_report_id, action, approved_by, approved_at)
       VALUES ($1, $2, 'CONFIRM', $3, $4)`,
      [randomUUID(), notice.id, adminId, now]
    );
    await transaction.execute(
      `UPDATE espi_reports SET report_schedule_review_reasons = '[]'::jsonb,
              report_schedule_projection_status = CASE WHEN report_schedule_projection_status = 'REVIEW_REQUIRED'
                THEN 'SUCCESS' ELSE report_schedule_projection_status END
       WHERE id = $1`,
      [notice.id]
    );
  });
};

