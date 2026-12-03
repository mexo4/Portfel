"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import CashModePanel from "@/components/CashModePanel";
import { usePortfolioWorkspace } from "@/components/PortfolioWorkspaceContext";
import { ENTRY_VARIANT_PATHS, getAssetEntryHref, getEntryVariant, getLatestLot, type AssetEntrySide, type EntryVariant } from "@/lib/asset-entry-prefill";
import { formatUnitPrice, getCfdFigures, getQuantityUnit } from "@/lib/cfd";
import { createNumberFormat } from "@/lib/regional-format";
import { formatCurrency } from "@/lib/utils";

/**
 * The pages of CFD (also on currency pairs) and of short sales: a transaction form of their own
 * and the open positions of that kind, each with its actions.
 */

type DerivativeVariant = Exclude<EntryVariant, "asset" | "bond">;

const quantityFormatter = createNumberFormat({ maximumFractionDigits: 6 });
const percentFormatter = createNumberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
const toneOf = (value: number) => (value > 0.004 ? "tone-positive" : value < -0.004 ? "tone-negative" : "");

const TEXTS: Record<DerivativeVariant, { intro: string; empty: string; open: string; close: string; add: string; priceNote: string }> = {
  cfd: {
    intro: "CFD to kontrakt na różnicę kursu, także na pary walutowe (forex). Do portfela liczy się tylko jego wynik: nie płacisz za cały kontrakt.",
    empty: "Nie masz otwartych pozycji CFD.",
    open: "Otwarte pozycje CFD",
    close: "Zamknij",
    add: "Dołóż",
    priceNote: "Kursy z publicznych notowań pobieramy dla par walutowych, a dla indeksów, surowców, metali, kryptowalut i akcji wtedy, gdy zgadzają się z cenami Twoich transakcji. Mogą różnić się od cen brokera o spread. Dla pozostałych CFD kurs pochodzi z zaimportowanego pliku albo z ceny wpisanej ręcznie w Pozycjach.",
  },
  short: {
    intro: "Krótka sprzedaż to sprzedaż pożyczonych walorów z zamiarem ich odkupu. Zarabiasz, gdy kurs spada. Do portfela liczy się tylko wynik.",
    empty: "Nie masz otwartych krótkich pozycji.",
    open: "Otwarte krótkie pozycje",
    close: "Odkup",
    add: "Sprzedaj więcej",
    priceNote: "CFD z kierunkiem Short są też na stronie Forex / CFD. Wartość depozytu i koszt pożyczenia walorów nie są liczone automatycznie.",
  },
};

/** Opens the form of this page empty, then fills it from the position named in the address. */
function EntryForm({ variant }: { variant: DerivativeVariant }) {
  const workspace = usePortfolioWorkspace();
  const searchParams = useSearchParams();
  const lotId = searchParams.get("walor");
  const targetId = workspace.isAllPortfoliosSelected ? searchParams.get("cel") : null;
  const side: AssetEntrySide = searchParams.get("strona") === "sprzedaj" ? "sell" : "buy";
  const reset = workspace.resetAssetEntryForm;
  const prefill = workspace.prefillAssetEntry;
  useEffect(() => {
    reset(variant);
    return () => reset("asset");
  }, [reset, variant]);
  // Declared after the reset on purpose: the form is cleared first, then filled.
  useEffect(() => {
    prefill({ lotId, targetPortfolioId: targetId, side });
  }, [lotId, prefill, side, targetId]);
  return <><CashModePanel portfolio={workspace.entryTargetPortfolio} context="entry" />{workspace.entryForm}</>;
}

/** A short CFD is both a CFD and a short position, so both pages list it. */
const isListedOn = (variant: DerivativeVariant, group: { kind: string; instrumentType?: string; positionDirection?: string }) =>
  getEntryVariant(group) === variant || (variant === "short" && group.positionDirection === "SHORT");

