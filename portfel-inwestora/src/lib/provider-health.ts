/** What the EODHD check on the server found, without the key. */
export type EodhdHealth = {
  configured: boolean;
  /** HTTP status of EODHD's account endpoint, null for a network error or timeout. */
  userStatus: number | null;
  /** HTTP status of a real-time USD/PLN quote. */
  quoteStatus: number | null;
  plan: string | null;
  requests: number | null;
  dailyLimit: number | null;
  quoteWorks: boolean;
};

/** One sentence for the operator: what is wrong and what to do. */
export const describeEodhdHealth = (health: EodhdHealth) => {
  if (!health.configured) return "Na serwerze nie ma klucza EODHD_API_KEY. Dodaj go do .env.production i uruchom ponownie aplikację.";
  if (health.userStatus === null && health.quoteStatus === null) return "EODHD nie odpowiada (błąd sieci albo przekroczony czas). Ceny i kursy idą z Yahoo i NBP.";
  if (health.userStatus === 401 || health.userStatus === 403 || health.quoteStatus === 401) return "EODHD odrzuca klucz (nieważny albo wygasła subskrypcja). Sprawdź konto na eodhd.com i klucz w .env.production.";
  if (health.userStatus === 402 || health.quoteStatus === 402 || health.userStatus === 429 || health.quoteStatus === 429 ||
    (health.requests !== null && health.dailyLimit !== null && health.dailyLimit > 0 && health.requests >= health.dailyLimit)) {
    return `Wyczerpany dzienny limit EODHD${health.dailyLimit ? ` (${health.dailyLimit} zapytań)` : ""}. Limit odnawia się następnego dnia; przy stałym ruchu potrzebny jest wyższy plan.`;
  }
  if (health.quoteWorks) return `EODHD działa${health.plan ? ` (plan ${health.plan}` : ""}${health.plan && health.dailyLimit ? `, dziś ${health.requests ?? "?"} z ${health.dailyLimit} zapytań)` : health.plan ? ")" : ""}.`;
  return `EODHD odpowiada, ale nie daje kursu USD/PLN w czasie rzeczywistym (kod ${health.quoteStatus ?? "brak"})${health.plan ? `; plan ${health.plan} może nie obejmować walut` : ""}. Kursy walut idą z NBP.`;
};
