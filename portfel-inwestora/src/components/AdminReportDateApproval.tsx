"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createDateFormat } from "@/lib/regional-format";
import {
  APPROVABLE_REPORTS,
  REVIEW_REASON_LABELS,
  describeApprovedReport,
  getApprovedReports,
  isBeforePeriodEnd,
  type ReportApprovalDraft,
} from "@/lib/report-date-approvals";

type FormRow = { key: number; kind: string; year: string; date: string; held: string[] };

const kindOf = (eventType: string, fiscalPeriod: string) => `${eventType}:${fiscalPeriod}`;
const identityOf = (row: { kind: string; year: string }) => `${row.kind}:${row.year.trim()}`;

const weekdayName = createDateFormat({ weekday: "long", timeZone: "UTC" });

const weekdayOf = (date: string) => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : { name: weekdayName.format(parsed), weekend: [0, 6].includes(parsed.getUTCDay()) };
};

const APPROVAL_EVENT = "mexo:report-approval";

/**
 * The last decision, above the lists: a settled notice moves to another list, which would take a message
 * written next to it along.
 */
export function ReportApprovalNotice() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const listen = (event: Event) => setText((event as CustomEvent<string>).detail);
    window.addEventListener(APPROVAL_EVENT, listen);
    return () => window.removeEventListener(APPROVAL_EVENT, listen);
  }, []);
  return text ? <p className="field-note admin-approval-done" role="status">{text}</p> : null;
}

/**
 * The administrator's answer to one report date notice: publish its dates in the calendar (taken from the
 * parser's reading or typed in), or say that the calendar is right as it stands. Either closes the notice's
 * review items; the decision is kept with the notice on the server.
 */
