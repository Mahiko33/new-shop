/**
 * Fronia Laundry - online complaint inbox (Google Apps Script)
 * ------------------------------------------------------------
 * Lives in the shop's own Google Sheet (Extensions > Apps Script). See SETUP.md.
 *
 * Two sheets:
 *   Links  lookup | check | order | expires | used | orderCheck
 *          One row per claimed / delivered order, sent by WashTrack. Only keyed fingerprints,
 *          the order number and the last day (yyyymmdd). Never the customer's name or number.
 *   Inbox  id | order | kind | problem | stars | message | sent_at
 *          What customers sent. WashTrack collects it every minute, then it is deleted here.
 *
 * Script property SHOP_KEY = the same long secret as COMPLAINT_INBOX_KEY in WashTrack's server/.env.
 *
 * The customer's page (index.html) calls:
 *   GET  ?k=CODE                               -> is this link good? (answers only the order number)
 *   POST {action:"submit", k or order, phone, kind, problem, stars, message}
 * WashTrack calls:
 *   POST {action:"sync", key, links:[...], ack:[ids saved last time]} -> { items: [...] }
 */

var SHEET_LINKS = "Links";
var SHEET_INBOX = "Inbox";
// the same list as WashTrack (server/services.js: COMPLAINT_PROBLEMS)
var PROBLEMS = ["Stain still on garment", "Missing or wrong item", "Item damaged",
  "Not satisfied with cleaning", "Late", "Other"];
var TIME_ZONE = "Asia/Manila";

// Run once from the editor (select "setup", then Run). Makes the two sheets.
function setup() {
  if (!PropertiesService.getScriptProperties().getProperty("SHOP_KEY")) {
    throw new Error("Add the SHOP_KEY script property first (Project Settings > Script properties).");
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  sheet_(ss, SHEET_LINKS, ["lookup", "check", "order", "expires", "used", "orderCheck"]);
  sheet_(ss, SHEET_INBOX, ["id", "order", "kind", "problem", "stars", "message", "sent_at"]);
  return "Ready.";
}

// ---------- the customer's page: is this link good? ----------
function doGet(e) {
  try {
    var code = cleanCode_(e && e.parameter && e.parameter.k);
    if (!code) return json_({ ok: false, error: "missing" });
    var link = findLink_(links_(), function (r) { return r[0] === fp_(code); });
    if (!link) return json_({ ok: false, error: "not_found" });
    return json_({ ok: true, order: link.order, used: link.used, expired: link.expires < today_() });
  } catch (err) {
    return json_({ ok: false, error: "server" });
  }
}

// ---------- the customer's report, and WashTrack's every-minute check ----------
function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: "bad_request" }); }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (body.action === "submit") return json_(submit_(body));
    if (body.action === "sync") return json_(sync_(body));
    return json_({ ok: false, error: "bad_request" });
  } catch (err) {
    return json_({ ok: false, error: "server" });
  } finally {
    try { lock.releaseLock(); } catch (e2) { /* not held */ }
  }
}

