"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  OKI_SAVINGS_EXEMPTION_PLN,
  OKI_TOTAL_EXEMPTION_PLN,
  isOkiChosenGroup,
  type OkiHoldingBasis,
  type OkiHoldingGroup,
  type OkiSimulationResult,
  type OkiSimulationRow,
} from "@/lib/oki-simulation";
import { OFFICIAL_ACCOUNT_RULE_SOURCES } from "@/lib/portfolio-account-rules";
import { createNumberFormat } from "@/lib/regional-format";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { InvestmentPortfolio } from "@/types/portfolio";

const OVERRIDES_STORAGE_KEY = "mexo.oki-groups.v1";

const pln = (value: number) => formatCurrency(value, "PLN");
const tone = (value: number) => (value > 0 ? "tone-positive" : value < 0 ? "tone-negative" : undefined);
const percentFormat = createNumberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 3 });
const percent = (value: number) => `${percentFormat.format(value)}%`;

const GROUP_LABELS: Record<OkiHoldingGroup, string> = {
  INVESTMENT: "Limit 100 000 zł",
  SAVINGS: "Limit 25 000 zł",
  NON_EXEMPT: "Bez zwolnienia",
  NOT_ALLOWED: "Nie można trzymać na OKI",
};

const BASIS_LABELS: Record<OkiHoldingBasis, string> = {
  "treasury-bond": "Detaliczne obligacje skarbowe",
  "polish-company": "Spółka z polskim ISIN, więc z kapitałem w złotych",
  "foreign-company": "Spółka zagraniczna (zagraniczny ISIN)",
  "foreign-listing": "Notowanie spoza GPW i bez ISIN, więc zakładamy spółkę zagraniczną",
  "unknown-company": "Nie znamy ISIN. Zwolnienie przysługuje spółkom z kapitałem w złotych",
  fund: "Fundusz liczy się do limitu, gdy co najmniej 70% jego aktywów to polskie aktywa w złotych. Tego nie możemy sprawdzić",
  etc: "ETC to papier dłużny spoza listy zwolnień",
  crypto: "Kryptowalut nie można trzymać na OKI, więc pomijamy je po obu stronach",
  derivative: "CFD i krótkiej sprzedaży nie można trzymać na OKI, więc pomijamy je po obu stronach",
};

const readStoredOverrides = (): Record<string, string> => {
  try {
    const stored = JSON.parse(window.localStorage.getItem(OVERRIDES_STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, string] => isOkiChosenGroup(entry[1])));
  } catch {
    return {};
  }
};

const describeDifference = (value: number) =>
  value > 0 ? `OKI tańsze o ${pln(value)}` : value < 0 ? `Belka tańsza o ${pln(-value)}` : "Tyle samo";

function TaxTooltip({ active, label, payload }: { active?: boolean; label?: string | number; payload?: ReadonlyArray<{ dataKey?: unknown; name?: unknown; value?: unknown; color?: string }> }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="report-tooltip">
      <strong>{label}</strong>
      {payload.map((item) => (
        <span key={String(item.dataKey)}><i className="report-tooltip-swatch" style={{ background: item.color }} />{String(item.name)}: {pln(Number(item.value))}</span>
      ))}
    </div>
  );
}

function ChartLegend() {
  return (
    <ul className="oki-legend" aria-label="Serie na wykresie">
      <li><i style={{ background: "var(--oki-belka)" }} aria-hidden="true" />Podatek Belki</li>
      <li><i style={{ background: "var(--oki-oki)" }} aria-hidden="true" />Podatek OKI</li>
    </ul>
  );
}

