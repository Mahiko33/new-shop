// =====================================================================
// main.js - the sidebar menu, who can see what, every button, and start-up.
// Loads LAST.
// =====================================================================
var TITLES = {
  dashboard: "Owner Dashboard", transactions: "New Transaction", records: "All Transactions", appointments: "Appointments", deliveries: "Deliveries",
  expenses: "Expenses", reports: "Income Reports", settings: "Settings", account: "My Account"
};
var ADMIN_PAGES = ["dashboard", "expenses", "reports", "settings"];
var current = "";

// ===================== MENU / PAGE SWITCHING =====================
function homePage() { return isAdmin() ? "dashboard" : "transactions"; }

function showPage() {
  var name = location.hash.replace("#", "") || homePage();
  if (!TITLES[name] || (ADMIN_PAGES.indexOf(name) >= 0 && !isAdmin())) name = homePage();   // Cashier can't open Admin pages
  current = name;
  document.querySelectorAll(".page").forEach(function (p) { p.hidden = p.id !== "page-" + name; });
  document.querySelectorAll(".side a[data-page]").forEach(function (a) { a.classList.toggle("active", a.dataset.page === name); });
  $("pageTitle").textContent = TITLES[name];
  document.title = TITLES[name] + " - Wash Track System";
  refresh();
  if (name === "transactions" && txMapPicker) txMapPicker.refresh();
  window.scrollTo(0, 0);
}

function refresh() {
  if (current === "dashboard") drawDashboard();
  else RENDER[current]();
  renderAlerts();
  updateBadges();
}

function updateBadges() {
  var today = todayISO(), tx = activeTx();
  setBadge("b-appt", DB.appt.filter(function (a) { return a.date === today && a.status === "Booked"; }).length);
  setBadge("b-tx", tx.filter(function (t) { return t.status !== "Released"; }).length);
  setBadge("b-dlv", tx.filter(function (t) {
    return t.delivery && t.status !== "Released" &&
      (t.delivery.status === "In transit" || t.delivery.status === "Returned" || t.status === "Finished");
  }).length);
}
function setBadge(id, n) { $(id).textContent = n || ""; $(id).hidden = !n; }

// hide everything marked data-role="Admin" from the Cashier
function applyRole() {
  document.querySelectorAll("[data-role]").forEach(function (el) {
    el.hidden = el.dataset.role !== CURRENT_USER.role;
  });
  document.body.classList.toggle("is-cashier", !isAdmin());
  $("whoName").textContent = CURRENT_USER.name;
  $("whoRole").textContent = CURRENT_USER.role;
}

// ===================== BUTTONS THAT CALL THE SERVER =====================
async function run(promise, message) {
  try {
    var result = applyResult(await promise);
    if (typeof message === "function") message = message(result);
    if (message) toast(message, "good");
  } catch (ex) {
    toast("⚠ " + esc(ex.message), "bad");
  }
  refresh();
}