function submit_(b) {
  var phone = cleanPhone_(b.phone);
  if (!/^09\d{9}$/.test(phone)) return { ok: false, error: "phone_format" };
  var sh = links_(), link;
  var code = cleanCode_(b.k);
  if (code) {                                         // from the link in the thank-you text
    link = findLink_(sh, function (r) { return r[0] === fp_(code); });
    if (!link) return { ok: false, error: "not_found" };
    if (link.check !== fp_(code + "|" + phone)) return { ok: false, error: "phone" };
  } else {                                            // from the QR code: order number + mobile number
    var order = String(b.order || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
    if (!order) return { ok: false, error: "order_missing" };
    var want = fp_(order + "|" + phone);
    link = findLink_(sh, function (r) { return r[5] === want; });
    if (!link) return { ok: false, error: "order" };
  }
  if (link.used) return { ok: false, error: "used" };
  if (link.expires < today_()) return { ok: false, error: "expired" };

  var kind = b.kind === "Feedback" ? "Feedback" : "Complaint";
  var problem = "", stars = "", message = text_(b.message, 500);
  if (kind === "Complaint") {
    problem = PROBLEMS.indexOf(b.problem) >= 0 ? b.problem : "Other";
    if (message.replace(/^'/, "").length < 5) return { ok: false, error: "message" };
  } else {
    stars = Math.min(5, Math.max(1, Math.round(Number(b.stars) || 5)));
  }
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_INBOX)
    .appendRow([Utilities.getUuid(), link.order, kind, problem, stars, message, new Date()]);
  sh.getRange(link.row, 5).setValue(true);           // one report per order
  return { ok: true, order: link.order };
}

function sync_(b) {
  if (String(b.key || "") !== key_()) return { ok: false, error: "key" };
  var sh = links_(), inbox = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_INBOX);
  var FP = /^h[0-9a-f]{64}$/;

  // 1. new links from the shop
  var have = {};
  sh.getDataRange().getValues().forEach(function (r) { have[r[0]] = true; });
  (b.links || []).forEach(function (l) {
    if (l && FP.test(l.lookup) && FP.test(l.check) && FP.test(l.orderCheck) && !have[l.lookup]) {
      sh.appendRow([l.lookup, l.check, text_(l.order, 20), Number(l.expires) || 0, false, l.orderCheck]);
      have[l.lookup] = true;
    }
  });

  // 2. delete what the shop saved last time, and links that ended over 30 days ago
  var ack = {};
  (b.ack || []).forEach(function (id) { ack[String(id)] = true; });
  deleteRows_(inbox, function (r) { return ack[String(r[0])] === true; });
  var cutoff = Number(Utilities.formatDate(new Date(Date.now() - 30 * 86400000), TIME_ZONE, "yyyyMMdd"));
  deleteRows_(sh, function (r) { return Number(r[3]) < cutoff; });

  // 3. everything still waiting for the shop
  var items = inbox.getDataRange().getValues().slice(1).map(function (r) {
    return {
      id: String(r[0]), order: String(r[1]), kind: String(r[2]), problem: String(r[3]),
      stars: Number(r[4]) || null, message: String(r[5]),
      sentAt: r[6] instanceof Date ? r[6].toISOString() : String(r[6])
    };
  });
  return { ok: true, items: items };
}

// ---------- helpers ----------
function links_() { return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_LINKS); }

function sheet_(ss, name, header) {
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(header); sh.setFrozenRows(1); }
  return sh;
}

function findLink_(sh, test) {
  var rows = sh.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (test(rows[i])) {
      return { row: i + 1, check: rows[i][1], order: String(rows[i][2]), expires: Number(rows[i][3]), used: rows[i][4] === true };
    }
  }
  return null;
}

function deleteRows_(sh, test) {
  var rows = sh.getDataRange().getValues();
  for (var i = rows.length - 1; i >= 1; i--) if (test(rows[i])) sh.deleteRow(i + 1);
}

function key_() {
  var k = PropertiesService.getScriptProperties().getProperty("SHOP_KEY");
  if (!k) throw new Error("SHOP_KEY is not set");
  return k;
}

// the same as WashTrack's fingerprint(): "h" + HMAC-SHA256 in hex
function fp_(text) {
  var bytes = Utilities.computeHmacSha256Signature(text, key_());
  return "h" + bytes.map(function (x) { return ("0" + (x & 255).toString(16)).slice(-2); }).join("");
}

function today_() { return Number(Utilities.formatDate(new Date(), TIME_ZONE, "yyyyMMdd")); }

function cleanCode_(v) { return String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10); }

function cleanPhone_(v) {
  var d = String(v || "").replace(/\D/g, "");
  if (d.length === 12 && d.indexOf("63") === 0) d = "0" + d.slice(2);    // +63 917 ... -> 0917 ...
  if (d.length === 10 && d.charAt(0) === "9") d = "0" + d;               // 917 ... -> 0917 ...
  return d;
}

// plain text only: never let a message become a formula in the sheet
function text_(v, max) {
  var s = String(v === undefined || v === null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
