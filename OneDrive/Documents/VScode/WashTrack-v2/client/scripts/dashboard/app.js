// =====================================================================
// main.js - the sidebar menu, who can see what, every button, and start-up.
// Loads LAST.
// =====================================================================
var TITLES = {
  dashboard: "Owner Dashboard", transactions: "New Transaction", records: "All Transactions", deliveries: "Deliveries",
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
  checkExpenseAlerts();
  updateBadges();
}

function updateBadges() {
  var today = todayISO(), tx = activeTx();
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

// ===================== CUSTOMER DETAILS MODAL =====================
document.addEventListener("click", async function (e) {
  var custBtn = e.target.closest(".customer-info");
  if (custBtn) {
    var customer = custBtn.dataset.customer;
    var phone = custBtn.dataset.phone;
    // Find all transactions for this customer
    var custTransactions = DB.tx.filter(function (t) { return t.customer === customer; });
    var totalSpent = sum(custTransactions, function (t) { return t.deleted ? 0 : t.total; });
    var totalOrders = custTransactions.filter(function (t) { return !t.deleted; }).length;
    var lastOrder = newest(custTransactions.filter(function (t) { return !t.deleted; }))[0];

    var html = '<div style="padding: 10px 0;">' +
      '<div style="margin-bottom: 16px;">' +
        '<div style="font-size: 0.85rem; color: var(--muted); margin-bottom: 4px;">Customer Name</div>' +
        '<div style="font-size: 1.1rem; font-weight: 700;">' + esc(customer) + '</div>' +
      '</div>' +
      '<div style="margin-bottom: 16px;">' +
        '<div style="font-size: 0.85rem; color: var(--muted); margin-bottom: 4px;">Mobile Number</div>' +
        '<div style="font-size: 1rem;">' + esc(phone) + '</div>' +
      '</div>' +
      '<div style="margin-bottom: 16px;">' +
        '<div style="font-size: 0.85rem; color: var(--muted); margin-bottom: 4px;">Total Orders</div>' +
        '<div style="font-size: 1rem; font-weight: 700;">' + totalOrders + ' order' + (totalOrders !== 1 ? 's' : '') + '</div>' +
      '</div>' +
      '<div style="margin-bottom: 16px;">' +
        '<div style="font-size: 0.85rem; color: var(--muted); margin-bottom: 4px;">Total Spent</div>' +
        '<div style="font-size: 1.2rem; font-weight: 700; color: var(--teal);">' + peso2(totalSpent) + '</div>' +
      '</div>';

    if (lastOrder) {
      html += '<div style="margin-bottom: 16px;">' +
        '<div style="font-size: 0.85rem; color: var(--muted); margin-bottom: 4px;">Last Order</div>' +
        '<div style="font-size: 0.95rem;">' + lastOrder.id + ' · ' + fmtDate(lastOrder.date) + '</div>' +
      '</div>';
    }

    if (custTransactions.length > 0) {
      html += '<div style="margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--line);">' +
        '<div style="font-size: 0.85rem; color: var(--muted); margin-bottom: 8px; font-weight: 700;">Recent Orders</div>' +
        '<ul style="list-style: none; margin: 0; padding: 0;">';
      newest(custTransactions.filter(function (t) { return !t.deleted; })).slice(0, 5).forEach(function (t) {
        html += '<li style="padding: 6px 0; border-bottom: 1px solid var(--line); font-size: 0.9rem;">' +
          '<div style="font-weight: 700;">' + t.id + ' · ' + peso2(t.total) + '</div>' +
          '<div style="color: var(--muted); font-size: 0.85rem;">' + fmtDate(t.date) + ' · ' + esc(t.service) + '</div>' +
        '</li>';
      });
      html += '</ul></div>';
    }

    html += '</div>';

    await modal({
      title: "Customer Details",
      html: html,
      ok: "Close",
      cancel: false
    });
    return;
  }
});

document.addEventListener("click", async function (e) {
  var b = e.target.closest("[data-act]");
  if (!b || b.disabled) return;
  var id = b.dataset.id, t = dbFind("tx", id);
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
    case "staff-active":
      run(api("POST", "/api/staff/" + enc + "/active", { active: b.dataset.active === "1" }), "Delivery staff updated.")
        .then(fillStaffSelect);
      break;
  }
});

// staff dropdowns (deliveries only)
document.addEventListener("change", function (e) {
  var s = e.target;
  if (!s.dataset.assign) return;
  var url = "/api/deliveries/" + encodeURIComponent(s.dataset.id) + "/assign";
  run(api("POST", url, { staff: s.value }), s.value ? "Assigned to " + esc(s.value) + "." : "Staff removed.");
});

