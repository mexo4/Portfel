import bcrypt from "bcryptjs";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import {
  SIGN_IN_CODE_ATTEMPTS,
  SIGN_IN_CODE_LENGTH,
  SIGN_IN_CODE_MINUTES,
  describeDevice,
  isIdleLogoutChoice,
  type AccountSecuritySettings,
} from "@/lib/security-settings";
import { execute, queryOne, withTransaction } from "@/lib/server/db";
import { sendLoginNoticeEmail, sendSignInCodeEmail } from "@/lib/server/email";

export type SignInCodePurpose = "login" | "enable-two-factor" | "change-password";

/** A refusal whose message may be shown to the user. */
export class AccountSecurityError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "AccountSecurityError";
    this.status = status;
  }
}

type SecurityRow = {
  email: string;
  password_hash: string | null;
  idle_logout_minutes: number | null;
  login_notice: boolean;
  two_factor_email: boolean;
};

const readRow = async (userId: string) => {
  const row = await queryOne<SecurityRow>(
    "SELECT email, password_hash, idle_logout_minutes, login_notice, two_factor_email FROM users WHERE id = $1",
    [userId]
  );
  if (!row) throw new AccountSecurityError("Nie znaleziono konta.", 404);
  return row;
};

const toSettings = (row: SecurityRow): AccountSecuritySettings => ({
  idleLogoutMinutes: row.idle_logout_minutes ?? null,
  loginNotice: row.login_notice === true,
  twoFactorEmail: row.two_factor_email === true,
});

export const getSecuritySettings = async (userId: string) => toSettings(await readRow(userId));

export const updateSecuritySettings = async (userId: string, patch: { idleLogoutMinutes?: unknown; loginNotice?: unknown }) => {
  const current = await readRow(userId);
  const idle = patch.idleLogoutMinutes === undefined ? current.idle_logout_minutes : patch.idleLogoutMinutes;
  const notice = patch.loginNotice === undefined ? current.login_notice : patch.loginNotice;
  if (!isIdleLogoutChoice(idle) || typeof notice !== "boolean") throw new AccountSecurityError("Nieprawidłowe ustawienia.");
  const now = new Date().toISOString();
  await withTransaction(async (transaction) => {
    await transaction.execute(
      "UPDATE users SET idle_logout_minutes = $1, login_notice = $2, updated_at = $3 WHERE id = $4",
      [idle, notice, now, userId]
    );
    // A newly set limit starts counting now, so no signed-in device is dropped at once for its past.
    if (idle !== current.idle_logout_minutes) {
      await transaction.execute("UPDATE sessions SET last_seen_at = $1 WHERE user_id = $2", [now, userId]);
    }
  });
  return getSecuritySettings(userId);
};

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
/** The long random token is not stored, so a code cannot be guessed from the database. */
const hashCode = (token: string, code: string) => sha256(`${token}:${code}`);

/**
 * A new code by e-mail, replacing an earlier one for the same purpose. The returned token goes back
 * to the browser; the code only to the mailbox (and, on a developer's machine without a mail key,
 * into the answer, as the verification links do).
 */
export const sendNewSignInCode = async (userId: string, purpose: SignInCodePurpose, origin: string) => {
  const { email } = await readRow(userId);
  const token = randomBytes(32).toString("hex");
  const code = String(randomInt(0, 10 ** SIGN_IN_CODE_LENGTH)).padStart(SIGN_IN_CODE_LENGTH, "0");
  const now = Date.now();
  await withTransaction(async (transaction) => {
    await transaction.execute("DELETE FROM sign_in_codes WHERE (user_id = $1 AND purpose = $2) OR expires_at <= $3",
      [userId, purpose, new Date(now).toISOString()]);
    await transaction.execute(
      `INSERT INTO sign_in_codes (token_hash, user_id, purpose, code_hash, attempts, created_at, expires_at)
       VALUES ($1, $2, $3, $4, 0, $5, $6)`,
      [sha256(token), userId, purpose, hashCode(token, code), new Date(now).toISOString(),
        new Date(now + SIGN_IN_CODE_MINUTES * 60_000).toISOString()]
    );
  });
  let sent = false;
  try {
    sent = (await sendSignInCodeEmail(email, code, purpose, origin)).sent;
  } catch {
    sent = false;
  }
  const isDeveloperMachine = process.env.NODE_ENV !== "production";
  if (!sent && !isDeveloperMachine) {
    await execute("DELETE FROM sign_in_codes WHERE token_hash = $1", [sha256(token)]);
    throw new AccountSecurityError("Nie udało się wysłać kodu e-mailem. Spróbuj ponownie za chwilę.", 503);
  }
  return { challenge: token, ...(!sent && isDeveloperMachine ? { previewCode: code } : {}) };
};

