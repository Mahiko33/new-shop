// =====================================================================
// main.js - the sidebar menu, who can see what, every button, and start-up.
// Loads LAST.
// =====================================================================
var TITLES = {
  dashboard: "Owner Dashboard", transactions: "New Transaction", records: "All Transactions", deliveries: "Deliveries",
  complaints: "Customer Complaints", expenses: "Expenses", reports: "Income Reports", settings: "Settings", account: "My Account"
};
var ADMIN_PAGES = ["dashboard", "complaints", "expenses", "reports", "settings"];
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
  setBadge("b-tx", tx.filter(function (t) { return t.status !== "Released"; }).length);
  setBadge("b-dlv", tx.filter(function (t) {
    return t.delivery && t.status !== "Released" &&
      (t.delivery.status === "In transit" || t.delivery.status === "Returned" || t.status === "Finished");
  }).length);
  setBadge("b-cmp", DB.cmp.filter(function (c) { return c.status === "Open"; }).length);   // open customer complaints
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
  $("whoEmail").textContent = CURRENT_USER.email || "";
  Photo.show();                                  // my own profile photo (photo.js)
}

// ===================== BUTTONS THAT CALL THE SERVER =====================
async function run(promise, message) {
  try {
    var result = applyResult(await promise);
    if (typeof message === "function") message = message(result);
    if (message) toast(message, "good");
  } catch (ex) {
    toast(esc(ex.message), "bad");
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
        await modal({
          title: "History of " + id, cancel: false, ok: "Close",
          html: h.log.length ? '<ul class="hist">' + h.log.map(function (x) {
            return "<li><b>" + esc(x.action) + "</b> · " + esc(x.at) + " · " + esc(x.who) + (x.details ? '<br><span class="muted">' + esc(x.details) + "</span>" : "") + "</li>";
          }).join("") + "</ul>" : '<p class="muted">No changes recorded for this order (sample data).</p>'
        });
      } catch (ex) { toast(esc(ex.message), "bad"); }
      break;
    case "send":
      run(api("POST", "/api/deliveries/" + enc + "/send"), "<b>" + id + "</b> is out for delivery with " + esc(t.delivery.staff) + ".");
      break;
    case "delivered":
      if (!(await modal({
        title: "Mark " + id + " as delivered?", html: "<p>" + esc(t.customer) + " · " + peso2(t.total) +
          (b.dataset.method ? " · paid by <b>" + esc(b.dataset.method) + "</b>" : " · already paid (" + esc(t.payment) + ")") + "</p>", ok: "Yes, delivered"
      }))) return;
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
    case "resolve-incident":                // the owner talked to the customer about a returned delivery
      var inc = dbFind("inc", id);
      if (!inc) return;
      var okRes = await modal({
        title: "Mark " + id + " as resolved?", ok: "Mark as resolved",
        html: "<p>Order <b>" + esc(inc.txId) + "</b> · " + esc(inc.customer) + " · " + esc(inc.phone) + "</p>" +
          '<p class="muted note">Reason: ' + esc(inc.reason) + "</p>" +
          '<label class="mlabel">What did you agree with the customer? <small>(optional)</small>' +
          '<textarea id="resNote" rows="2" maxlength="200" placeholder="e.g. Called the customer. We will re-clean it for free."></textarea></label>',
        validate: function () {
          var v = Rules.cleanSpaces($("resNote").value);
          return v ? Rules.checkText(v, "Note", { min: 3, max: 200 }) : "";
        }
      });
      if (!okRes) return;
      run(api("POST", "/api/incidents/" + enc + "/resolve", { note: Rules.cleanSpaces($("resNote").value) }),
        "<b>" + id + "</b> marked as resolved.");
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

// ===================== DRAG & DROP DASHBOARD REORDERING =====================
var draggedCard = null;
function setupDragAndDrop() {
  var cards = document.querySelectorAll("[data-card]");
  cards.forEach(function (card) {
    card.addEventListener("dragstart", function (e) {
      draggedCard = this;
      e.dataTransfer.effectAllowed = "move";
      this.style.opacity = "0.5";
    });

    card.addEventListener("dragend", function (e) {
      this.style.opacity = "1";
      this.style.borderColor = "";
      draggedCard = null;
    });

    card.addEventListener("dragover", function (e) {
      if (draggedCard && draggedCard !== this) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        this.style.borderColor = "var(--violet)";
        this.style.borderWidth = "2px";
      }
    });

    card.addEventListener("dragleave", function (e) {
      this.style.borderColor = "";
      this.style.borderWidth = "1px";
    });

    card.addEventListener("drop", function (e) {
      e.preventDefault();
      if (draggedCard && draggedCard !== this) {
        var tempHTML = draggedCard.innerHTML;
        var tempCard = draggedCard.dataset.card;
        draggedCard.innerHTML = this.innerHTML;
        draggedCard.dataset.card = this.dataset.card;
        this.innerHTML = tempHTML;
        this.dataset.card = tempCard;
        this.style.borderColor = "";
        this.style.borderWidth = "1px";
        try { localStorage.setItem("washtrack-dashboard-layout", "customized"); } catch (e) { }
      }
    });
  });
}

