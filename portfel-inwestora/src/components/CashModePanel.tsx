"use client";

import { useState } from "react";
import { usePortfolioWorkspace } from "@/components/PortfolioWorkspaceContext";
import { CASH_MODE_DESCRIPTIONS, CASH_MODE_LABELS, findHistoricalShortfalls, getCashMode } from "@/lib/cash-mode";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { InvestmentPortfolio } from "@/types/portfolio";

/** The two choices, as cards with what each one means. */
export function CashModeChoice({ value, onChange, disabled = false, name }: { value: "tracked" | "off" | null; onChange: (value: "tracked" | "off") => void; disabled?: boolean; name: string }) {
  return (
    <div className="cash-mode-choice" role="radiogroup" aria-label="Jak portfel traktuje gotówkę">
      {(["tracked", "off"] as const).map((mode) => (
        <label key={mode} className={value === mode ? "is-active" : undefined}>
          <input type="radio" name={name} checked={value === mode} disabled={disabled} onChange={() => onChange(mode)} />
          <span><strong>{CASH_MODE_LABELS[mode]}</strong><small>{CASH_MODE_DESCRIPTIONS[mode]}</small></span>
        </label>
      ))}
    </div>
  );
}

/**
 * What the cash mode of one portfolio asks for right now: a choice for a portfolio from before the
 * choice existed, a note for one without cash, and missing deposits for one with cash whose
 * history runs below zero (after an import, for example). Nothing otherwise.
 */
export default function CashModePanel({ portfolio, context }: { portfolio: InvestmentPortfolio | null | undefined; context: "cash" | "entry" }) {
  const workspace = usePortfolioWorkspace();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!portfolio) return null;
  const mode = getCashMode(portfolio);

  const run = async (action: () => Promise<void>) => {
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Nie udało się zapisać. Spróbuj ponownie.");
    } finally {
      setPending(false);
    }
  };

  if (mode === "unset") {
    return (
      <section className="panel cash-mode-panel" aria-label="Tryb gotówki">
        <h2 className="section-title">Czy portfel „{portfolio.name}” ma pilnować gotówki?</h2>
        <p className="field-note">Dopóki nie wybierzesz, działa jak dotąd. Wybór możesz zmienić w Portfelach; zapisanych operacji nie zmienia.</p>
        <CashModeChoice name={`cash-mode-${portfolio.id}`} value={null} disabled={pending} onChange={(next) => { void run(() => workspace.onSetCashMode(portfolio.id, next)); }} />
        {error ? <p className="field-note field-note-error" role="alert">{error}</p> : null}
      </section>
    );
  }

  if (mode === "off") {
    return context === "cash" ? (
      <p className="risk-inline-notice" role="note">Portfel „{portfolio.name}” działa bez gotówki, więc salda są równe zero. Zakup liczy się jak wpłata, a sprzedaż i dywidenda jak wypłata. Wpisane wpłaty i wypłaty zostają na liście, ale nie są liczone. Tryb zmienisz w Portfelach.</p>
    ) : null;
  }

  const missing = findHistoricalShortfalls(portfolio.operations ?? []);
  if (missing.length === 0) return null;
  const totals = new Map<string, number>();
  missing.forEach((item) => totals.set(item.currency, (totals.get(item.currency) ?? 0) + item.amount));
  const sum = Array.from(totals, ([currency, amount]) => formatCurrency(amount, currency)).join(", ");
  return (
    <section className="panel cash-mode-panel" aria-label="Brakujące wpłaty">
      <h2 className="section-title">W portfelu „{portfolio.name}” brakuje wpłat</h2>
      <p className="field-note">Od {formatDate(missing[0]!.date)} gotówka spada poniżej zera. Tak bywa po imporcie niepełnej historii. Możesz zaimportować brakujące operacje albo dopisać wpłaty z dat, w których zabrakło pieniędzy: {missing.length}, razem {sum}.</p>
      <div className="sprint-action-row">
        <button type="button" className="ghost-button" disabled={pending} onClick={() => { void run(() => workspace.onAddMissingDeposits(portfolio.id)); }}>{pending ? "Zapisuję…" : "Dopisz brakujące wpłaty"}</button>
      </div>
      {error ? <p className="field-note field-note-error" role="alert">{error}</p> : null}
    </section>
  );
}
