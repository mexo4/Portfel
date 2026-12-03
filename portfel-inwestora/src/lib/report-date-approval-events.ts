import { getCorporateEventIdentityKey, type ParsedCorporateEvent } from "@/lib/corporate-events";
import type { ApprovedReport } from "@/lib/report-date-approvals";
import type { KnownReportRow } from "@/lib/report-schedule-publication";

/**
 * The calendar event an approved report stands for. It moves the stored row of the same identity when that
 * row stands on another day (a change), otherwise it is the first appointment of that report. A row that
 * stands on the approved day already stays what it is, so reading the notice again does not turn a moved
 * date back into an ordinary one.
 */
export const buildApprovedEvent = (report: ApprovedReport, knownRows: readonly KnownReportRow[]): ParsedCorporateEvent => {
  const identity = [report.eventType, report.fiscalPeriod, report.fiscalYearLabel].join(":");
  const sameIdentity = knownRows.filter((row) => row.identity === identity);
  const standing = sameIdentity.find((row) => row.date === report.eventDate);
  const elsewhere = sameIdentity.filter((row) => row.date !== report.eventDate);
  return {
    eventType: report.eventType,
    eventDate: report.eventDate,
    fiscalPeriod: report.fiscalPeriod,
    fiscalYear: Number(report.fiscalYearLabel.slice(-4)),
    fiscalYearLabel: report.fiscalYearLabel,
    previousEventDate: !standing && elsewhere.length === 1 ? elsewhere[0]!.date : undefined,
    isScheduleChange: standing ? standing.status === "CHANGED" : elsewhere.length > 0,
    requiresReview: false,
  };
};

const isReportEvent = (event: ParsedCorporateEvent) =>
  event.eventType === "QUARTERLY_REPORT" || event.eventType === "HALF_YEAR_REPORT" || event.eventType === "ANNUAL_REPORT";

/**
 * Puts the approved reports into what the parser read from a notice. A parsed report of the same kind and
 * period that the parser doubted (held for review, or without a year) or that has the same identity is the
 * reading the administrator corrected, so it makes way; a clean reading of another year stays.
 */
export const mergeApprovedEvents = (events: Map<string, ParsedCorporateEvent>, approved: readonly ParsedCorporateEvent[]) => {
  for (const [key, event] of [...events]) {
    if (!isReportEvent(event)) continue;
    const corrected = approved.some((report) => report.eventType === event.eventType &&
      (report.fiscalPeriod ?? "") === (event.fiscalPeriod ?? "") &&
      (getCorporateEventIdentityKey(report) === getCorporateEventIdentityKey(event) ||
        event.requiresReview === true || (!event.fiscalYear && !event.fiscalYearLabel)));
    if (corrected) events.delete(key);
  }
  for (const report of approved) events.set([getCorporateEventIdentityKey(report), report.eventDate].join(":"), report);
  return events;
};
