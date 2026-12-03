import Image from "next/image";
import Link from "next/link";
import PublicLegalLinks from "@/components/PublicLegalLinks";
import { getCurrentAccountData } from "@/lib/server/auth";
import styles from "./home.module.css";

/**
 * The start page, in the look of the app behind the sign-in (nowy-wyglad.css): the navy bar, flat
 * panels with thin lines, corners of 3 px. Every number in the preview is made up.
 */

const TRACKED = ["Akcje GPW", "Akcje z USA i Europy", "ETF", "ETC (złoto, surowce)", "Obligacje skarbowe", "Forex i CFD", "Krótka sprzedaż", "Gotówka w walutach", "Lokaty", "Kredyty", "Nieruchomości"];

const FEATURES = [
  {
    title: "Import z biura maklerskiego",
    text: "Wczytaj plik z XTB, a także z Trading 212, Interactive Brokers, DEGIRO, BM mBanku, Revolut czy Bossy. Przed zapisem widzisz podgląd każdej operacji.",
    icon: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 18v3h16v-3" /></>,
  },
  {
    title: "Wynik liczony do grosza",
    text: "Stopa zwrotu ważona wpłatami, wynik roczny i dzienny w złotych razem ze zmianą kursu waluty. „Skąd wynik” rozbija go na ceny, waluty, dywidendy, prowizje i podatki.",
    icon: <><path d="M4 18V9M10 18V5M16 18v-7M22 18V3" /></>,
  },
  {
    title: "Dywidendy i kalendarz",
    text: "Dochód z dywidend miesiąc po miesiącu, nadchodzące wypłaty Twoich spółek oraz kalendarz raportów okresowych i walnych zgromadzeń GPW.",
    icon: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M8 3v4M16 3v4M3 10h18" /><circle cx="12" cy="15.5" r="2.5" /></>,
  },
  {
    title: "Ryzyko i struktura",
    text: "Obsunięcie, zmienność i wskaźnik Sharpe’a, udział klas aktywów, krajów i walut, mapa cieplna portfela oraz indeksów S&P 500 i Nasdaq-100.",
    icon: <><rect x="3" y="3" width="10" height="11" rx="1" /><rect x="15" y="3" width="6" height="7" rx="1" /><rect x="15" y="12" width="6" height="9" rx="1" /><rect x="3" y="16" width="10" height="5" rx="1" /></>,
  },
  {
    title: "Podatki bez arkusza",
    text: "Zestawienie pomocne przy PIT-38: sprzedaże i dywidendy zagraniczne po kursach NBP, koszt według FIFO. Do tego porównanie podatku Belki z kontem OKI.",
    icon: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  },
  {
    title: "Cały majątek netto",
    text: "Obligacje skarbowe EDO, COI i ROS z narosłymi odsetkami, lokaty, kredyty z harmonogramem, nieruchomości i ruchomości obok portfeli inwestycyjnych.",
    icon: <><path d="M4 19V9l8-5 8 5v10" /><path d="M8 19v-6h8v6M2 20h20" /></>,
  },
];

const STEPS = [
  { title: "Załóż konto", text: "Wystarczy adres e-mail i hasło. Nie podajesz danych karty ani dostępu do rachunku maklerskiego." },
  { title: "Dodaj historię", text: "Zaimportuj plik od brokera albo wpisz transakcje ręcznie. Możesz mieć kilka portfeli, na przykład IKE, IKZE i zwykły rachunek." },
  { title: "Patrz na wynik", text: "Mexo pobiera notowania, przelicza waluty i pokazuje wynik dzienny, roczny i od początku." },
];

const TOOLS = [
  { href: "/kalendarz-gpw", title: "Kalendarz GPW", text: "Terminy raportów okresowych spółek z GPW i NewConnect, miesiąc po miesiącu." },
  { href: "/narzedzia/kalkulator-fire", title: "Kalkulator FIRE", text: "Ile potrzebujesz zgromadzić i kiedy możesz przestać pracować." },
  { href: "/narzedzia/procent-skladany", title: "Procent składany", text: "Jak rosną regularne wpłaty, gdy zysk co roku pracuje dalej." },
];

const QUESTIONS = [
  { question: "Czy Mexo łączy się z moim rachunkiem maklerskim?", answer: "Nie. Mexo nie ma dostępu do Twojego rachunku i nie składa zleceń. Transakcje wczytujesz z pliku od brokera albo wpisujesz sam." },
  { question: "Skąd pochodzą ceny?", answer: "Notowania i kursy walut pobieramy z publicznych serwisów notowań, a kursy walut także z tabel NBP. Ceny mogą być opóźnione względem giełdy, a dla instrumentów bez notowań możesz wpisać cenę ręcznie." },
  { question: "Ile to kosztuje?", answer: "Mexo jest teraz w darmowej becie: plan Free nic nie kosztuje. Płatne plany nie są jeszcze w sprzedaży, a ich zakres opisuje cennik." },
  { question: "Co z moimi danymi?", answer: "Twój portfel nie jest publiczny ani widoczny dla innych użytkowników. W ustawieniach możesz w każdej chwili pobrać swoje dane albo usunąć konto." },
];

