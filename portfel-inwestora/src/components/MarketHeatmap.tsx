"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ResponsiveContainer, Tooltip, Treemap } from "recharts";
import { HeatmapNode, formatHeatPercent, heatColor, HEAT_NEUTRAL } from "@/components/heatmap-tiles";
import { usePortfolioWorkspace } from "@/components/PortfolioWorkspaceContext";
import { fetchMarketHeatmap } from "@/lib/api";
import { MARKET_HEATMAPS, findMarketHeatmap, findTrackedIndex, type MarketHeatmapDefinition, type MarketHeatmapMember, type MarketHeatmapResult } from "@/lib/market-heatmap";
import { createNumberFormat } from "@/lib/regional-format";
import { formatCurrency, formatDate } from "@/lib/utils";

/**
 * A whole index on the heat map: its members sized by their weight, coloured by today's change.
 * An ETF that tracks one of the indices is shown with that index's members.
 */

const DAILY_CAP = 3;
const weightFormat = createNumberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Choice = { definition: MarketHeatmapDefinition; viaFund?: { symbol: string; name: string } };

function MemberTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload?: MarketHeatmapMember }> }) {
  const member = active ? payload?.[0]?.payload : undefined;
  if (!member) return null;
  return (
    <div className="report-tooltip">
      <strong>{member.name}</strong>
      <span>{member.symbol} · {weightFormat.format(member.weight)}% indeksu</span>
      <span>Kurs: {member.price === null ? "brak" : formatCurrency(member.price, member.currency)}</span>
      <span>Dziś: {formatHeatPercent(member.changePercent)}</span>
    </div>
  );
}

