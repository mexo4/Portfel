"use client";

import { useRef, useState, type DragEvent } from "react";
import { WorkspaceIcon } from "@/components/AppWorkspaceShell";
import { getUserInitials } from "@/lib/profile";
import { DATE_STYLES, NUMBER_STYLES, type DateStyle, type NumberStyle } from "@/lib/regional-format";
import { THEMES, type Theme } from "@/lib/theme";
import {
  DISPLAY_CURRENCIES,
  FONT_SIZES,
  ICON_SETS,
  MAX_AVATAR_DATA_URL_LENGTH,
  SHORTCUT_ACTIONS,
  isValidAvatar,
  normalizeUiPreferences,
  toShortcutSlots,
  type DisplayCurrency,
  type ShortcutId,
  type UiPreferences,
} from "@/lib/ui-preferences";
import type { UserProfile } from "@/types/portfolio";

const MAX_FILE_BYTES = 500_000;
const AVATAR_SIDE = 160;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

/** The centre square of the picture, 160 × 160, as a small JPEG. The original never leaves the browser. */
const resizeAvatar = async (file: File) => {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIDE;
  canvas.height = AVATAR_SIDE;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no canvas");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, AVATAR_SIDE, AVATAR_SIDE);
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIDE, AVATAR_SIDE);
  bitmap.close();
  for (const quality of [0.86, 0.7, 0.5]) {
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length <= MAX_AVATAR_DATA_URL_LENGTH) return dataUrl;
  }
  throw new Error("too large");
};

/** A small picture of the appearance. Inline colours: it shows that theme whichever one is on. */
const PAGE = { light: "#f4f5f7", dark: "#0f141d" };
const PANEL = { light: "#ffffff", dark: "#171e29" };
const LINE = { light: "#c9ced5", dark: "#3d4a5e" };
function ThemeHalf({ tone }: { tone: "light" | "dark" }) {
  return (
    <span className="settings-theme-half" style={{ background: PAGE[tone] }}>
      <span style={{ background: PANEL[tone], borderColor: LINE[tone] }}>
        <i style={{ background: LINE[tone] }} />
        <i style={{ background: LINE[tone] }} />
        <i style={{ background: "#3763a6" }} />
      </span>
    </span>
  );
}
function ThemePreview({ theme }: { theme: Theme }) {
  return (
    <span className="settings-theme-preview" aria-hidden="true">
      {theme !== "dark" ? <ThemeHalf tone="light" /> : null}
      {theme !== "light" ? <ThemeHalf tone="dark" /> : null}
    </span>
  );
}

const FONT_SAMPLE: Record<string, number> = { small: 12, normal: 14, large: 16 };
const ICON_SAMPLE = ["portfolios", "performance", "heatmap", "events", "taxes"] as const;

type Props = { profile: UserProfile; email: string; onChange: (patch: Partial<UserProfile>) => void };

