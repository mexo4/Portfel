import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { execute, initializeDatabase, query, withTransaction } from "../src/lib/server/db.ts";
import {
  getGlobalGeneralMeetings,
  synchronizeGlobalGeneralMeetings,
  synchronizeGlobalReportSchedules,
} from "../src/lib/server/corporate-events.ts";
import { getGpwCalendarIntegrity } from "../src/lib/server/gpw-calendar-integrity.ts";
import { confirmReportCalendar, getReportApprovalDraft, publishReportDates } from "../src/lib/server/report-date-approvals.ts";
import { expandGpwStoredCalendarEvent } from "../src/lib/public-gpw-calendar.ts";
import { toIcalMilestones } from "../src/lib/gpw-ical.ts";
import { gpwWrappedScheduleRows } from "./fixtures/gpw-wrapped-schedule-rows-2026-11-18.mjs";
import { gpwLateIssuerAndCorrectionNotices } from "./fixtures/gpw-late-issuer-and-correction-notices-2026-11-22.mjs";

const databaseUrl = process.env.MEXO_GPW_TEST_DATABASE_URL;

test("PostgreSQL: schedule projection is idempotent, correction-safe, and preserves reviewed data", {
  skip: !databaseUrl,
}, async () => {
  const url = new URL(databaseUrl);
  assert.ok(["127.0.0.1", "::1", "localhost"].includes(url.hostname),
    "integration tests may only write to a loopback PostgreSQL instance");
  assert.ok(["postgres:", "postgresql:"].includes(url.protocol),
    "integration tests require a PostgreSQL URI");
  assert.equal(decodeURIComponent(url.username), "mexo_gpw_test",
    "integration tests require the dedicated mexo_gpw_test role");
  assert.equal(decodeURIComponent(url.pathname.slice(1)), "mexo_gpw_test",
    "integration tests require the dedicated mexo_gpw_test database");

  process.env.DATABASE_URL = databaseUrl;
  await initializeDatabase();

  const runId = randomUUID();
  const ticker = `IT${runId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const instrumentId = `corporate-event-instrument:gpw:ticker:${ticker}`;
  const canonicalKey = `gpw:ticker:${ticker}`;
  const now = new Date();
  const publishedAt = new Date(now.getTime() - 60_000).toISOString();
  const scheduleUrl = `https://fixture.invalid/${runId}/schedule`;
  const duplicateUrl = `https://fixture.invalid/${runId}/schedule-copy`;
  const anomalyUrl = `https://fixture.invalid/${runId}/late-report`;
  const genericTitleUrl = `https://fixture.invalid/${runId}/selected-data`;
  const plannedDateUrl = `https://fixture.invalid/${runId}/preliminary-sales`;
  const wrappedPublicationUrl = `https://fixture.invalid/${runId}/preliminary-results`;
  const ordinaryReportUrl = `https://fixture.invalid/${runId}/ordinary-results`;
  const scheduleBody = [
    "Harmonogram publikacji raportów okresowych za 2026 rok:",
    "Raport półroczny za I półrocze 2026 r. zostanie opublikowany 30 lipca 2026 r.",
    "Raport kwartalny za III kwartał 2026 r. zostanie opublikowany 26 października 2026 r.",
  ].join("\n");
  const anomalyBody = "Raport kwartalny za III kwartał 2025 r. zostanie opublikowany 18 listopada 2026 r.";
  const reportRows = [
    { id: `fixture-${runId}-schedule-a`, sourceId: `fixture:schedule:${runId}:a`, sourceUrl: scheduleUrl, title: "Harmonogram publikacji raportów okresowych za 2026 rok", body: scheduleBody, publishedAt },
    { id: `fixture-${runId}-schedule-b`, sourceId: `fixture:schedule:${runId}:b`, sourceUrl: duplicateUrl, title: "Harmonogram publikacji raportów okresowych za 2026 rok", body: scheduleBody, publishedAt },
    { id: `fixture-${runId}-anomaly`, sourceId: `fixture:anomaly:${runId}`, sourceUrl: anomalyUrl, title: "Harmonogram terminów raportów okresowych", body: anomalyBody, publishedAt },
    { id: `fixture-${runId}-generic-body`, sourceId: `fixture:generic:${runId}`, sourceUrl: genericTitleUrl,
      title: "Szacunkowe wybrane dane operacyjne za III kwartał 2026 roku",
      body: "Szacunkowe wybrane dane operacyjne za III kwartał 2026 roku. Ostateczny raport kwartalny za III kwartał 2026 roku zostanie opublikowany 26 października 2026 roku.",
      publishedAt },
    { id: `fixture-${runId}-planned-date`, sourceId: `fixture:planned-date:${runId}`,
      sourceUrl: plannedDateUrl, title: "Wstępne dane o sprzedaży za III kwartał 2026 roku",
      body: "Wstępne dane za III kwartał 2026 roku. Planowany termin publikacji raportu okresowego za III kwartał 2026 przypada\nw dniu 26 października 2026 r.",
      publishedAt },
    { id: `fixture-${runId}-wrapped-publication`, sourceId: `fixture:wrapped-publication:${runId}`,
      sourceUrl: wrappedPublicationUrl, title: "Wstępne wyniki po 3 kwartałach 2026 roku",
      body: "Wyniki są szacunkowe. Ostateczne wyniki zostaną przedstawione w raporcie kwartalnym Spółki, który zostanie\nopublikowany w dniu 26.10.2026 roku.",
      publishedAt },
    { id: `fixture-${runId}-ordinary`, sourceId: `fixture:ordinary:${runId}`, sourceUrl: ordinaryReportUrl,
      title: "Wyniki finansowe za trzeci kwartał 2026 roku",
      body: "Spółka opublikowała raport kwartalny za trzeci kwartał 2026 roku. Dane zostały przekazane akcjonariuszom 26 października 2026 roku.",
      publishedAt },
  ];

  try {
    await execute(
      `INSERT INTO corporate_event_instruments
        (id, canonical_key, market, ticker, company_name, created_at, updated_at)
       VALUES ($1, $2, 'GPW', $3, $4, $5, $5)`,
      [instrumentId, canonicalKey, ticker, `Fixture ${ticker}`, now.toISOString()],
    );

    const existingEventId = `fixture-event-${runId}`;
    const existingSourceId = `fixture-event-source-${runId}`;
    await execute(
      `INSERT INTO corporate_events
        (id, instrument_id, event_type, event_date, fiscal_period, fiscal_year,
         event_identity, status, active, source_published_at, source_type,
         source_priority, discovered_at, updated_at)
       VALUES ($1, $2, 'QUARTERLY_REPORT', '2026-11-18', 'Q3', 2025,
         'QUARTERLY_REPORT:Q3:2025', 'CONFIRMED', TRUE, $3,
         'ISSUER_CURRENT_REPORT', 300, $4, $4)`,
      [existingEventId, instrumentId, publishedAt, now.toISOString()],
    );
    await execute(
      `INSERT INTO corporate_event_sources
        (id, corporate_event_id, source_type, source_url, source_priority, discovered_at)
       VALUES ($1, $2, 'ISSUER_CURRENT_REPORT', $3, 300, $4)`,
      [existingSourceId, existingEventId, `https://fixture.invalid/${runId}/existing-confirmed`, now.toISOString()],
    );

    for (const report of reportRows) {
      await execute(
        `INSERT INTO espi_reports
          (id, source, source_id, issuer_id, issuer_name, market, source_ticker,
           report_type, published_at, source_title, title, body_text, category,
           source_url, discovered_at, updated_at)
         VALUES ($1, 'PAP_ESPI', $2, $3, $4, 'GPW', $5, 'CURRENT', $6,
           $7, $7, $8, 'OTHER', $9, $10, $10)`,
        [report.id, report.sourceId, instrumentId, `Fixture ${ticker}`, ticker,
          report.publishedAt, report.title, report.body, report.sourceUrl, now.toISOString()],
      );
    }

    const first = await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    const firstStatuses = await query(
      "SELECT source_id, report_schedule_projection_status FROM espi_reports WHERE id = ANY($1::text[]) ORDER BY source_id",
      [reportRows.map((report) => report.id)],
    );
    assert.equal(first.fetched, 6,
      `formal publication dates in generic preliminary-result bodies must enter the projection queue: ${JSON.stringify(firstStatuses)}`);
    assert.equal(first.errors, 0);
    const genericProjection = await query(
      "SELECT report_schedule_projection_status FROM espi_reports WHERE id = $1",
      [reportRows[3].id],
    );
    assert.equal(genericProjection[0]?.report_schedule_projection_status, "SUCCESS");
    const preliminaryProjections = await query(
      "SELECT source_id, report_schedule_projection_status FROM espi_reports WHERE id = ANY($1::text[])",
      [reportRows.slice(4, 6).map((report) => report.id)],
    );
    assert.deepEqual(preliminaryProjections.map((report) => report.report_schedule_projection_status),
      ["SUCCESS", "SUCCESS"], "line-wrapped formal dates should be projected from generic-title ESPI reports");
    const ordinaryProjection = await query(
      "SELECT report_schedule_projection_status FROM espi_reports WHERE id = $1",
      [reportRows[6].id],
    );
    assert.equal(ordinaryProjection[0]?.report_schedule_projection_status, null,
      "an already published results report is not a future publication schedule candidate");
    assert.ok(first.reviewed >= 1, "late schedule should be surfaced for review");
    const quarantined = await query(
      "SELECT report_schedule_projection_status, report_schedule_review_reasons FROM espi_reports WHERE id = $1",
      [reportRows[2].id],
    );
    assert.equal(quarantined[0]?.report_schedule_projection_status, "REVIEW_REQUIRED");
    assert.ok(quarantined[0]?.report_schedule_review_reasons?.length > 0,
      "an uncertain source must retain machine-readable reasons, not look successfully published");

    let events = await query(
      `SELECT id, event_type, event_date, fiscal_period, fiscal_year, event_identity,
              status, active
       FROM corporate_events WHERE instrument_id = $1 ORDER BY event_identity`,
      [instrumentId],
    );
    assert.equal(events.length, 3,
      `two schedule entries plus the existing reviewed period: ${JSON.stringify(events)}`);
    assert.deepEqual(events.filter((event) => event.fiscal_year === 2026)
      .map(({ fiscal_period, event_date }) => [fiscal_period, event_date]), [
      ["H1", "2026-07-30"],
      ["Q3", "2026-10-26"],
    ]);
    const preserved = events.find((event) => event.event_identity === "QUARTERLY_REPORT:Q3:2025");
    assert.deepEqual([preserved?.event_date, preserved?.status, preserved?.active], ["2026-11-18", "CONFIRMED", true]);
    const initialIds = new Map(events.map((event) => [event.event_identity, event.id]));
    const q3Sources = await query(
      `SELECT COUNT(DISTINCT source.source_url)::int AS count
       FROM corporate_event_sources AS source
       JOIN corporate_events AS event ON event.id = source.corporate_event_id
       WHERE event.instrument_id = $1 AND event.event_identity = 'QUARTERLY_REPORT:Q3:2026'`,
      [instrumentId],
    );
    assert.ok(q3Sources[0]?.count >= 2,
      "semantically identical publications must share one event while preserving distinct provenance");

    const checkpoint = await synchronizeGlobalReportSchedules({ refreshSource: false });
    assert.equal(checkpoint.fetched, 0, "completed source checkpoints should not be reprocessed");
    assert.equal(checkpoint.pending, 0, "a complete isolated queue must have no pending source reports");

    const [concurrentA, concurrentB] = await Promise.all([
      synchronizeGlobalReportSchedules({ refreshSource: false, force: true }),
      synchronizeGlobalReportSchedules({ refreshSource: false, force: true }),
    ]);
    assert.strictEqual(concurrentA, concurrentB,
      "concurrent sync requests should share one in-flight projection pass");
    let countRows = await query(
      "SELECT COUNT(*)::text AS count FROM corporate_events WHERE instrument_id = $1 AND active = TRUE",
      [instrumentId],
    );
    assert.equal(Number(countRows[0]?.count), 3, "repeat projection must not create duplicate active events");
    const repeatedIds = await query(
      "SELECT id, event_identity FROM corporate_events WHERE instrument_id = $1 AND active = TRUE",
      [instrumentId],
    );
    assert.deepEqual(new Map(repeatedIds.map((event) => [event.event_identity, event.id])), initialIds,
      "idempotent reimport must preserve stable event and ICS identities");

    const correctedAt = new Date(now.getTime() + 60_000).toISOString();
    const correctedBody = [
      "Harmonogram publikacji raportów okresowych za 2026 rok:",
      "Raport półroczny za I półrocze 2026 r. zostanie opublikowany 30 lipca 2026 r.",
      "Raport kwartalny za III kwartał 2026 r. zostanie opublikowany 27 października 2026 r.",
    ].join("\n");
    await execute(
      `UPDATE espi_reports SET body_text = $1, published_at = $2, source_checked_at = $2, updated_at = $2 WHERE id = $3`,
      [correctedBody, correctedAt, reportRows[0].id],
    );
    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });

    events = await query(
      `SELECT id, event_date, event_identity FROM corporate_events
       WHERE instrument_id = $1 AND active = TRUE AND event_identity = 'QUARTERLY_REPORT:Q3:2026'`,
      [instrumentId],
    );
    assert.deepEqual(events.map(({ event_date }) => event_date), ["2026-10-27"],
      "a newer source correction updates the one stable quarter identity");
    assert.equal(events[0]?.id, initialIds.get("QUARTERLY_REPORT:Q3:2026"),
      "a date correction must not change the event and ICS identity");
    const history = await query(
      `SELECT previous_event_date, next_event_date FROM corporate_event_history
       WHERE corporate_event_id = (SELECT id FROM corporate_events WHERE instrument_id = $1
         AND event_identity = 'QUARTERLY_REPORT:Q3:2026' AND active = TRUE)`,
      [instrumentId],
    );
    assert.ok(history.some(({ previous_event_date, next_event_date }) =>
      previous_event_date === "2026-10-26" && next_event_date === "2026-10-27"),
    "date changes must remain auditable");

    countRows = await query(
      "SELECT COUNT(*)::text AS count FROM corporate_events WHERE instrument_id = $1 AND active = TRUE",
      [instrumentId],
    );
    assert.equal(Number(countRows[0]?.count), 3);

    const correctedEventId = events[0].id;
    await assert.rejects(
      withTransaction(async (transaction) => {
        await transaction.execute("UPDATE corporate_events SET event_date = '2030-01-01' WHERE id = $1", [correctedEventId]);
        throw new Error("INJECTED_TEST_ROLLBACK");
      }),
      /INJECTED_TEST_ROLLBACK/,
    );
    const afterRollback = await query("SELECT event_date FROM corporate_events WHERE id = $1", [correctedEventId]);
    assert.equal(afterRollback[0]?.event_date, "2026-10-27",
      "a failed transaction must leave the last confirmed projection untouched");

    const publicRows = await query(
      `SELECT event.id, issuer.ticker, issuer.company_name, event.event_type,
              event.event_date, event.event_time, event.fiscal_period, event.fiscal_year,
              event.fiscal_year_label, event.general_meeting_type, event.registration_date,
              event.dividend_per_share, event.dividend_currency, event.record_date,
              event.payment_date, event.status, event.active, event.updated_at,
              source.source_url, source.source_published_at
       FROM corporate_events AS event
       JOIN corporate_event_instruments AS issuer ON issuer.id = event.instrument_id
       JOIN LATERAL (
         SELECT source_url, source_published_at FROM corporate_event_sources
         WHERE corporate_event_id = event.id ORDER BY source_published_at DESC NULLS LAST LIMIT 1
       ) AS source ON TRUE
       WHERE event.id = $1 AND event.active = TRUE`,
      [correctedEventId],
    );
    assert.equal(publicRows.length, 1);
    const calendar = expandGpwStoredCalendarEvent(publicRows[0], "2026-01-01", "2027-12-31");
    const ical = toIcalMilestones(publicRows[0], "2026-01-01", "2027-12-31");
    assert.deepEqual(calendar.map(({ id, date }) => [id, date]), [[correctedEventId, "2026-10-27"]]);
    assert.deepEqual(ical.map(({ uid, date }) => [uid, date]),
      [[`${correctedEventId}:report@mexo.com.pl`, "2026-10-27"]],
      "public-calendar and ICS converters must use the same corrected persisted date");

    const periodReportId = `fixture-${runId}-period`;
    const periodSourceUrl = `https://fixture.invalid/${runId}/period`;
    const periodTitle = "Harmonogram terminów raportów okresowych za 2026 rok";
    const periodBody = (period) => `${periodTitle}. Raport kwartalny za ${period} kwartał 2026 r. zostanie opublikowany 21 sierpnia 2026 r.`;
    await execute(
      `INSERT INTO espi_reports
        (id, source, source_id, issuer_id, issuer_name, market, source_ticker,
         report_type, published_at, source_title, title, body_text, category,
         source_url, discovered_at, updated_at)
       VALUES ($1, 'PAP_ESPI', $2, $3, $4, 'GPW', $5, 'CURRENT', $6,
         $7, $7, $8, 'OTHER', $9, $10, $10)`,
      [periodReportId, `fixture:period:${runId}`, instrumentId, `Fixture ${ticker}`, ticker,
        publishedAt, periodTitle, periodBody("I"), periodSourceUrl, now.toISOString()],
    );
    const firstPeriod = await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal(firstPeriod.errors, 0);
    const q1Rows = await query(
      `SELECT id, active FROM corporate_events WHERE instrument_id = $1
       AND event_identity = 'QUARTERLY_REPORT:Q1:2026'`, [instrumentId],
    );
    assert.equal(q1Rows.length, 1);
    assert.equal(q1Rows[0].active, true);
    await execute(
      `UPDATE espi_reports SET body_text = $1, published_at = $2,
       source_checked_at = $2, updated_at = $2 WHERE id = $3`,
      [periodBody("II"), new Date(now.getTime() + 120_000).toISOString(), periodReportId],
    );
    const correctedPeriod = await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal(correctedPeriod.errors, 0);
    const periodRows = await query(
      `SELECT event_identity, event_date, active FROM corporate_events
       WHERE instrument_id = $1 AND event_date = '2026-08-21'
         AND event_identity IN ('QUARTERLY_REPORT:Q1:2026', 'QUARTERLY_REPORT:Q2:2026')
       ORDER BY event_identity`, [instrumentId],
    );
    assert.deepEqual(periodRows.map(({ event_identity, active }) => [event_identity, active]), [
      ["QUARTERLY_REPORT:Q1:2026", false],
      ["QUARTERLY_REPORT:Q2:2026", true],
    ], "a corrected fiscal period must retire only the false source-exclusive projection");
    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    const activePeriodRows = await query(
      `SELECT event_identity FROM corporate_events WHERE instrument_id = $1
         AND event_date = '2026-08-21' AND active = TRUE`, [instrumentId],
    );
    assert.deepEqual(activePeriodRows.map(({ event_identity }) => event_identity),
      ["QUARTERLY_REPORT:Q2:2026"], "reprojection must remain idempotent");

    const legacyId = `fixture-${runId}-legacy-label`;
    const legacySourceUrl = `https://fixture.invalid/${runId}/legacy-label-schedule`;
    const legacyReportId = `fixture-${runId}-legacy-label-report`;
    await execute(
      `INSERT INTO corporate_events
        (id, instrument_id, event_type, event_date, event_identity, status, active,
         source_published_at, source_type, source_priority, discovered_at, updated_at)
       VALUES ($1, $2, 'QUARTERLY_REPORT', '2027-04-12', 'QUARTERLY_REPORT::',
         'CONFIRMED', TRUE, $3, 'ISSUER_CURRENT_REPORT', 300, $3, $3)`,
      [legacyId, instrumentId, publishedAt],
    );
    await execute(
      `INSERT INTO corporate_event_sources
        (id, corporate_event_id, source_type, source_url, source_published_at,
         source_priority, discovered_at)
       VALUES ($1, $2, 'ISSUER_CURRENT_REPORT', $3, $4, 300, $4)`,
      [`${legacyId}-source`, legacyId, legacySourceUrl, publishedAt],
    );
    await execute(
      `INSERT INTO espi_reports
        (id, source, source_id, issuer_id, issuer_name, market, source_ticker,
         report_type, published_at, source_title, title, body_text, category,
         source_url, discovered_at, updated_at)
       VALUES ($1, 'PAP_ESPI', $2, $3, $4, 'GPW', $5, 'CURRENT', $6,
         $7, $7, $8, 'OTHER', $9, $10, $10)`,
      [legacyReportId, `fixture:legacy-label:${runId}`, instrumentId,
        `Fixture ${ticker}`, ticker, publishedAt,
        "Harmonogram publikacji raportów okresowych za 2027 rok",
        "Raport kwartalny za I kwartał 2027 roku zostanie opublikowany 12 kwietnia 2027 roku.",
        legacySourceUrl, now.toISOString()],
    );
    const legacySync = await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal(legacySync.errors, 0);
    const enrichedLegacy = await query(
      `SELECT id, event_identity, fiscal_period, fiscal_year, active
       FROM corporate_events WHERE instrument_id = $1 AND event_date = '2027-04-12'`,
      [instrumentId],
    );
    assert.deepEqual(enrichedLegacy.map(({ id, event_identity, fiscal_period, fiscal_year, active }) =>
      [id, event_identity, fiscal_period, Number(fiscal_year), active]),
    [[legacyId, "QUARTERLY_REPORT:Q1:2027", "Q1", 2027, true]],
    "one complete source should enrich a legacy report label without changing its event/ICS ID");
    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    const legacyReplay = await query(
      "SELECT COUNT(*)::int AS count FROM corporate_events WHERE instrument_id = $1 AND event_date = '2027-04-12' AND active = TRUE",
      [instrumentId],
    );
    assert.equal(legacyReplay[0].count, 1, "replaying the source must not duplicate an enriched legacy event");

    const meetingDate = "2026-11-18";
    const meetingReportId = `fixture-${runId}-meeting`;
    const meetingTitle = "Zwołanie Nadzwyczajnego Walnego Zgromadzenia";
    await execute(
      `INSERT INTO espi_reports
        (id, source, source_id, issuer_id, issuer_name, market, source_ticker,
         report_type, published_at, source_title, title, body_text, category,
         source_url, discovered_at, updated_at)
       VALUES ($1, 'PAP_ESPI', $2, $3, $4, 'GPW', $5, 'CURRENT', $6,
         $7, $7, $8, 'GENERAL_MEETING', $9, $10, $10)`,
      [meetingReportId, `fixture:meeting:${runId}`, instrumentId, `Fixture ${ticker}`, ticker,
        publishedAt, meetingTitle,
        `Zarząd Spółki zwołuje Nadzwyczajne Walne Zgromadzenie na dzień 18 listopada 2026 roku o godzinie 10:00.`,
        `https://fixture.invalid/${runId}/meeting`, now.toISOString()],
    );
    const meetingSync = await synchronizeGlobalGeneralMeetings({ refreshSource: false, force: true });
    assert.equal(meetingSync.errors, 0);
    const meetingRows = await query(
      `SELECT id, status, active FROM corporate_events WHERE instrument_id = $1
       AND event_type = 'GENERAL_MEETING' AND event_date = $2`, [instrumentId, meetingDate],
    );
    assert.deepEqual(meetingRows.map(({ status, active }) => [status, active]), [["CONFIRMED", true]]);
    const meetingEventId = meetingRows[0].id;
    const cancellationReportId = `fixture-${runId}-meeting-cancel`;
    const cancellationTitle = "Odwołanie Nadzwyczajnego Walnego Zgromadzenia";
    const cancellationBody = [
      `Fixture ${ticker} (1/2026) ${cancellationTitle}`,
      `Fixture ${ticker} z dnia 18.11.2026 r.`,
      "Data publikacji: 27.10.2026, 08:32",
      `Fixture ${ticker}, w nawiązaniu do raportu bieżącego nr 47/2026 z dnia`,
      "22 października 2026 r., w którym zwołał Nadzwyczajne Walne Zgromadzenie Spółki",
      "na dzień 18 listopada 2026 r., niniejszym informuje o odwołaniu tego Zgromadzenia.",
    ].join("\n");
    await execute(
      `INSERT INTO espi_reports
        (id, source, source_id, issuer_id, issuer_name, market, source_ticker,
         report_type, published_at, source_title, title, body_text, category,
         source_url, discovered_at, updated_at)
       VALUES ($1, 'PAP_ESPI', $2, $3, $4, 'GPW', $5, 'CURRENT', $6,
         $7, $7, $8, 'GENERAL_MEETING', $9, $10, $10)`,
      [cancellationReportId, `fixture:meeting-cancel:${runId}`, instrumentId,
        `Fixture ${ticker}`, ticker, new Date(now.getTime() + 180_000).toISOString(),
        cancellationTitle, cancellationBody, `https://fixture.invalid/${runId}/meeting-cancel`,
        now.toISOString()],
    );
    const cancelledSync = await synchronizeGlobalGeneralMeetings({ refreshSource: false, force: true });
    assert.equal(cancelledSync.errors, 0);
    const cancelledRows = await query(
      `SELECT id, status, active FROM corporate_events WHERE instrument_id = $1
       AND event_type = 'GENERAL_MEETING' AND event_date = $2`, [instrumentId, meetingDate],
    );
    assert.deepEqual(cancelledRows.map(({ id, status, active }) => [id, status, active]),
      [[meetingEventId, "CANCELLED", false]], "cancellation must not create a second meeting");
    const publicMeetings = await getGlobalGeneralMeetings({
      fromDate: "2026-11-01", toDate: "2026-11-30", canonicalKeys: [canonicalKey],
    });
    assert.equal(publicMeetings.length, 0, "the shared active-meeting read model must omit cancellations");
    await synchronizeGlobalGeneralMeetings({ refreshSource: false, force: true });
    const afterMeetingReplay = await query(
      `SELECT id, status, active FROM corporate_events WHERE instrument_id = $1
       AND event_type = 'GENERAL_MEETING' AND event_date = $2`, [instrumentId, meetingDate],
    );
    assert.deepEqual(afterMeetingReplay, cancelledRows,
      "replaying older and newer notices must not resurrect a cancelled meeting");
  } finally {
    await execute("DELETE FROM espi_reports WHERE source_id LIKE $1", [`%${runId}%`]);
    await execute("DELETE FROM corporate_event_instruments WHERE id = $1", [instrumentId]);
    await globalThis.portfelPostgresPool?.end();
    globalThis.portfelPostgresPool = undefined;
    globalThis.portfelSchemaInitialization = undefined;
  }
});

