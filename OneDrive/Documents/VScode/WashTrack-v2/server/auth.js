// auth.js - logging in, and changing or resetting passwords and emails.
// Codes are 6 digits, sent by email, saved only as a bcrypt hash, valid for
// 10 minutes, and cancelled after 5 wrong tries.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const Rules = require("./shared/rules");
const { repo, withTransaction } = require("./repo");
const { sendCode } = require("./services/mailer");

class AppError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const MAX_TRIES = 3;          // wrong passwords before the account is locked
const LOCK_MINUTES = 10;
const CODE_TRIES = 5;         // wrong codes before a code is cancelled (repo.addCodeAttempt uses the same number)
// after the password, a 6-digit code is emailed; LOGIN_2FA=off in .env turns this step off
const LOGIN_CODE = String(process.env.LOGIN_2FA || "on").trim().toLowerCase() !== "off";

function publicUser(u) {
  return { id: u.user_id, name: u.full_name, email: u.email, role: u.role };
}

// a missing or broken security log must never block a login or a password change
async function logSecurity(r, userId, event, details) {
  try { await r.logSecurityEvent(userId, event, details || null); }
  catch (err) { console.error("[security log] " + err.message); }
}

function maskEmail(email) {
  const [name, domain] = String(email).split("@");
  return name.slice(0, 2) + "***@" + domain;
}

function newCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, "0");
}

// ---------------------------------------------------------------------
// LOGIN (with lock after 3 wrong passwords)
// ---------------------------------------------------------------------
async function login(emailInput, password, twoFaCode) {
  const email = String(emailInput || "").trim().toLowerCase();
  if (!email || !password) throw new AppError(400, "Enter your email and password.");
  const emailError = Rules.checkEmail(email);
  if (emailError) throw new AppError(400, emailError);

  const r = await repo();
  const user = await r.findUserByEmail(email);
  if (!user || !user.is_active) throw new AppError(401, "Incorrect email or password.");

  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    const mins = Math.max(1, Math.ceil((new Date(user.locked_until) - new Date()) / 60000));
    throw new AppError(423, `Too many wrong passwords. Try again in ${mins} minute${mins === 1 ? "" : "s"}, or use "Forgot password?".`);
  }

  const ok = await bcrypt.compare(String(password), user.password_hash);
  if (!ok) {
    const fails = (user.locked_until ? 0 : user.failed_logins) + 1;
    if (fails >= MAX_TRIES) {
      await r.lockUser(user.user_id, new Date(Date.now() + LOCK_MINUTES * 60000));
      await logSecurity(r, user.user_id, "account_locked", `Locked for ${LOCK_MINUTES} minutes after ${MAX_TRIES} wrong passwords`);
      throw new AppError(423, `Too many wrong passwords. The account is locked for ${LOCK_MINUTES} minutes.`);
    }
    await r.setFailedLogins(user.user_id, fails);
    await logSecurity(r, user.user_id, "failed_login", `Wrong password (${fails} of ${MAX_TRIES})`);
    const left = MAX_TRIES - fails;
    throw new AppError(401, "Incorrect email or password." + (left <= 2 ? ` ${left} tr${left === 1 ? "y" : "ies"} left before the account is locked.` : ""));
  }

  // the password is right; with LOGIN_2FA on, the code from the email is needed too
  if (LOGIN_CODE) {
    const code = String(twoFaCode || "").trim();
    if (!code) return { needCode: true, ...(await sendLoginCode(r, user)) };
    const row = await r.activeCode(user.user_id, "login_2fa");
    await verifyCode(r, row, code);
    await r.useCode(row.code_id);
  }

  await r.clearFailedLogins(user.user_id);
  await logSecurity(r, user.user_id, "login", LOGIN_CODE ? "Password and email code" : "Password");
  return { user: publicUser(user) };
}

