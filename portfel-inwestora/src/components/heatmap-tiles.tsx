"use client";

import { createNumberFormat } from "@/lib/regional-format";

/** The tiles both heat maps share: the portfolio's holdings and the watched companies. */

export const HEAT_NEUTRAL = "#e7e1d7";

const percentFormatter = createNumberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const formatHeatPercent = (value: number | null) => (value === null ? "—" : `${value > 0 ? "+" : ""}${percentFormatter.format(value)}%`);

/** Gray at zero, deeper green or red with the size of the move, full at `cap` percent. */
export const heatColor = (value: number | null, cap: number) => {
  if (value === null) return { fill: HEAT_NEUTRAL, text: "#142330" };
  const intensity = Math.min(1, Math.abs(value) / cap);
  const [r, g, b] = value >= 0 ? [8, 118, 87] : [180, 35, 24];
  const [nr, ng, nb] = [231, 225, 215];
  const mix = (from: number, to: number) => Math.round(from + (to - from) * (0.18 + 0.82 * intensity));
  return { fill: `rgb(${mix(nr, r)}, ${mix(ng, g)}, ${mix(nb, b)})`, text: intensity > 0.45 ? "#ffffff" : "#142330" };
};

// Treemap passes the cell size as `value`, so the colour value travels as `change`.
type TreemapNodeProps = { x?: number; y?: number; width?: number; height?: number; symbol?: string; name?: string; change?: number | null; cap?: number; depth?: number };

export function HeatmapNode(props: TreemapNodeProps) {
  const { x = 0, y = 0, width = 0, height = 0, symbol, change = null, cap = 3, depth } = props;
  if (depth === 0 || width <= 0 || height <= 0) return null;
  const color = heatColor(change, cap);
  const showSymbol = width > 46 && height > 26;
  const showValue = width > 56 && height > 42;
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={6} fill={color.fill} stroke="#fffdf8" strokeWidth={2} />
      {showSymbol ? (
        <text x={x + width / 2} y={y + height / 2 - (showValue ? 7 : 0)} textAnchor="middle" dominantBaseline="middle" fill={color.text} fontSize={Math.min(16, Math.max(11, width / 7))} fontWeight={800}>
          {(symbol ?? "").replace(/\.(PL|WA|US|DE|UK|L)$/i, "")}
        </text>
      ) : null}
      {showValue ? (
        <text x={x + width / 2} y={y + height / 2 + 11} textAnchor="middle" dominantBaseline="middle" fill={color.text} fontSize={11} fontWeight={700}>
          {formatHeatPercent(change)}
        </text>
      ) : null}
    </g>
  );
}
