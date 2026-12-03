import type { Metadata } from "next";
import Link from "next/link";
import PublicToolShell, { PublicInvite } from "@/components/PublicToolShell";
import FireCalculator from "./FireCalculator";
import styles from "./page.module.css";

const SITE_URL = "https://mexo.com.pl";
const PAGE_PATH = "/narzedzia/kalkulator-fire";

export const metadata: Metadata = {
  title: "Kalkulator FIRE | Mexo",
  description:
    "Sprawdź, jaki kapitał może być potrzebny do finansowej niezależności i jak zmieniają go wydatki, oszczędności, inflacja oraz SWR.",
  alternates: { canonical: `${SITE_URL}${PAGE_PATH}` },
  openGraph: {
    title: "Kalkulator FIRE | Mexo",
    description:
      "Zbuduj własny scenariusz drogi do niezależności finansowej — bez obietnic, z jasnymi założeniami.",
    url: `${SITE_URL}${PAGE_PATH}`,
    siteName: "Mexo",
    locale: "pl_PL",
    type: "website",
  },
};

const faq = [
  {
    question: "Czym jest FIRE?",
    answer:
      "FIRE to skrót od Financial Independence, Retire Early — finansowej niezależności, przy której kapitał może pokrywać koszty życia bez konieczności pracy zarobkowej.",
  },
  {
    question: "Jak kalkulator wylicza cel FIRE?",
    answer:
      "Cel FIRE to roczne wydatki podzielone przez wybraną bezpieczną stopę wypłaty (SWR). Przy SWR 4% oznacza to 25-krotność rocznych wydatków.",
  },
  {
    question: "Czy zasada 4% jest gwarancją?",
    answer:
      "Nie. To historyczna reguła orientacyjna, a nie gwarancja bezpieczeństwa. Ryzyko kolejności stóp zwrotu, podatki, opłaty i zmiany stylu życia mogą zmienić rzeczywisty wynik.",
  },
  {
    question: "Po co uwzględniać inflację?",
    answer:
      "W trybie realnym kalkulator przelicza stopę zwrotu na wartość po inflacji i utrzymuje cel w dzisiejszych złotych. Dzięki temu łatwiej ocenić przyszłą siłę nabywczą kapitału.",
  },
  {
    question: "Czy wynik oznacza konkretną datę emerytury?",
    answer:
      "Nie. To scenariusz matematyczny oparty na stałych założeniach. Rzeczywista droga będzie zmienna, dlatego warto regularnie aktualizować wydatki, wpłaty i przyjęte parametry.",
  },
];

export default function FireCalculatorPage() {
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };

  return (
    <PublicToolShell
      active="fire"
      title="Kalkulator FIRE"
      lead="Zobacz, jak wydatki, regularne inwestowanie i czas mogą przybliżyć Cię do finansowej niezależności. To scenariusz, nie obietnica daty."
      help={{
        description: "Liczy kapitał potrzebny do finansowej niezależności i czas, w jakim da się go zebrać przy stałych założeniach.",
        points: [
          "Zmień wydatki, wpłaty, stopę zwrotu, inflację i SWR: wynik liczy się od razu.",
          "W trybie wartości realnych kwoty są w dzisiejszych złotych.",
          "Podatki, prowizje i zmiany kursów walut nie są uwzględnione.",
        ],
      }}
      note="Kalkulator ma charakter informacyjny i nie stanowi rekomendacji inwestycyjnej."
    >
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />

      <FireCalculator />

      <div className={styles.explain}>
        <section className={styles.methodology} aria-labelledby="methodology-title">
          <h2 id="methodology-title">Jak liczymy</h2>
          <div className={styles.methodologyCopy}>
            <p>
              Cel FIRE to roczne wydatki podzielone przez bezpieczną stopę wypłaty.
              Projekcja korzysta z miesięcznego składania kapitału i regularnej wpłaty
              na koniec każdego miesiąca.
            </p>
            <p>
              W trybie realnym stopa zwrotu jest korygowana o inflację, dzięki czemu
              zarówno cel, jak i wartości na wykresie można czytać w dzisiejszych złotych.
            </p>
          </div>
        </section>

        <section className={styles.drivers} aria-labelledby="drivers-title">
          <h2 id="drivers-title">Co najbardziej przyspiesza drogę?</h2>
          <ol className={styles.driverList}>
            <li><h3>Wydatki</h3><p>Każda stała złotówka mniej zwiększa oszczędności i obniża docelowy kapitał jednocześnie.</p></li>
            <li><h3>Stopa oszczędności</h3><p>Regularna wpłata buduje bazę szybciej niż jednorazowe zrywy i daje efekt procentu składanego.</p></li>
            <li><h3>Założona stopa</h3><p>Niewielka różnica w stopie mocno zmienia długi scenariusz, dlatego nie traktuj jej jak gwarancji.</p></li>
            <li><h3>Czas</h3><p>Najdłużej pracują pieniądze, które są w portfelu od początku. Cierpliwość jest częścią planu.</p></li>
          </ol>
        </section>

        <aside className={styles.limits} aria-labelledby="limits-title">
          <h2 id="limits-title">Rzeczywista droga nie jest gładką linią.</h2>
          <p>
            Kalkulator nie modeluje kolejności stóp zwrotu, podatków, prowizji,
            zmian kursów walut ani nagłych zmian wydatków. Wynik ma pomóc rozmawiać
            o założeniach i budować plan, a nie zastępować decyzję inwestycyjną.
          </p>
        </aside>

        <section className={styles.faqSection} aria-labelledby="faq-title">
          <h2 id="faq-title">Najczęstsze pytania</h2>
          <div className={styles.faqList}>
            {faq.map((item) => (
              <details key={item.question} className={styles.faqItem}>
                <summary><span>{item.question}</span><span className={styles.faqPlus} aria-hidden="true">+</span></summary>
                <p>{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
      </div>

      <PublicInvite title="Potem obserwuj prawdziwy portfel" text="Pozycje, transakcje, gotówka, dywidendy i wynik w jednym miejscu.">
        <Link href="/narzedzia/procent-skladany">Procent składany</Link>
        <Link href="/kalendarz-gpw">Kalendarz GPW</Link>
      </PublicInvite>
    </PublicToolShell>
  );
}
