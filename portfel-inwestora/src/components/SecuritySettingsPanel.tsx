"use client";

import { useState } from "react";
import PasswordField from "@/components/PasswordField";
import { changeTwoFactor, saveSecuritySettings } from "@/lib/api";
import { IDLE_LOGOUT_OPTIONS, SIGN_IN_CODE_LENGTH, type AccountSecuritySettings } from "@/lib/security-settings";

type Props = {
  email: string;
  hasPassword: boolean;
  security: AccountSecuritySettings;
  onChange: (security: AccountSecuritySettings) => void;
};

const message = (error: unknown) => (error instanceof Error ? error.message : "Nie udało się zapisać.");

/** Idle sign-out, the sign-in e-mail and the e-mail code. Saved on the server, each change on its own. */
export default function SecuritySettingsPanel({ email, hasPassword, security, onChange }: Props) {
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<{ token: string; previewCode?: string } | null>(null);
  const [code, setCode] = useState("");
  const [isDisabling, setIsDisabling] = useState(false);
  const [password, setPassword] = useState("");

  const run = async (action: () => Promise<void>) => {
    if (isSaving) return;
    setIsSaving(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (failure) {
      setError(message(failure));
    } finally {
      setIsSaving(false);
    }
  };
  const save = (patch: Partial<AccountSecuritySettings>) => run(async () => {
    const result = await saveSecuritySettings(patch);
    onChange(result.security);
    setNotice("Zapisano.");
  });
  const start = () => run(async () => {
    const result = await changeTwoFactor({ action: "start" });
    setChallenge({ token: result.challenge ?? "", previewCode: result.previewCode });
    setCode("");
  });
  const confirm = () => run(async () => {
    const result = await changeTwoFactor({ action: "confirm", challenge: challenge?.token, code });
    if (result.security) onChange(result.security);
    setChallenge(null);
    setNotice("Kod e-mail przy logowaniu jest włączony.");
  });
  const disable = () => run(async () => {
    const result = await changeTwoFactor({ action: "disable", password });
    if (result.security) onChange(result.security);
    setIsDisabling(false);
    setPassword("");
    setNotice("Kod e-mail przy logowaniu jest wyłączony.");
  });

  return (
    <section className="panel">
      <p className="eyebrow">Bezpieczeństwo</p>
      <h2 className="section-title">Opcje bezpieczeństwa</h2>

      <div className="settings-security-row mt-4">
        <div>
          <strong>Wylogowanie po bezczynności</strong>
          <p className="field-note">Liczy się czas bez kliknięcia, pisania i przewijania, także po uśpieniu komputera.</p>
        </div>
        <label className="field">
          <span className="sr-only">Wyloguj po bezczynności</span>
          <select aria-label="Wyloguj po bezczynności" value={security.idleLogoutMinutes ?? ""} disabled={isSaving}
            onChange={(event) => void save({ idleLogoutMinutes: event.target.value ? Number(event.target.value) : null })}>
            {IDLE_LOGOUT_OPTIONS.map((option) => <option key={option.label} value={option.minutes ?? ""}>{option.label}</option>)}
          </select>
        </label>
      </div>

      <div className="settings-security-row">
        <div>
          <strong>E-mail po każdym logowaniu</strong>
          <p className="field-note">Na adres {email}: kiedy i z jakiej przeglądarki się zalogowano.</p>
        </div>
        <label className="settings-switch">
          <input type="checkbox" checked={security.loginNotice} disabled={isSaving} onChange={(event) => void save({ loginNotice: event.target.checked })} />
          <span>{security.loginNotice ? "Włączone" : "Wyłączone"}</span>
        </label>
      </div>

      <div className="settings-security-row">
        <div>
          <strong>Kod z e-maila przy logowaniu (2FA)</strong>
          <p className="field-note">
            {hasPassword
              ? "Po haśle trzeba wpisać 6-cyfrowy kod wysłany na Twój adres. Bez dostępu do skrzynki nie zalogujesz się hasłem. Logowanie przez Google zabezpiecza Twoje konto Google."
              : "To konto loguje się przez Google, więc zabezpiecza je Twoje konto Google. Kod będzie można włączyć po ustawieniu hasła."}
          </p>
        </div>
        {!hasPassword ? null : security.twoFactorEmail ? (
          <button type="button" className="ghost-button" disabled={isSaving} onClick={() => { setIsDisabling(true); setError(null); setNotice(null); }}>Wyłącz kod</button>
        ) : (
          <button type="button" className="primary-button" disabled={isSaving} onClick={() => void start()}>{challenge ? "Wyślij nowy kod" : "Włącz kod"}</button>
        )}
      </div>

      {challenge && !security.twoFactorEmail ? (
        <form className="settings-security-step" onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
          <p className="field-note">Wysłaliśmy kod na {email}. Wpisz go, żeby potwierdzić, że wiadomości docierają.</p>
          {challenge.previewCode ? <p className="field-note">Tryb developerski, kod: <strong>{challenge.previewCode}</strong></p> : null}
          <label className="field">
            <span>Kod z e-maila</span>
            <input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={SIGN_IN_CODE_LENGTH + 1} />
          </label>
          <div className="sprint-action-row">
            <button type="submit" className="primary-button" disabled={isSaving || code.trim().length < SIGN_IN_CODE_LENGTH}>Potwierdź i włącz</button>
            <button type="button" className="ghost-button" onClick={() => setChallenge(null)}>Anuluj</button>
          </div>
        </form>
      ) : null}

      {isDisabling && security.twoFactorEmail ? (
        <form className="settings-security-step" onSubmit={(event) => { event.preventDefault(); void disable(); }}>
          <PasswordField label="Aktualne hasło" value={password} autoComplete="current-password" disabled={isSaving} onChange={setPassword} placeholder="Wpisz obecne hasło" />
          <div className="sprint-action-row">
            <button type="submit" className="primary-button" disabled={isSaving || !password}>Wyłącz kod</button>
            <button type="button" className="ghost-button" onClick={() => { setIsDisabling(false); setPassword(""); }}>Anuluj</button>
          </div>
        </form>
      ) : null}

      {error ? <p className="field-note field-note-error mt-3" role="alert">{error}</p> : null}
      {notice ? <p className="field-note mt-3" role="status">{notice}</p> : null}
    </section>
  );
}
