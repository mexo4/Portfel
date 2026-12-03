/*
 * An administrator's decision about one report date notice, kept apart from the parser: the parser may
 * hold a notice back for review or read it wrongly, and the administrator can still put the notice's
 * dates in the calendar (or say that the calendar is right as it stands). The decision is stored with
 * the notice, so every later reading of that notice (a new projection version, a forced run) keeps it.
 *
 * This file is shared with the admin window in the browser, so it must not import the parser. The
 * calendar events built from a decision are in report-date-approval-events.ts.
 */

export type ApprovableReportType = "QUARTERLY_REPORT" | "HALF_YEAR_REPORT" | "ANNUAL_REPORT";

export const APPROVABLE_REPORTS: ReadonlyArray<{ eventType: ApprovableReportType; fiscalPeriod: string; label: string }> = [
  { eventType: "QUARTERLY_REPORT", fiscalPeriod: "Q1", label: "kwartalny, I kwartał" },
  { eventType: "QUARTERLY_REPORT", fiscalPeriod: "Q2", label: "kwartalny, II kwartał" },
  { eventType: "QUARTERLY_REPORT", fiscalPeriod: "Q3", label: "kwartalny, III kwartał" },
  { eventType: "QUARTERLY_REPORT", fiscalPeriod: "Q4", label: "kwartalny, IV kwartał" },
  { eventType: "HALF_YEAR_REPORT", fiscalPeriod: "H1", label: "półroczny" },
  { eventType: "ANNUAL_REPORT", fiscalPeriod: "FY", label: "roczny" },
];

/** What the administrator confirms for one report: its kind, period, year (as the calendar labels it) and day. */
export type ApprovedReport = {
  eventType: ApprovableReportType;
  fiscalPeriod: string;
  /** "2026", or "2025/2026" for a broken financial year. */
  fiscalYearLabel: string;
  eventDate: string;
};

export type ReportApprovalAction = "PUBLISH" | "CONFIRM";

/** A stored decision, as read back from the database. */
export type StoredReportApproval = {
  action: ReportApprovalAction;
  eventType: ApprovableReportType | null;
  fiscalPeriod: string | null;
  fiscalYearLabel: string | null;
  eventDate: string | null;
  approvedBy: string;
  approvedAt: string;
};

/** What the approval window shows for one notice: its readings, the issuer's calendar rows and earlier decisions. */
export type ReportApprovalDraft = {
  notice: { issuer: string; title: string; publishedAt: string; sourceUrl: string; projectionStatus: string | null; noticeDates: string[] };
  /** What the parser reads from the notice's text, whether it publishes it or holds it back. */
  proposals: Array<ApprovedReport & { heldReasons: string[] }>;
  /** The issuer's active report rows, with the ones that cite this notice. */
  calendarRows: Array<{ id: string; eventType: ApprovableReportType; fiscalPeriod: string | null; fiscalYearLabel: string | null; eventDate: string; citesNotice: boolean }>;
  approvals: StoredReportApproval[];
};

/** The publication policy's reasons for holding a reading back, in words. */
export const REVIEW_REASON_LABELS: Readonly<Record<string, string>> = {
  PUBLICATION_YEAR_CONFLICTS_WITH_PERIOD: "rok nie pasuje do daty",
  REPORT_PERIOD_MAY_BE_OVERDUE: "okres dawno za datą",
  REPORT_DATE_NOT_AFTER_PERIOD_END: "data przed końcem okresu",
  FISCAL_YEAR_NOT_EXPLICIT: "komunikat nie podaje roku",
  PERIOD_NOT_EXPLICIT: "komunikat nie podaje okresu",
  CONFLICTING_DATES_FOR_ONE_REPORT_IDENTITY: "dwie daty dla jednego raportu",
  INVALID_PUBLICATION_DATE: "niepoprawna data",
  PARSER_REQUIRES_REVIEW: "parser prosi o przegląd",
};

const DAY_MS = 86_400_000;

const isRealIsoDay = (value: string) => {
  const match = /^(20\d{2})-(\d{2})-(\d{2})$/u.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};

export type ApprovedReportCheck = { ok: true; value: ApprovedReport } | { ok: false; error: string };

/**
 * One entry of the administrator's request. The day must be a real one, not long before the notice and
 * not more than about two years after it; the year, a calendar year or a broken one ("2025/2026").
 */