// --- Retirement paths the first contract does not reach (added after the CI run of PR #37) -------------------------
// The test above covers in-place enrichment, a corrected period and a cancelled meeting. The two below cover what the
// document-level reprojection retires: the closing day of a period taken for an appointment (LPP), and a legacy row
// shared by two copies of one notice (gpw.pl + PAP). The announcement date is fixed, not "now", so the outcome does
// not depend on the day the suite runs.

const FIXTURE_PUBLISHED_AT = "2026-01-20T09:00:00.000Z";

const useIsolatedDatabase = async () => {
  const url = new URL(databaseUrl);
  assert.ok(["127.0.0.1", "::1", "localhost"].includes(url.hostname),
    "integration tests may only write to a loopback PostgreSQL instance");
  assert.equal(decodeURIComponent(url.username), "mexo_gpw_test",
    "integration tests require the dedicated mexo_gpw_test role");
  assert.equal(decodeURIComponent(url.pathname.slice(1)), "mexo_gpw_test",
    "integration tests require the dedicated mexo_gpw_test database");
  process.env.DATABASE_URL = databaseUrl;
  await initializeDatabase();
};

const releaseIsolatedDatabase = async (runId, instrumentId) => {
  await execute("DELETE FROM espi_reports WHERE source_id LIKE $1", [`%${runId}%`]);
  await execute("DELETE FROM corporate_event_instruments WHERE id = $1", [instrumentId]);
  await globalThis.portfelPostgresPool?.end();
  globalThis.portfelPostgresPool = undefined;
  globalThis.portfelSchemaInitialization = undefined;
};

