import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getCorporateEventIdentityKey } from "../src/lib/corporate-events.ts";
import { assessGpwCalendarIntegrity } from "../src/lib/gpw-calendar-integrity.ts";
import { buildApprovedEvent, mergeApprovedEvents } from "../src/lib/report-date-approval-events.ts";
import {
  APPROVABLE_REPORTS,
  checkApprovedReport,
  checkApprovedReports,
  describeApprovedReport,
  getApprovedReports,
  isBeforePeriodEnd,
} from "../src/lib/report-date-approvals.ts";
import { assessReportPublicationBatch } from "../src/lib/report-schedule-publication.ts";

// Made-up issuer and dates throughout: the repository is public.
const noticePublishedAt = "2026-11-20T09:30:00.000Z";
const q3 = { eventType: "QUARTERLY_REPORT", fiscalPeriod: "Q3", fiscalYearLabel: "2026", eventDate: "2026-12-15" };
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("an approved report needs a known kind and period, a year, and a real day not far from the notice", () => {
  assert.deepEqual(checkApprovedReport(q3, noticePublishedAt), { ok: true, value: q3 });
  assert.equal(checkApprovedReport({ ...q3, fiscalYearLabel: " 2025/2026 " }, noticePublishedAt).value?.fiscalYearLabel, "2025/2026");
  for (const bad of [
    { ...q3, eventType: "UPCOMING_DIVIDEND" },
    { ...q3, fiscalPeriod: "H1" },
    { ...q3, eventType: "ANNUAL_REPORT", fiscalPeriod: "Q3" },
    { ...q3, fiscalYearLabel: "26" },
    { ...q3, fiscalYearLabel: "2026/2028" },
    { ...q3, eventDate: "2026-02-30" },
    { ...q3, eventDate: "15.12.2026" },
    { ...q3, eventDate: "2024-12-15" },
    { ...q3, eventDate: "2030-12-15" },
    null,
    "Q3",
  ]) {
    assert.equal(checkApprovedReport(bad, noticePublishedAt).ok, false, JSON.stringify(bad));
  }
  assert.ok(APPROVABLE_REPORTS.every((report) => checkApprovedReport(
    { eventType: report.eventType, fiscalPeriod: report.fiscalPeriod, fiscalYearLabel: "2026", eventDate: "2026-12-15" }, noticePublishedAt).ok));
});

test("a request needs at least one report and no report twice", () => {
  assert.equal(checkApprovedReports([], noticePublishedAt).ok, false);
  assert.equal(checkApprovedReports(undefined, noticePublishedAt).ok, false);
  assert.equal(checkApprovedReports([q3, { ...q3, eventDate: "2026-12-16" }], noticePublishedAt).ok, false, "two days for one report");
  assert.equal(checkApprovedReports(Array.from({ length: 13 }, (_, index) => ({ ...q3, fiscalYearLabel: String(2020 + index) })), noticePublishedAt).ok, false);
  const two = checkApprovedReports([q3, { ...q3, fiscalPeriod: "Q4" }], noticePublishedAt);
  assert.deepEqual(two.value?.map((report) => report.fiscalPeriod), ["Q3", "Q4"]);
});

test("an approved report moves the stored row of its identity, or is a first appointment", () => {
  const stored = [{ identity: "QUARTERLY_REPORT:Q3:2026", date: "2026-11-30" }];
  const moved = buildApprovedEvent(q3, stored);
  assert.deepEqual([moved.isScheduleChange, moved.previousEventDate, moved.requiresReview], [true, "2026-11-30", false]);
  assert.deepEqual([moved.fiscalYear, moved.fiscalYearLabel, getCorporateEventIdentityKey(moved)], [2026, "2026", "QUARTERLY_REPORT:Q3:2026"]);

  const first = buildApprovedEvent(q3, []);
  assert.deepEqual([first.isScheduleChange, first.previousEventDate], [false, undefined]);

  const already = buildApprovedEvent(q3, [{ identity: "QUARTERLY_REPORT:Q3:2026", date: "2026-12-15", status: "CONFIRMED" }]);
  assert.deepEqual([already.isScheduleChange, already.previousEventDate], [false, undefined], "the row is on that day already");
  const movedBefore = buildApprovedEvent(q3, [{ identity: "QUARTERLY_REPORT:Q3:2026", date: "2026-12-15", status: "CHANGED" }]);
  assert.equal(movedBefore.isScheduleChange, true, "reading the notice again keeps a moved date marked as moved");

  const twoRows = buildApprovedEvent(q3, [
    { identity: "QUARTERLY_REPORT:Q3:2026", date: "2026-11-30" }, { identity: "QUARTERLY_REPORT:Q3:2026", date: "2026-12-01" },
  ]);
  assert.deepEqual([twoRows.isScheduleChange, twoRows.previousEventDate], [true, undefined], "no guess which of two rows it replaces");

  const broken = buildApprovedEvent({ ...q3, fiscalYearLabel: "2025/2026" }, []);
  assert.deepEqual([broken.fiscalYear, broken.fiscalYearLabel], [2026, "2025/2026"]);
});

