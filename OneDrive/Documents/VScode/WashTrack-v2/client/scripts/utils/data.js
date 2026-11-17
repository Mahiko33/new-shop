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
var DB = { tx: [], exp: [], appt: [], inc: [] };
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
  if (res.status === 401) {                       // session ended: back to login
    location.href = "/pages/login.html";
    throw new Error("Please log in again.");
  }
  var data = await res.json().catch(function () { return {}; });
  if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ").");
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

// Load everything once when the dashboard opens
async function loadAll() {
  var data = await api("GET", "/api/bootstrap");
  applySettings(data.settings);
  STAFF_LIST = data.staffList || [];
  ACCOUNTS = data.accounts || [];
  CURRENT_USER = data.user;
  DB.tx = data.tx; DB.exp = data.exp; DB.appt = data.appt; DB.inc = data.inc;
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
// =====================================================================
function modal(opts) {
  return new Promise(function (resolve) {
    var d = $("modal");
    d.innerHTML = '<form method="dialog" class="mform">' +
      "<h3>" + esc(opts.title) + "</h3>" +
      '<div class="mbody">' + (opts.html || "") + "</div>" +
      '<p class="err" id="modalErr" role="alert"></p>' +
      '<div class="dlg-btns">' +
      (opts.cancel === false ? "" : '<button type="button" class="btn ghost" id="modalCancel">' + esc(opts.cancel || "Cancel") + "</button>") +
      '<button type="submit" class="btn' + (opts.danger ? " danger" : "") + '" id="modalOk">' + esc(opts.ok || "OK") + "</button>" +
      "</div></form>";
    var done = function (v) { d.close(); resolve(v); };
    if ($("modalCancel")) $("modalCancel").onclick = function () { done(false); };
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
