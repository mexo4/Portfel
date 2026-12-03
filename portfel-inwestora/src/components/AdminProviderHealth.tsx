"use client";

import { useState } from "react";
import type { EodhdHealth } from "@/lib/provider-health";

type Result = EodhdHealth & { summary: string };

/** A button that asks the server whether EODHD works there, and says what to do if not. */
export default function AdminProviderHealth() {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const check = async () => {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/provider-health", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Nie udało się sprawdzić.");
      setResult(data.eodhd as Result);
    } catch (checkError) {
      setError(checkError instanceof Error ? checkError.message : "Nie udało się sprawdzić.");
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="panel admin-users-panel" aria-labelledby="provider-health-title">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="eyebrow">Źródła danych</p>
          <h2 className="section-title" id="provider-health-title">EODHD na serwerze</h2>
          <p className="section-copy">Gdy EODHD nie działa, ceny idą z Yahoo, a kursy walut z NBP. Sprawdzenie zużywa dwa zapytania z limitu.</p>
        </div>
        <button type="button" className="ghost-button" onClick={() => void check()} disabled={pending} aria-busy={pending}>
          {pending ? "Sprawdzam…" : "Sprawdź EODHD"}
        </button>
      </div>
      {error ? <p className="field-note field-note-error mt-3" role="alert">{error}</p> : null}
      {result ? (
        <div className="mt-3" role="status">
          <p><strong>{result.summary}</strong></p>
          <p className="field-note">
            Klucz: {result.configured ? "ustawiony" : "brak"} · konto: {result.userStatus ?? "brak odpowiedzi"} · kurs USD/PLN: {result.quoteStatus ?? "brak odpowiedzi"}
            {result.plan ? ` · plan: ${result.plan}` : ""}
            {result.dailyLimit !== null ? ` · zapytania dziś: ${result.requests ?? "?"} / ${result.dailyLimit}` : ""}
          </p>
        </div>
      ) : null}
    </section>
  );
}
