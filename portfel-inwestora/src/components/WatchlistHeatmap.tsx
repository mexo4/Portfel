"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ResponsiveContainer, Tooltip, Treemap } from "recharts";
import { HeatmapNode, formatHeatPercent, heatColor, HEAT_NEUTRAL } from "@/components/heatmap-tiles";
import { usePortfolioWorkspace } from "@/components/PortfolioWorkspaceContext";
import { fetchQuotePreview } from "@/lib/api";
import { buildWatchlistHeatmapCells, type WatchlistHeatmapCell } from "@/lib/portfolio-reports";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { AssetQuote } from "@/types/portfolio";

/** Quotes are asked one company at a time, a few together, so a long list does not flood the sources. */
const MAX_WATCHED = 60;
const AT_ONCE = 4;
const DAILY_CAP = 3;

function WatchlistTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload?: WatchlistHeatmapCell }> }) {
  const cell = active ? payload?.[0]?.payload : undefined;
  if (!cell) return null;
  return (
    <div className="report-tooltip">
      <strong>{cell.name}</strong>
      <span>{cell.symbol}</span>
      <span>Kurs: {cell.price === null ? "brak" : formatCurrency(cell.price, cell.currency)}{cell.priceDate ? ` (${formatDate(cell.priceDate)})` : ""}</span>
      <span>Dziś: {formatHeatPercent(cell.dailyChangePercent)}</span>
    </div>
  );
}

export default function WatchlistHeatmap() {
  const { watchlistItems, isWatchlistLoading, watchlistReadError, getReadHref } = usePortfolioWorkspace();
  const items = useMemo(() => watchlistItems.slice(0, MAX_WATCHED), [watchlistItems]);
  const itemKeys = items.map((item) => item.canonicalKey).join("|");
  const [loaded, setLoaded] = useState<{ keys: string; quotes: Map<string, AssetQuote | null> } | null>(null);

  useEffect(() => {
    let isCancelled = false;
    const load = async () => {
      const quotes = new Map<string, AssetQuote | null>();
      for (let start = 0; start < items.length && !isCancelled; start += AT_ONCE) {
        await Promise.all(items.slice(start, start + AT_ONCE).map(async (item) => {
          quotes.set(item.canonicalKey, await fetchQuotePreview({
            symbol: item.symbol,
            kind: "stock",
            marketCurrency: item.marketCurrency,
            provider: item.provider ?? "catalog",
            providerId: item.providerId,
          }));
        }));
      }
      if (!isCancelled) setLoaded({ keys: itemKeys, quotes });
    };
    void load();
    return () => {
      isCancelled = true;
    };
  }, [itemKeys, items]);

  const isLoading = isWatchlistLoading || (items.length > 0 && loaded?.keys !== itemKeys);
  const cells = useMemo(() => buildWatchlistHeatmapCells(items, loaded?.quotes ?? new Map()), [items, loaded]);
  const data = useMemo(() => cells.map((cell) => ({ ...cell, size: 1, change: cell.dailyChangePercent, cap: DAILY_CAP })), [cells]);

  if (watchlistReadError) return <p className="empty-row mt-4">Nie udało się pobrać obserwowanych spółek. Spróbuj ponownie później.</p>;
  if (isLoading) return <p className="empty-row mt-4" role="status">Pobieram kursy obserwowanych spółek…</p>;
  if (cells.length === 0) {
    return (
      <p className="empty-row mt-4">
        Nie obserwujesz jeszcze żadnej spółki. <Link className="auth-link" href={getReadHref("/market/watchlist")}>Dodaj je w Obserwowanych</Link>.
      </p>
    );
  }

  return (
    <>
      <div className="report-heatmap mt-4" role="img" aria-label={`Mapa cieplna ${cells.length} obserwowanych spółek: kolor to dzisiejsza zmiana ceny.`}>
        <ResponsiveContainer width="100%" height="100%">
          <Treemap data={data} dataKey="size" nameKey="symbol" isAnimationActive={false} content={<HeatmapNode />}>
            <Tooltip content={<WatchlistTooltip />} wrapperStyle={{ outline: "none", zIndex: 20 }} />
          </Treemap>
        </ResponsiveContainer>
      </div>
      <div className="report-heat-legend" aria-hidden="true">
        <span>{formatHeatPercent(-DAILY_CAP)} lub mniej</span>
        <i style={{ background: `linear-gradient(90deg, ${heatColor(-DAILY_CAP, DAILY_CAP).fill}, ${HEAT_NEUTRAL}, ${heatColor(DAILY_CAP, DAILY_CAP).fill})` }} />
        <span>{formatHeatPercent(DAILY_CAP)} lub więcej</span>
      </div>
      <p className="field-note">
        Pola są równe, bo tych spółek nie liczymy jako pozycji. Obserwować można spółki z GPW. Szare pole: brak dzisiejszego notowania.
        {watchlistItems.length > MAX_WATCHED ? ` Pokazujemy pierwsze ${MAX_WATCHED} z ${watchlistItems.length}.` : ""}
      </p>
    </>
  );
}