const insertFixtureInstrument = (instrumentId, ticker, now) => execute(
  `INSERT INTO corporate_event_instruments
    (id, canonical_key, market, ticker, company_name, created_at, updated_at)
   VALUES ($1, $2, 'GPW', $3, $4, $5, $5)`,
  [instrumentId, `gpw:ticker:${ticker}`, ticker, `Fixture ${ticker}`, now],
);

const insertFixtureReport = ({ id, sourceId, instrumentId, ticker, title, body, sourceUrl, now }) => execute(
  `INSERT INTO espi_reports
    (id, source, source_id, issuer_id, issuer_name, market, source_ticker,
     report_type, published_at, source_title, title, body_text, category,
     source_url, discovered_at, updated_at)
   VALUES ($1, 'PAP_ESPI', $2, $3, $4, 'GPW', $5, 'CURRENT', $6,
     $7, $7, $8, 'OTHER', $9, $10, $10)`,
  [id, sourceId, instrumentId, `Fixture ${ticker}`, ticker, FIXTURE_PUBLISHED_AT, title, body, sourceUrl, now],
);

const insertFixtureRow = async ({ id, instrumentId, type, date, period, year, identity, now, urls }) => {
  await execute(
    `INSERT INTO corporate_events
      (id, instrument_id, event_type, event_date, fiscal_period, fiscal_year, event_identity,
       status, active, source_published_at, source_type, source_priority, discovered_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONFIRMED', TRUE, $8, 'ISSUER_CURRENT_REPORT', 300, $9, $9)`,
    [id, instrumentId, type, date, period, year, identity, FIXTURE_PUBLISHED_AT, now],
  );
  for (const [index, url] of urls.entries()) {
    await execute(
      `INSERT INTO corporate_event_sources
        (id, corporate_event_id, source_type, source_url, source_priority, discovered_at)
       VALUES ($1, $2, 'ISSUER_CURRENT_REPORT', $3, 300, $4)`,
      [`${id}-source-${index}`, id, url, now],
    );
  }
};

