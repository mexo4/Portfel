"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PLAN_DEFINITIONS } from "@/lib/entitlements";
import { FREE_PLAN_PORTFOLIO_LIMIT } from "@/lib/constants";
import { updateSubscriptionPlan } from "@/lib/api";
import type { AuthenticatedUser } from "@/types/portfolio";
import { createNumberFormat } from "@/lib/regional-format";
import styles from "./PricingPlans.module.css";

type PricingPlansProps = {
  account: AuthenticatedUser | null;
  freeLimit: number;
};

const paidPlans = Object.values(PLAN_DEFINITIONS).filter((plan) => plan.pricePln > 0);

const formatPrice = (price: number) => createNumberFormat({
  style: "currency", currency: "PLN", minimumFractionDigits: 2,
}).format(price);

const portfoliosLabel = (count: number) => (count === 1 ? "1 portfel" : count % 10 >= 2 && count % 10 <= 4 && (count < 10 || count > 20) ? `${count} portfele` : `${count} portfeli`);

/**
 * The free beta first: what the free plan gives today. The paid plans below are only the intended
 * prices and portfolio limits; none can be bought.
 */
export default function PricingPlans({ account, freeLimit }: PricingPlansProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isFree = account?.subscriptionPlan === "free";

  const selectFreePlan = async () => {
    if (!account) {
      router.push("/register");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await updateSubscriptionPlan("free");
      router.refresh();
    } catch (planError) {
      setError(planError instanceof Error ? planError.message : "Nie udało się zmienić planu.");
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <section className={styles.beta} aria-labelledby="free-plan-title">
        <div className={styles.betaCopy}>
          <p className={styles.badge}>Darmowa beta</p>
          <h2 id="free-plan-title">Plan Free · 0 zł</h2>
          <p>Mexo jest teraz w darmowej becie. Nie podajesz karty i nic nie płacisz.</p>
          <ul className={styles.features}>
            <li>{portfoliosLabel(FREE_PLAN_PORTFOLIO_LIMIT)}, do {freeLimit} walorów w portfelu</li>
            <li>Transakcje, import z plików biur maklerskich, gotówka i dywidendy</li>
            <li>Wyniki, struktura, ryzyko, mapa cieplna i zestawienia podatkowe</li>
            <li>Majątek: obligacje skarbowe, lokaty, kredyty, nieruchomości</li>
          </ul>
        </div>
        <div className={styles.betaAction}>
          {account ? (
            <button className={styles.primary} type="button" onClick={() => void selectFreePlan()} disabled={pending || isFree}>
              {isFree ? "Masz plan Free" : pending ? "Zapisuję…" : "Przejdź na Free"}
            </button>
          ) : (
            <Link href="/register" className={styles.primary}>Załóż darmowe konto</Link>
          )}
          {account ? <Link href="/app" className={styles.secondaryLink}>Wróć do aplikacji</Link> : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
        </div>
      </section>

      <section className={styles.planned} aria-labelledby="paid-plans-title">
        <h2 id="paid-plans-title">Planowane plany płatne</h2>
        <p className={styles.note}>
          Te plany nie są jeszcze w sprzedaży. Ceny i limity portfeli są wstępne, a zakres funkcji nie jest jeszcze ustalony.
          Zanim jakikolwiek plan stanie się płatny, uprzedzimy o tym e-mailem co najmniej 30 dni wcześniej.
        </p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Plan</th><th>Cena za 30 dni</th><th>Portfele</th></tr></thead>
            <tbody>
              {paidPlans.map((plan) => {
                const portfolios = plan.limits.portfolios.status === "confirmed" ? plan.limits.portfolios.value : null;
                return (
                  <tr key={plan.id} aria-current={account?.subscriptionPlan === plan.id ? "true" : undefined}>
                    <td><strong>{plan.name}</strong>{account?.subscriptionPlan === plan.id ? <small> · Twój plan</small> : null}</td>
                    <td>{formatPrice(plan.pricePln)}</td>
                    <td>{portfolios === null ? "do ustalenia" : `do ${portfoliosLabel(portfolios)}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
