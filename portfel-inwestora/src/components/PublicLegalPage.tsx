import Image from "next/image";
import Link from "next/link";
import PublicLegalLinks from "@/components/PublicLegalLinks";
import { resolveLegalDocument, type LegalDocumentKind } from "@/lib/legal-documents";
import frame from "./PublicToolShell.module.css";
import styles from "./PublicLegalPage.module.css";

const LEGAL_TABS: Array<{ kind: LegalDocumentKind; href: string; label: string }> = [
  { kind: "terms", href: "/terms", label: "Regulamin" },
  { kind: "privacy", href: "/privacy", label: "Polityka prywatności" },
];

/** The terms and the privacy policy, in the frame of the public pages (navy bar, page bar with tabs). */
export default function PublicLegalPage({ kind }: { kind: LegalDocumentKind }) {
  const { document, status, approval } = resolveLegalDocument(kind);
  return (
    <div className={frame.shell}>
      <header className={frame.top}>
        <div className={frame.topInner}>
          <Link href="/" className={frame.brand}>
            <Image src="/mexo-mark-transparent.png" alt="" width={22} height={22} priority />
            Mexo
          </Link>
          <nav className={frame.account} aria-label="Konto">
            <Link href="/pricing">Cennik</Link>
            <Link href="/login">Logowanie</Link>
            <Link href="/register" className={frame.register}>Załóż konto</Link>
          </nav>
        </div>
      </header>
      <div className={frame.pageBar}>
        <div className={frame.pageBarInner}>
          <div className={frame.titleRow}><h1>{document.title}</h1></div>
          <nav className={frame.tabs} aria-label="Dokumenty Mexo">
            {LEGAL_TABS.map((tab) => (
              <Link key={tab.kind} href={tab.href} aria-current={tab.kind === kind ? "page" : undefined}>{tab.label}</Link>
            ))}
          </nav>
        </div>
      </div>
      <main className={frame.content}>
        <article className={styles.document}>
          {status === "draft" ? (
            <aside className={styles.draft} role="status">
              <strong>Projekt dokumentu (wersja {document.version})</strong>
              <p>Ten tekst czeka na uzupełnienie danych operatora i zatwierdzenie. Do tego czasu nie jest obowiązującym dokumentem.</p>
            </aside>
          ) : (
            <p className={styles.meta}>Wersja {approval?.version} · obowiązuje od {approval?.approvedAt}</p>
          )}
          {document.sections.map((section) => (
            <section key={section.heading}>
              <h2>{section.heading}</h2>
              {section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            </section>
          ))}
        </article>
      </main>
      <footer className={frame.footer}>
        <span>© Mexo</span>
        <PublicLegalLinks />
      </footer>
    </div>
  );
}
