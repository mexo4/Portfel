/** The light, dark or automatic appearance of the signed-in app. Pure, client-safe. */

export const THEMES = [
  { id: "light", label: "Jasny" },
  { id: "dark", label: "Ciemny" },
  { id: "auto", label: "Automatyczny" },
] as const;
export type Theme = (typeof THEMES)[number]["id"];

export const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

export const resolveTheme = (theme: Theme, systemPrefersDark: boolean): "light" | "dark" =>
  theme === "dark" || (theme === "auto" && systemPrefersDark) ? "dark" : "light";

/** The dark sheets apply under html[data-theme="dark"]; the light appearance has no attribute. */
export const applyTheme = (resolved: "light" | "dark") => {
  if (resolved === "dark") document.documentElement.setAttribute("data-theme", "dark");
  else document.documentElement.removeAttribute("data-theme");
};

/**
 * Runs while the page is still being read, before anything is painted, so a dark account never
 * flashes white. The text is one of two constants: nothing from the profile is put into it.
 */
export const getThemeBootScript = (theme: Theme | undefined): string | null => {
  if (theme !== "dark" && theme !== "auto") return null;
  const wanted = theme === "dark" ? "true" : `window.matchMedia("${DARK_SCHEME_QUERY}").matches`;
  return `try{if(${wanted})document.documentElement.setAttribute("data-theme","dark")}catch(e){}`;
};
