"use client";

import Link from "next/link";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import PasswordField from "@/components/PasswordField";
import { ApiError, loginUser, registerUser, verifyLoginCode } from "@/lib/api";
import { SIGN_IN_CODE_LENGTH } from "@/lib/security-settings";

type AuthCardProps = {
  mode: "login" | "register";
  initialError?: string | null;
  initialNotice?: string | null;
  googleOAuthAvailable?: boolean;
};

type VerificationErrorPayload = {
  requiresVerification?: boolean;
  verificationSent?: boolean;
  previewUrl?: string | null;
};

const getVerificationPayload = (error: unknown) => {
  if (!(error instanceof ApiError) || !error.payload || typeof error.payload !== "object") {
    return null;
  }

  const payload = error.payload as VerificationErrorPayload;
  return payload.requiresVerification ? payload : null;
};

const subscribeToHydration = () => () => undefined;
const getClientHydrationSnapshot = () => true;
const getServerHydrationSnapshot = () => false;

function GoogleMark() {
  return (
    <svg className="google-mark" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-1.99 3.02v2.52h3.24c1.9-1.75 2.97-4.33 2.97-7.37Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.7 0 4.96-.89 6.63-2.4l-3.24-2.52c-.9.6-2.05.95-3.39.95-2.61 0-4.82-1.76-5.61-4.13H3.05v2.6A10 10 0 0 0 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.39 13.9A6.01 6.01 0 0 1 6.08 12c0-.66.12-1.3.31-1.9V7.5H3.05A10 10 0 0 0 2 12c0 1.61.39 3.14 1.05 4.5l3.34-2.6Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.97c1.47 0 2.79.5 3.83 1.48l2.87-2.87C16.96 2.96 14.7 2 12 2a10 10 0 0 0-8.95 5.5l3.34 2.6C7.18 7.73 9.39 5.97 12 5.97Z"
      />
    </svg>
  );
}