// emails a login code; at most one per minute, so pressing "Resend" can't flood the inbox
async function sendLoginCode(r, user) {
  const sentTo = maskEmail(user.email);
  const pending = await r.activeCode(user.user_id, "login_2fa");
  const secs = await r.secondsSinceLastCode(user.user_id, "login_2fa");
  if (pending && !pending.expired && secs !== null && secs < 60) return { sentTo, sent: false };
  const code = newCode();
  await r.insertCode({ userId: user.user_id, purpose: "login_2fa", codeHash: await bcrypt.hash(code, 8), sentTo: user.email });
  const mail = await sendCode(user.email, code, "log in to Wash Track System");
  if (!mail.ok) throw new AppError(502, "Couldn't email the login code. Check the email settings in server/.env.");
  return { sentTo, sent: true };
}

// ---------------------------------------------------------------------
// FORGOT PASSWORD (from the login page, not logged in)
// ---------------------------------------------------------------------
async function requestReset(emailInput) {
  const email = String(emailInput || "").trim().toLowerCase();
  const emailError = Rules.checkEmail(email);
  if (emailError) throw new AppError(400, emailError);

  const r = await repo();
  const user = await r.findUserByEmail(email);
  // Same answer whether or not the account exists, so nobody can test which emails are registered.
  const answer = { ok: true, message: "If that email belongs to an account, a 6-digit code was sent to it. Check the inbox (and Spam)." };
  if (!user || !user.is_active) return answer;

  const secs = await r.secondsSinceLastCode(user.user_id, "reset_password");
  if (secs !== null && secs < 60) return answer;              // max one email per minute

  const code = newCode();
  await r.insertCode({ userId: user.user_id, purpose: "reset_password", codeHash: await bcrypt.hash(code, 8), sentTo: email });
  const mail = await sendCode(email, code, "reset your password");
  // say so when the email didn't go out (no internet, wrong Gmail settings) instead of "a code was sent"
  if (!mail.ok) throw new AppError(502, "Couldn't send the email with the code. Check the internet connection, then try again.");
  return answer;
}

// checks a code; counts wrong tries
async function verifyCode(r, row, code) {
  if (!row || row.expired) throw new AppError(400, "That code has expired or was already used. Ask for a new code.");
  if (!/^\d{6}$/.test(String(code || "").trim())) throw new AppError(400, "Enter the 6-digit code from the email.");
  const ok = await bcrypt.compare(String(code).trim(), row.code_hash);
  if (!ok) {
    await r.addCodeAttempt(row.code_id);
    const left = CODE_TRIES - (row.attempts + 1);
    throw new AppError(400, left > 0 ? `Wrong code. ${left} tr${left === 1 ? "y" : "ies"} left.` : "Wrong code too many times. Ask for a new code.");
  }
}

function checkNewPassword(newPassword, confirmPassword, email) {
  const p = String(newPassword || "");
  const err = Rules.checkPassword(p, email);
  if (err) throw new AppError(400, err);
  if (p !== String(confirmPassword || "")) throw new AppError(400, "The two passwords don't match.");
  return p;
}

async function resetPassword(input) {
  const email = String(input.email || "").trim().toLowerCase();
  const password = checkNewPassword(input.newPassword, input.confirmPassword, email);
  const r = await repo();
  const user = await r.findUserByEmail(email);
  if (!user || !user.is_active) throw new AppError(400, "That code has expired or was already used. Ask for a new code.");
  const row = await r.activeCode(user.user_id, "reset_password");
  await verifyCode(r, row, input.code);
  await withTransaction(async (t) => {
    await t.updateUser(user.user_id, { passwordHash: await bcrypt.hash(password, 10) });
    await t.useCode(row.code_id);
    await t.clearFailedLogins(user.user_id);
  });
  await logSecurity(r, user.user_id, "password_reset", "Password reset with an email code");
  return { ok: true, message: "Password changed. You can log in now." };
}

// ---------------------------------------------------------------------
// LOGGED IN: change password / email (own account, or Admin for the Cashier)
// ---------------------------------------------------------------------
async function targetFor(r, sessionUser, targetId) {
  const id = Number(targetId || sessionUser.id);
  const target = await r.getUser(id);
  if (!target) throw new AppError(404, "Account not found.");
  const allowed = target.user_id === sessionUser.id || (sessionUser.role === "Admin" && target.role === "Cashier");
  if (!allowed) throw new AppError(403, "You can't change that account.");
  return target;
}

