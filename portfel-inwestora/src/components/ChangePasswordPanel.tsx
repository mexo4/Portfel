"use client";

import { useRef, useState } from "react";
import PasswordField from "@/components/PasswordField";
import { changePassword, requestPasswordChangeCode } from "@/lib/api";
import { SIGN_IN_CODE_LENGTH } from "@/lib/security-settings";

type ChangePasswordPanelProps = {
  email: string;
  hasPassword?: boolean;
};

export default function ChangePasswordPanel({ email, hasPassword = true }: ChangePasswordPanelProps) {
  // A Google account has no old password to type, so it confirms with the code.
  const [method, setMethod] = useState<"password" | "code">(hasPassword ? "password" : "code");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [challenge, setChallenge] = useState<{ token: string; previewCode?: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const currentPasswordRef = useRef<HTMLInputElement | null>(null);
  const newPasswordRef = useRef<HTMLInputElement | null>(null);
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null);
  const byCode = method === "code";

  const resetForm = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setChallenge(null);
    setCode("");
  };

  const chooseMethod = (next: "password" | "code") => {
    setMethod(next);
    setChallenge(null);
    setCode("");
    setError(null);
    setMessage(null);
  };

  const sendCode = async () => {
    setMessage(null);
    setError(null);
    setIsSubmitting(true);

    try {
      const result = await requestPasswordChangeCode();
      setChallenge({ token: result.challenge, previewCode: result.previewCode });
      setCode("");
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Nie udało się wysłać kodu.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    setMessage(null);

    if (!byCode && currentPassword.length < 8) {
      setError("Podaj aktualne hasło.");
      currentPasswordRef.current?.focus();
      return;
    }

    if (newPassword.length < 8) {
      setError("Nowe hasło musi mieć co najmniej 8 znaków.");
      newPasswordRef.current?.focus();
      return;
    }

    if (newPassword !== confirmPassword) {
      setError("Nowe hasła muszą być identyczne.");
      confirmPasswordRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await changePassword(
        byCode ? { challenge: challenge?.token ?? "", code, newPassword } : { currentPassword, newPassword }
      );
      setMessage("Hasło zostało zapisane. Inne urządzenia zostały wylogowane.");
      resetForm();
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : "Nie udało się zmienić hasła."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section className="panel panel-compact">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="eyebrow">Bezpieczeństwo</p>
          <h2 className="section-title">Zmiana hasła</h2>
        </div>
        <p className="section-copy">
          Tu zostajesz zalogowany, a inne urządzenia i stare linki resetu hasła przestają działać.
        </p>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (byCode && !challenge) void sendCode();
          else void handleSubmit();
        }}
      >
        {hasPassword ? (
          <label className="field mt-6">
            <span>Czym potwierdzasz zmianę</span>
            <select value={method} disabled={isSubmitting} onChange={(event) => chooseMethod(event.target.value === "code" ? "code" : "password")}>
              <option value="password">Aktualnym hasłem</option>
              <option value="code">Kodem z e-maila</option>
            </select>
          </label>
        ) : (
          <p className="section-copy mt-6">
            To konto loguje się przez Google. Hasło do Mexo ustawisz tutaj, potwierdzając je kodem z e-maila.
          </p>
        )}

        <div className="profile-grid mt-4">
          {byCode ? null : (
            <PasswordField
              label="Aktualne hasło"
              value={currentPassword}
              inputRef={currentPasswordRef}
              autoComplete="current-password"
              onChange={setCurrentPassword}
              placeholder="Wpisz obecne hasło"
            />
          )}
          <PasswordField
            label="Nowe hasło"
            value={newPassword}
            inputRef={newPasswordRef}
            autoComplete="new-password"
            onChange={setNewPassword}
            placeholder="Minimum 8 znaków"
          />
          <PasswordField
            label="Powtórz nowe hasło"
            value={confirmPassword}
            inputRef={confirmPasswordRef}
            autoComplete="new-password"
            onChange={setConfirmPassword}
            placeholder="Wpisz nowe hasło ponownie"
          />
          {byCode && challenge ? (
            <label className="field">
              <span>Kod z e-maila</span>
              <input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={SIGN_IN_CODE_LENGTH + 1} />
            </label>
          ) : null}
        </div>

        {byCode ? (
          <p className="field-note mt-3">
            {challenge ? `Wysłaliśmy kod na ${email}. Działa przez 10 minut i tylko raz.` : `Kod wyślemy na ${email}.`}
          </p>
        ) : null}
        {byCode && challenge?.previewCode ? <p className="field-note">Tryb developerski, kod: <strong>{challenge.previewCode}</strong></p> : null}
        {message ? <p className="field-note mt-4" role="status">{message}</p> : null}
        {error ? <p className="field-note field-note-error mt-4" role="alert">{error}</p> : null}

        <div className="sprint-action-row mt-5">
          {byCode && !challenge ? (
            <button className="primary-button" type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Wysyłam kod..." : "Wyślij kod na e-mail"}
            </button>
          ) : (
            <button className="primary-button" type="submit" disabled={isSubmitting || (byCode && code.trim().length < SIGN_IN_CODE_LENGTH)}>
              {isSubmitting ? "Zapisuję hasło..." : hasPassword ? "Zmień hasło" : "Ustaw hasło"}
            </button>
          )}
          {byCode && challenge ? (
            <button className="ghost-button" type="button" disabled={isSubmitting} onClick={() => { void sendCode(); }}>
              Wyślij nowy kod
            </button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
