/** The sign-in safety choices of an account. Pure, client-safe. They live in their own columns, not in the profile. */

export const IDLE_LOGOUT_OPTIONS = [
  { minutes: null, label: "Nigdy (do 30 dni)" },
  { minutes: 15, label: "Po 15 minutach" },
  { minutes: 30, label: "Po 30 minutach" },
  { minutes: 60, label: "Po godzinie" },
  { minutes: 240, label: "Po 4 godzinach" },
  { minutes: 1440, label: "Po 24 godzinach" },
] as const;

export type AccountSecuritySettings = {
  /** Signed out after this long without a click, key or scroll; null keeps the session. */
  idleLogoutMinutes: number | null;
  loginNotice: boolean;
  /** A code sent by e-mail is needed after the password. */
  twoFactorEmail: boolean;
};

export const DEFAULT_SECURITY_SETTINGS: AccountSecuritySettings = { idleLogoutMinutes: null, loginNotice: false, twoFactorEmail: false };

export const isIdleLogoutChoice = (value: unknown): value is number | null =>
  IDLE_LOGOUT_OPTIONS.some((option) => option.minutes === value);

export const SIGN_IN_CODE_LENGTH = 6;
export const SIGN_IN_CODE_MINUTES = 10;
export const SIGN_IN_CODE_ATTEMPTS = 5;

/** How often the browser tells the server the user is still there. */
export const ACTIVITY_HEARTBEAT_MS = 60_000;
/** The server allows for a late heartbeat before it ends an idle session. */
export const IDLE_GRACE_MS = 2 * ACTIVITY_HEARTBEAT_MS;

export const isSessionIdle = (lastSeenAt: string | null | undefined, idleLogoutMinutes: number | null | undefined, now = Date.now()) => {
  if (!idleLogoutMinutes) return false;
  const seen = lastSeenAt ? Date.parse(lastSeenAt) : Number.NaN;
  return Number.isFinite(seen) && now - seen > idleLogoutMinutes * 60_000 + IDLE_GRACE_MS;
};

/** "Chrome, Windows" from a browser's own description of itself; only for the user's own sign-in e-mail. */
export const describeDevice = (userAgent: string | null | undefined) => {
  const text = userAgent ?? "";
  const browser = /Edg(?:e|A|iOS)?\//.test(text) ? "Edge"
    : /OPR\/|Opera/.test(text) ? "Opera"
      : /SamsungBrowser\//.test(text) ? "Samsung Internet"
        : /Firefox\/|FxiOS\//.test(text) ? "Firefox"
          : /Chrome\/|CriOS\//.test(text) ? "Chrome"
            : /Safari\//.test(text) ? "Safari"
              : "nieznana przeglądarka";
  const system = /Windows/.test(text) ? "Windows"
    : /Android/.test(text) ? "Android"
      : /iPhone|iPad|iPod/.test(text) ? "iPhone lub iPad"
        : /Mac OS X|Macintosh/.test(text) ? "macOS"
          : /Linux|X11/.test(text) ? "Linux"
            : "nieznany system";
  return `${browser}, ${system}`;
};