test("the publication policy lets an approved report through; the reading it corrects is dropped", () => {
  const held = {
    eventType: "QUARTERLY_REPORT", eventDate: "2026-12-15", fiscalPeriod: "Q3", fiscalYear: 2025, fiscalYearLabel: "2025",
    isScheduleChange: true, requiresReview: true, reviewReasons: ["PUBLICATION_YEAR_CONFLICTS_WITH_PERIOD"],
  };
  assert.equal(assessReportPublicationBatch([held])[0].publish, false, "the parser's own reading stays held");

  const otherYear = { ...held, fiscalYear: 2027, fiscalYearLabel: "2027", eventDate: "2027-03-10", requiresReview: false, reviewReasons: undefined };
  const yearless = { ...held, eventType: "ANNUAL_REPORT", fiscalPeriod: "FY", fiscalYear: undefined, fiscalYearLabel: undefined, requiresReview: false };
  const dividend = { eventType: "UPCOMING_DIVIDEND", eventDate: "2026-12-01", isScheduleChange: false };
  const events = new Map([
    ["held", held], ["otherYear", otherYear], ["yearless", yearless], ["dividend", dividend],
  ]);
  const approved = [buildApprovedEvent(q3, []), buildApprovedEvent({ ...q3, eventType: "ANNUAL_REPORT", fiscalPeriod: "FY", fiscalYearLabel: "2026", eventDate: "2027-03-05" }, [])];
  mergeApprovedEvents(events, approved);

  assert.deepEqual([...events.values()].map((event) => [event.eventType, getCorporateEventIdentityKey(event), event.eventDate]).sort(), [
    ["ANNUAL_REPORT", "ANNUAL_REPORT:FY:2026", "2027-03-05"],
    ["QUARTERLY_REPORT", "QUARTERLY_REPORT:Q3:2026", "2026-12-15"],
    ["QUARTERLY_REPORT", "QUARTERLY_REPORT:Q3:2027", "2027-03-10"],
    ["UPCOMING_DIVIDEND", "UPCOMING_DIVIDEND::", "2026-12-01"],
  ].sort(), "the held Q3 2025 and the yearless annual report make way; another year and other event types stay");
  const decisions = assessReportPublicationBatch([...events.values()]);
  assert.ok(decisions.filter((decision) => decision.event.fiscalYearLabel === "2026").every((decision) => decision.publish),
    "both approved reports are published");
});

test("a clean reading with the same identity gives way to the approved date", () => {
  const parsed = { eventType: "QUARTERLY_REPORT", eventDate: "2026-12-10", fiscalPeriod: "Q3", fiscalYear: 2026, fiscalYearLabel: "2026", isScheduleChange: false };
  const events = new Map([["parsed", parsed]]);
  mergeApprovedEvents(events, [buildApprovedEvent(q3, [])]);
  assert.deepEqual([...events.values()].map((event) => event.eventDate), ["2026-12-15"]);
});

test("stored decisions give back the reports they publish and describe them in words", () => {
  const stored = [
    { action: "CONFIRM", eventType: null, fiscalPeriod: null, fiscalYearLabel: null, eventDate: null, approvedBy: "a", approvedAt: "2026-12-01T10:00:00.000Z" },
    { action: "PUBLISH", ...q3, approvedBy: "a", approvedAt: "2026-12-01T10:00:00.000Z" },
  ];
  assert.deepEqual(getApprovedReports(stored), [q3]);
  assert.equal(describeApprovedReport(q3), "kwartalny, III kwartał 2026: 2026-12-15");
});

test("a day before the end of the report's period is pointed out, not for a broken year", () => {
  assert.equal(isBeforePeriodEnd("H1", "2027", "2027-01-05"), true);
  assert.equal(isBeforePeriodEnd("Q3", "2026", "2026-09-30"), true, "on the last day of the period");
  assert.equal(isBeforePeriodEnd("Q3", "2026", "2026-11-20"), false);
  assert.equal(isBeforePeriodEnd("FY", "2026", "2027-03-05"), false);
  assert.equal(isBeforePeriodEnd("FY", "2025/2026", "2025-12-01"), false);
  assert.equal(isBeforePeriodEnd("Q3", "", "2026-01-01"), false);
  assert.equal(isBeforePeriodEnd("Q3", "2026", ""), false);
});