const PREVIEW_ROWS = [
  { group: "Akcje GPW", rows: [
    { name: "Orlen", meta: "PKN · 120 szt.", value: "9 642,00 zł", share: "3,9%", today: "+1,24%", profit: "+1 210,40 zł", percent: "+14,35%", up: true, upToday: true },
    { name: "CD Projekt", meta: "CDR · 40 szt.", value: "9 480,00 zł", share: "3,8%", today: "−0,85%", profit: "+2 015,00 zł", percent: "+27,00%", up: true, upToday: false },
  ] },
  { group: "ETF i ETC", rows: [
    { name: "Vanguard FTSE All-World", meta: "VWCE · 210 szt.", value: "132 530,10 zł", share: "53,4%", today: "+0,61%", profit: "+18 940,22 zł", percent: "+16,67%", up: true, upToday: true },
    { name: "Złoto fizyczne", meta: "ETC · 95 szt.", value: "24 120,50 zł", share: "9,7%", today: "−0,32%", profit: "+4 380,15 zł", percent: "+22,19%", up: true, upToday: false },
  ] },
  { group: "Obligacje skarbowe", rows: [
    { name: "EDO1236", meta: "400 szt.", value: "41 288,00 zł", share: "16,6%", today: "+0,02%", profit: "+1 288,00 zł", percent: "+3,22%", up: true, upToday: true },
  ] },
];

function Icon({ children }: { children: React.ReactNode }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{children}</svg>;
}

/** A still picture of the positions page with made-up holdings. */
function ProductPreview() {
  return (
    <figure className={styles.preview} aria-label="Przykładowy portfel w Mexo">
      <div className={styles.previewBar}>
        <span className={styles.previewBrand}><Image src="/mexo-mark-transparent.png" alt="" width={14} height={14} />Mexo</span>
        <span className={styles.previewTabs}><b>Pozycje</b><span>Wyniki</span><span>Dywidendy</span><span>Struktura</span></span>
      </div>
      <dl className={styles.previewSummary}>
        <div><dt>Wartość</dt><dd>248 315,40 zł</dd></div>
        <div><dt>Dziś</dt><dd className={styles.up}>+1 284,10 zł <small>+0,52%</small></dd></div>
        <div><dt>Zysk</dt><dd className={styles.up}>+31 902,55 zł <small>+14,74%</small></dd></div>
      </dl>
      <svg className={styles.previewChart} viewBox="0 0 400 70" preserveAspectRatio="none" aria-hidden="true">
        <path className={styles.chartArea} d="M0 58 L30 55 L60 57 L90 49 L120 51 L150 44 L180 46 L210 37 L240 40 L270 31 L300 34 L330 24 L360 26 L400 14 L400 70 L0 70 Z" />
        <path className={styles.chartLine} d="M0 58 L30 55 L60 57 L90 49 L120 51 L150 44 L180 46 L210 37 L240 40 L270 31 L300 34 L330 24 L360 26 L400 14" />
      </svg>
      <table className={styles.previewTable}>
        <thead><tr><th>Walor</th><th>Wartość</th><th>Dziś</th><th>Zysk</th></tr></thead>
        <tbody>
          {PREVIEW_ROWS.map((section) => (
            <PreviewSection key={section.group} group={section.group} rows={section.rows} />
          ))}
        </tbody>
      </table>
      <figcaption>Przykładowe dane</figcaption>
    </figure>
  );
}

function PreviewSection({ group, rows }: { group: string; rows: (typeof PREVIEW_ROWS)[number]["rows"] }) {
  return (
    <>
      <tr className={styles.previewGroup}><th colSpan={4}>{group} · {rows.length}</th></tr>
      {rows.map((row) => (
        <tr key={row.name}>
          <td><strong>{row.name}</strong><small>{row.meta}</small></td>
          <td>{row.value}<small>{row.share}</small></td>
          <td className={row.upToday ? styles.up : styles.down}>{row.today}</td>
          <td className={row.up ? styles.up : styles.down}>{row.profit}<small>{row.percent}</small></td>
        </tr>
      ))}
    </>
  );
}

