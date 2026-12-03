"use client";

import { useMemo } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CandleShape } from "@/components/InstrumentCandleChart";
import { AXIS, MAX, MIN, PRICE } from "@/components/instrument-chart-parts";
import { createDateFormat, createNumberFormat } from "@/lib/regional-format";

/**
 * The price through one session (1D, five-minute bars) or through the last week (7D, half-hour bars),
 * as a line or as candles. Bars are placed one after another, so nights and weekends leave no gap.
 * 1D also shows the previous session's close and today's change from it.
 */

export type IntradayBar = { t: number; open: number; high: number; low: number; close: number };
type Row = IntradayBar & { key: string; range: [number, number] };

const time = createDateFormat({ hour: "2-digit", minute: "2-digit" });
const dayAndTime = createDateFormat({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const weekday = createDateFormat({ weekday: "short", day: "numeric" });
const percent = createNumberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The viewer's calendar day of a moment, as a number to compare. */
const localDay = (t: number) => {
  const date = new Date(t);
  return date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate();
};
const signedPercent = (value: number) => `${value > 0 ? "+" : ""}${percent.format(value)}%`;
const toneOf = (value: number) => (value > 0 ? "tone-positive" : value < 0 ? "tone-negative" : undefined);

function IntradayTooltip({ active, label, rows, span, previousClose, formatPrice, candles }: {
  active?: boolean; label?: string | number; rows: Map<string, Row>; span: "1D" | "7D"; previousClose?: number; formatPrice: (value: number) => string; candles: boolean;
}) {
  const row = active ? rows.get(String(label)) : undefined;
  if (!row) return null;
  const change = previousClose ? (row.close / previousClose - 1) * 100 : null;
  return (
    <div className="report-tooltip">
      <strong>{(span === "1D" ? time : dayAndTime).format(row.t)}</strong>
      {candles ? (
        <>
          <span>Otwarcie: {formatPrice(row.open)}</span>
          <span>Najwyższy: {formatPrice(row.high)}</span>
          <span>Najniższy: {formatPrice(row.low)}</span>
          <span>Zamknięcie: {formatPrice(row.close)}</span>
        </>
      ) : <span>Kurs: {formatPrice(row.close)}</span>}
      {change !== null ? <span>Od wczorajszego zamknięcia: <em className={toneOf(change)}>{signedPercent(change)}</em></span> : null}
    </div>
  );
}

export default function InstrumentIntradayChart({ bars, previousClose, span, style, formatPrice, formatAxis, height, isNarrow, ariaLabel }: {
  bars: IntradayBar[];
  previousClose?: number;
  span: "1D" | "7D";
  style: "line" | "candle";
  formatPrice: (value: number) => string;
  formatAxis: (value: number) => string;
  height?: number;
  isNarrow: boolean;
  ariaLabel: string;
}) {
  const rows = useMemo<Row[]>(() => bars.map((bar) => ({ ...bar, key: String(bar.t), range: [bar.low, bar.high] })), [bars]);
  const rowsByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  // 1D: full hours; 7D: the first bar of each day.
  const ticks = useMemo(() => {
    const starts = rows.filter((row, index) => index > 0 && (span === "1D"
      ? new Date(row.t).getHours() !== new Date(rows[index - 1]!.t).getHours()
      : localDay(row.t) !== localDay(rows[index - 1]!.t)));
    const step = Math.max(1, Math.ceil(starts.length / (isNarrow ? 4 : 8)));
    return starts.filter((_, index) => index % step === 0).map((row) => row.key);
  }, [isNarrow, rows, span]);
  if (rows.length === 0) return null;
  const isCandle = style === "candle";
  const max = Math.max(...rows.map((row) => (isCandle ? row.high : row.close)));
  const min = Math.min(...rows.map((row) => (isCandle ? row.low : row.close)));
  const top = Math.max(max, previousClose ?? max);
  const bottom = Math.min(min, previousClose ?? min);
  const padding = (top - bottom || top) * 0.08;
  const last = rows.at(-1)!;
  const change = previousClose ? (last.close / previousClose - 1) * 100 : null;
  return (
    <>
      {change !== null ? (
        <p className="field-note mt-2">
          Ostatni kurs {formatPrice(last.close)} · <span className={toneOf(change)}>{signedPercent(change)}</span> od wczorajszego zamknięcia ({formatPrice(previousClose!)})
        </p>
      ) : null}
      <div className="instrument-chart mt-3" style={height ? { height } : undefined} role="img" aria-label={ariaLabel}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 16, right: 8, bottom: 0, left: 4 }} barCategoryGap="20%">
            <CartesianGrid stroke="rgba(20, 35, 48, 0.08)" strokeDasharray="3 10" vertical={false} />
            <XAxis dataKey="key" type="category" ticks={ticks} interval={0} axisLine={false} tickLine={false} tick={AXIS}
              tickFormatter={(key: string) => (span === "1D" ? time : weekday).format(Number(key))} />
            <YAxis type="number" domain={[bottom - padding, top + padding]} allowDataOverflow axisLine={false} tickLine={false} tick={AXIS} orientation="right" width={64} tickFormatter={formatAxis} />
            <Tooltip content={<IntradayTooltip rows={rowsByKey} span={span} previousClose={previousClose} formatPrice={formatPrice} candles={isCandle} />}
              cursor={{ stroke: "rgba(20, 35, 48, 0.16)", strokeDasharray: "6 8", fill: "transparent" }} wrapperStyle={{ outline: "none", zIndex: 20 }} />
            <ReferenceLine y={max} stroke={MAX} strokeWidth={1} strokeDasharray="2 3" label={{ value: `max ${formatAxis(max)}`, position: "insideTopLeft", fill: MAX, fontSize: 11, fontWeight: 700 }} />
            <ReferenceLine y={min} stroke={MIN} strokeWidth={1} strokeDasharray="2 3" label={{ value: `min ${formatAxis(min)}`, position: "insideBottomLeft", fill: MIN, fontSize: 11, fontWeight: 700 }} />
            {previousClose ? <ReferenceLine y={previousClose} stroke="#8b95a3" strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `wczoraj ${formatAxis(previousClose)}`, position: "insideTopRight", fill: "#5e6975", fontSize: 11, fontWeight: 700 }} /> : null}
            {isCandle
              ? <Bar dataKey="range" shape={<CandleShape />} maxBarSize={10} isAnimationActive={false} name="Kurs" />
              : <Line dataKey="close" type="linear" stroke={PRICE} strokeWidth={2} dot={false} isAnimationActive={false} name="Kurs" />}
            <ReferenceLine y={last.close} stroke="transparent" label={{ value: `ostatni ${formatAxis(last.close)}`, position: "insideBottomRight", fill: PRICE, fontSize: 11, fontWeight: 800 }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}