test("a change an administrator settled no longer raises the alarm", () => {
  const base = {
    checkedAt: "2026-12-01T12:00:00.000Z",
    dividends: { noticesChecked: 0, missing: [], eventsChecked: 0, unsupported: [] },
    reports: { since: "2026-10-02", published: 0, onCalendarDay: 0, differentDay: [], notInCalendar: [] },
  };
  const change = (approval) => ({ issuer: "Spółka Testowa", sourceUrl: "https://example.test/zmiana", publishedAt: "2026-11-20T10:00:00Z",
    title: "Zmiana terminu publikacji raportu", status: "NOT_APPLIED", ahead: true, calendarRows: [], upcoming: [], noticeDates: [],
    projectionStatus: "REVIEW_REQUIRED", approval });
  const integrity = (list) => ({ ...base, reportChanges: { since: "2026-09-02", checked: list.length, applied: 0, list } });
  assert.equal(assessGpwCalendarIntegrity(integrity([change(null)])).level, "ATTENTION");
  assert.equal(assessGpwCalendarIntegrity(integrity([change(undefined)])).level, "ATTENTION", "old payloads without the field behave as before");
  assert.equal(assessGpwCalendarIntegrity(integrity([change({ action: "CONFIRM", approvedAt: "2026-12-01T10:00:00Z", reports: [] })])).level, "OK");
  assert.equal(assessGpwCalendarIntegrity(integrity([change({ action: "PUBLISH", approvedAt: "2026-12-01T10:00:00Z", reports: ["Q3 2026: 2026-12-15"] })])).level, "OK");
});

test("the approval route is for administrators, same-origin, and answers without caching", () => {
  const route = read("../src/app/api/admin/gpw-report-approvals/route.ts");
  assert.match(route, /export async function GET[\s\S]*admin\.role !== "admin"/);
  assert.match(route, /export async function POST[\s\S]*admin\.role !== "admin"[\s\S]*isSameOriginMutation\(request\)/);
  assert.match(route, /"Cache-Control": "private, no-store, max-age=0"/);
  assert.doesNotMatch(route, /export async function (PUT|PATCH|DELETE)/);
});

test("the admin window does not carry the parser into the browser", () => {
  const component = read("../src/components/AdminReportDateApproval.tsx");
  const shared = read("../src/lib/report-date-approvals.ts");
  assert.match(component, /^"use client";/);
  for (const source of [component, shared]) {
    assert.doesNotMatch(source, /from "@\/lib\/corporate-events"/);
    assert.doesNotMatch(source, /from "@\/lib\/server\//);
  }
  assert.match(component, /@\/lib\/report-date-approvals"/);
});

test("every later reading of a notice applies the stored decision", () => {
  const service = read("../src/lib/server/corporate-events.ts");
  const start = service.indexOf("export const synchronizeGlobalReportSchedules");
  const end = service.indexOf("export const getGlobalReportScheduleSourceState", start);
  const sync = service.slice(start, end);
  assert.match(sync, /getReportDateApprovals\(report\.id\)/);
  assert.match(sync, /mergeApprovedEvents\(events,/);
  // The merge comes before the empty-reading check and the publication policy, so an approved date is never lost.
  assert.ok(sync.indexOf("mergeApprovedEvents(events,") < sync.indexOf("if (events.size === 0)"));
  assert.ok(sync.indexOf("mergeApprovedEvents(events,") < sync.indexOf("assessReportPublicationBatch("));
  assert.match(sync, /reviewReasons\.length && !calendarConfirmed \? "REVIEW_REQUIRED"/);
});

test("the integrity check only reads decisions; writing them is the approval module's job", () => {
  const integrity = read("../src/lib/server/gpw-calendar-integrity.ts");
  assert.doesNotMatch(integrity, /\b(INSERT|UPDATE|DELETE)\b[^\n]*\b(INTO|SET|FROM)\b/);
  assert.match(integrity, /FROM report_date_approvals AS approval/);
  const approvals = read("../src/lib/server/report-date-approvals.ts");
  // One advisory lock per issuer, the same one the projection takes, around every write.
  assert.match(approvals, /pg_advisory_xact_lock\(hashtext\(\$1\)\) AS locked", \[`corporate-events:\$\{instrument\.canonical_key\}`\]/);
  assert.match(approvals, /export const publishReportDates[\s\S]*?await lockIssuer\(transaction, instrument\);/);
  assert.match(approvals, /export const confirmReportCalendar[\s\S]*?await lockIssuer\(transaction, toInstrument\(notice\)\);/);
  // A projection that started before a decision was stored drops its reading once it holds the lock.
  const service = read("../src/lib/server/corporate-events.ts");
  assert.match(service, /getReportDateApprovals\(report\.id, transaction\.query\)\) !== JSON\.stringify\(approvals\)\) return null;/);
  assert.match(service, /if \(!result\) continue;/);
});