test("PostgreSQL: the closing day of a period is retired as an appointment, with a reversible record (LPP)", {
  skip: !databaseUrl,
}, async () => {
  await useIsolatedDatabase();
  const runId = randomUUID();
  const ticker = `LP${runId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const instrumentId = `corporate-event-instrument:gpw:ticker:${ticker}`;
  const now = new Date().toISOString();
  const lpp = gpwWrappedScheduleRows.find((document) => document.id === "gpw:480147");
  assert.ok(lpp, "the LPP notice (financial year February to January) is part of the shared fixtures");
  const staleId = `fixture-${runId}-q4-period-end`;
  const reportId = `fixture-${runId}-lpp`;
  try {
    await insertFixtureInstrument(instrumentId, ticker, now);
    // Projected by an older parser from a page that is not part of the ESPI queue at all.
    await insertFixtureRow({ id: staleId, instrumentId, type: "QUARTERLY_REPORT", date: "2027-01-31", period: "Q4",
      year: 2026, identity: "QUARTERLY_REPORT:Q4:2026", now, urls: [`https://fixture.invalid/${runId}/pap-page`] });
    await insertFixtureReport({ id: reportId, sourceId: `fixture:lpp:${runId}`, instrumentId, ticker,
      title: "Terminy publikacji raportów okresowych w 2026 roku", body: lpp.text,
      sourceUrl: `https://fixture.invalid/${runId}/lpp-espi`, now });

    const first = await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal(first.errors, 0);
    const noticeStatus = await query(
      "SELECT report_schedule_projection_status AS status, report_schedule_review_reasons AS reasons FROM espi_reports WHERE id = $1",
      [reportId],
    );
    assert.deepEqual([noticeStatus[0]?.status, noticeStatus[0]?.reasons], ["SUCCESS", []],
      "the notice itself raises no review item");

    const rows = await query(
      `SELECT id, event_type, event_date, status, active FROM corporate_events
       WHERE instrument_id = $1 ORDER BY event_date`, [instrumentId],
    );
    const stale = rows.find((row) => row.id === staleId);
    assert.deepEqual([stale?.active, stale?.status], [false, "CANCELLED"],
      "Q4 2026 on 31 January 2027 is the last day of that quarter, not a publication date");
    assert.deepEqual(rows.filter((row) => row.active).map((row) => [row.event_type, row.event_date]), [
      ["ANNUAL_REPORT", "2026-03-26"],
      ["QUARTERLY_REPORT", "2026-06-11"],
      ["HALF_YEAR_REPORT", "2026-09-17"],
      ["QUARTERLY_REPORT", "2026-12-03"],
    ]);

    const changes = await query(
      "SELECT reason, previous_row FROM corporate_event_projection_changes WHERE corporate_event_id = $1", [staleId],
    );
    assert.equal(changes.length, 1);
    assert.equal(changes[0].reason, "REPORT_SCHEDULE_REPROJECTION:PERIOD_BOUNDARY_NOT_PUBLICATION");
    assert.equal(changes[0].previous_row.active, true, "the retirement keeps the full previous row, so it is reversible");
    assert.equal(changes[0].previous_row.event_date, "2027-01-31");

    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    const afterReplay = await query(
      `SELECT (SELECT COUNT(*)::int FROM corporate_event_projection_changes WHERE corporate_event_id = $2) AS changes,
              (SELECT COUNT(*)::int FROM corporate_events WHERE instrument_id = $1 AND active = TRUE) AS active`,
      [instrumentId, staleId],
    );
    assert.deepEqual([afterReplay[0].changes, afterReplay[0].active], [1, 4],
      "replaying the notice neither records the retirement twice nor changes the four appointments");
  } finally {
    await releaseIsolatedDatabase(runId, instrumentId);
  }
});

