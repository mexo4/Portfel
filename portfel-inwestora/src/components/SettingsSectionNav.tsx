"use client";

import { useEffect, useState } from "react";

const SECTIONS = [
  { id: "avatar", label: "Avatar" },
  { id: "wyglad", label: "Wygląd" },
  { id: "regionalne", label: "Ustawienia regionalne" },
  { id: "skroty", label: "Przyciski skrótów" },
  { id: "profil", label: "Nazwa i profil" },
  { id: "bezpieczenstwo", label: "Bezpieczeństwo" },
  { id: "haslo", label: "Hasło" },
  { id: "prywatnosc", label: "Prywatność i dane" },
  { id: "plan", label: "Plan" },
] as const;

/** The row of the settings page's sections: a click jumps to one; the one in view is marked. */
export default function SettingsSectionNav() {
  const [active, setActive] = useState<string>(SECTIONS[0].id);

  useEffect(() => {
    const update = () => {
      let current: string = SECTIONS[0].id;
      for (const section of SECTIONS) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= 160) current = section.id;
      }
      // At the very bottom the last sections are too short to reach the top.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = SECTIONS.at(-1)!.id;
      setActive(current);
    };
    const frame = window.requestAnimationFrame(() => {
      // A link such as "Zmień przyciski" names a section; the panels appear after the first render.
      const target = window.location.hash ? document.getElementById(window.location.hash.slice(1)) : null;
      target?.scrollIntoView();
      update();
    });
    window.addEventListener("scroll", update, { passive: true });
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener("scroll", update); };
  }, []);

  return (
    <nav className="settings-section-nav" aria-label="Sekcje ustawień">
      {SECTIONS.map((section) => (
        <a key={section.id} href={`#${section.id}`} className={active === section.id ? "is-active" : undefined} aria-current={active === section.id ? "true" : undefined}
          onClick={(event) => {
            event.preventDefault();
            document.getElementById(section.id)?.scrollIntoView({ behavior: "smooth" });
            window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${section.id}`);
            setActive(section.id);
          }}>
          {section.label}
        </a>
      ))}
    </nav>
  );
}