/** The account the code belongs to; each code works once and survives only a few wrong tries. */
export const redeemSignInCode = async (challenge: unknown, purpose: SignInCodePurpose, code: unknown) => {
  const token = typeof challenge === "string" ? challenge : "";
  const typed = typeof code === "string" ? code.replace(/\s/g, "") : "";
  const outcome = await withTransaction(async (transaction) => {
    const rows = await transaction.query<{ user_id: string; code_hash: string; attempts: number; expires_at: string }>(
      "SELECT user_id, code_hash, attempts, expires_at FROM sign_in_codes WHERE token_hash = $1 AND purpose = $2 FOR UPDATE",
      [sha256(token), purpose]
    );
    const row = rows[0];
    if (!row || Date.parse(row.expires_at) <= Date.now()) {
      return { error: "Kod wygasł. Zacznij od początku, a wyślemy nowy." };
    }
    const matches = timingSafeEqual(Buffer.from(row.code_hash, "hex"), Buffer.from(hashCode(token, typed), "hex"));
    if (matches) {
      await transaction.execute("DELETE FROM sign_in_codes WHERE token_hash = $1", [sha256(token)]);
      return { userId: row.user_id };
    }
    // Counted inside the transaction and kept: the refusal is thrown only after it is committed.
    if (row.attempts + 1 >= SIGN_IN_CODE_ATTEMPTS) {
      await transaction.execute("DELETE FROM sign_in_codes WHERE token_hash = $1", [sha256(token)]);
      return { error: "Za dużo błędnych kodów. Zacznij od początku, a wyślemy nowy." };
    }
    await transaction.execute("UPDATE sign_in_codes SET attempts = attempts + 1 WHERE token_hash = $1", [sha256(token)]);
    return { error: "Niepoprawny kod." };
  });
  if (!outcome.userId) throw new AccountSecurityError(outcome.error ?? "Niepoprawny kod.");
  return outcome.userId;
};

/**
 * Saves a new password: waiting reset links and e-mail codes die with the old one, and every
 * session ends, so a device someone else is signed in on is signed out too.
 */
export const replacePassword = async (userId: string, passwordHash: string) => {
  await withTransaction(async (transaction) => {
    await transaction.execute(
      "UPDATE users SET password_hash = $1, updated_at = $2 WHERE id = $3",
      [passwordHash, new Date().toISOString(), userId]
    );
    await transaction.execute("DELETE FROM password_reset_tokens WHERE user_id = $1", [userId]);
    await transaction.execute("DELETE FROM sessions WHERE user_id = $1", [userId]);
    await transaction.execute("DELETE FROM sign_in_codes WHERE user_id = $1", [userId]);
  });
};

/**
 * A new password confirmed by a code from the mailbox instead of the old password. The mailbox
 * already resets a password, so this opens no new way in. It also gives a Google account its first
 * password.
 */
export const changePasswordWithEmailCode = async (userId: string, challenge: unknown, code: unknown, newPassword: unknown) => {
  // Checked first, so a refused password does not use up the code.
  if (typeof newPassword !== "string" || newPassword.length < 8) {
    throw new AccountSecurityError("Nowe hasło musi mieć co najmniej 8 znaków.");
  }
  if ((await redeemSignInCode(challenge, "change-password", code)) !== userId) {
    throw new AccountSecurityError("Niepoprawny kod.");
  }
  await replacePassword(userId, await bcrypt.hash(newPassword, 12));
};

export const startTwoFactorEnrolment = async (userId: string, origin: string) => {
  const row = await readRow(userId);
  if (!row.password_hash) throw new AccountSecurityError("To konto nie ma hasła. Logowanie przez Google zabezpiecza Twoje konto Google.");
  if (row.two_factor_email) throw new AccountSecurityError("Kod e-mail jest już włączony.", 409);
  return sendNewSignInCode(userId, "enable-two-factor", origin);
};

/** Turned on only after a code that arrived: an account is never locked behind e-mail that does not come. */
export const confirmTwoFactorEnrolment = async (userId: string, challenge: unknown, code: unknown) => {
  if ((await redeemSignInCode(challenge, "enable-two-factor", code)) !== userId) {
    throw new AccountSecurityError("Niepoprawny kod.");
  }
  await execute("UPDATE users SET two_factor_email = TRUE, updated_at = $1 WHERE id = $2", [new Date().toISOString(), userId]);
  return getSecuritySettings(userId);
};

export const disableTwoFactor = async (userId: string, password: unknown) => {
  const row = await readRow(userId);
  if (!row.password_hash || typeof password !== "string" || !(await bcrypt.compare(password, row.password_hash))) {
    throw new AccountSecurityError("Aktualne hasło jest niepoprawne.", 403);
  }
  await withTransaction(async (transaction) => {
    await transaction.execute("UPDATE users SET two_factor_email = FALSE, updated_at = $1 WHERE id = $2", [new Date().toISOString(), userId]);
    await transaction.execute("DELETE FROM sign_in_codes WHERE user_id = $1", [userId]);
  });
  return getSecuritySettings(userId);
};

/**
 * The way back in for someone whose codes do not arrive. An administrator can only turn the code
 * off, never on, and not their own: that takes their password, in the settings.
 */
export const disableTwoFactorByAdmin = async (adminUserId: string, targetUserId: string) => {
  if (adminUserId === targetUserId) {
    throw new AccountSecurityError("Swój kod wyłączysz w Ustawieniach, podając hasło.", 400);
  }
  await withTransaction(async (transaction) => {
    const changed = await transaction.query<{ id: string }>(
      "UPDATE users SET two_factor_email = FALSE, updated_at = $1 WHERE id = $2 RETURNING id",
      [new Date().toISOString(), targetUserId]
    );
    if (!changed[0]) throw new AccountSecurityError("Nie znaleziono konta.", 404);
    await transaction.execute("DELETE FROM sign_in_codes WHERE user_id = $1", [targetUserId]);
  });
};

/** Tells the owner about a sign-in, when they asked for that. A failure never stops the sign-in. */
export const notifySignIn = async (userId: string, details: { userAgent: string | null; method: "password" | "google"; origin: string }) => {
  try {
    const row = await readRow(userId);
    if (!row.login_notice) return;
    await sendLoginNoticeEmail(row.email, {
      when: new Intl.DateTimeFormat("pl-PL", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Warsaw" }).format(new Date()),
      device: describeDevice(details.userAgent),
      method: details.method === "google" ? "przez Google" : "hasłem",
      resetUrl: `${details.origin}/forgot-password`,
    });
  } catch {
    console.warn("sign-in notice was not sent");
  }
};
