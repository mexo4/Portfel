/** What the calculators start from inside the app: the value of the portfolios in view, in whole złoty. */

const MAX_CALCULATOR_AMOUNT = 100_000_000;

export const getCalculatorStartValue = (portfolioValuePln: number | undefined, fallback: number) =>
  typeof portfolioValuePln === "number" && Number.isFinite(portfolioValuePln) && portfolioValuePln >= 1
    ? Math.min(MAX_CALCULATOR_AMOUNT, Math.round(portfolioValuePln))
    : fallback;

/**
 * The filled part of a slider, drawn as an inline gradient: browsers draw a bare range input very
 * differently, and the app's style sheet removes gradients that are not set on the element itself.
 */
export const getSliderTrack = (value: number, min: number, max: number) => {
  const percent = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return { background: `linear-gradient(to right, var(--accent) ${percent}%, var(--line-strong) ${percent}%)` };
};
