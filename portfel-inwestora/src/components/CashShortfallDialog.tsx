"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { acquireBodyScrollLock } from "@/lib/client/body-scroll-lock";
import type { CashShortfall } from "@/lib/cash-mode";
import { formatCurrency, formatDate } from "@/lib/utils";

export type CashQuestion = {
  portfolioName: string;
  shortfalls: CashShortfall[];
  /** False when the change only removes rows: then there is nothing a deposit should be added for. */
  canDeposit: boolean;
  /** Cash held today in other currencies, which could be exchanged instead. */
  otherBalances: Array<{ currency: string; amount: number }>;
};

/** Asked before a change that would take the cash of a portfolio with cash below zero. */
export default function CashShortfallDialog({ question, onAnswer }: { question: CashQuestion | null; onAnswer: (addDeposit: boolean) => void }) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const isOpen = question !== null;

  useEffect(() => {
    if (!isOpen) return;
    const release = acquireBodyScrollLock(document);
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = window.requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>("button")?.focus());
    return () => {
      window.cancelAnimationFrame(frame);
      release();
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, [isOpen]);

  if (!question || typeof document === "undefined") return null;

  // The focus stays inside the question until it is answered.
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onAnswer(false);
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const buttons = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("button"));
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };

  const several = question.shortfalls.length > 1;
  return createPortal(
    <div className="cash-question-backdrop" role="presentation">
      <section ref={dialogRef} className="cash-question" role="alertdialog" aria-modal="true" aria-labelledby="cash-question-title" aria-describedby="cash-question-text" onKeyDown={handleKeyDown}>
        <h2 id="cash-question-title">Brakuje gotówki</h2>
        <div id="cash-question-text">
          <p>Portfel „{question.portfolioName}” pilnuje gotówki. Po tej zmianie saldo spadłoby poniżej zera:</p>
          <ul>
            {question.shortfalls.map((shortfall) => (
              <li key={shortfall.currency}>
                <strong>brakuje {formatCurrency(shortfall.amount, shortfall.currency)}</strong>
                {" "}(od {formatDate(shortfall.shortOn)}, przed zmianą na rachunku było {formatCurrency(shortfall.balanceBefore, shortfall.currency)})
              </li>
            ))}
          </ul>
          {question.canDeposit ? (
            <p>Możesz dopisać {several ? "brakujące wpłaty" : "brakującą wpłatę"} z datą {formatDate(question.shortfalls.map((item) => item.date).sort()[0]!)} i zapisać zmianę. Wpłatę da się potem poprawić w Gotówce.</p>
          ) : (
            <p>Nie można tego usunąć, bo bez tych pieniędzy późniejsze zakupy lub wypłaty nie mają pokrycia. Najpierw usuń lub popraw je w Operacjach i Gotówce.</p>
          )}
          {question.canDeposit && question.otherBalances.length > 0 ? (
            <p className="field-note">Masz też gotówkę w innej walucie: {question.otherBalances.map((item) => formatCurrency(item.amount, item.currency)).join(", ")}. Jeśli zakup był z tych pieniędzy, anuluj i najpierw zapisz przewalutowanie w Gotówce.</p>
          ) : null}
        </div>
        <div className="cash-question-actions">
          {question.canDeposit ? (
            <>
              <button type="button" className="primary-button" onClick={() => onAnswer(true)}>{several ? "Dodaj wpłaty i zapisz" : `Dodaj wpłatę ${formatCurrency(question.shortfalls[0]!.amount, question.shortfalls[0]!.currency)} i zapisz`}</button>
              <button type="button" className="ghost-button" onClick={() => onAnswer(false)}>Anuluj</button>
            </>
          ) : (
            <button type="button" className="primary-button" onClick={() => onAnswer(false)}>Rozumiem</button>
          )}
        </div>
      </section>
    </div>,
    document.body
  );
}
