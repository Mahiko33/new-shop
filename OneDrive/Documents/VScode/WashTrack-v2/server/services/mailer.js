// mailer.js - emails the 6-digit verification codes.
//
// To send REAL emails from a Gmail account:
//   1. Turn on 2-Step Verification for that Google account.
//   2. Create an "App password" (Google Account > Security > App passwords).
//   3. Put these in server/.env, then restart the server:
//        SMTP_HOST=smtp.gmail.com
//        SMTP_PORT=465
//        SMTP_USER=yourshop@gmail.com
//        SMTP_PASS=the16letterapppassword
// Without SMTP settings, the email is only printed in the terminal, so you can
// still test: read the code there and type it on the page.
const nodemailer = require("nodemailer");

let transporter = null;
function getTransporter() {
  if (transporter) return transporter;
  const host = (process.env.SMTP_HOST || "").trim();
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT || 465);
  transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
  return transporter;
}

async function sendMail(to, subject, text) {
  const t = getTransporter();
  if (!t) {
    console.log(`\n[EMAIL not sent - no SMTP settings] to ${to}\n  Subject: ${subject}\n  ${text.replace(/\n/g, "\n  ")}\n`);
    return { ok: true, simulated: true };
  }
  try {
    await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
    console.log(`[EMAIL sent] to ${to}: ${subject}`);
    return { ok: true, simulated: false };
  } catch (err) {
    console.error(`[EMAIL failed] to ${to}: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

function sendCode(to, code, what) {
  return sendMail(to, "Wash Track verification code: " + code,
    "Your Wash Track System verification code is: " + code + "\n\n" +
    "Use it to " + what + ". It expires in 10 minutes.\n" +
    "If you didn't ask for this, you can ignore this email. Your account is unchanged.\n\n- Fronia Laundry");
}

module.exports = { sendMail, sendCode, emailConfigured: () => !!(process.env.SMTP_HOST || "").trim() };
