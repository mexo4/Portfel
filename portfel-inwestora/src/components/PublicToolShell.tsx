import Image from "next/image";
import Link from "next/link";
import PageHelp from "@/components/PageHelp";
import PublicLegalLinks from "@/components/PublicLegalLinks";
import styles from "./PublicToolShell.module.css";

const PUBLIC_TOOLS = [
  { id: "calendar", href: "/kalendarz-gpw", label: "Kalendarz GPW" },
  { id: "fire", href: "/narzedzia/kalkulator-fire", label: "Kalkulator FIRE" },
  { id: "compound", href: "/narzedzia/procent-skladany", label: "Procent składany" },
] as const;

export type PublicToolId = (typeof PUBLIC_TOOLS)[number]["id"];

/**
 * The frame of a public tool page, drawn like the app behind the sign-in: the navy bar, the white page
 * bar with the title and the tabs, flat panels below.
 */
export default function PublicToolShell({ active, title, lead, help, note, children }: {
  active: PublicToolId;
  title: string;
  /** One line under the page bar saying what the page does. */
  lead: string;
  help: { description: string; points: readonly string[] };
  /** The disclaimer in the footer. */
  note: string;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.shell}>
      <header className={styles.top}>
        <div className={styles.topInner}>
          <Link href="/" className={styles.brand}>
            <Image src="/mexo-mark-transparent.png" alt="" width={22} height={22} priority />
            Mexo
          </Link>
          <nav className={styles.account} aria-label="Konto">
            <Link href="/pricing">Cennik</Link>
            <Link href="/login">Logowanie</Link>
            <Link href="/register" className={styles.register}>Załóż konto</Link>
          </nav>
        </div>
      </header>
      <div className={styles.pageBar}>
        <div className={styles.pageBarInner}>
          <div className={styles.titleRow}>
            <h1>{title}</h1>
            <PageHelp title={title} description={help.description} points={help.points} />
          </div>
          <nav className={styles.tabs} aria-label="Narzędzia Mexo">
            {PUBLIC_TOOLS.map((tool) => (
              <Link key={tool.id} href={tool.href} aria-current={tool.id === active ? "page" : undefined}>{tool.label}</Link>
            ))}
          </nav>
        </div>
      </div>
      <main className={styles.content}>
        <p className={styles.lead}>{lead}</p>
        {children}
      </main>
      <footer className={styles.footer}>
        <span>© Mexo · {note}</span>
        <PublicLegalLinks />
      </footer>
    </div>
  );
}

/** The closing line of a public tool: what an account adds, and the way to one. */
export function PublicInvite({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <section className={styles.invite}>
      <div>
        <h2>{title}</h2>
        <p>{text}</p>
        {children ? <p className={styles.inviteLinks}>{children}</p> : null}
      </div>
      <Link href="/register" className={styles.inviteButton}>Załóż darmowe konto</Link>
    </section>
  );
}