function TaxCharts({ rows }: { rows: OkiSimulationRow[] }) {
  const axis = createNumberFormat({ maximumFractionDigits: 0 });
  const data = rows.map((row) => ({
    year: String(row.year),
    belka: row.belkaPln,
    oki: row.okiPln,
    cumulativeBelka: row.cumulativeBelkaPln,
    cumulativeOki: row.cumulativeOkiPln,
  }));
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" />
      <XAxis dataKey="year" axisLine={false} tickLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} />
      <YAxis axisLine={false} tickLine={false} width={64} tick={{ fill: "var(--muted)", fontSize: 11 }} tickFormatter={(value: number) => axis.format(value)} />
    </>
  );
  return (
    <div className="oki-charts">
      <section className="panel">
        <h3 className="section-title">Podatek w poszczególnych latach</h3>
        <ChartLegend />
        <div className="oki-chart" role="img" aria-label="Podatek Belki i podatek OKI w poszczególnych latach. Kwoty są w tabeli wyżej.">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 480, height: 260 }}>
            <BarChart data={data} margin={{ top: 12, right: 8, left: 0, bottom: 2 }} barGap={2}>
              {axes}
              <Tooltip content={<TaxTooltip />} cursor={{ fill: "var(--line)", opacity: 0.35 }} wrapperStyle={{ outline: "none", zIndex: 20 }} />
              <Bar dataKey="belka" name="Podatek Belki" fill="var(--oki-belka)" radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
              <Bar dataKey="oki" name="Podatek OKI" fill="var(--oki-oki)" radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="panel">
        <h3 className="section-title">Podatek narastająco</h3>
        <ChartLegend />
        <div className="oki-chart" role="img" aria-label="Podatek Belki i podatek OKI narastająco. Kwoty są w tabeli wyżej.">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 480, height: 260 }}>
            <LineChart data={data} margin={{ top: 12, right: 8, left: 0, bottom: 2 }}>
              {axes}
              <Tooltip content={<TaxTooltip />} wrapperStyle={{ outline: "none", zIndex: 20 }} />
              <Line dataKey="cumulativeBelka" name="Podatek Belki" stroke="var(--oki-belka)" strokeWidth={2} dot={{ r: 4 }} isAnimationActive={false} />
              <Line dataKey="cumulativeOki" name="Podatek OKI" stroke="var(--oki-oki)" strokeWidth={2} dot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}

function YearDetails({ row }: { row: OkiSimulationRow }) {
  return (
    <div className="tax-transaction-details">
      <p>
        <strong>Belka:</strong> akcje i fundusze {pln(row.belka.securitiesPln)}
        {row.belka.lossDeductedPln > 0 ? ` (po odliczeniu straty ${pln(row.belka.lossDeductedPln)})` : ""}, dywidendy {pln(row.belka.dividendsPln)}, odsetki {pln(row.belka.interestPln)}, obligacje {pln(row.belka.bondsPln)}.
      </p>
      <p>
        <strong>OKI:</strong> średnia wartość do limitu 100 000 zł to {pln(row.oki.averageInvestmentPln)}, do limitu 25 000 zł to {pln(row.oki.averageSavingsPln)}, a bez zwolnienia {pln(row.oki.averageNonExemptPln)}.
        Zwolnione {pln(row.oki.exemptPln)}, opodatkowane {pln(row.oki.taxableBasePln)}, stawka {percent(row.ratePercent)}
        {row.rateBasis === "statute" ? " (z ustawy)" : ` (19% stopy ${percent(row.referenceRatePercent ?? 0)} z 31 października ${row.year - 1})`}.
      </p>
      {row.notAllowedValuePln !== 0 ? <p>W wartości portfela jest {pln(row.notAllowedValuePln)}, których nie można trzymać na OKI. Nie liczymy od nich żadnego z podatków.</p> : null}
    </div>
  );
}