export default function MarketHeatmap() {
  const { groupedAssets } = usePortfolioWorkspace();
  // The user's own funds that track an index the map knows, offered next to the indices.
  const trackingFunds = useMemo(() => {
    const funds = new Map<string, Choice>();
    for (const group of groupedAssets) {
      if (group.kind !== "etf") continue;
      const definition = findTrackedIndex(group.name) ?? findMarketHeatmap(group.symbol.replace(/\.[A-Z]+$/, ""));
      if (definition && !funds.has(group.symbol)) funds.set(group.symbol, { definition, viaFund: { symbol: group.symbol, name: group.name } });
    }
    return [...funds.values()];
  }, [groupedAssets]);
  const [choice, setChoice] = useState<Choice>({ definition: MARKET_HEATMAPS[0]! });
  const [query, setQuery] = useState("");
  const [notFound, setNotFound] = useState<string | null>(null);
  const [state, setState] = useState<{ id: string; result: MarketHeatmapResult | null; error: string | null } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const id = choice.definition.id;
    fetchMarketHeatmap(id, controller.signal)
      .then((result) => setState({ id, result, error: null }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ id, result: null, error: error instanceof Error ? error.message : "Nie udało się pobrać składu indeksu." });
      });
    return () => controller.abort();
  }, [choice.definition.id]);

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = query.trim();
    if (!text) return;
    const fund = groupedAssets.find((group) => group.kind === "etf" && [group.symbol, group.symbol.replace(/\.[A-Z]+$/, ""), group.name].some((value) => value.toLocaleLowerCase("pl-PL") === text.toLocaleLowerCase("pl-PL")));
    const fundIndex = fund ? findTrackedIndex(fund.name) : null;
    const definition = fundIndex ?? findMarketHeatmap(text);
    if (!definition) {
      setNotFound(text);
      return;
    }
    setNotFound(null);
    setChoice(fund && fundIndex ? { definition, viaFund: { symbol: fund.symbol, name: fund.name } } : { definition });
  };

  const current = state && state.id === choice.definition.id ? state : null;
  const members = current?.result?.members ?? [];
  const data = useMemo(() => members.map((member) => ({ ...member, size: member.weight, change: member.changePercent, cap: DAILY_CAP })), [members]);
  const priced = members.filter((member) => member.changePercent !== null);
  const pricedWeight = priced.reduce((sum, member) => sum + member.weight, 0);
  const indexChange = pricedWeight > 0 ? priced.reduce((sum, member) => sum + member.weight * member.changePercent!, 0) / pricedWeight : null;
  const isWig = /wig/i.test(notFound ?? "");

  return (
    <>
      <form className="market-heatmap-search mt-3" onSubmit={search} role="search">
        <label className="field">
          <span>Indeks lub ETF</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="np. sp500, us100, nasdaq, dow, VUSA" maxLength={60} />
        </label>
        <button type="submit" className="primary-button">Pokaż</button>
        <div className="market-heatmap-choices" role="group" aria-label="Szybki wybór">
          {MARKET_HEATMAPS.map((definition) => (
            <button key={definition.id} type="button" className="ghost-button" aria-pressed={!choice.viaFund && choice.definition.id === definition.id} onClick={() => { setNotFound(null); setChoice({ definition }); }}>{definition.label}</button>
          ))}
          {trackingFunds.map((fund) => (
            <button key={fund.viaFund!.symbol} type="button" className="ghost-button" aria-pressed={choice.viaFund?.symbol === fund.viaFund!.symbol} title={fund.viaFund!.name} onClick={() => { setNotFound(null); setChoice(fund); }}>{fund.viaFund!.symbol.replace(/\.[A-Z]+$/, "")} (Twój ETF)</button>
          ))}
        </div>
      </form>
      {notFound ? (
        <p className="field-note field-note-error mt-2" role="alert">
          {isWig
            ? "Indeksów GPW (WIG20, mWIG40) na razie nie pokazujemy: dane giełdowe GPW wymagają licencji."
            : `Nie znam „${notFound}”. Mapa zna S&P 500, Nasdaq-100 i Dow Jones oraz ETF-y, które je śledzą (np. SPY, VUSA, CSPX, QQQ, EQQQ, CNDX, DIA).`}
        </p>
      ) : null}

      <h3 className="admin-subtitle mt-3">
        {choice.viaFund ? `${choice.viaFund.symbol.replace(/\.[A-Z]+$/, "")}: skład według indeksu ${choice.definition.label}` : choice.definition.label}
        {indexChange !== null ? <> · <span className={indexChange > 0 ? "tone-positive" : indexChange < 0 ? "tone-negative" : undefined}>{formatHeatPercent(Math.round(indexChange * 100) / 100)}</span> dziś</> : null}
      </h3>
      {!current ? <p className="empty-row mt-2" role="status">Pobieram skład i kursy…</p> : current.error || members.length === 0 ? (
        <p className="empty-row mt-2">{current.error ?? "Brak składu tego indeksu."}</p>
      ) : (
        <>
          <div className="report-heatmap mt-2" role="img" aria-label={`Mapa cieplna ${members.length} spółek indeksu ${choice.definition.label}: wielkość pola to waga w indeksie, kolor to dzisiejsza zmiana ceny.`}>
            <ResponsiveContainer width="100%" height="100%">
              <Treemap data={data} dataKey="size" nameKey="name" isAnimationActive={false} content={<HeatmapNode />}>
                <Tooltip content={<MemberTooltip />} wrapperStyle={{ outline: "none", zIndex: 20 }} />
              </Treemap>
            </ResponsiveContainer>
          </div>
          <div className="report-heat-legend" aria-hidden="true">
            <span>{formatHeatPercent(-DAILY_CAP)} lub mniej</span>
            <i style={{ background: `linear-gradient(90deg, ${heatColor(-DAILY_CAP, DAILY_CAP).fill}, ${HEAT_NEUTRAL}, ${heatColor(DAILY_CAP, DAILY_CAP).fill})` }} />
            <span>{formatHeatPercent(DAILY_CAP)} lub więcej</span>
          </div>
          <p className="field-note">
            {members.length} spółek. Wielkość pola to waga w indeksie: {current.result!.sourceLabel}{current.result!.holdingsDate ? ` z ${formatDate(current.result!.holdingsDate)}` : ""}. Kursy z Yahoo Finance, z opóźnieniem. Zmiana całości to średnia ważona spółek z kursem.
            {choice.viaFund ? ` ${choice.viaFund.name} śledzi ten indeks, więc jego skład jest prawie taki sam; wagi funduszu mogą się nieznacznie różnić.` : ""}
            {" "}Szare pole: brak dzisiejszego notowania.
          </p>
        </>
      )}
    </>
  );
}
