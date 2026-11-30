import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Pool } from "pg";
import {
  DEFAULT_SECURITY_SETTINGS,
  IDLE_GRACE_MS,
  describeDevice,
  isIdleLogoutChoice,
  isSessionIdle,
} from "../src/lib/security-settings.ts";
import { normalizeUserProfile } from "../src/lib/profile.ts";
import { AUTH_RATE_LIMIT_POLICIES } from "../src/lib/server/auth-rate-limit.ts";

test("only the offered idle limits are accepted, and none is the default", () => {
  for (const value of [null, 15, 30, 60, 240, 1440]) assert.equal(isIdleLogoutChoice(value), true, String(value));
  for (const value of [0, 1, -15, 16, "15", undefined, Number.NaN]) assert.equal(isIdleLogoutChoice(value), false, String(value));
  assert.deepEqual(DEFAULT_SECURITY_SETTINGS, { idleLogoutMinutes: null, loginNotice: false, twoFactorEmail: false });
});

test("a session is idle only past the limit and the heartbeat's grace; without a limit never", () => {
  const now = Date.parse("2026-03-01T12:00:00Z");
  const ago = (ms) => new Date(now - ms).toISOString();
  assert.equal(isSessionIdle(ago(15 * 60_000 + IDLE_GRACE_MS - 1000), 15, now), false);
  assert.equal(isSessionIdle(ago(15 * 60_000 + IDLE_GRACE_MS + 1000), 15, now), true);
  assert.equal(isSessionIdle(ago(40 * 24 * 3600_000), null, now), false);
  assert.equal(isSessionIdle(null, 15, now), false);
});