export const checkApprovedReport = (raw: unknown, noticePublishedAt: string): ApprovedReportCheck => {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Niepoprawny wpis raportu." };
  const input = raw as Record<string, unknown>;
  const choice = APPROVABLE_REPORTS.find((report) => report.eventType === input.eventType && report.fiscalPeriod === input.fiscalPeriod);
  if (!choice) return { ok: false, error: "Niepoprawny rodzaj lub okres raportu." };
  const label = typeof input.fiscalYearLabel === "string" ? input.fiscalYearLabel.trim() : "";
  const yearMatch = /^(20\d{2})(?:\/(20\d{2}))?$/u.exec(label);
  if (!yearMatch || (yearMatch[2] && Number(yearMatch[2]) !== Number(yearMatch[1]) + 1)) {
    return { ok: false, error: "Rok raportu to np. 2026 albo 2025/2026." };
  }
  const eventDate = typeof input.eventDate === "string" ? input.eventDate.trim() : "";
  if (!isRealIsoDay(eventDate)) return { ok: false, error: "Niepoprawna data publikacji." };
  const published = Date.parse(noticePublishedAt);
  const day = Date.parse(`${eventDate}T00:00:00.000Z`);
  if (Number.isFinite(published) && (day < published - 400 * DAY_MS || day > published + 800 * DAY_MS)) {
    return { ok: false, error: `Data ${eventDate} jest zbyt daleko od daty komunikatu.` };
  }
  return { ok: true, value: { eventType: choice.eventType, fiscalPeriod: choice.fiscalPeriod, fiscalYearLabel: label, eventDate } };
};

/** The whole request: at least one report, none twice. */
export const checkApprovedReports = (raw: unknown, noticePublishedAt: string):
  { ok: true; value: ApprovedReport[] } | { ok: false; error: string } => {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "Podaj przynajmniej jeden raport." };
  if (raw.length > 12) return { ok: false, error: "Zbyt wiele raportów w jednym zatwierdzeniu." };
  const value: ApprovedReport[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const checked = checkApprovedReport(entry, noticePublishedAt);
    if (!checked.ok) return checked;
    const key = `${checked.value.eventType}:${checked.value.fiscalPeriod}:${checked.value.fiscalYearLabel}`;
    if (seen.has(key)) return { ok: false, error: "Ten sam raport jest podany dwa razy." };
    seen.add(key);
    value.push(checked.value);
  }
  return { ok: true, value };
};

/** The reports of the stored decisions that publish dates. */
export const getApprovedReports = (approvals: readonly StoredReportApproval[]): ApprovedReport[] =>
  approvals.flatMap((approval) => approval.action === "PUBLISH" && approval.eventType && approval.fiscalPeriod &&
    approval.fiscalYearLabel && approval.eventDate
    ? [{ eventType: approval.eventType, fiscalPeriod: approval.fiscalPeriod, fiscalYearLabel: approval.fiscalYearLabel, eventDate: approval.eventDate }]
    : []);

const PERIOD_ENDS: Readonly<Record<string, string>> = { Q1: "03-31", Q2: "06-30", Q3: "09-30", Q4: "12-31", H1: "06-30", FY: "12-31" };

/**
 * Whether the day comes before the end of the report's period in a calendar year: the usual sign of a
 * wrong year. Only a warning, and silent for a broken year ("2025/2026"), whose periods end elsewhere.
 */
export const isBeforePeriodEnd = (fiscalPeriod: string, fiscalYearLabel: string, eventDate: string) => {
  const end = PERIOD_ENDS[fiscalPeriod];
  return Boolean(end) && /^20\d{2}$/u.test(fiscalYearLabel.trim()) && /^20\d{2}-\d{2}-\d{2}$/u.test(eventDate) &&
    eventDate <= `${fiscalYearLabel.trim()}-${end}`;
};

/** "kwartalny, III kwartał 2026: 2026-12-15" */
export const describeApprovedReport = (report: ApprovedReport) =>
  `${APPROVABLE_REPORTS.find((choice) => choice.eventType === report.eventType && choice.fiscalPeriod === report.fiscalPeriod)?.label ?? report.fiscalPeriod} ${report.fiscalYearLabel}: ${report.eventDate}`;
