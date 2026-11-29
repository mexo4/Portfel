import PortfolioApp from "@/components/PortfolioApp";
import { getThemeBootScript } from "@/lib/theme";
import { requireCurrentAccountData } from "@/lib/server/auth";
import type { ReactNode } from "react";

type WorkspaceLayoutProps = Readonly<{ children: ReactNode }>;

/**
 * This layout intentionally owns the single client-side portfolio workspace.
 * App Router keeps layouts mounted while users move between workspace routes,
 * so quote/FX refresh state and the selected portfolio are never duplicated.
 */
export default async function WorkspaceLayout({ children }: WorkspaceLayoutProps) {
  const accountData = await requireCurrentAccountData();

  const themeBootScript = getThemeBootScript(accountData.profile.uiPreferences?.theme);

  return <>{themeBootScript ? <script dangerouslySetInnerHTML={{ __html: themeBootScript }} /> : null}<PortfolioApp initialAssets={accountData.assets} initialSales={accountData.sales} initialRealizedAdjustments={accountData.realizedAdjustments} initialPortfolios={accountData.portfolios} initialActivePortfolioId={accountData.activePortfolioId} initialPortfolioRevision={accountData.portfolioRevision} initialProfile={accountData.profile} account={accountData.user} isAdmin={accountData.user.role === "admin"}>{children}</PortfolioApp></>;
}
