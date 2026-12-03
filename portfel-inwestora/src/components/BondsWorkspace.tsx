"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import CashModePanel from "@/components/CashModePanel";
import { usePortfolioWorkspace } from "@/components/PortfolioWorkspaceContext";
import { BOND_ENTRY_PATH, getAssetEntryHref, getLatestLot, type AssetEntrySide } from "@/lib/asset-entry-prefill";
import { createNumberFormat } from "@/lib/regional-format";
import { formatTreasuryBondRedemptionMonth, parseTreasuryBondCode, TREASURY_BOND_TYPE_CONFIG } from "@/lib/treasury-bonds";
import { formatCurrency } from "@/lib/utils";

/**
 * Majątek → Obligacje Skarbowe: the treasury bond form (buy, sell, redeem, swap) and the bonds
 * held. Bonds are entered only here; the add-transaction form has no bond tab.
 */

const quantityFormatter = createNumberFormat({ maximumFractionDigits: 0 });
const percentFormatter = createNumberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
const toneOf = (value: number) => (value > 0.004 ? "tone-positive" : value < -0.004 ? "tone-negative" : "");

/** Series and redemption month read from the code (EDO1236 → EDO, 12/2036); unknown codes show none. */
const describeSeries = (code: string) => {
  try {
    const parsed = parseTreasuryBondCode(code);
    return { label: TREASURY_BOND_TYPE_CONFIG[parsed.type].label, redemption: formatTreasuryBondRedemptionMonth(parsed) };
  } catch {
    return null;
  }
};

/** Opens the form empty, then fills it from the bond named in the address ("Dokup", "Sprzedaj"). */
function BondEntryForm() {
  const workspace = usePortfolioWorkspace();
  const searchParams = useSearchParams();
  const lotId = searchParams.get("walor");
  const targetId = workspace.isAllPortfoliosSelected ? searchParams.get("cel") : null;
  const side: AssetEntrySide = searchParams.get("strona") === "sprzedaj" ? "sell" : "buy";
  const reset = workspace.resetAssetEntryForm;
  const prefill = workspace.prefillAssetEntry;
  useEffect(() => {
    reset("bond");
    return () => reset("asset");
  }, [reset]);
  // Declared after the reset on purpose: the form is cleared first, then filled.
  useEffect(() => {
    prefill({ lotId, targetPortfolioId: targetId, side });
  }, [lotId, prefill, side, targetId]);
  return <><CashModePanel portfolio={workspace.entryTargetPortfolio} context="entry" />{workspace.bondEntryForm}</>;
}

function HeldBonds() {
  const workspace = usePortfolioWorkspace();
  const groups = workspace.groupedAssets.filter((group) => group.kind === "bond");
  const showPortfolio = workspace.isAllPortfoliosSelected;
  return (
    <section className="panel">
      <div className="risk-section-heading">
        <div>
          <p className="eyebrow">{workspace.portfolioScopeLabel}</p>
          <h2 className="section-title">Posiadane obligacje</h2>
        </div>
        <Link href={workspace.getReadHref(BOND_ENTRY_PATH)} prefetch={false} className="ghost-button">Kup obligacje</Link>
      </div>
      {groups.length === 0 ? (
        <p className="empty-row mt-4">Nie masz obligacji skarbowych w tym zakresie.</p>
      ) : (
        <div className="sprint-table-wrap mt-4">
          <table className="portfolio-table sprint-table report-table derivative-table bond-table">
            <thead><tr><th>Obligacja</th>{showPortfolio ? <th>Portfel</th> : null}<th>Wykup</th><th className="num">Ilość</th><th className="num">Wartość</th><th className="num">Wynik</th><th><span className="sr-only">Działania</span></th></tr></thead>
            <tbody>
              {groups.map((group) => {
                const lot = getLatestLot(group.lots);
                const targetId = showPortfolio ? group.portfolioId : undefined;
                const series = describeSeries(group.symbol);
                const hrefFor = (lotId: string, side: AssetEntrySide) => workspace.getReadHref(getAssetEntryHref(lotId, side, targetId, "bond"));
                return (
                  <tr key={`${group.portfolioId ?? ""}|${group.key}`}>
                    <td><strong>{group.symbol}</strong><small className="block">{series?.label ?? group.name}</small></td>
                    {showPortfolio ? <td data-label="Portfel">{workspace.portfolios.find((item) => item.id === group.portfolioId)?.name ?? "—"}</td> : null}
                    <td data-label="Wykup">{series?.redemption ?? "—"}</td>
                    <td className="num" data-label="Ilość">{quantityFormatter.format(group.quantity)} szt.</td>
                    <td className="num" data-label="Wartość">{group.hasCompleteQuote ? formatCurrency(group.marketValueBase, group.baseCurrency) : "—"}</td>
                    <td className={`num ${group.hasCompleteQuote ? toneOf(group.profitLossBase) : ""}`} data-label="Wynik">{group.hasCompleteQuote ? <>{group.profitLossBase > 0 ? "+" : ""}{formatCurrency(group.profitLossBase, group.baseCurrency)}<small className="block">{group.profitLossPercent > 0 ? "+" : ""}{percentFormatter.format(group.profitLossPercent)}%</small></> : "—"}</td>
                    <td className="derivative-actions">{lot ? <><Link href={hrefFor(lot.id, "sell")} prefetch={false} className="ghost-button">Sprzedaj lub wykup</Link><Link href={hrefFor(lot.id, "buy")} prefetch={false} className="ghost-button">Dokup</Link></> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="field-note mt-3">Wartość liczymy z oprocentowania serii i narosłych odsetek, bez opłaty za wcześniejszy wykup i bez podatku.</p>
    </section>
  );
}

export default function BondsWorkspace({ view }: { view: "dodaj" | "posiadane" }) {
  const workspace = usePortfolioWorkspace();
  const count = workspace.groupedAssets.filter((group) => group.kind === "bond").length;
  return (
    <div className="workspace-page">
      {view === "posiadane" ? <HeldBonds /> : (
        <>
          <p className="field-note derivative-intro">
            Polskie obligacje skarbowe EDO, COI i ROS: zakup, sprzedaż, wykup i zamiana na nową serię.{" "}
            <Link href={workspace.getReadHref(`${BOND_ENTRY_PATH}?widok=posiadane`)} prefetch={false}>Posiadane obligacje: {count}</Link>
          </p>
          <BondEntryForm />
        </>
      )}
    </div>
  );
}