/** Avatar, appearance, notation, currency and the quick action buttons. Every change is saved with the profile. */
export default function AccountPreferencesPanel({ profile, email, onChange }: Props) {
  const preferences = normalizeUiPreferences(profile.uiPreferences);
  const update = (patch: Partial<UiPreferences>) => onChange({ uiPreferences: { ...preferences, ...patch } });
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [isOver, setIsOver] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const slots = toShortcutSlots(preferences.shortcuts);

  const takeFile = async (file: File | undefined) => {
    if (!file) return;
    setAvatarError(null);
    if (!ACCEPTED.includes(file.type)) return setAvatarError("Wybierz zdjęcie JPG, PNG lub WebP.");
    if (file.size > MAX_FILE_BYTES) return setAvatarError("Zdjęcie może mieć najwyżej 500 KB.");
    try {
      const avatar = await resizeAvatar(file);
      if (!isValidAvatar(avatar)) throw new Error("invalid");
      update({ avatar });
    } catch {
      setAvatarError("Nie udało się odczytać tego zdjęcia. Spróbuj innego pliku.");
    }
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsOver(false);
    void takeFile(event.dataTransfer.files[0]);
  };
  const setSlot = (index: number, id: ShortcutId | "") => {
    const next = [...slots];
    next[index] = id;
    update({ shortcuts: [...new Set(next.filter((item): item is ShortcutId => item !== ""))] });
  };

  return (
    <>
      <section id="avatar" className="panel settings-section">
        <p className="eyebrow">Avatar</p>
        <h2 className="section-title">Zdjęcie profilowe</h2>
        <div className="settings-avatar-row mt-4">
          <span className="settings-avatar-preview">
            {/* A data URL made in this browser; next/image has nothing to optimise. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {preferences.avatar ? <img src={preferences.avatar} alt="Twój avatar" className="workspace-avatar-image" /> : getUserInitials({ ...profile, email })}
          </span>
          <div className={isOver ? "settings-avatar-drop is-over" : "settings-avatar-drop"} onDragOver={(event) => { event.preventDefault(); setIsOver(true); }} onDragLeave={() => setIsOver(false)} onDrop={onDrop}>
            <strong>Przeciągnij zdjęcie tutaj</strong>
            <span className="field-note">JPG, PNG lub WebP, najwyżej 500 KB. Mexo zapisuje tylko jego mały, kwadratowy wycinek.</span>
            <div className="sprint-action-row">
              <button type="button" className="primary-button" onClick={() => fileInput.current?.click()}>Wybierz plik</button>
              {preferences.avatar ? <button type="button" className="ghost-button" onClick={() => update({ avatar: undefined })}>Usuń zdjęcie</button> : null}
            </div>
            <input ref={fileInput} type="file" accept={ACCEPTED.join(",")} className="sr-only" aria-label="Plik ze zdjęciem profilowym" onChange={(event) => { void takeFile(event.target.files?.[0]); event.target.value = ""; }} />
          </div>
        </div>
        {avatarError ? <p className="field-note field-note-error mt-3" role="alert">{avatarError}</p> : null}
      </section>

      <section id="wyglad" className="panel settings-section">
        <p className="eyebrow">Wygląd</p>
        <h2 className="section-title">Wygląd interfejsu</h2>
        <div className="settings-choices mt-4" role="radiogroup" aria-label="Wygląd interfejsu">
          {THEMES.map((theme) => (
            <button key={theme.id} type="button" role="radio" aria-checked={preferences.theme === theme.id} className="settings-choice" onClick={() => update({ theme: theme.id })}>
              <ThemePreview theme={theme.id} />
              <strong>{theme.label}</strong>
              <small>{preferences.theme === theme.id ? "Wybrano" : " "}</small>
            </button>
          ))}
        </div>
        <p className="field-note mt-2">Automatyczny przełącza się razem z ustawieniem telefonu lub komputera.</p>
        <h3 className="admin-subtitle mt-6">Rozmiar czcionki w tabelach i menu</h3>
        <div className="settings-choices mt-2" role="radiogroup" aria-label="Rozmiar czcionki">
          {FONT_SIZES.map((size) => (
            <button key={size.id} type="button" role="radio" aria-checked={preferences.fontSize === size.id} className="settings-choice" onClick={() => update({ fontSize: size.id })}>
              <span className="settings-choice-preview is-light" style={{ fontSize: FONT_SAMPLE[size.id] }}>ORLEN · 122,00 zł</span>
              <strong>{size.label}</strong>
              <small>{preferences.fontSize === size.id ? "Wybrano" : " "}</small>
            </button>
          ))}
        </div>
        <h3 className="admin-subtitle mt-6">Zestaw ikon w menu</h3>
        <div className="settings-choices mt-2" role="radiogroup" aria-label="Zestaw ikon">
          {ICON_SETS.map((set) => (
            <button key={set.id} type="button" role="radio" aria-checked={preferences.iconSet === set.id} className="settings-choice" onClick={() => update({ iconSet: set.id })}>
              <span className="settings-choice-preview settings-icon-preview" data-icon-set={set.id}>{ICON_SAMPLE.map((name) => <WorkspaceIcon key={name} name={name} />)}</span>
              <strong>{set.label}</strong>
              <small>{preferences.iconSet === set.id ? "Wybrano" : " "}</small>
            </button>
          ))}
        </div>
      </section>

      <section id="regionalne" className="panel settings-section">
        <p className="eyebrow">Ustawienia regionalne</p>
        <h2 className="section-title">Zapis liczb, dat i waluta</h2>
        <div className="settings-shortcuts mt-4">
          <label className="field">
            <span>Format liczb</span>
            <select value={preferences.numberStyle} onChange={(event) => update({ numberStyle: event.target.value as NumberStyle })}>
              {NUMBER_STYLES.map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Format daty</span>
            <select value={preferences.dateStyle} onChange={(event) => update({ dateStyle: event.target.value as DateStyle })}>
              {DATE_STYLES.map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Domyślna waluta prezentacji</span>
            <select value={preferences.displayCurrency} onChange={(event) => update({ displayCurrency: event.target.value as DisplayCurrency })}>
              {DISPLAY_CURRENCIES.map((currency) => <option key={currency.id} value={currency.id}>{currency.label}</option>)}
            </select>
          </label>
        </div>
        <p className="field-note mt-3">Format dotyczy liczb i dat pisanych cyframi; daty z nazwą miesiąca zostają po polsku. Pola, w które wpisujesz kwoty, działają jak dotąd, a pliki CSV się nie zmieniają. Waluta obowiązuje, dopóki nie wybierzesz innej na górnym pasku, i nie zmienia zapisanych transakcji.</p>
      </section>

      <section id="skroty" className="panel settings-section">
        <p className="eyebrow">Przyciski skrótów</p>
        <h2 className="section-title">Co ma być w „Szybkich działaniach”</h2>
        <p className="section-copy">Do sześciu przycisków, w kolejności z tej listy. Puste miejsca są pomijane.</p>
        <div className="settings-shortcuts mt-4">
          {slots.map((slot, index) => (
            <label key={index} className="field">
              <span>Skrót {index + 1}</span>
              <select value={slot} onChange={(event) => setSlot(index, event.target.value as ShortcutId | "")}>
                <option value="">— brak —</option>
                {SHORTCUT_ACTIONS.map((action) => <option key={action.id} value={action.id} disabled={action.id !== slot && slots.includes(action.id)}>{action.label}</option>)}
              </select>
            </label>
          ))}
        </div>
        <p className="field-note mt-3">Zmiany zapisują się same.</p>
      </section>
    </>
  );
}