test("the sign-in e-mail names the browser and the system in plain words", () => {
  assert.equal(describeDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"), "Chrome, Windows");
  assert.equal(describeDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0"), "Edge, Windows");
  assert.equal(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), "Safari, iPhone lub iPad");
  assert.equal(describeDevice("Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0"), "Firefox, Android");
  assert.equal(describeDevice('<script>"'), "nieznana przeglądarka, nieznany system");
});

test("the browser cannot set the safety choices through the profile it saves", () => {
  const profile = normalizeUserProfile({ displayName: "A", email: "a@example.invalid", twoFactorEmail: false, security: { twoFactorEmail: false }, idleLogoutMinutes: null });
  for (const key of ["security", "twoFactorEmail", "idleLogoutMinutes", "loginNotice"]) assert.equal(key in profile, false, key);
});

test("the sign-in route asks for the code before it makes a session; the changes need the same origin", async () => {
  const read = (file) => readFile(`src/${file}`, "utf8");
  const login = await read("app/api/auth/login/route.ts");
  assert.ok(login.indexOf("twoFactorRequired: true") > 0 && login.indexOf("twoFactorRequired: true") < login.indexOf("createSessionForUser(user.id)"));
  for (const file of ["app/api/account/security/route.ts", "app/api/account/security/two-factor/route.ts", "app/api/auth/activity/route.ts"]) {
    assert.match(await read(file), /isSameOriginMutation\(request\)/, file);
  }
  assert.match(await read("app/api/auth/login/verify/route.ts"), /applyAuthRateLimit\(request, "signInCode"/);
  const adminRoute = await read("app/api/admin/users/[userId]/two-factor/route.ts");
  assert.match(adminRoute, /admin\.role !== "admin"/);
  assert.match(adminRoute, /isSameOriginMutation\(request\)/);
  assert.deepEqual([...adminRoute.matchAll(/export async function (\w+)/g)].map((match) => match[1]), ["DELETE"], "an admin can only turn it off");
  assert.ok(login.indexOf('"signInCodeSend", user.id') > 0 && login.indexOf('"signInCodeSend", user.id') < login.indexOf("sendNewSignInCode(user.id"));
  assert.deepEqual(AUTH_RATE_LIMIT_POLICIES.signInCodeSend, { limit: 20, identityLimit: 6, windowMs: 60 * 60_000 });
  const auth = await read("lib/server/auth.ts");
  assert.match(auth, /isSessionIdle\(sessionUser\.last_seen_at, sessionUser\.idle_logout_minutes\)/);
  // A reset link and every other password change drop the waiting codes and the sessions.
  assert.equal(auth.match(/DELETE FROM sign_in_codes WHERE user_id = \$1/g).length, 1);
  assert.match(auth, /await replacePassword\(user\.id, /);
  const replace = (await read("lib/server/account-security.ts")).match(/export const replacePassword[\s\S]*?\r?\n\};/)[0];
  for (const table of ["password_reset_tokens", "sessions", "sign_in_codes"]) assert.ok(replace.includes(`DELETE FROM ${table} WHERE user_id = $1`), table);
  const change = await read("app/api/auth/change-password/route.ts");
  assert.match(change, /isSameOriginMutation\(request\)/);
  assert.match(change, /sendsCode \? "signInCodeSend" : byCode \? "signInCode" : "login"/);
  assert.ok(change.indexOf("applyAuthRateLimit(request") < change.indexOf("sendNewSignInCode(user.id"), "the limit comes first");
  assert.ok(change.indexOf("createSessionForUser(user.id)") > change.indexOf("changePasswordWithEmailCode(user.id"), "this browser stays signed in");
  // Moving the pointer after a long sleep must not restart the clock before it is checked.
  // Every signed-in screen reports activity, or the server would end the session of someone at work.
  for (const file of ["components/PortfolioApp.tsx", "app/admin/page.tsx"]) assert.match(await read(file), /<IdleLogout minutes=/, file);
  assert.match(await read("components/IdleLogout.tsx"), /const onInput = \(\) => \{ if \(!isLeaving && !check\(\)\) remember\(\); \};/);
});

const databaseUrl = process.env.MEXO_PRIVACY_TEST_DATABASE_URL;

test("e-mail codes on a real PostgreSQL: once, for one purpose, a few tries, ten minutes", { skip: !databaseUrl }, async () => {
  const parsed = new URL(databaseUrl);
  assert.ok(["127.0.0.1", "::1", "localhost"].includes(parsed.hostname), "only a loopback PostgreSQL");
  assert.equal(decodeURIComponent(parsed.username), "mexo_privacy_test");
  assert.equal(decodeURIComponent(parsed.pathname.slice(1)), "mexo_privacy_test");
  const schema = `security_${randomUUID().replaceAll("-", "")}`;
  const adminPool = new Pool({ connectionString: databaseUrl });
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  const scoped = new URL(databaseUrl);
  scoped.searchParams.set("options", `-csearch_path=${schema}`);
  const previous = { DATABASE_URL: process.env.DATABASE_URL, NODE_ENV: process.env.NODE_ENV, RESEND_API_KEY: process.env.RESEND_API_KEY };
  process.env.DATABASE_URL = scoped.toString();
  process.env.NODE_ENV = "test";
  process.env.RESEND_API_KEY = ""; // No mail leaves this test.
  process.env.POSTGRES_CA_CERT_BASE64 = "";
  process.env.POSTGRES_CA_CERT_PATH = "";
  await globalThis.portfelPostgresPool?.end();
  globalThis.portfelPostgresPool = undefined;
  globalThis.portfelSchemaInitialization = null;

  try {
    const { initializeDatabase, query, execute } = await import("../src/lib/server/db.ts");
    const security = await import("../src/lib/server/account-security.ts");
    const { default: bcrypt } = await import("bcryptjs");
    await initializeDatabase();
    await initializeDatabase();
    const now = new Date().toISOString();
    await execute(`INSERT INTO users (id,email,password_hash,display_name,profile_json,portfolio_json,created_at,updated_at)
      VALUES ('u1','u1@example.invalid',$2,'U1','{}','{}',$1,$1),('u2','u2@example.invalid',$2,'U2','{}','{}',$1,$1),
             ('g1','g1@example.invalid',NULL,'G1','{}','{}',$1,$1)`, [now, await bcrypt.hash("right-password", 4)]);
    assert.deepEqual(await security.getSecuritySettings("u1"), DEFAULT_SECURITY_SETTINGS);

    await assert.rejects(security.updateSecuritySettings("u1", { idleLogoutMinutes: 7 }), /Nieprawidłowe/);
    await assert.rejects(security.updateSecuritySettings("u1", { loginNotice: "yes" }), /Nieprawidłowe/);
    await execute(`INSERT INTO sessions (id,user_id,token_hash,created_at,expires_at) VALUES ('s1','u1','h1','2020-01-01T00:00:00.000Z','2099-01-01T00:00:00.000Z')`);
    assert.deepEqual(await security.updateSecuritySettings("u1", { idleLogoutMinutes: 30, loginNotice: true }),
      { idleLogoutMinutes: 30, loginNotice: true, twoFactorEmail: false });
    const [session] = await query("SELECT last_seen_at FROM sessions WHERE id = 's1'");
    assert.ok(Date.parse(session.last_seen_at) > Date.now() - 60_000, "a new limit starts counting now");
    assert.equal((await security.updateSecuritySettings("u1", { loginNotice: false })).idleLogoutMinutes, 30);

    const wrong = (code) => (code === "000000" ? "111111" : "000000");
    const first = await security.sendNewSignInCode("u1", "login", "http://127.0.0.1");
    assert.match(first.previewCode, /^\d{6}$/);
    const [stored] = await query("SELECT token_hash, code_hash FROM sign_in_codes WHERE user_id = 'u1'");
    assert.ok(!JSON.stringify(stored).includes(first.challenge) && !JSON.stringify(stored).includes(first.previewCode));
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await assert.rejects(security.redeemSignInCode(first.challenge, "login", wrong(first.previewCode)), /Niepoprawny kod/, `try ${attempt}`);
    }
    await assert.rejects(security.redeemSignInCode(first.challenge, "login", wrong(first.previewCode)), /Za dużo błędnych/);
    await assert.rejects(security.redeemSignInCode(first.challenge, "login", first.previewCode), /Kod wygasł/, "the right code is dead too");

    const older = await security.sendNewSignInCode("u1", "login", "http://127.0.0.1");
    const newer = await security.sendNewSignInCode("u1", "login", "http://127.0.0.1");
    await assert.rejects(security.redeemSignInCode(older.challenge, "login", older.previewCode), /Kod wygasł/);
    await assert.rejects(security.redeemSignInCode(newer.challenge, "enable-two-factor", newer.previewCode), /Kod wygasł/, "another purpose");
    await assert.rejects(security.redeemSignInCode("not-a-token", "login", newer.previewCode), /Kod wygasł/);
    assert.equal(await security.redeemSignInCode(newer.challenge, "login", ` ${newer.previewCode.slice(0, 3)} ${newer.previewCode.slice(3)} `), "u1");
    await assert.rejects(security.redeemSignInCode(newer.challenge, "login", newer.previewCode), /Kod wygasł/, "once only");

    const late = await security.sendNewSignInCode("u1", "login", "http://127.0.0.1");
    await execute("UPDATE sign_in_codes SET expires_at = $1 WHERE user_id = 'u1'", [new Date(Date.now() - 1000).toISOString()]);
    await assert.rejects(security.redeemSignInCode(late.challenge, "login", late.previewCode), /Kod wygasł/);

    await assert.rejects(security.startTwoFactorEnrolment("g1", "http://127.0.0.1"), /nie ma hasła/);
    const enrol = await security.startTwoFactorEnrolment("u1", "http://127.0.0.1");
    await assert.rejects(security.confirmTwoFactorEnrolment("u1", enrol.challenge, wrong(enrol.previewCode)), /Niepoprawny kod/);
    assert.equal((await security.getSecuritySettings("u1")).twoFactorEmail, false);
    await assert.rejects(security.confirmTwoFactorEnrolment("u2", enrol.challenge, enrol.previewCode), /Niepoprawny kod/, "another account");
    assert.equal((await security.getSecuritySettings("u2")).twoFactorEmail, false);
    const again = await security.startTwoFactorEnrolment("u1", "http://127.0.0.1");
    assert.equal((await security.confirmTwoFactorEnrolment("u1", again.challenge, again.previewCode)).twoFactorEmail, true);
    await assert.rejects(security.disableTwoFactor("u1", "wrong-password"), /hasło jest niepoprawne/);
    assert.equal((await security.disableTwoFactor("u1", "right-password")).twoFactorEmail, false);

    // In production a code that cannot be sent is refused and not kept, and never shown.
    process.env.NODE_ENV = "production";
    await assert.rejects(security.sendNewSignInCode("u2", "login", "http://127.0.0.1"), /Nie udało się wysłać kodu/);
    assert.equal((await query("SELECT user_id FROM sign_in_codes WHERE user_id = 'u2'")).length, 0);
    process.env.NODE_ENV = "test";

    // An administrator lets a locked-out person back in, drops waiting codes, and cannot do it to themselves.
    await execute("UPDATE users SET two_factor_email = TRUE WHERE id IN ('u1','u2')");
    const waiting = await security.sendNewSignInCode("u2", "login", "http://127.0.0.1");
    await assert.rejects(security.disableTwoFactorByAdmin("u1", "u1"), /w Ustawieniach/);
    await assert.rejects(security.disableTwoFactorByAdmin("u1", "nobody"), /Nie znaleziono konta/);
    await security.disableTwoFactorByAdmin("u1", "u2");
    assert.equal((await security.getSecuritySettings("u2")).twoFactorEmail, false);
    assert.equal((await security.getSecuritySettings("u1")).twoFactorEmail, true, "only the chosen account");
    await assert.rejects(security.redeemSignInCode(waiting.challenge, "login", waiting.previewCode), /Kod wygasł/);

    // A password change confirmed by a code: its own purpose, its own account, then everything old ends.
    const signInCode = await security.sendNewSignInCode("u1", "login", "http://127.0.0.1");
    await assert.rejects(security.changePasswordWithEmailCode("u1", signInCode.challenge, signInCode.previewCode, "new-password-1"), /Kod wygasł/, "a sign-in code does not change a password");
    const change = await security.sendNewSignInCode("u1", "change-password", "http://127.0.0.1");
    await assert.rejects(security.changePasswordWithEmailCode("u1", change.challenge, change.previewCode, "short"), /co najmniej 8/);
    await assert.rejects(security.changePasswordWithEmailCode("u1", change.challenge, wrong(change.previewCode), "new-password-1"), /Niepoprawny kod/);
    await execute(`INSERT INTO sessions (id,user_id,token_hash,created_at,expires_at) VALUES ('s2','u1','h2',$1,'2099-01-01T00:00:00.000Z')`, [now]);
    await security.changePasswordWithEmailCode("u1", change.challenge, change.previewCode, "new-password-1");
    const passwordOf = async (id) => (await query("SELECT password_hash FROM users WHERE id = $1", [id]))[0].password_hash;
    assert.ok(await bcrypt.compare("new-password-1", await passwordOf("u1")), "the refused tries did not use up the code");
    assert.equal((await query("SELECT id FROM sessions WHERE user_id = 'u1'")).length, 0);
    assert.equal((await query("SELECT user_id FROM sign_in_codes WHERE user_id = 'u1'")).length, 0);
    await assert.rejects(security.changePasswordWithEmailCode("u1", change.challenge, change.previewCode, "new-password-2"), /Kod wygasł/, "once only");
    const foreign = await security.sendNewSignInCode("u2", "change-password", "http://127.0.0.1");
    const before = await passwordOf("u1");
    await assert.rejects(security.changePasswordWithEmailCode("u1", foreign.challenge, foreign.previewCode, "new-password-3"), /Niepoprawny kod/, "another account's code");
    assert.equal(await passwordOf("u1"), before);
    const google = await security.sendNewSignInCode("g1", "change-password", "http://127.0.0.1");
    await security.changePasswordWithEmailCode("g1", google.challenge, google.previewCode, "google-first-password");
    assert.ok(await bcrypt.compare("google-first-password", await passwordOf("g1")), "a Google account gets its first password");

    await security.sendNewSignInCode("u2", "login", "http://127.0.0.1");
    await execute("DELETE FROM users WHERE id = 'u2'");
    assert.equal((await query("SELECT user_id FROM sign_in_codes WHERE user_id = 'u2'")).length, 0, "codes go with the account");
  } finally {
    await globalThis.portfelPostgresPool?.end();
    globalThis.portfelPostgresPool = undefined;
    globalThis.portfelSchemaInitialization = null;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await adminPool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await adminPool.end();
  }
});