test("PostgreSQL: a legacy row shared by two copies of one notice is retired when both publish the complete identity", {
  skip: !databaseUrl,
}, async () => {
  await useIsolatedDatabase();
  const runId = randomUUID();
  const ticker = `SH${runId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const instrumentId = `corporate-event-instrument:gpw:ticker:${ticker}`;
  const now = new Date().toISOString();
  const urlGpw = `https://fixture.invalid/${runId}/copy-gpw`;
  const urlPap = `https://fixture.invalid/${runId}/copy-pap`;
  const legacyId = `fixture-${runId}-legacy-shared`;
  const title = "Harmonogram publikacji raportów okresowych za 2027 rok";
  const body = "Raport kwartalny za I kwartał 2027 roku zostanie opublikowany 12 kwietnia 2027 roku.";
  try {
    await insertFixtureInstrument(instrumentId, ticker, now);
    // An old row without period and year, linked to both copies: neither copy may enrich it in place.
    await insertFixtureRow({ id: legacyId, instrumentId, type: "QUARTERLY_REPORT", date: "2027-04-12", period: null,
      year: null, identity: "QUARTERLY_REPORT::", now, urls: [urlGpw, urlPap] });
    await insertFixtureReport({ id: `fixture-${runId}-gpw`, sourceId: `fixture:copy-gpw:${runId}`, instrumentId, ticker,
      title, body, sourceUrl: urlGpw, now });
    await insertFixtureReport({ id: `fixture-${runId}-pap`, sourceId: `fixture:copy-pap:${runId}`, instrumentId, ticker,
      title, body, sourceUrl: urlPap, now });

    const first = await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal(first.errors, 0);
    const rows = await query(
      `SELECT id, event_identity, status, active FROM corporate_events
       WHERE instrument_id = $1 AND event_date = '2027-04-12'`, [instrumentId],
    );
    const legacy = rows.find((row) => row.id === legacyId);
    assert.deepEqual([legacy?.active, legacy?.status], [false, "CANCELLED"],
      "every source that stood behind the row now publishes its date under the complete identity");
    assert.deepEqual(rows.filter((row) => row.active).map((row) => row.event_identity), ["QUARTERLY_REPORT:Q1:2027"]);
    const changes = await query(
      "SELECT reason FROM corporate_event_projection_changes WHERE corporate_event_id = $1", [legacyId],
    );
    assert.deepEqual(changes.map((change) => change.reason),
      ["REPORT_SCHEDULE_REPROJECTION:ALL_SOURCES_REPUBLISH_UNDER_OTHER_IDENTITY"]);
    const provenance = await query(
      `SELECT COUNT(DISTINCT source.source_url)::int AS count FROM corporate_event_sources AS source
       JOIN corporate_events AS event ON event.id = source.corporate_event_id
       WHERE event.instrument_id = $1 AND event.active = TRUE AND event.event_date = '2027-04-12'`, [instrumentId],
    );
    assert.equal(provenance[0].count, 2, "the complete row keeps the provenance of both copies");

    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    const afterReplay = await query(
      "SELECT COUNT(*)::int AS count FROM corporate_events WHERE instrument_id = $1 AND event_date = '2027-04-12' AND active = TRUE",
      [instrumentId],
    );
    assert.equal(afterReplay[0].count, 1, "replaying the copies keeps one active row");
  } finally {
    await releaseIsolatedDatabase(runId, instrumentId);
  }
});

// --- Late issuers, formally corrected notices and meetings with a "przeniesienie" agenda (22.11.2026) -----------------
// Real ESPI notices from tests/fixtures/gpw-late-issuer-and-correction-notices-2026-11-22.mjs. Each notice keeps its
// real publication time, so the sync processes them newest first, as it does in production.

const insertNoticeReport = ({ id, sourceId, instrumentId, ticker, notice, sourceUrl, now, category = "OTHER" }) => execute(
  `INSERT INTO espi_reports
    (id, source, source_id, issuer_id, issuer_name, market, source_ticker, report_number, is_correction,
     report_type, published_at, source_title, title, body_text, category, source_url, discovered_at, updated_at)
   VALUES ($1, 'PAP_ESPI', $2, $3, $4, 'GPW', $5, $6, $7, 'CURRENT', $8, $9, $10, $11, $12, $13, $14, $14)`,
  [id, sourceId, instrumentId, `Fixture ${ticker}`, ticker, notice.reportNumber, notice.isCorrection, notice.publishedAt,
    notice.sourceTitle, notice.title, notice.text, category, sourceUrl, now],
);