export default function AuthCard({
  mode,
  initialError = null,
  initialNotice = null,
  googleOAuthAvailable = true,
}: AuthCardProps) {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(initialNotice);
  const [verificationPreviewUrl, setVerificationPreviewUrl] = useState<string | null>(null);
  const isHydrated = useSyncExternalStore(
    subscribeToHydration,
    getClientHydrationSnapshot,
    getServerHydrationSnapshot
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** Set once the password is accepted and the account also wants the code from its mailbox. */
  const [codeStep, setCodeStep] = useState<{ challenge: string; previewCode?: string } | null>(null);
  const [code, setCode] = useState("");
  const displayNameRef = useRef<HTMLInputElement | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const isRegister = mode === "register";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    const submittedDisplayName = displayNameRef.current?.value ?? displayName;
    const normalizedEmail = (emailRef.current?.value ?? email).trim();
    const submittedPassword = passwordRef.current?.value ?? password;

    if (isRegister && submittedDisplayName.trim().length < 2) {
      setError("Podaj nazwę użytkownika złożoną z co najmniej 2 znaków.");
      displayNameRef.current?.focus();
      return;
    }

    if (!/^\S+@\S+\.\S+$/.test(normalizedEmail)) {
      setError("Podaj poprawny adres email.");
      emailRef.current?.focus();
      return;
    }

    if (submittedPassword.length < 8) {
      setError("Hasło musi mieć co najmniej 8 znaków.");
      passwordRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setNotice(null);
    setVerificationPreviewUrl(null);

    let shouldKeepSubmitting = false;

    try {
      if (isRegister) {
        const response = await registerUser({
          displayName: submittedDisplayName,
          email: normalizedEmail,
          password: submittedPassword,
        });

        setNotice(
          response.verificationSent
            ? "Konto utworzone. Wysłaliśmy email z linkiem potwierdzającym."
            : "Konto utworzone. Potwierdź adres email, aby się zalogować."
        );
        setVerificationPreviewUrl(response.previewUrl);
        return;
      }

      const result = await loginUser({ email: normalizedEmail, password: submittedPassword });
      if (result.twoFactorRequired && result.challenge) {
        setCodeStep({ challenge: result.challenge, previewCode: result.previewCode });
        setCode("");
        return;
      }
      shouldKeepSubmitting = true;
      window.location.replace("/dashboard");
    } catch (submitError) {
      const verificationPayload = getVerificationPayload(submitError);

      if (verificationPayload) {
        setNotice(
          verificationPayload.verificationSent
            ? "Wysłaliśmy nowy link potwierdzający email."
            : "Potwierdź email przed logowaniem."
        );
        setVerificationPreviewUrl(verificationPayload.previewUrl ?? null);
      }

      setError(
        submitError instanceof Error ? submitError.message : "Nie udało się zapisać formularza."
      );
    } finally {
      if (!shouldKeepSubmitting) {
        setIsSubmitting(false);
      }
    }
  };

  const handleCodeSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting || !codeStep) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await verifyLoginCode({ challenge: codeStep.challenge, code });
      window.location.replace("/dashboard");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Nie udało się sprawdzić kodu.");
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-page">
      <div className="auth-layout">
        <section className="auth-brand" aria-labelledby="auth-brand-heading">
          <Link className="auth-logo" href="/" aria-label="Mexo - strona główna">
            Mexo
          </Link>
          <div className="auth-brand-copy">
            <p className="auth-brand-kicker">Portfel inwestora</p>
            <h1 id="auth-brand-heading">Twoje inwestycje. W jednym miejscu.</h1>
          </div>
        </section>

        <section className="auth-surface" aria-labelledby="auth-heading">
          <div className="auth-heading-group">
            <p className="auth-section-label">{isRegister ? "Nowe konto" : "Witaj ponownie"}</p>
            <h2 id="auth-heading">{isRegister ? "Utwórz konto" : "Zaloguj się"}</h2>
            <p>
              {isRegister
                ? "Zacznij korzystać z portfela Mexo."
                : "Kontynuuj do swojego portfela."}
            </p>
          </div>

          {codeStep ? (
            <form className="auth-form" onSubmit={handleCodeSubmit} noValidate>
              <p className="field-note" role="status">Wysłaliśmy 6-cyfrowy kod na Twój adres e-mail. Działa przez 10 minut.</p>
              {codeStep.previewCode ? <p className="field-note">Tryb developerski, kod: <strong>{codeStep.previewCode}</strong></p> : null}
              <label className="field">
                <span>Kod z e-maila</span>
                <input value={code} onChange={(event) => setCode(event.target.value)} disabled={isSubmitting} inputMode="numeric" autoComplete="one-time-code" maxLength={SIGN_IN_CODE_LENGTH + 1} autoFocus />
              </label>
              {error ? <p className="field-note field-note-error" role="alert">{error}</p> : null}
              <button className="primary-button auth-submit-button" type="submit" disabled={isSubmitting || code.trim().length < SIGN_IN_CODE_LENGTH} aria-busy={isSubmitting}>
                {isSubmitting ? "Sprawdzam..." : "Potwierdź kod"}
              </button>
              <button type="button" className="ghost-button" onClick={() => { setCodeStep(null); setPassword(""); setError(null); }}>Wróć do logowania</button>
            </form>
          ) : (<>
          {googleOAuthAvailable ? (
            <a className="google-button" href="/api/auth/oauth/google">
              <GoogleMark />
              <span>Kontynuuj z Google</span>
            </a>
          ) : (
            <aside className="auth-local-oauth-notice" aria-label="Lokalne logowanie Google">
              <strong>Logowanie Google jest niedostępne lokalnie</strong>
              <p>
                Użyj emailu i hasła. Konto założone przez Google może ustawić lokalne
                hasło przez <Link href="/forgot-password">reset hasła</Link> — w trybie
                developerskim otrzymasz jednorazowy link na tej stronie.
              </p>
            </aside>
          )}

          <div className="auth-divider" aria-hidden="true">
            <span />
            <strong>lub przez email</strong>
            <span />
          </div>

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            {isRegister ? (
              <label className="field">
                <span>Nazwa użytkownika</span>
                <input
                  ref={displayNameRef}
                  value={displayName}
                  disabled={!isHydrated || isSubmitting}
                  autoComplete="name"
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="Np. Jan Kowalski"
                />
              </label>
            ) : null}

            <label className="field">
              <span>Email</span>
              <input
                ref={emailRef}
                type="email"
                value={email}
                disabled={!isHydrated || isSubmitting}
                autoComplete="email"
                onChange={(event) => setEmail(event.target.value)}
                placeholder="twój@email.com"
              />
            </label>

            <PasswordField
              label="Hasło"
              value={password}
              inputRef={passwordRef}
              autoComplete={isRegister ? "new-password" : "current-password"}
              disabled={!isHydrated || isSubmitting}
              onChange={setPassword}
              placeholder="Minimum 8 znaków"
            />

            {!isRegister ? (
              <p className="auth-inline-link">
                <Link href="/forgot-password">Nie pamiętasz hasła?</Link>
              </p>
            ) : null}

            {error ? (
              <p className="field-note field-note-error" role="alert">
                {error}
              </p>
            ) : null}
            {notice ? (
              <p className="field-note" role="status">
                {notice}
              </p>
            ) : null}
            {verificationPreviewUrl ? (
              <p className="field-note">
                Tryb developerski: {" "}
                <a className="auth-link" href={verificationPreviewUrl}>
                  otwórz link weryfikacyjny
                </a>
              </p>
            ) : null}

            {isRegister ? (
              <p className="field-note auth-terms-note">
                Zakładając konto, akceptujesz <Link href="/terms" target="_blank">Regulamin</Link> i potwierdzasz, że znasz <Link href="/privacy" target="_blank">Politykę prywatności</Link>.
              </p>
            ) : null}

            <button
              className="primary-button auth-submit-button"
              type="submit"
              disabled={!isHydrated || isSubmitting}
              aria-busy={isSubmitting}
            >
              {isSubmitting
                ? isRegister
                  ? "Tworzenie konta..."
                  : "Logowanie..."
                : isRegister
                  ? "Utwórz konto"
                  : "Zaloguj się"}
            </button>
          </form>

          </>)}

          <p className="auth-switch-copy">
            {isRegister ? "Masz już konto?" : "Nie masz jeszcze konta?"}{" "}
            <Link href={isRegister ? "/login" : "/register"}>
              {isRegister ? "Zaloguj się" : "Utwórz konto"}
            </Link>
          </p>
          <nav className="public-legal-links auth-legal-links" aria-label="Dokumenty Mexo">
            <Link href="/privacy">Prywatność</Link>
            <Link href="/terms">Regulamin</Link>
          </nav>
        </section>
      </div>
    </main>
  );
}