async function checkMyPassword(r, sessionUser, currentPassword) {
  const me = await r.getUser(sessionUser.id);
  if (!currentPassword || !(await bcrypt.compare(String(currentPassword), me.password_hash))) {
    throw new AppError(400, "Your current password is wrong.");
  }
  return me;
}

async function requestPasswordChange(sessionUser, input) {
  const r = await repo();
  const target = await targetFor(r, sessionUser, input.userId);
  const me = await checkMyPassword(r, sessionUser, input.currentPassword);
  const password = checkNewPassword(input.newPassword, input.confirmPassword, target.email);
  if (await bcrypt.compare(password, target.password_hash)) throw new AppError(400, "The new password is the same as the old one.");

  const code = newCode();
  await r.insertCode({
    userId: target.user_id, requestedBy: me.user_id, purpose: "change_password",
    codeHash: await bcrypt.hash(code, 8), newValue: await bcrypt.hash(password, 10), sentTo: me.email
  });
  const mail = await sendCode(me.email, code, "confirm the new password for the " + target.role + " account");
  if (!mail.ok) throw new AppError(502, "Couldn't send the email. Check the email settings in server/.env.");
  return { ok: true, sentTo: me.email };
}

async function requestEmailChange(sessionUser, input) {
  const r = await repo();
  const target = await targetFor(r, sessionUser, input.userId);
  const me = await checkMyPassword(r, sessionUser, input.currentPassword);
  const email = String(input.newEmail || "").trim().toLowerCase();
  const emailError = Rules.checkEmail(email);
  if (emailError) throw new AppError(400, emailError);
  if (email === target.email) throw new AppError(400, "That is already the account's email.");
  if (await r.emailInUse(email, target.user_id)) throw new AppError(409, "Another account already uses that email.");

  // the code goes to the NEW email: this proves the address is real and belongs to the owner
  const code = newCode();
  await r.insertCode({
    userId: target.user_id, requestedBy: me.user_id, purpose: "change_email",
    codeHash: await bcrypt.hash(code, 8), newValue: email, sentTo: email
  });
  const mail = await sendCode(email, code, "confirm this as the new email of the Wash Track " + target.role + " account");
  if (!mail.ok) throw new AppError(502, "Couldn't send the email. Check the email settings in server/.env.");
  return { ok: true, sentTo: email };
}

async function confirmChange(sessionUser, input, purpose) {
  const r = await repo();
  const target = await targetFor(r, sessionUser, input.userId);
  const row = await r.activeCode(target.user_id, purpose);
  if (row && row.requested_by !== sessionUser.id) throw new AppError(400, "That code has expired or was already used. Ask for a new code.");
  await verifyCode(r, row, input.code);
  await withTransaction(async (t) => {
    if (purpose === "change_password") await t.updateUser(target.user_id, { passwordHash: row.new_value });
    else {
      if (await t.emailInUse(row.new_value, target.user_id)) throw new AppError(409, "Another account already uses that email.");
      await t.updateUser(target.user_id, { email: row.new_value });
    }
    await t.useCode(row.code_id);
  });
  if (purpose === "change_password") {
    await logSecurity(r, target.user_id, "password_change", target.user_id === sessionUser.id ? "Changed own password" : "Changed by " + sessionUser.name);
  }
  const updated = await r.getUser(target.user_id);
  return { ok: true, user: publicUser(updated) };
}

async function renameAccount(sessionUser, input) {
  const r = await repo();
  const target = await targetFor(r, sessionUser, input.userId);
  const name = Rules.cleanSpaces(input.name);
  const err = Rules.checkPersonName(name, "Name");
  if (err) throw new AppError(400, err);
  await r.updateUser(target.user_id, { name });
  return { ok: true, user: publicUser(await r.getUser(target.user_id)) };
}

module.exports = {
  AppError, login, requestReset, resetPassword, requestPasswordChange, requestEmailChange,
  confirmPasswordChange: (u, i) => confirmChange(u, i, "change_password"),
  confirmEmailChange: (u, i) => confirmChange(u, i, "change_email"),
  renameAccount, publicUser
};