if ($("page-dashboard")) {
  setTimeout(setupDragAndDrop, 100);
  $("resetLayout").addEventListener("click", function () {
    try { localStorage.removeItem("washtrack-dashboard-layout"); } catch (e) { }
    location.reload();
  });
}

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
var SUN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
var MOON_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
function currentTheme() { return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark"; }
function showThemeButton() {
  var light = currentTheme() === "light";
  $("themeBtn").innerHTML = light ? MOON_ICON : SUN_ICON;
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

// ===================== ACCOUNT MENU (avatar ⌄ at the top right) =====================
function showWhoMenu(show) {
  $("whoMenu").hidden = !show;
  $("whoBtn").setAttribute("aria-expanded", String(show));
}
$("whoBtn").addEventListener("click", function () { showWhoMenu($("whoMenu").hidden); });
$("whoLogout").addEventListener("click", function () { showWhoMenu(false); $("logout").click(); });   // same "Log out?" question
document.addEventListener("click", function (e) {
  if (!$("whoMenu").hidden && !e.target.closest("#whoBtn") && !e.target.closest("#whoMenu .who-card")) showWhoMenu(false);
});
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape" && !$("whoMenu").hidden) { showWhoMenu(false); $("whoBtn").focus(); }
});

function showStatus(message) {
  $("status").textContent = message;
  $("status").hidden = !message;
}

// ===================== LOADING SCREEN =====================
// It is in the page from the very start (dashboard.html). It goes away when the records
// are loaded AND it has been up for at least SPLASH_MIN_MS (performance.now() counts from
// the moment the page started opening).
var SPLASH_MIN_MS = 3000;
function hideSplash() {
  setTimeout(function () {
    $("splashMsg").textContent = "Ready.";
    document.querySelector(".app").inert = false;
    $("splash").classList.add("done");                       // fades out
    setTimeout(function () { $("splash").hidden = true; }, 500);
  }, Math.max(0, SPLASH_MIN_MS - performance.now()));
}
function splashError(message) {
  $("splash").classList.add("failed");
  $("splashLabel").textContent = "Couldn't load";
  $("splashMsg").textContent = message;
  $("splashRetry").hidden = false;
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
    try { checkBackupOnStart(); } catch (e) { }
  }
  window.addEventListener("hashchange", showPage);
  showPage();
  Notif.start();                                 // the bell: see notifications.js
  hideSplash();                                  // the loading screen (at least 3 seconds)
}).catch(function (ex) {
  showStatus(ex.message);
  splashError(ex.message);                       // say what went wrong on the loading screen, with "Try again"
});