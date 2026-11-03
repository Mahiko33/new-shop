// sms.js - sends the "your laundry is ready" text through Semaphore (semaphore.co),
// a Philippine SMS gateway.
//
// To send REAL texts:
//   1. Make an account at semaphore.co, buy credits, and register a Sender Name
//      (Semaphore must approve it before you can send).
//   2. Put these in server/.env:
//        SEMAPHORE_API_KEY=your-api-key
//        SEMAPHORE_SENDER=YourSenderName
//   3. Restart the server (Ctrl + C, then npm start).
// Without an API key, the message is only printed in the terminal ("Simulated").
// Every attempt is saved in the sms_log table with its result.
const SEMAPHORE_URL = "https://api.semaphore.co/api/v4/messages";

async function sendSms(phone, message) {
  const apiKey = (process.env.SEMAPHORE_API_KEY || "").trim();
  if (!apiKey) {
    console.log(`[SMS simulated - no SEMAPHORE_API_KEY] to ${phone}: ${message}`);
    return { ok: true, status: "Simulated" };
  }

  const body = new URLSearchParams({ apikey: apiKey, number: phone, message });
  const sender = (process.env.SEMAPHORE_SENDER || "").trim();
  if (sender) body.set("sendername", sender);

  try {
    const res = await fetch(SEMAPHORE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(15000)
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { /* not JSON */ }
    const first = Array.isArray(data) ? data[0] : data;

    if (res.ok && first && first.message_id) {
      console.log(`[SMS ${first.status || "Queued"}] to ${phone} (Semaphore id ${first.message_id})`);
      return { ok: true, status: "Sent (" + (first.status || "Queued") + ")" };
    }
    const reason = (first && (first.message || first.error || JSON.stringify(first))) || text || ("HTTP " + res.status);
    console.error(`[SMS failed] to ${phone}: ${reason}`);
    return { ok: false, status: "Failed: " + String(reason).slice(0, 100) };
  } catch (err) {
    console.error(`[SMS failed] to ${phone}: ${err.message}`);
    return { ok: false, status: "Failed: " + err.message.slice(0, 100) };
  }
}

module.exports = { sendSms };
