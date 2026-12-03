import Image from "next/image";
import Link from "next/link";
import PricingPlans from "@/components/PricingPlans";
import PublicLegalLinks from "@/components/PublicLegalLinks";
import { FREE_PLAN_ASSET_LIMIT } from "@/lib/constants";
import { getCurrentAccountData } from "@/lib/server/auth";
import frame from "@/components/PublicToolShell.module.css";

/** The price list in the frame of the public pages: the free beta and the planned paid plans. */
export default async function PricingPage() {
  const accountData = await getCurrentAccountData();

  return (
    <div className={frame.shell}>
      <header className={frame.top}>
        <div className={frame.topInner}>
          <Link href="/" className={frame.brand}>
            <Image src="/mexo-mark-transparent.png" alt="" width={22} height={22} priority />
            Mexo
          </Link>
          <nav className={frame.account} aria-label="Konto">
            {accountData ? (
              <Link href="/app" className={frame.register}>Otwórz aplikację</Link>
            ) : (
              <>
                <Link href="/login">Logowanie</Link>
                <Link href="/register" className={frame.register}>Załóż konto</Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <div className={frame.pageBar}>
        <div className={frame.pageBarInner}>
          <div className={frame.titleRow}><h1>Cennik</h1></div>
        </div>
      </div>
      <main className={frame.content}>
        <p className={frame.lead}>Mexo jest w darmowej becie: wszystko, co opisujemy niżej jako plan Free, działa bez opłat.</p>
        <PricingPlans account={accountData?.user ?? null} freeLimit={FREE_PLAN_ASSET_LIMIT} />
      </main>
      <footer className={frame.footer}>
        <span>© Mexo · Szczegóły w <Link href="/terms">regulaminie</Link>.</span>
        <PublicLegalLinks />
      </footer>
    </div>
  );
}