export default function AdminReportDateApproval({ sourceUrl, issuer, settled = false }: { sourceUrl: string; issuer: string; settled?: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState<ReportApprovalDraft | null>(null);
  const [rows, setRows] = useState<FormRow[]>([]);
  const [replace, setReplace] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const load = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/admin/gpw-report-approvals?url=${encodeURIComponent(sourceUrl)}`);
      const payload = await response.json() as { draft?: ReportApprovalDraft; error?: string };
      if (!response.ok || !payload.draft) throw new Error(payload.error ?? "Nie udało się odczytać komunikatu.");
      const next = payload.draft;
      // The earlier decision comes back as the form's content, so a wrong date is corrected by approving again.
      const earlier = getApprovedReports(next.approvals);
      const start = earlier.length > 0
        ? earlier.map((report) => ({ kind: kindOf(report.eventType, report.fiscalPeriod), year: report.fiscalYearLabel, date: report.eventDate, held: [] as string[] }))
        : next.proposals.map((proposal) => ({ kind: kindOf(proposal.eventType, proposal.fiscalPeriod), year: proposal.fiscalYearLabel, date: proposal.eventDate, held: proposal.heldReasons }));
      const formRows = (start.length > 0 ? start : [{ kind: kindOf("QUARTERLY_REPORT", "Q3"), year: "", date: "", held: [] as string[] }])
        .map((row, index) => ({ ...row, key: index }));
      const identities = new Set(formRows.map(identityOf));
      // Rows that are probably the same report under a wrong reading: no year, or made from this very notice.
      setReplace(next.calendarRows.filter((row) => {
        const kind = kindOf(row.eventType, row.fiscalPeriod ?? "");
        if (!formRows.some((form) => form.kind === kind)) return false;
        if (identities.has(`${kind}:${row.fiscalYearLabel ?? ""}`)) return false;
        return !row.fiscalYearLabel || row.citesNotice;
      }).map((row) => row.id));
      setDraft(next);
      setRows(formRows);
      setOpen(true);
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Nie udało się odczytać komunikatu.", error: true });
    } finally {
      setBusy(false);
    }
  };

  const update = (key: number, patch: Partial<FormRow>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const send = async (body: Record<string, unknown>, doneText: (payload: { published?: string[]; retired?: number }) => string) => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/gpw-report-approvals", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: sourceUrl, ...body }),
      });
      const payload = await response.json() as { error?: string; published?: string[]; retired?: number };
      if (!response.ok) throw new Error(payload.error ?? "Nie udało się zapisać zatwierdzenia.");
      window.dispatchEvent(new CustomEvent(APPROVAL_EVENT, { detail: `${issuer}: ${doneText(payload)}` }));
      setOpen(false);
      router.refresh();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Nie udało się zapisać zatwierdzenia.", error: true });
    } finally {
      setBusy(false);
    }
  };

  const publish = () => {
    const reports = rows.map((row) => {
      const [eventType, fiscalPeriod] = row.kind.split(":");
      return { eventType, fiscalPeriod, fiscalYearLabel: row.year.trim(), eventDate: row.date };
    });
    const retiredRows = draft?.calendarRows.filter((row) => replace.includes(row.id)) ?? [];
    const summary = rows.map((row) => {
      const choice = APPROVABLE_REPORTS.find((report) => kindOf(report.eventType, report.fiscalPeriod) === row.kind);
      return `${choice?.label ?? row.kind} ${row.year}: ${row.date}`;
    }).join("\n");
    const removal = retiredRows.length > 0
      ? `\n\nZniknie z kalendarza:\n${retiredRows.map((row) => `${row.fiscalPeriod ?? "?"} ${row.fiscalYearLabel ?? "bez roku"}: ${row.eventDate}`).join("\n")}`
      : "";
    if (!window.confirm(`Opublikować w kalendarzu GPW dla wszystkich użytkowników?\n\n${summary}${removal}`)) return;
    void send({ action: "publish", reports, replaceRowIds: replace },
      (payload) => `Opublikowano: ${payload.published?.join("; ") ?? ""}${payload.retired ? ` · zdjęto z kalendarza: ${payload.retired}` : ""}.`);
  };

  const confirmCalendar = () => {
    if (!window.confirm("Kalendarz jest poprawny? Żadna data się nie zmieni, a ten komunikat zniknie z listy do sprawdzenia.")) return;
    void send({ action: "confirm" }, () => "Oznaczono jako sprawdzone, kalendarz bez zmian.");
  };

  const textDates = new Set(draft?.notice.noticeDates ?? []);
  const rowsReady = rows.length > 0 && rows.every((row) => /^20\d{2}(\/20\d{2})?$/u.test(row.year.trim()) && /^20\d{2}-\d{2}-\d{2}$/u.test(row.date));

  return (
    <div className="admin-approval">
      {!open ? (
        <button className="ghost-button" type="button" onClick={() => void load()} disabled={busy}>
          {busy ? "Czytam…" : settled ? "Zmień zatwierdzenie" : "Przejrzyj i zatwierdź"}
        </button>
      ) : draft ? (
        <form className="admin-approval-form" onSubmit={(event) => { event.preventDefault(); publish(); }}>
          <p className="field-note">
            Daty, które mają trafić do kalendarza. Sprawdź je z komunikatem: pola są wypełnione tym, co odczytał parser
            {draft.notice.noticeDates.length > 0 ? `; daty w komunikacie: ${draft.notice.noticeDates.join(", ")}` : ""}.
          </p>
          {rows.map((row) => {
            const weekday = weekdayOf(row.date);
            return (
              <fieldset className="admin-approval-row" key={row.key}>
                <label className="field">
                  <span>Raport</span>
                  <select value={row.kind} onChange={(event) => update(row.key, { kind: event.target.value })}>
                    {APPROVABLE_REPORTS.map((report) => (
                      <option key={kindOf(report.eventType, report.fiscalPeriod)} value={kindOf(report.eventType, report.fiscalPeriod)}>{report.label}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Rok raportu</span>
                  <input value={row.year} placeholder="2026" inputMode="numeric" maxLength={9} onChange={(event) => update(row.key, { year: event.target.value })} />
                </label>
                <label className="field">
                  <span>Data publikacji</span>
                  <input type="date" value={row.date} onChange={(event) => update(row.key, { date: event.target.value })} />
                </label>
                {draft.notice.noticeDates.length > 0 ? (
                  <label className="field">
                    <span>Z komunikatu</span>
                    <select value="" onChange={(event) => event.target.value && update(row.key, { date: event.target.value })}>
                      <option value="">wybierz datę</option>
                      {draft.notice.noticeDates.map((date) => <option key={date} value={date}>{date}</option>)}
                    </select>
                  </label>
                ) : null}
                <button className="ghost-button" type="button" onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))} disabled={rows.length === 1}>
                  Usuń
                </button>
                <p className="field-note admin-approval-hint">
                  {weekday ? `${weekday.name}${weekday.weekend ? " (weekend)" : ""}` : ""}
                  {row.date && !textDates.has(row.date) ? " · tej daty nie ma w treści komunikatu" : ""}
                  {isBeforePeriodEnd(row.kind.split(":")[1] ?? "", row.year, row.date) ? " · data przed końcem tego okresu, sprawdź rok" : ""}
                  {row.held.length > 0 ? ` · parser wstrzymał: ${row.held.map((code) => REVIEW_REASON_LABELS[code] ?? code).join(", ")}` : ""}
                </p>
              </fieldset>
            );
          })}
          <button className="ghost-button" type="button" onClick={() => setRows((current) => [...current, { key: Math.max(0, ...current.map((row) => row.key)) + 1, kind: kindOf("QUARTERLY_REPORT", "Q3"), year: current.at(-1)?.year ?? "", date: "", held: [] }])}>
            Dodaj raport
          </button>

          {draft.calendarRows.length > 0 ? (
            <div className="admin-approval-replace">
              <p className="field-note">Wpisy tej spółki w kalendarzu. Zaznaczone znikną po zatwierdzeniu (to stare lub błędne odczyty tego samego raportu); wpis o tym samym roku zmieni datę sam.</p>
              {draft.calendarRows.map((row) => (
                <label key={row.id} className="admin-approval-check">
                  <input type="checkbox" checked={replace.includes(row.id)}
                    onChange={(event) => setReplace((current) => event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id))} />
                  <span className="field-note">
                    {APPROVABLE_REPORTS.find((report) => report.eventType === row.eventType && report.fiscalPeriod === row.fiscalPeriod)?.label ?? row.fiscalPeriod} {row.fiscalYearLabel ?? "bez roku"}: {row.eventDate}
                    {row.citesNotice ? " · z tego komunikatu" : ""}
                  </span>
                </label>
              ))}
            </div>
          ) : null}

          {draft.approvals.length > 0 ? (
            <p className="field-note">
              Wcześniejsze zatwierdzenie ({draft.approvals[0]!.approvedAt.slice(0, 10)}): {draft.approvals[0]!.action === "CONFIRM"
                ? "kalendarz bez zmian"
                : getApprovedReports(draft.approvals).map(describeApprovedReport).join("; ")}.
            </p>
          ) : null}

          <div className="admin-approval-actions">
            <button className="primary-button" type="submit" disabled={busy || !rowsReady}>
              {busy ? "Zapisuję…" : "Zatwierdź i opublikuj w kalendarzu"}
            </button>
            <button className="ghost-button" type="button" onClick={confirmCalendar} disabled={busy}>
              Kalendarz jest poprawny
            </button>
            <button className="ghost-button" type="button" onClick={() => setOpen(false)} disabled={busy}>Zamknij</button>
          </div>
        </form>
      ) : null}
      {message ? <p className={message.error ? "field-note field-note-error" : "field-note"} role="status">{message.text}</p> : null}
    </div>
  );
}