const insertNoticeRow = async ({ id, instrumentId, type, date, period, year, identity, status, publishedAt, now, urls }) => {
  await execute(
    `INSERT INTO corporate_events
      (id, instrument_id, event_type, event_date, fiscal_period, fiscal_year, event_identity,
       status, active, source_published_at, source_type, source_priority, discovered_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, $9, 'ISSUER_CURRENT_REPORT', 300, $10, $10)`,
    [id, instrumentId, type, date, period, year, identity, status, publishedAt, now],
  );
  for (const [index, url] of urls.entries()) {
    await execute(
      `INSERT INTO corporate_event_sources
        (id, corporate_event_id, source_type, source_url, source_priority, discovered_at)
       VALUES ($1, $2, 'ISSUER_CURRENT_REPORT', $3, 300, $4)`,
      [`${id}-source-${index}`, id, url, now],
    );
  }
};

test("PostgreSQL: a chronically late issuer's change notice moves the stored row and an older notice cannot roll it back (EKO EXPORT)", {
  skip: !databaseUrl,
}, async () => {
  await useIsolatedDatabase();
  const runId = randomUUID();
  const ticker = `EE${runId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const instrumentId = `corporate-event-instrument:gpw:ticker:${ticker}`;
  const now = new Date().toISOString();
  const { eekChange496692: september, eekChange500735: november } = gpwLateIssuerAndCorrectionNotices;
  const septemberUrl = `https://fixture.invalid/${runId}/eex-496692`;
  const novemberUrl = `https://fixture.invalid/${runId}/eex-500735`;
  try {
    await insertFixtureInstrument(instrumentId, ticker, now);
    // The calendar as the September notice (11/2026) left it, before the publication policy held such notices back.
    const stored = [
      ["HALF_YEAR_REPORT", "H1", 2024, "2026-11-06"], ["QUARTERLY_REPORT", "Q3", 2024, "2026-11-20"],
      ["ANNUAL_REPORT", "FY", 2024, "2026-12-30"], ["QUARTERLY_REPORT", "Q1", 2025, "2027-01-22"],
      ["HALF_YEAR_REPORT", "H1", 2025, "2027-02-26"], ["QUARTERLY_REPORT", "Q3", 2025, "2027-03-12"],
      ["ANNUAL_REPORT", "FY", 2025, "2027-04-09"], ["QUARTERLY_REPORT", "Q1", 2026, "2027-04-23"],
      ["HALF_YEAR_REPORT", "H1", 2026, "2027-05-21"], ["QUARTERLY_REPORT", "Q3", 2026, "2027-06-04"],
    ];
    const rowIds = new Map();
    for (const [index, [type, period, year, date]] of stored.entries()) {
      const id = `fixture-${runId}-eex-${index}`;
      rowIds.set(`${period}:${year}`, id);
      await insertNoticeRow({ id, instrumentId, type, date, period, year, identity: `${type}:${period}:${year}`,
        status: "UNKNOWN", publishedAt: september.publishedAt, now, urls: [septemberUrl] });
    }
    await insertNoticeReport({ id: `fixture-${runId}-sep`, sourceId: `fixture:eex-sep:${runId}`, instrumentId, ticker,
      notice: september, sourceUrl: septemberUrl, now });
    await insertNoticeReport({ id: `fixture-${runId}-nov`, sourceId: `fixture:eex-nov:${runId}`, instrumentId, ticker,
      notice: november, sourceUrl: novemberUrl, now });

    const first = await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal(first.errors, 0);
    const rows = await query(
      `SELECT id, event_identity, event_date, status FROM corporate_events
       WHERE instrument_id = $1 AND active = TRUE ORDER BY event_date`, [instrumentId],
    );
    assert.equal(rows.length, 10, "no row is added, whether or not the notice reads a report twice");
    const q3 = rows.find((row) => row.id === rowIds.get("Q3:2024"));
    assert.deepEqual([q3?.event_date, q3?.status], ["2026-11-30", "CHANGED"],
      "12/2026 of 18 November moves Q3 2024 from 20 to 30 November; the label is confirmed by the stored row");
    for (const [type, period, year, date] of stored.filter(([, period, year]) => `${period}:${year}` !== "Q3:2024")) {
      const row = rows.find((candidate) => candidate.id === rowIds.get(`${period}:${year}`));
      assert.equal(row?.event_date, date, `${type} ${period} ${year} keeps the date of the September notice`);
    }
    const history = await query(
      "SELECT previous_event_date, next_event_date FROM corporate_event_history WHERE corporate_event_id = $1", [q3.id]);
    assert.ok(history.some((entry) => entry.previous_event_date === "2026-11-20" && entry.next_event_date === "2026-11-30"),
      "the move is auditable");

    const statuses = await query(
      "SELECT source_id, report_schedule_projection_status AS status, report_schedule_review_reasons AS reasons FROM espi_reports WHERE id = ANY($1::text[])",
      [[`fixture-${runId}-sep`, `fixture-${runId}-nov`]]);
    const novemberStatus = statuses.find((row) => row.source_id.includes("eex-nov"));
    assert.deepEqual([novemberStatus.status, novemberStatus.reasons], ["SUCCESS", []], "the new notice leaves no review item");
    const septemberStatus = statuses.find((row) => row.source_id.includes("eex-sep"));
    const held = septemberStatus.reasons.filter((entry) => entry.published === false);
    // processed after the newer notice, the September one still says Q3 2024 falls on 20 November: it no longer matches
    // the row (now on 30 November) and is held back instead of rolling the date back
    // (the queue has one entry per reason code, so count the events behind the entries)
    assert.deepEqual([...new Set(held.map((entry) => `${entry.eventType}:${entry.fiscalPeriod}:${entry.eventDate}`))],
      ["QUARTERLY_REPORT:Q3:2026-11-20"]);

    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    const replay = await query("SELECT event_date FROM corporate_events WHERE id = $1 AND active = TRUE", [q3.id]);
    assert.equal(replay[0]?.event_date, "2026-11-30", "replaying both notices keeps the newest date");
    const rowsAfterReplay = await query("SELECT COUNT(*)::int AS count FROM corporate_events WHERE instrument_id = $1 AND active = TRUE", [instrumentId]);
    assert.equal(rowsAfterReplay[0].count, 10);
  } finally {
    await releaseIsolatedDatabase(runId, instrumentId);
  }
});

