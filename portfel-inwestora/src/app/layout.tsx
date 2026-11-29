import type { Metadata } from "next";
import { CHUNK_RETRY_INLINE_SCRIPT } from "@/lib/chunk-load-error";
import { APP_DESCRIPTION, APP_NAME } from "@/lib/constants";
import "./globals.css";
// Nowy wygląd (lista z podglądem). Usunięcie tej linii przywraca poprzedni wygląd.
import "./nowy-wyglad.css";
// Ciemny wygląd: pierwszy plik powstaje z dwóch powyższych (npm run theme:build), drugi jest pisany ręcznie.
import "./dark-theme.css";
import "./dark-theme-manual.css";

export const metadata: Metadata = {
  title: APP_NAME,
  description: APP_DESCRIPTION,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // A dark account gets data-theme on <html> before React starts (see the workspace layout).
    <html lang="pl" suppressHydrationWarning>
      <head>
        {/* Reloads once when a page chunk fails to load; see chunk-load-error.ts. */}
        <script dangerouslySetInnerHTML={{ __html: CHUNK_RETRY_INLINE_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
