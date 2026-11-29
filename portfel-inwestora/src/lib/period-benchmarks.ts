import { CORE_BENCHMARKS, createPortfolioBenchmarkDefinition } from "@/lib/benchmark-search";
import { DEPOSIT_BENCHMARK, INFLATION_BENCHMARK } from "@/lib/synthetic-benchmarks";
import type { PortfolioBenchmarkDefinition } from "@/types/portfolio";

/** The benchmarks the periods page always offers, whichever portfolios are shown. */
export const BUILT_IN_PERIOD_BENCHMARKS: readonly PortfolioBenchmarkDefinition[] = [
  INFLATION_BENCHMARK,
  DEPOSIT_BENCHMARK,
  ...CORE_BENCHMARKS.map((benchmark) => createPortfolioBenchmarkDefinition(benchmark, "stock-international")),
];

/** The "no benchmark" choice, which differs from never having chosen. */
export const NO_PERIOD_BENCHMARK = "none";

/** The portfolio's own benchmarks first, then the built-in ones, each once. */
export const listPeriodBenchmarkOptions = (saved: readonly PortfolioBenchmarkDefinition[]) =>
  Array.from(new Map([...saved, ...BUILT_IN_PERIOD_BENCHMARKS].map((benchmark) => [benchmark.id, benchmark] as const)).values());

/**
 * What the periods table is compared with. Someone who never chose sees the portfolio's own
 * benchmark, if it has one; a stored choice that is no longer offered falls back the same way.
 */
export const resolvePeriodBenchmark = (choice: string | null, saved: readonly PortfolioBenchmarkDefinition[]) => {
  if (choice === NO_PERIOD_BENCHMARK) return undefined;
  return listPeriodBenchmarkOptions(saved).find((benchmark) => benchmark.id === choice) ?? saved[0];
};