test("PostgreSQL: a notice that a formal correction replaced publishes no typo rows and the ones it created are retired (IDM)", {
  skip: !databaseUrl,
}, async () => {
  await useIsolatedDatabase();
  const runId = randomUUID();
  const ticker = `ID${runId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const instrumentId = `corporate-event-instrument:gpw:ticker:${ticker}`;
  const now = new Date().toISOString();
  const { idmOriginal480804: original, idmCorrection480817: correction } = gpwLateIssuerAndCorrectionNotices;
  const originalUrl = `https://fixture.invalid/${runId}/idm-480804`;
  const correctionUrl = `https://fixture.invalid/${runId}/idm-480817`;
  const activeRows = () => query(
    `SELECT event_type, event_date, event_identity, status FROM corporate_events
     WHERE instrument_id = $1 AND active = TRUE ORDER BY event_date`, [instrumentId],
  );
  try {
    await insertFixtureInstrument(instrumentId, ticker, now);
    // the correction has no `correction_of_report_id` here, as in production: only the shared report number "1/2026" ties them
    await insertNoticeReport({ id: `fixture-${runId}-orig`, sourceId: `fixture:idm-orig:${runId}`, instrumentId, ticker,
      notice: original, sourceUrl: originalUrl, now });
    await insertNoticeReport({ id: `fixture-${runId}-corr`, sourceId: `fixture:idm-corr:${runId}`, instrumentId, ticker,
      notice: correction, sourceUrl: correctionUrl, now });

    const first = await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal(first.errors, 0);
    const expected = [
      ["ANNUAL_REPORT", "2026-04-15", "ANNUAL_REPORT:FY:2025"],
      ["QUARTERLY_REPORT", "2026-05-20", "QUARTERLY_REPORT:Q1:2026"],
      ["HALF_YEAR_REPORT", "2026-09-23", "HALF_YEAR_REPORT:H1:2026"],
      ["QUARTERLY_REPORT", "2026-11-18", "QUARTERLY_REPORT:Q3:2026"],
    ];
    assert.deepEqual((await activeRows()).map((row) => [row.event_type, row.event_date, row.event_identity]), expected,
      "the correction's four reports only: the original's 2025 labels create no row, with or without a year");
    const notices = await query(
      "SELECT source_id, report_schedule_projection_status AS status, report_schedule_review_reasons AS reasons FROM espi_reports WHERE id = ANY($1::text[])",
      [[`fixture-${runId}-orig`, `fixture-${runId}-corr`]]);
    assert.ok(notices.every((row) => row.status === "SUCCESS" && row.reasons.length === 0),
      "neither notice is a review item: the typo is superseded, not pending");

    // the issuer then moved the half-year report to 28 September (notice 497358 of 21 September): the half-year row
    // stands on 28 September, so the original's "H1 on 23 September" has no same-day row left to be folded into
    await execute(
      `UPDATE corporate_events SET event_date = '2026-09-28', status = 'CHANGED', source_published_at = $2
       WHERE instrument_id = $1 AND event_identity = 'HALF_YEAR_REPORT:H1:2026'`,
      [instrumentId, "2026-09-21T17:00:00.000Z"],
    );
    expected[2][1] = "2026-09-28";
    // production's state before this rule: rows the original created from its typo labels, one of them without a year
    const stale = [
      ["stale-q1", "QUARTERLY_REPORT", "Q1", 2025, "2026-05-20", "QUARTERLY_REPORT:Q1:2025"],
      ["stale-h1", "HALF_YEAR_REPORT", "H1", null, "2026-09-23", "HALF_YEAR_REPORT:H1:"],
      ["stale-q3", "QUARTERLY_REPORT", "Q3", 2025, "2026-11-18", "QUARTERLY_REPORT:Q3:2025"],
    ];
    const staleIds = [];
    for (const [name, type, period, year, date, identity] of stale) {
      const id = `fixture-${runId}-${name}`;
      staleIds.push(id);
      await insertNoticeRow({ id, instrumentId, type, date, period, year, identity, status: "UNKNOWN",
        publishedAt: original.publishedAt, now, urls: [originalUrl] });
    }
    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.deepEqual((await activeRows()).map((row) => [row.event_type, row.event_date, row.event_identity]), expected,
      "the three stale rows are gone, the correction's rows stand");
    const changes = await query(
      "SELECT corporate_event_id, reason FROM corporate_event_projection_changes WHERE corporate_event_id = ANY($1::text[]) ORDER BY corporate_event_id",
      [staleIds]);
    assert.deepEqual(changes.map((change) => change.reason),
      staleIds.slice().sort().map(() => "REPORT_SCHEDULE_REPROJECTION:SUPERSEDED_BY_CORRECTION"));
    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal((await activeRows()).length, 4, "replaying both notices changes nothing");
  } finally {
    await releaseIsolatedDatabase(runId, instrumentId);
  }
});

test("PostgreSQL: a convocation whose agenda says 'przeniesienie' becomes a general meeting (Creotech)", {
  skip: !databaseUrl,
}, async () => {
  await useIsolatedDatabase();
  const runId = randomUUID();
  const ticker = `CR${runId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const instrumentId = `corporate-event-instrument:gpw:ticker:${ticker}`;
  const now = new Date().toISOString();
  const { creotechConvocation500040: convocation } = gpwLateIssuerAndCorrectionNotices;
  try {
    await insertFixtureInstrument(instrumentId, ticker, now);
    await insertNoticeReport({ id: `fixture-${runId}-cri`, sourceId: `fixture:cri:${runId}`, instrumentId, ticker,
      notice: convocation, sourceUrl: `https://fixture.invalid/${runId}/cri-500040`, now, category: "GENERAL_MEETING" });
    const sync = await synchronizeGlobalGeneralMeetings({ refreshSource: false, force: true });
    assert.equal(sync.errors, 0);
    const meetings = await query(
      `SELECT event_date, event_time, general_meeting_type, status, active FROM corporate_events
       WHERE instrument_id = $1 AND event_type = 'GENERAL_MEETING'`, [instrumentId]);
    assert.deepEqual(meetings.map((row) => [row.event_date, row.event_time, row.general_meeting_type, row.status, row.active]),
      [["2026-12-01", "12:00", "NWZ", "CONFIRMED", true]]);
    const projection = await query(
      "SELECT corporate_events_projection_status AS status FROM espi_reports WHERE id = $1", [`fixture-${runId}-cri`]);
    assert.equal(projection[0]?.status, "SUCCESS");
  } finally {
    await releaseIsolatedDatabase(runId, instrumentId);
  }
});

// --- An administrator's decision about a report date notice (3.12.2026) -----------------------------------------------
// Made-up notices: dates are counted from today, so the test does not age.