export default function OkiSimulationWorkspace({ portfolios, scopeLabel }: { portfolios: InvestmentPortfolio[]; scopeLabel: string }) {
  const portfolioIds = useMemo(() => portfolios.map((portfolio) => portfolio.id).join(","), [portfolios]);
  // The stored choices are read only in the browser, before the first request.
  const [overrides, setOverrides] = useState<Record<string, string> | null>(null);
  const [simulation, setSimulation] = useState<OkiSimulationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [expanded, setExpanded] = useState<number | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOverrides(readStoredOverrides());
  }, []);

  useEffect(() => {
    if (overrides === null) return;
    const controller = new AbortController();
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await fetch("/api/oki-simulation", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ portfolioIds: portfolioIds.split(",").filter(Boolean), overrides }),
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = (await response.json()) as { simulation?: OkiSimulationResult; error?: string };
        if (!response.ok || !payload.simulation) throw new Error(payload.error || "Nie udało się policzyć symulacji.");
        setSimulation(payload.simulation);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setSimulation(null);
        setError(loadError instanceof Error ? loadError.message : "Nie udało się policzyć symulacji.");
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [portfolioIds, overrides]);

  const chooseGroup = (key: string, group: string, defaultGroup: OkiHoldingGroup) => {
    const next = { ...(overrides ?? {}) };
    if (group === defaultGroup) delete next[key];
    else next[key] = group;
    try {
      window.localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // The choice still applies until the page is closed.
    }
    setOverrides(next);
  };

  const rows = simulation?.rows ?? [];
  const adjustableCount = simulation?.holdings.filter((holding) => holding.adjustable).length ?? 0;
  const unexempt = simulation?.holdings.filter((holding) => holding.group === "NON_EXEMPT").map((holding) => holding.symbol) ?? [];

  return (
    <div className="tax-report oki-report">
      <section className="panel">
        <div className="risk-section-heading">
          <div>
            <p className="eyebrow">Symulacja · {scopeLabel}</p>
            <h2 className="section-title">Gdyby te portfele były na OKI</h2>
          </div>
        </div>
        <p className="risk-inline-notice mt-4">
          Na OKI od 2027 roku nie płaci się podatku Belki, tylko coroczny podatek od wartości aktywów, także w roku ze stratą.
          Zwolnienie do {pln(OKI_TOTAL_EXEMPTION_PLN)} nie obejmuje wszystkiego: tylko aktywa wymienione w ustawie, np. akcje spółek z kapitałem w złotych i złote na koncie.
          Akcje zagraniczne i typowe zagraniczne ETF-y są opodatkowane od pierwszej złotówki (art. 23 i 26).
          Lata przed 2027 są hipotetyczne. To symulacja, a nie rozliczenie podatkowe ani porada.
        </p>
        {isLoading ? <p className="field-note mt-3" role="status">Liczę historię portfeli dzień po dniu. Przy długiej historii trwa to chwilę…</p> : null}
        {error ? <p className="field-note-error mt-3" role="alert">{error}</p> : null}
        {simulation && simulation.warnings.length > 0 ? (
          <details className="instrument-trades mt-3">
            <summary>Uwagi do danych ({simulation.warnings.length})</summary>
            <ul className="tax-method-list mt-2">{simulation.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </details>
        ) : null}
      </section>

      {simulation && rows.length === 0 ? (
        <section className="panel"><p className="empty-row">W wybranych portfelach nie ma historii do policzenia{simulation.excludedPortfolios.length ? " (IKE i IKZE pomijamy)" : ""}.</p></section>
      ) : null}

      {simulation && rows.length > 0 ? (
        <>
          <section className="panel" aria-busy={isLoading}>
            <div className="risk-metric-grid risk-metric-grid-four">
              <article className="risk-metric-card"><div className="risk-metric-label"><span>Podatek Belki razem</span></div><strong>{pln(simulation.totals.belkaPln)}</strong><small>{rows[0].year}–{rows.at(-1)!.year}</small></article>
              <article className="risk-metric-card"><div className="risk-metric-label"><span>Podatek OKI razem</span></div><strong>{pln(simulation.totals.okiPln)}</strong><small>{rows[0].year}–{rows.at(-1)!.year}</small></article>
              <article className="risk-metric-card"><div className="risk-metric-label"><span>Różnica</span></div><strong className={tone(simulation.totals.differencePln)}>{pln(simulation.totals.differencePln)}</strong><small>{describeDifference(simulation.totals.differencePln)}</small></article>
              <article className="risk-metric-card"><div className="risk-metric-label"><span>Stawka OKI w 2027</span></div><strong>{percent(0.85)}</strong><small>Od nadwyżki ponad zwolnienie</small></article>
            </div>
            <div className="sprint-table-wrap mt-4">
              <table className="portfolio-table sprint-table tax-table oki-table">
                <thead>
                  <tr>
                    <th>Rok</th>
                    <th className="num">Wartość portfela</th>
                    <th className="num">Zysk w roku</th>
                    <th className="num">Podatek Belki</th>
                    <th className="num">Podatek OKI</th>
                    <th className="num">Różnica</th>
                    <th className="num">Belka narastająco</th>
                    <th className="num">OKI narastająco</th>
                    <th className="num">Stawka OKI</th>
                    <th><span className="sr-only">Szczegóły</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const isOpen = expanded === row.year;
                    return (
                      <Fragment key={row.year}>
                        <tr>
                          <td><strong>{row.year}</strong>{row.isPartial ? <small className="block">do dziś</small> : row.isHypothetical ? <small className="block">hipotetycznie</small> : null}</td>
                          <td className="num" data-label="Wartość portfela">{pln(row.valuePln)}</td>
                          <td className={`num ${tone(row.profitPln) ?? ""}`} data-label="Zysk w roku">{pln(row.profitPln)}</td>
                          <td className="num" data-label="Podatek Belki">{pln(row.belkaPln)}</td>
                          <td className="num" data-label="Podatek OKI">{pln(row.okiPln)}</td>
                          <td className={`num ${tone(row.differencePln) ?? ""}`} data-label="Różnica">{pln(row.differencePln)}</td>
                          <td className="num" data-label="Belka narastająco">{pln(row.cumulativeBelkaPln)}</td>
                          <td className="num" data-label="OKI narastająco">{pln(row.cumulativeOkiPln)}</td>
                          <td className="num" data-label="Stawka OKI">{percent(row.ratePercent)}</td>
                          <td><button type="button" className="ghost-button" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : row.year)}>{isOpen ? "Zwiń" : "Jak policzono"}</button></td>
                        </tr>
                        {isOpen ? <tr className="closed-detail-row"><td colSpan={10}><YearDetails row={row} /></td></tr> : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="field-note mt-3">Różnica powyżej zera oznacza, że w tym roku OKI byłoby tańsze.</p>
            {unexempt.length > 0 ? (
              <p className="field-note mt-2">
                Bez zwolnienia, czyli opodatkowane od pierwszej złotówki, liczymy: {unexempt.slice(0, 8).join(", ")}{unexempt.length > 8 ? ` i ${unexempt.length - 8} innych` : ""}, a także gotówkę w obcych walutach. Powód przy każdym walorze jest w tabeli na dole.
              </p>
            ) : null}
            {simulation.unrealized.gainPln !== 0 || simulation.unrealized.skippedPositions > 0 ? (
              <p className="risk-inline-notice mt-3">
                Gdyby dziś sprzedać wszystkie akcje i fundusze po ostatnich pobranych kursach (zysk według PIT: {pln(simulation.unrealized.gainPln)}), podatek Belki za ten rok {simulation.unrealized.belkaPln >= 0 ? `byłby wyższy o ${pln(simulation.unrealized.belkaPln)}` : `byłby niższy o ${pln(-simulation.unrealized.belkaPln)}`}. Na OKI sprzedaż nie zmienia podatku. W tabeli liczy się tylko to, co już sprzedano.
                {simulation.unrealized.skippedPositions > 0 ? ` Pozycje bez aktualnego kursu: ${simulation.unrealized.skippedPositions}.` : ""}
              </p>
            ) : null}
          </section>

          <TaxCharts rows={rows} />

          <section className="panel">
            <div className="risk-section-heading">
              <div>
                <p className="eyebrow">Zwolnienie</p>
                <h2 className="section-title">Do której grupy trafiły walory</h2>
              </div>
            </div>
            {adjustableCount > 0 ? <p className="field-note mt-3">Przy walorach, których nie możemy sprawdzić, grupę wybierasz sam(a). Domyślnie liczymy je bez zwolnienia, a wybór pamiętamy w tej przeglądarce.</p> : null}
            <div className="sprint-table-wrap mt-3">
              <table className="portfolio-table sprint-table tax-table oki-holdings-table">
                <thead><tr><th>Walor</th><th>Grupa</th><th>Dlaczego</th></tr></thead>
                <tbody>
                  {simulation.holdings.map((holding) => (
                    <tr key={holding.key}>
                      <td><strong>{holding.name}</strong><small className="block">{holding.symbol}{simulation.includedPortfolios.length > 1 ? ` · ${holding.portfolioNames.join(", ")}` : ""}</small></td>
                      <td data-label="Grupa">
                        {holding.adjustable ? (
                          <select aria-label={`Grupa dla ${holding.name}`} value={holding.group} disabled={isLoading} onChange={(event) => chooseGroup(holding.key, event.target.value, holding.defaultGroup)}>
                            <option value="NON_EXEMPT">{GROUP_LABELS.NON_EXEMPT}</option>
                            <option value="INVESTMENT">{GROUP_LABELS.INVESTMENT}</option>
                            <option value="SAVINGS">{GROUP_LABELS.SAVINGS}</option>
                          </select>
                        ) : GROUP_LABELS[holding.group]}
                      </td>
                      <td data-label="Dlaczego">{BASIS_LABELS[holding.basis]}.</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}

      {simulation ? (
        <section className="panel">
          <div className="risk-section-heading">
            <div>
              <p className="eyebrow">Zakres i metoda</p>
              <h2 className="section-title">Założenia</h2>
            </div>
          </div>
          <ul className="tax-method-list mt-4">
            <li>Każdy portfel traktujemy jak osobne konto OKI. Dla każdego liczymy średnią z dziennych wartości z dni, w których istniał, a potem je sumujemy (art. 23).</li>
            <li>Zwolnienie to {pln(OKI_TOTAL_EXEMPTION_PLN)}, w tym najwyżej {pln(OKI_SAVINGS_EXEMPTION_PLN)} na obligacje skarbowe i oszczędności (art. 26). Od 2030 roku kwoty mają rosnąć z inflacją; tu są stałe.</li>
            <li>Stawka na 2027 rok to {percent(0.85)} (art. 43). Za inne lata liczymy ją wzorem z art. 25: 19% stopy referencyjnej NBP z 31 października poprzedniego roku, nie mniej niż {percent(0.1)}, zaokrąglone w dół.</li>
            <li>Gotówka w złotych liczy się do limitu 100 000 zł, a w innych walutach nie ma zwolnienia. Lokat i kont oszczędnościowych z Majątku nie wliczamy.</li>
            <li>Belkę liczymy metodą PIT-38 (FIFO, kursy NBP). Stratę odliczamy przez 5 kolejnych lat, ale znamy tylko straty zapisane w Mexo. Dochodzi 19% od dywidend (minus podatek pobrany za granicą), od odsetek i od obligacji.</li>
            <li>Podatek pobrany za granicą od dywidend płacisz także na OKI, więc nie jest częścią różnicy.</li>
            <li>Opłat konta OKI i różnic w ofercie brokerów nie uwzględniamy.</li>
            {simulation.excludedPortfolios.length > 0 ? <li>Pominięte portfele IKE i IKZE: {simulation.excludedPortfolios.join(", ")}.</li> : null}
          </ul>
          <p className="field-note mt-3">Stan na {formatDate(new Date().toISOString().slice(0, 10))}. <a className="auth-link" href={OFFICIAL_ACCOUNT_RULE_SOURCES.okiAct} target="_blank" rel="noreferrer">Tekst ustawy (Dz.U. 2026 poz. 1098)</a></p>
        </section>
      ) : null}
    </div>
  );
}