document.addEventListener("click", async function (e) {
  var b = e.target.closest("[data-act]");
  if (!b || b.disabled) return;
  var id = b.dataset.id, t = dbFind("tx", id), a = dbFind("appt", id);
  var enc = encodeURIComponent(id || "");

  switch (b.dataset.act) {
    case "advance":                       // Pending -> In progress -> Finished (+SMS)
      b.disabled = true;
      run(api("POST", "/api/transactions/" + enc + "/advance"), function (r) {
        return r.sms ? "<b>Finished. SMS to " + r.sms.phone + "</b> (" + esc(r.sms.status) + ")<br>" + esc(r.sms.message)
                     : "<b>" + id + "</b> is now In progress.";
      });
      break;
    case "claim":
      if (!(await modal({ title: "Mark " + id + " as claimed?", html: "<p>" + esc(t.customer) + " picked up the laundry. Total " + peso2(t.total) + " · paid by " + esc(t.payment || "—") + ".</p>", ok: "Yes, claimed" }))) return;
      run(api("POST", "/api/transactions/" + enc + "/claim"), "<b>" + id + "</b> claimed by " + esc(t.customer) + ".");
      break;
    case "pay":
      if (!(await modal({ title: "Record payment?", html: "<p><b>" + peso2(t.total) + "</b> paid by <b>" + esc(b.dataset.method) + "</b> for " + id + " (" + esc(t.customer) + ").</p>", ok: "Yes, record payment" }))) return;
      run(api("POST", "/api/transactions/" + enc + "/pay", { method: b.dataset.method }),
        "Payment of <b>" + peso2(t.total) + "</b> by " + b.dataset.method + " recorded.");
      break;
    case "edit":
      startEdit(id);
      break;
    case "delete":
      var okDel = await modal({
        title: "Delete " + id + "?", danger: true, ok: "Delete order",
        html: "<p>" + esc(t.customer) + " · " + esc(t.service) + " · " + peso2(t.total) + "</p>" +
          '<p class="muted note">The order is kept in the records as "Deleted" and is left out of all totals and reports.</p>' +
          '<label class="mlabel">Reason for deleting <small>(required)</small><textarea id="delReason" rows="2" placeholder="e.g. Customer cancelled before washing"></textarea></label>',
        validate: function () { return Rules.checkText($("delReason").value, "Reason", { min: 5 }); }
      });
      if (!okDel) return;
      var reason = Rules.cleanSpaces(document.getElementById("delReason").value);
      run(api("DELETE", "/api/transactions/" + enc, { reason: reason }), "<b>" + id + "</b> deleted.");
      break;
    case "history":
      try {
        var h = await api("GET", "/api/transactions/" + enc + "/history");
        await modal({ title: "History of " + id, cancel: false, ok: "Close",
          html: h.log.length ? '<ul class="hist">' + h.log.map(function (x) {
            return "<li><b>" + esc(x.action) + "</b> · " + esc(x.at) + " · " + esc(x.who) + (x.details ? '<br><span class="muted">' + esc(x.details) + "</span>" : "") + "</li>";
          }).join("") + "</ul>" : '<p class="muted">No changes recorded for this order (sample data).</p>' });
      } catch (ex) { toast("⚠ " + esc(ex.message), "bad"); }
      break;
    case "send":
      run(api("POST", "/api/deliveries/" + enc + "/send"), "<b>" + id + "</b> is out for delivery with " + esc(t.delivery.staff) + ".");
      break;
    case "delivered":
      if (!(await modal({ title: "Mark " + id + " as delivered?", html: "<p>" + esc(t.customer) + " · " + peso2(t.total) +
        (b.dataset.method ? " · paid by <b>" + esc(b.dataset.method) + "</b>" : " · already paid (" + esc(t.payment) + ")") + "</p>", ok: "Yes, delivered" }))) return;
      run(api("POST", "/api/deliveries/" + enc + "/delivered", { method: b.dataset.method }),
        "<b>" + id + "</b> delivered by " + esc(t.delivery.staff) + ".");
      break;
    case "returned":
      var okRet = await modal({
        title: "Returned for re-cleaning", danger: true, ok: "Log return",
        html: '<p class="muted">' + esc(id + " · " + t.customer + " · " + t.delivery.staff) + "</p>" +
          '<label class="mlabel">What went wrong?<select id="retReason">' + RETURN_REASONS.map(function (r) { return "<option>" + esc(r) + "</option>"; }).join("") + "</select></label>" +
          '<p class="muted note">Call the customer at ' + esc(t.phone) + " to explain the delay. The order goes back to In progress.</p>"
      });
      if (!okRet) return;
      run(api("POST", "/api/deliveries/" + enc + "/returned", { reason: document.getElementById("retReason").value }),
        "<b>" + id + "</b> logged as returned. It's back to In progress.");
      break;
    case "arrive":                         // appointment -> new transaction form
      location.hash = "#transactions";
      fillTxForm({ customer: a.customer, phone: a.phone, service: a.service,
        fulfil: a.type === "Home pickup" ? "Home delivery" : undefined, address: a.address, staff: a.staff, lat: a.lat, lng: a.lng });
      fromAppt = id;
      $("fromAppt").textContent = "from appointment " + id;
      $("txForm").qty.focus();
      break;
    case "cancel-appt":
      if (!(await modal({ title: "Cancel this appointment?", html: "<p>" + esc(a.customer) + " · " + esc(a.slot) + ", " + fmtDate(a.date) + "</p>", ok: "Yes, cancel it", cancel: "Keep it", danger: true }))) return;
      run(api("POST", "/api/appointments/" + enc + "/cancel"), "Appointment " + id + " cancelled.");
      break;
    case "staff-active":
      run(api("POST", "/api/staff/" + enc + "/active", { active: b.dataset.active === "1" }), "Delivery staff updated.")
        .then(fillStaffSelect);
      break;
  }
});