export default async function HomePage() {
  const accountData = await getCurrentAccountData();
  const signedIn = Boolean(accountData);
  const startHref = signedIn ? "/app" : "/register";
  const startLabel = signedIn ? "Przejdź do portfela" : "Załóż darmowe konto";

  return (
    <div className={styles.shell}>
      <header className={styles.top}>
        <div className={styles.inner}>
          <Link href="/" className={styles.brand}>
            <Image src="/mexo-mark-transparent.png" alt="" width={22} height={22} priority />
            Mexo
          </Link>
          <nav className={styles.nav} aria-label="Nawigacja">
            <Link href="/kalendarz-gpw" className={styles.navWide}>Kalendarz GPW</Link>
            <Link href="/narzedzia/kalkulator-fire" className={styles.navWide}>Narzędzia</Link>
            <Link href="/pricing" className={styles.navMid}>Cennik</Link>
            {signedIn ? (
              <Link href="/app" className={styles.navCta}>Otwórz aplikację</Link>
            ) : (
              <>
                <Link href="/login">Logowanie</Link>
                <Link href="/register" className={styles.navCta}>Załóż konto</Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className={styles.hero}>
          <div className={`${styles.inner} ${styles.heroInner}`}>
            <div className={styles.heroCopy}>
              <p className={styles.badge}>Darmowa beta</p>
              <h1>Wszystkie Twoje inwestycje w jednym miejscu</h1>
              <p className={styles.heroLead}>
                Akcje z GPW i z zagranicy, ETF-y, obligacje skarbowe i CFD z kilku biur maklerskich.
                Mexo liczy wynik w złotych razem z kursem walut, dywidendami i podatkiem.
              </p>
              <div className={styles.heroActions}>
                <Link href={startHref} className={styles.primary}>{startLabel}</Link>
                <Link href="/kalendarz-gpw" className={styles.secondary}>Zobacz narzędzia bez logowania</Link>
              </div>
              <ul className={styles.heroFacts}>
                <li>Bez karty płatniczej</li>
                <li>Bez dostępu do rachunku</li>
                <li>Import z XTB i innych biur</li>
              </ul>
            </div>
            <ProductPreview />
          </div>
        </section>

        <section className={styles.tracked} aria-labelledby="tracked-title">
          <div className={styles.inner}>
            <h2 id="tracked-title">Co możesz śledzić</h2>
            <ul>
              {TRACKED.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="features-title">
          <div className={styles.inner}>
            <div className={styles.sectionHead}>
              <h2 id="features-title">Wszystko, czego potrzebujesz, żeby wiedzieć, jak Ci idzie</h2>
              <p>Jedna funkcja na zakładkę, bez zbędnych ozdobników. Liczby, które możesz sprawdzić.</p>
            </div>
            <div className={styles.features}>
              {FEATURES.map((feature) => (
                <article key={feature.title} className={styles.feature}>
                  <span className={styles.featureIcon}><Icon>{feature.icon}</Icon></span>
                  <h3>{feature.title}</h3>
                  <p>{feature.text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className={`${styles.section} ${styles.sectionAlt}`} aria-labelledby="steps-title">
          <div className={styles.inner}>
            <div className={styles.sectionHead}>
              <h2 id="steps-title">Jak zacząć</h2>
            </div>
            <ol className={styles.steps}>
              {STEPS.map((step, index) => (
                <li key={step.title}>
                  <span className={styles.stepNumber}>{index + 1}</span>
                  <div><h3>{step.title}</h3><p>{step.text}</p></div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="tools-title">
          <div className={styles.inner}>
            <div className={styles.sectionHead}>
              <h2 id="tools-title">Darmowe narzędzia, bez zakładania konta</h2>
            </div>
            <div className={styles.tools}>
              {TOOLS.map((tool) => (
                <Link key={tool.href} href={tool.href} className={styles.tool}>
                  <h3>{tool.title}</h3>
                  <p>{tool.text}</p>
                  <span aria-hidden="true">Otwórz →</span>
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section className={`${styles.section} ${styles.sectionAlt}`} aria-labelledby="faq-title">
          <div className={`${styles.inner} ${styles.faqLayout}`}>
            <div className={styles.sectionHead}>
              <h2 id="faq-title">Częste pytania</h2>
              <p>Szczegóły znajdziesz w <Link href="/terms">regulaminie</Link> i <Link href="/privacy">polityce prywatności</Link>.</p>
            </div>
            <div className={styles.faq}>
              {QUESTIONS.map((item) => (
                <details key={item.question}>
                  <summary>{item.question}</summary>
                  <p>{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.closing}>
          <div className={`${styles.inner} ${styles.closingInner}`}>
            <div>
              <h2>Zacznij od jednego pliku z biura maklerskiego</h2>
              <p>Konto zakładasz w minutę. Mexo jest w darmowej becie.</p>
            </div>
            <Link href={startHref} className={styles.primary}>{startLabel}</Link>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.inner}>
          <span>© Mexo · Informacje mają charakter wyłącznie informacyjny i nie są rekomendacją inwestycyjną.</span>
          <PublicLegalLinks />
        </div>
      </footer>
    </div>
  );
}