const dayFromNow = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const MONTHS_GENITIVE = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const polishDay = (iso) => {
  const [year, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS_GENITIVE[month - 1]} ${year}`;
};
/** A change notice that names a quarter two years before its new day: the parser holds it for review. */
const heldChangeNotice = ({ oldDate, newDate }) => ({
  reportNumber: "7/2000", isCorrection: false, publishedAt: new Date(Date.now() - 3_600_000).toISOString(),
  sourceTitle: "Zmiana terminu publikacji raportu okresowego", title: "Zmiana terminu publikacji raportu okresowego",
  text: `Zarząd Spółki informuje o zmianie terminu publikacji raportu kwartalnego za III kwartał ${Number(newDate.slice(0, 4)) - 2} roku. ` +
    `Raport, który miał zostać opublikowany w dniu ${polishDay(oldDate)} roku, zostanie opublikowany w dniu ${polishDay(newDate)} roku.`,
});
const noticeState = async (id) => (await query(
  "SELECT report_schedule_projection_status AS status, report_schedule_review_reasons AS reasons FROM espi_reports WHERE id = $1", [id]))[0];
const reportRows = (instrumentId) => query(
  `SELECT id, event_identity, event_date, status FROM corporate_events
   WHERE instrument_id = $1 AND active = TRUE ORDER BY event_date, event_identity`, [instrumentId]);

test("PostgreSQL: an approved notice goes into the calendar at once and every later reading keeps it", {
  skip: !databaseUrl,
}, async () => {
  await useIsolatedDatabase();
  const runId = randomUUID();
  const ticker = `AP${runId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const instrumentId = `corporate-event-instrument:gpw:ticker:${ticker}`;
  const now = new Date().toISOString();
  const noticeId = `fixture-${runId}-held`;
  const sourceUrl = `https://fixture.invalid/${runId}/held-change`;
  const [oldDate, staleDate, newDate, laterDate, newestDate] = [20, 30, 45, 50, 60].map(dayFromNow);
  const fiscalYear = String(Number(newDate.slice(0, 4)) - 1);
  const identity = `QUARTERLY_REPORT:Q3:${fiscalYear}`;
  const staleId = `fixture-${runId}-stale`;
  const otherInstrumentId = `${instrumentId}-OTHER`;
  const otherRowId = `fixture-${runId}-other-row`;
  const approval = (eventDate) => [{ eventType: "QUARTERLY_REPORT", fiscalPeriod: "Q3", fiscalYearLabel: fiscalYear, eventDate }];
  try {
    await insertFixtureInstrument(instrumentId, ticker, now);
    await insertFixtureInstrument(otherInstrumentId, `${ticker}X`, now);
    // An old reading of the same report, stored without its year, and a row of another issuer.
    await insertNoticeRow({ id: staleId, instrumentId, type: "QUARTERLY_REPORT", date: staleDate, period: "Q3", year: null,
      identity: "QUARTERLY_REPORT:Q3:", status: "UNKNOWN", publishedAt: now, now, urls: [`https://fixture.invalid/${runId}/older`] });
    await insertNoticeRow({ id: otherRowId, instrumentId: otherInstrumentId, type: "QUARTERLY_REPORT", date: staleDate, period: "Q3",
      year: null, identity: "QUARTERLY_REPORT:Q3:", status: "UNKNOWN", publishedAt: now, now, urls: [`https://fixture.invalid/${runId}/other`] });
    await insertNoticeReport({ id: noticeId, sourceId: `fixture:approval:${runId}`, instrumentId, ticker,
      notice: heldChangeNotice({ oldDate, newDate }), sourceUrl, now });

    const first = await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal(first.errors, 0);
    assert.equal((await noticeState(noticeId)).status, "REVIEW_REQUIRED", "the parser holds the notice back");
    assert.deepEqual((await reportRows(instrumentId)).map((row) => row.id), [staleId], "nothing new in the calendar");

    const draft = await getReportApprovalDraft(sourceUrl);
    const proposal = draft.proposals.find((entry) => entry.eventDate === newDate);
    assert.ok(proposal && proposal.heldReasons.length > 0, JSON.stringify(draft.proposals));
    assert.ok(draft.notice.noticeDates.includes(newDate));
    assert.deepEqual(draft.calendarRows.map((row) => row.id), [staleId]);
    assert.deepEqual(draft.approvals, []);

    // A row of another issuer cannot be named as replaced, and a refused request changes nothing.
    await assert.rejects(publishReportDates({ sourceUrl, adminId: "fixture-admin", reports: approval(newDate), replaceRowIds: [otherRowId] }),
      (error) => error.status === 400);
    await assert.rejects(publishReportDates({ sourceUrl, adminId: "fixture-admin", reports: [] }), (error) => error.status === 400);
    await assert.rejects(publishReportDates({ sourceUrl: `${sourceUrl}-missing`, adminId: "fixture-admin", reports: approval(newDate) }),
      (error) => error.status === 404);
    assert.deepEqual((await reportRows(instrumentId)).map((row) => row.id), [staleId]);
    assert.equal((await reportRows(otherInstrumentId)).length, 1);

    const result = await publishReportDates({ sourceUrl, adminId: "fixture-admin", reports: approval(newDate), replaceRowIds: [staleId] });
    assert.equal(result.retired, 1);
    assert.equal(result.published.length, 1);
    let rows = await reportRows(instrumentId);
    assert.deepEqual(rows.map((row) => [row.event_identity, row.event_date]), [[identity, newDate]]);
    const rowId = rows[0].id;
    assert.deepEqual(await noticeState(noticeId), { status: "SUCCESS", reasons: [] });
    const sources = await query("SELECT source_url FROM corporate_event_sources WHERE corporate_event_id = $1", [rowId]);
    assert.deepEqual(sources.map((source) => source.source_url), [sourceUrl], "the calendar row links the approved notice");
    const retirement = await query("SELECT reason FROM corporate_event_projection_changes WHERE corporate_event_id = $1", [staleId]);
    assert.deepEqual(retirement.map((entry) => entry.reason), ["ADMIN_REPLACED_BY_APPROVED_DATE"]);

    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    rows = await reportRows(instrumentId);
    assert.deepEqual(rows.map((row) => [row.id, row.event_identity, row.event_date]), [[rowId, identity, newDate]],
      "reading the notice again keeps the approved report and adds nothing");
    assert.deepEqual(await noticeState(noticeId), { status: "SUCCESS", reasons: [] });

    // A mistake is put right by approving again: the same row moves.
    await publishReportDates({ sourceUrl, adminId: "fixture-admin", reports: approval(laterDate) });
    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    rows = await reportRows(instrumentId);
    assert.deepEqual(rows.map((row) => [row.id, row.event_date, row.status]), [[rowId, laterDate, "CHANGED"]]);
    const history = await query(
      "SELECT previous_event_date, next_event_date FROM corporate_event_history WHERE corporate_event_id = $1", [rowId]);
    assert.ok(history.some((entry) => entry.previous_event_date === newDate && entry.next_event_date === laterDate));

    const integrity = await getGpwCalendarIntegrity();
    const listed = integrity.reportChanges.list.find((change) => change.sourceUrl === sourceUrl);
    assert.equal(listed?.approval?.action, "PUBLISH", JSON.stringify(listed));
    assert.deepEqual(listed.approval.reports, [`Q3 ${fiscalYear}: ${laterDate}`]);

    // A newer notice has since moved the report: an approval of the older one is refused as a whole.
    await execute("UPDATE corporate_events SET event_date = $2, status = 'CHANGED', source_published_at = $3 WHERE id = $1",
      [rowId, newestDate, new Date(Date.now() + 86_400_000).toISOString()]);
    await assert.rejects(publishReportDates({ sourceUrl, adminId: "fixture-admin", reports: approval(newDate) }),
      (error) => error.status === 409);
    assert.deepEqual((await reportRows(instrumentId)).map((row) => row.event_date), [newestDate]);
    const kept = await query("SELECT event_date FROM report_date_approvals WHERE espi_report_id = $1", [noticeId]);
    assert.deepEqual(kept.map((row) => row.event_date), [laterDate], "the refused approval is not remembered");
  } finally {
    await execute("DELETE FROM corporate_event_instruments WHERE id = $1", [otherInstrumentId]);
    await releaseIsolatedDatabase(runId, instrumentId);
  }
});

test("PostgreSQL: confirming the calendar closes a held notice and moves nothing", {
  skip: !databaseUrl,
}, async () => {
  await useIsolatedDatabase();
  const runId = randomUUID();
  const ticker = `CF${runId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const instrumentId = `corporate-event-instrument:gpw:ticker:${ticker}`;
  const now = new Date().toISOString();
  const noticeId = `fixture-${runId}-confirm`;
  const sourceUrl = `https://fixture.invalid/${runId}/confirmed-change`;
  const [oldDate, newDate] = [25, 40].map(dayFromNow);
  const fiscalYear = Number(newDate.slice(0, 4)) - 1;
  try {
    await insertFixtureInstrument(instrumentId, ticker, now);
    await insertNoticeRow({ id: `fixture-${runId}-right`, instrumentId, type: "QUARTERLY_REPORT", date: newDate, period: "Q3",
      year: fiscalYear, identity: `QUARTERLY_REPORT:Q3:${fiscalYear}`, status: "CONFIRMED", publishedAt: now, now,
      urls: [`https://fixture.invalid/${runId}/schedule`] });
    await insertNoticeReport({ id: noticeId, sourceId: `fixture:confirm:${runId}`, instrumentId, ticker,
      notice: heldChangeNotice({ oldDate, newDate }), sourceUrl, now });
    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.equal((await noticeState(noticeId)).status, "REVIEW_REQUIRED");
    const before = await reportRows(instrumentId);

    await confirmReportCalendar({ sourceUrl, adminId: "fixture-admin" });
    assert.deepEqual(await noticeState(noticeId), { status: "SUCCESS", reasons: [] });
    assert.deepEqual(await reportRows(instrumentId), before);

    await synchronizeGlobalReportSchedules({ refreshSource: false, force: true });
    assert.deepEqual(await noticeState(noticeId), { status: "SUCCESS", reasons: [] }, "the review item does not come back");
    assert.deepEqual(await reportRows(instrumentId), before);
    const integrity = await getGpwCalendarIntegrity();
    assert.equal(integrity.reportChanges.list.find((change) => change.sourceUrl === sourceUrl)?.approval?.action, "CONFIRM");
  } finally {
    await releaseIsolatedDatabase(runId, instrumentId);
  }
});