function OpenPositions({ variant }: { variant: DerivativeVariant }) {
  const workspace = usePortfolioWorkspace();
  const groups = workspace.groupedAssets.filter((group) => isListedOn(variant, group));
  const texts = TEXTS[variant];
  const showPortfolio = workspace.isAllPortfoliosSelected;
  // A CFD is closed and added to on its own form, whichever page lists it.
  const showKind = variant === "short" && groups.some((group) => getEntryVariant(group) === "cfd");
  return (
    <section className="panel">
      <div className="risk-section-heading">
        <div>
          <p className="eyebrow">{workspace.portfolioScopeLabel}</p>
          <h2 className="section-title">{texts.open}</h2>
        </div>
        {variant === "cfd" ? <Link href={workspace.getReadHref("/analytics/closed")} prefetch={false} className="ghost-button">Zamknięte pozycje</Link> : null}
      </div>
      {groups.length === 0 ? (
        <p className="empty-row mt-4">{texts.empty}</p>
      ) : (
        <div className="sprint-table-wrap mt-4">
          <table className="portfolio-table sprint-table report-table derivative-table">
            <thead><tr><th>Walor</th>{showPortfolio ? <th>Portfel</th> : null}{variant === "cfd" ? <th>Kierunek</th> : null}{showKind ? <th>Rodzaj</th> : null}<th className="num">{variant === "cfd" ? "Wolumen" : "Ilość"}</th><th className="num">Cena otwarcia</th><th className="num">Kurs</th><th className="num">Wynik</th><th><span className="sr-only">Działania</span></th></tr></thead>
            <tbody>
              {groups.map((group) => {
                const lot = getLatestLot(group.lots);
                const targetId = showPortfolio ? group.portfolioId : undefined;
                const rowVariant: DerivativeVariant = getEntryVariant(group) === "cfd" ? "cfd" : "short";
                const isCfdRow = rowVariant === "cfd";
                const hrefFor = (lotId: string, side: AssetEntrySide) => workspace.getReadHref(getAssetEntryHref(lotId, side, targetId, rowVariant));
                // On the deposit in the portfolio currency, so a currency move since opening shows.
                const percent = isCfdRow ? group.marginReturnPercent ?? getCfdFigures(group.lots).returnOnMarginPercent ?? group.profitLossPercent : group.profitLossPercent;
                const price = group.currentUnitPrice ?? group.latestUnitPrice;
                return (
                  <tr key={`${group.portfolioId ?? ""}|${group.key}`}>
                    <td><strong>{group.name}</strong><small className="block">{group.symbol}</small></td>
                    {showPortfolio ? <td data-label="Portfel">{workspace.portfolios.find((item) => item.id === group.portfolioId)?.name ?? "—"}</td> : null}
                    {variant === "cfd" ? <td data-label="Kierunek">{group.positionDirection === "SHORT" ? "Short" : "Long"}</td> : null}
                    {showKind ? <td data-label="Rodzaj">{isCfdRow ? "CFD" : "Walory"}</td> : null}
                    <td className="num" data-label={variant === "cfd" ? "Wolumen" : "Ilość"}>{quantityFormatter.format(group.quantity)} {getQuantityUnit(group.quantity, isCfdRow)}</td>
                    <td className="num" data-label="Cena otwarcia">{formatUnitPrice(group.averagePurchasePrice, group.averagePurchasePriceCurrency, group)}</td>
                    <td className="num" data-label="Kurs">{price ? formatUnitPrice(price, group.marketCurrency, group) : "brak kursu"}</td>
                    <td className={`num ${group.hasCompleteQuote ? toneOf(group.profitLossBase) : ""}`} data-label="Wynik">{group.hasCompleteQuote ? <>{group.profitLossBase > 0 ? "+" : ""}{formatCurrency(group.profitLossBase, group.baseCurrency)}<small className="block">{percent > 0 ? "+" : ""}{percentFormatter.format(percent)}%{isCfdRow && getCfdFigures(group.lots).returnOnMarginPercent !== null ? " od depozytu" : ""}</small></> : "—"}</td>
                    <td className="derivative-actions">{lot ? <><Link href={hrefFor(lot.id, "sell")} prefetch={false} className="ghost-button">{TEXTS[rowVariant].close}</Link><Link href={hrefFor(lot.id, "buy")} prefetch={false} className="ghost-button">{TEXTS[rowVariant].add}</Link></> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="field-note mt-3">{texts.priceNote}</p>
    </section>
  );
}

export default function DerivativeWorkspace({ variant, view }: { variant: DerivativeVariant; view: "dodaj" | "otwarte" }) {
  const workspace = usePortfolioWorkspace();
  const count = workspace.groupedAssets.filter((group) => isListedOn(variant, group)).length;
  return (
    <div className="workspace-page">
      {view === "otwarte" ? <OpenPositions variant={variant} /> : (
        <>
          <p className="field-note derivative-intro">
            {TEXTS[variant].intro}{" "}
            <Link href={workspace.getReadHref(`${ENTRY_VARIANT_PATHS[variant]}?widok=otwarte`)} prefetch={false}>{TEXTS[variant].open}: {count}</Link>
          </p>
          <EntryForm variant={variant} />
        </>
      )}
    </div>
  );
}