// ===================== TRANSACTION DETAILS & ACTIONS =====================
async function showTransactionDetails(id) {
  var t = dbFind("tx", id);
  if (!t) return;

  var paymentStatus = t.payment ? "✓ Paid by " + esc(t.payment) + " on " + (t.paid_at ? fmtDate(t.paid_at) : "—") : "✗ Unpaid";
  var progressInfo = "Status: " + esc(orderStatusText(t)) + " · Created: " + fmtDate(t.created_at) + " at " + fmtTime(t.created_at);

  var html = '<div style="padding: 12px 0;">' +
    '<div style="margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid var(--line);">' +
      '<h4 style="margin: 0 0 8px 0;">Transaction Details</h4>' +
      '<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; font-size: 0.9rem;">' +
        '<div><span class="muted">Order Number:</span> <b>' + esc(id) + '</b></div>' +
        '<div><span class="muted">Date:</span> ' + fmtDate(t.date) + ' at ' + fmtTime(t.time) + '</div>' +
        '<div><span class="muted">Customer:</span> ' + esc(t.customer) + '</div>' +
        '<div><span class="muted">Phone:</span> ' + esc(t.phone) + '</div>' +
        '<div><span class="muted">Service:</span> ' + esc(t.service) + ' - ' + t.qty + ' ' + (PRICES[t.service] && PRICES[t.service].unit === "pc" ? "pcs" : "kg") + '</div>' +
        '<div><span class="muted">Add-ons:</span> ' + addonText(t) + '</div>' +
        '<div><span class="muted">Total:</span> <b style="color: var(--teal); font-size: 1.1em;">' + peso2(t.total) + '</b></div>' +
        '<div><span class="muted">Delivery:</span> ' + (t.fulfil === "Home delivery" ? "Yes (" + peso2(t.delivery_fee) + ")" : "Pickup at shop") + '</div>' +
      '</div>' +
    '</div>' +
    '<div style="margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid var(--line);">' +
      '<h4 style="margin: 0 0 8px 0;">Payment Status</h4>' +
      '<div style="font-size: 0.95rem; padding: 10px; background: ' + (t.payment ? 'rgba(34,197,94,.12)' : 'rgba(250,204,21,.1)') + '; border-radius: 4px; border-left: 4px solid ' + (t.payment ? '#22c55e' : '#facc15') + ';"> ' + paymentStatus + ' </div>' +
    '</div>' +
    '<div style="margin-bottom: 20px;">' +
      '<h4 style="margin: 0 0 8px 0;">Progress</h4>' +
      '<div style="font-size: 0.9rem; color: var(--muted);">' + progressInfo + '</div>' +
    '</div>' +
  '</div>';

  await modal({
    title: "Order " + id,
    html: html,
    ok: "Close",
    cancel: false
  });
}

// ===================== EXPENSE ALERTS =====================
function checkExpenseAlerts() {
  var alertsContainer = $("expenseAlerts");
  if (!alertsContainer) return;

  var today = todayISO();
  var monthStart = today.slice(0, 7) + "-01";
  var currentMonth = DB.exp ? DB.exp.filter(function (e) { return e.date >= monthStart; }) : [];
  var totalExpenses = sum(currentMonth, function (e) { return e.amount; });

  var budget = Number(SETTINGS.expense_budget || 0);
  var warnPct = Number(SETTINGS.budget_warn_pct || 80);
  var alerts = [];

  if (budget > 0 && totalExpenses > 0) {
    var percentage = Math.round((totalExpenses / budget) * 100);
    if (percentage >= warnPct) {
      alerts.push({
        type: percentage >= 100 ? 'danger' : 'warn',
        message: 'Monthly expenses at ' + percentage + '% of budget (₱' + Math.round(totalExpenses).toLocaleString() + ' of ₱' + budget.toLocaleString() + ')'
      });
    }
  }

  if (alerts.length > 0) {
    alertsContainer.innerHTML = alerts.map(function (a) {
      return '<div class="alert ' + a.type + '">' + esc(a.message) + '</div>';
    }).join('');
    alertsContainer.hidden = false;
  } else {
    alertsContainer.hidden = true;
  }
}

// ===================== TRANSACTION DETAILS MODAL HANDLER =====================
document.addEventListener("click", function (e) {
  var txLink = e.target.closest("[data-view-tx]");
  if (txLink) {
    e.preventDefault();
    showTransactionDetails(txLink.dataset.viewTx);
  }
});

// ===================== START =====================
$("today").textContent = new Date().toLocaleDateString("en-PH", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
$("dashTabs").addEventListener("click", function (e) {
  if (e.target.dataset.period) { dashPeriod = e.target.dataset.period; refresh(); }
});
$("txSearch").addEventListener("input", debounce(function () { txShown = 20; refresh(); }, 300));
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
  fetch("/api/logout", { method: "POST" }).finally(function () { location.href = "/pages/login.html"; });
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
  try { setupTxForm(); } catch (e) { }
  try { setupAccount(); } catch (e) { }
  try { setupFeedback(); } catch (e) { }
  if (isAdmin()) {
    try { setupExpenses(); } catch (e) { }
    try { setupReports(); } catch (e) { }
    try { setupSettings(); } catch (e) { }
    try { setupDashDrag(); } catch (e) { }
  }
  window.addEventListener("hashchange", showPage);
  showPage();
}).catch(function (ex) {
  showStatus("⚠ " + ex.message);
});