// staff dropdowns (deliveries and home pickups)
document.addEventListener("change", function (e) {
  var s = e.target;
  if (!s.dataset.assign) return;
  var url = (s.dataset.assign === "tx" ? "/api/deliveries/" : "/api/appointments/") + encodeURIComponent(s.dataset.id) + "/assign";
  run(api("POST", url, { staff: s.value }), s.value ? "Assigned to " + esc(s.value) + "." : "Staff removed.");
});

// ===================== START =====================
$("today").textContent = new Date().toLocaleDateString("en-PH", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
$("dashTabs").addEventListener("click", function (e) {
  if (e.target.dataset.period) { dashPeriod = e.target.dataset.period; refresh(); }
});
$("apptTabs").addEventListener("click", function (e) {
  if (e.target.dataset.tab) { apptTab = e.target.dataset.tab; refresh(); }
});
$("txSearch").addEventListener("input", function () { txShown = 20; refresh(); });
$("txFilter").addEventListener("change", function () { txShown = 20; refresh(); });
$("txMore").addEventListener("click", function () { txShown += 20; refresh(); });
$("txExport").addEventListener("click", function () { PDF.transactions(); });   // see pdf.js
$("logout").addEventListener("click", async function (e) {
  e.preventDefault();
  // ask first, so nobody logs out by accident
  var sure = await modal({
    title: "Log out?",
    html: "<p>Are you sure you want to log out, " + esc(CURRENT_USER ? CURRENT_USER.name : "") + "?</p>" +
      (editingId || $("txForm").customer.value.trim()
        ? '<p class="muted note">The transaction you are typing hasn\'t been saved yet and will be lost.</p>' : ""),
    ok: "Yes, log out", cancel: "Stay", danger: true
  });
  if (!sure) return;
  fetch("/api/logout", { method: "POST" }).finally(function () { location.href = "../Login%20form/login.html"; });
});

// ===================== DARK / LIGHT THEME =====================
// The choice is remembered in this browser.
var THEME_KEY = "washtrack-theme";
function currentTheme() { return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark"; }
function showThemeButton() {
  var light = currentTheme() === "light";
  $("themeBtn").innerHTML = light ? "☾ Dark" : "☀ Light";
  $("themeBtn").title = light ? "Switch to dark theme" : "Switch to light theme";
  $("themeBtn").setAttribute("aria-label", $("themeBtn").title);
}
$("themeBtn").addEventListener("click", function () {
  var next = currentTheme() === "light" ? "dark" : "light";
  if (next === "light") document.documentElement.setAttribute("data-theme", "light");
  else document.documentElement.removeAttribute("data-theme");
  try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* storage blocked: lasts until reload */ }
  showThemeButton();
  if (current) refresh();                                  // redraw charts in the new colors
});
showThemeButton();

function showStatus(message) {
  $("status").textContent = message;
  $("status").hidden = !message;
}

// Get everything from the server first, then draw the pages
showStatus("Loading records from the database...");
loadAll().then(function () {
  showStatus("");
  applyRole();
  setupTxForm();
  setupAccount();
  if (isAdmin()) { setupExpenses(); setupReports(); setupSettings(); setupDashDrag(); }
  window.addEventListener("hashchange", showPage);
  showPage();
}).catch(function (ex) {
  showStatus("⚠ " + ex.message);
});