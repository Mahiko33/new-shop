// =====================================================================
// data.js - talks to the Node.js server, which reads and writes SQL Server.
// Loads after /shared/rules.js and before the other dashboard scripts.
// =====================================================================

// ===== SETTINGS (filled in from the database when the page opens) =====
var SHOP = "Fronia Laundry";
var SETTINGS = {};        // prices, fees, delivery fee rules, shop location, budget, target
var PRICES = {};          // { "Wash & fold": { rate, unit, min }, ... }
var STAFF = [];           // active delivery staff names
var STAFF_LIST = [];      // all delivery staff (Admin)
var ACCOUNTS = [];        // the Admin and Cashier accounts (Admin)
var EXPENSE_CATEGORIES = [];
var RETURN_REASONS = [];
var CURRENT_USER = null;
var MY_PHOTO = null;      // version of my own profile photo (null = the default picture); see photo.js
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July",
                   "August", "September", "October", "November", "December"];
var DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// ===== SMALL HELPERS =====
function $(id) { return document.getElementById(id); }
function pad(n) { return String(n).padStart(2, "0"); }
function peso(n) {
  var v = Number(n) || 0;
  return (v < 0 ? "−₱" : "₱") + Math.abs(Math.round(v)).toLocaleString("en-PH");
}
function peso2(n) {
  var v = Number(n) || 0;
  return (v < 0 ? "−₱" : "₱") + Math.abs(v).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// short money for chart labels: ₱850, ₱1.2k, ₱56k, ₱1.3M
function pesoShort(n) {
  var v = Math.round(Number(n) || 0), a = Math.abs(v), s = v < 0 ? "−₱" : "₱";
  if (a >= 1e6) return s + (a / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (a >= 1e4) return s + Math.round(a / 1e3) + "k";
  if (a >= 1e3) return s + (a / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return s + a;
}
function toISO(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
function todayISO() { return toISO(new Date()); }
function parseISO(s) { var p = s.split("-"); return new Date(+p[0], p[1] - 1, +p[2], 12); }
function addDays(s, n) { var d = parseISO(s); d.setDate(d.getDate() + n); return toISO(d); }
function mondayOf(s) { var d = parseISO(s); return addDays(s, -((d.getDay() + 6) % 7)); }
function fmtDate(s) { var d = parseISO(s); return MONTHS[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear(); }
function fmtShort(s) { var d = parseISO(s); return MONTHS[d.getMonth()] + " " + d.getDate(); }
function fmtTime(t) { if (!t) return "—"; var timeStr = t.includes(" ") ? t.split(" ")[1] : t; return time12(timeStr); }
function time12(t) { var h = +t.slice(0, 2); return ((h % 12) || 12) + ":" + t.slice(3, 5) + (h < 12 ? " AM" : " PM"); }
function slotMinutes(s) {
  var parts = s.split(" "), hm = parts[0].split(":"), h = +hm[0];
  if (parts[1] === "PM" && h !== 12) h += 12;
  return h * 60 + (+hm[1]);
}
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function sum(list, pick) { return list.reduce(function (t, x) { return t + (pick(x) || 0); }, 0); }
function isAdmin() { return CURRENT_USER && CURRENT_USER.role === "Admin"; }

function debounce(fn, delay) {
  var timeout;
  return function() {
    var args = arguments, ctx = this;
    clearTimeout(timeout);
    timeout = setTimeout(function() { fn.apply(ctx, args); }, delay);
  };
}

function el(tag, attrs, content) {
  var e = document.createElement(tag);
  if (attrs) Object.keys(attrs).forEach(function(k) { e.setAttribute(k, attrs[k]); });
  if (content) e.innerHTML = content;
  return e;
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString("en-PH");
}

function formatPercent(val, total) {
  return total && total > 0 ? Math.round(val / total * 100) + "%" : "0%";
}

// =====================================================================
// RECORDS - a copy of the database rows the pages are showing
// =====================================================================
var DB = { tx: [], exp: [], appt: [], inc: [], cmp: [] };   // cmp = customer complaints and feedback
var CMP_READY = true;     // false until the database update (update-2026-11.sql, part 6) is done
var cache = { txById: null, expById: null, apptById: null, incById: null };

// orders that count (deleted orders are kept for the record but never counted)
function activeTx() { return DB.tx.filter(function (t) { return !t.deleted; }); }

// Calls the server. Throws an Error with the server's message if something is wrong.
async function api(method, url, body) {
  var res;
  try {
    res = await fetch(url, {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (e) {
    throw new Error("Can't reach the server. Is it still running?");
  }
  checkAccount(res);
  if (res.status === 401) {                       // session ended: back to login
    location.href = "/pages/login.html";
    throw new Error("Please log in again.");
  }
  var data = await res.json().catch(function () { return {}; });
  if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ").");
  // tell the page something was saved (the notification bell shows it right away)
  if (method !== "GET") document.dispatchEvent(new CustomEvent("washtrack:saved", { detail: { method: method, url: url } }));
  return data;
}

function applySettings(s) {
  SETTINGS = Object.assign({}, SETTINGS, s);
  if (s.shop) SHOP = s.shop;
  if (s.prices) PRICES = s.prices;
  if (s.staff) STAFF = s.staff;
  if (s.categories) EXPENSE_CATEGORIES = s.categories;
  if (s.returnReasons) RETURN_REASONS = s.returnReasons;
}

// =====================================================================
// ONE LOGIN PER BROWSER. If another tab logs in with the other account (Admin / Cashier),
// this page would keep showing the old account while the server answers as the new one
// ("Only the Admin account can do this."). The server says who is logged in on every
// answer (X-WashTrack-User), so the page can explain what happened instead.
// =====================================================================
var accountWarned = false;
function checkAccount(res) {
  var id = res && res.headers ? res.headers.get("X-WashTrack-User") : null;
  if (id && CURRENT_USER && String(CURRENT_USER.id) !== id) accountChanged();
}
async function accountChanged() {
  if (accountWarned) return;
  accountWarned = true;
  var now = null;
  try { now = (await (await fetch("/api/me")).json()).user; } catch (e) { /* the message works without the name */ }
  var who = now ? "<b>" + esc(now.name) + "</b> (" + esc(now.role) + ")" : "another account";
  // a reminder at the top of the page that stays until the page is reloaded
  $("status").textContent = "This browser is now logged in as " + (now ? now.name + " (" + now.role + ")" : "another account") +
    ". Reload the page (F5) to continue.";
  $("status").hidden = false;
  if ($("modal").open) return;                    // a pop-up is already open: the reminder above says it
  var reload = await modal({
    title: "This browser is now logged in as " + (now ? "the " + now.role : "another account"),
    html: "<p>Someone logged in as " + who + " in another tab or window of this browser. A browser can be logged in to only one " +
      "Wash Track account at a time, so this page can't keep working as <b>" + esc(CURRENT_USER.name) + "</b> (" + esc(CURRENT_USER.role) + ").</p>" +
      "<p>Reload to continue as " + who + ". To go back to " + esc(CURRENT_USER.role) + ", log out and log in again.</p>" +
      '<p class="muted note">To use the Admin and the Cashier at the same time, open the second one in a different browser or in a private (Incognito / InPrivate) window.</p>',
    ok: "Reload page", cancel: "Not now"
  });
  if (reload) location.reload();
}

// Load everything once when the dashboard opens
async function loadAll() {
  var data = await api("GET", "/api/bootstrap");
  if (CURRENT_USER && data.user && data.user.id !== CURRENT_USER.id) {     // another account logged in (see above)
    throw new Error("This browser is now logged in as " + data.user.name + " (" + data.user.role + "). Reload the page to continue.");
  }
  applySettings(data.settings);
  STAFF_LIST = data.staffList || [];
  ACCOUNTS = data.accounts || [];
  CURRENT_USER = data.user;
  MY_PHOTO = data.myPhoto || null;
  DB.tx = data.tx; DB.exp = data.exp; DB.appt = data.appt; DB.inc = data.inc;
  DB.cmp = data.cmp || []; CMP_READY = data.cmpReady !== false;
}

// Put a record the server sent back into our copy (replace it, or add it if new)
function upsert(kind, rec) {
  if (!rec) return;
  var list = DB[kind];
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === rec.id) { list[i] = rec; return; }
  }
  list.push(rec);
}

// Apply whatever records came back from an API call
function applyResult(result) {
  if (result.tx) upsert("tx", result.tx);
  if (result.appt) upsert("appt", result.appt);
  if (result.expense) upsert("exp", result.expense);
  if (result.incident) upsert("inc", result.incident);
  (result.incidents || []).forEach(function (i) { upsert("inc", i); });
  if (result.complaint) upsert("cmp", result.complaint);
  if (result.settings) applySettings(result.settings);
  if (result.staffList) { STAFF_LIST = result.staffList; STAFF = STAFF_LIST.filter(function (s) { return s.active; }).map(function (s) { return s.name; }); }
  return result;
}

function dbFind(kind, id) {
  for (var i = 0; i < DB[kind].length; i++) {
    if (DB[kind][i].id === id) return DB[kind][i];
  }
  return null;
}

// =====================================================================
// ALERTS - so the owner knows when expenses are too high or sales are short
// =====================================================================
function monthTotals(monthKey) {
  return {
    income: sum(activeTx().filter(function (t) { return t.date.indexOf(monthKey) === 0; }), function (t) { return t.total; }),
    expenses: sum(DB.exp.filter(function (e) { return e.date.indexOf(monthKey) === 0; }), function (e) { return e.amount; })
  };
}

function computeAlerts() {
  if (!isAdmin()) return [];
  var alerts = [], now = new Date(), key = todayISO().slice(0, 7);
  var m = monthTotals(key), budget = SETTINGS.expense_budget, target = SETTINGS.sales_target;
  var warnPct = SETTINGS.budget_warn_pct || 80;

  if (budget > 0) {
    var pct = Math.round(m.expenses / budget * 100);
    if (pct >= 100) alerts.push({ level: "danger", text: "Expenses this month (" + peso(m.expenses) + ") are OVER the monthly budget of " + peso(budget) + " (" + pct + "%)." });
    else if (pct >= warnPct) alerts.push({ level: "warn", text: "Expenses this month are at " + pct + "% of the budget: " + peso(m.expenses) + " of " + peso(budget) + "." });
  }
  if (m.expenses > m.income) {
    alerts.push({ level: "danger", text: "Expenses this month (" + peso(m.expenses) + ") are higher than income (" + peso(m.income) + ")." });
  }
  if (target > 0) {
    var dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    var expected = target * now.getDate() / dim;
    if (m.income < expected * 0.9) {
      alerts.push({ level: "warn", text: "Sales are behind the monthly target: " + peso(m.income) + " so far, about " + peso(expected) + " expected by today (target " + peso(target) + ")." });
    }
    var p = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    var last = monthTotals(p.getFullYear() + "-" + pad(p.getMonth() + 1));
    if (last.income > 0 && last.income < target) {
      alerts.push({ level: "info", text: MONTHS_LONG[p.getMonth()] + " sales (" + peso(last.income) + ") did not meet the target of " + peso(target) + "." });
    }
  }
  return alerts;
}

function renderAlerts() {
  var box = $("alerts"), list = computeAlerts();
  var showOn = ["dashboard", "expenses", "reports"];
  if (!list.length || showOn.indexOf(window.current) < 0) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = list.map(function (a) {
    return '<div class="alert ' + a.level + '"><b>' + (a.level === "info" ? "Note" : a.level === "warn" ? "Warning" : "Alert") +
      ":</b> " + esc(a.text) + "</div>";
  }).join("");
}

// =====================================================================
// POP-UP (confirm before saving, reasons, history)
// modal({ title, html, ok, cancel, danger }) -> Promise<true | false>
// optional: cls (extra class on the pop-up).
// Anything inside with data-modal-cancel closes it like Cancel.
// =====================================================================
function modal(opts) {
  return new Promise(function (resolve) {
    var d = $("modal");
    d.className = opts.cls || "";
    d.innerHTML = '<form method="dialog" class="mform"><h3>' + esc(opts.title) + "</h3>" +
      '<div class="mbody">' + (opts.html || "") + "</div>" +
      '<p class="err" id="modalErr" role="alert"></p>' +
      '<div class="dlg-btns">' +
      (opts.cancel === false ? "" : '<button type="button" class="btn ghost" id="modalCancel">' + esc(opts.cancel || "Cancel") + "</button>") +
      '<button type="submit" class="btn' + (opts.danger ? " danger" : "") + '" id="modalOk">' + esc(opts.ok || "OK") + "</button>" +
      "</div></form>";
    var done = function (v) { d.close(); resolve(v); };
    if ($("modalCancel")) $("modalCancel").onclick = function () { done(false); };
    d.querySelectorAll("[data-modal-cancel]").forEach(function (el) {
      el.onclick = function (e) { e.preventDefault(); done(false); };
    });
    d.querySelector("form").onsubmit = function (e) {
      e.preventDefault();
      if (opts.validate) {
        var problem = opts.validate(d);
        if (problem) { $("modalErr").textContent = problem; return; }
      }
      done(true);
    };
    d.oncancel = function (e) { e.preventDefault(); done(false); };
    d.showModal();
    var first = d.querySelector("textarea, input, select") || $("modalOk");
    if (first) first.focus();
  });
}

var toastTimer;
function toast(html, level) {
  var t = $("toast");
  t.innerHTML = html;
  t.className = "toast show" + (level ? " " + level : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove("show"); }, 5000);
}
