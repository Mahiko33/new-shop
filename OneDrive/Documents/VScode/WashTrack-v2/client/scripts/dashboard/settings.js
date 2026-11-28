// =====================================================================
// settings.js - Settings (Admin) and My Account (both accounts).
// =====================================================================
var shopMapPicker = null;

// ===================== SETTINGS (Admin) =====================
var SETTING_KEYS = ["expense_budget", "budget_warn_pct", "sales_target", "delivery_free_km", "delivery_base_fee",
  "delivery_base_km", "delivery_per_km", "delivery_max_km", "road_factor", "shop_lat", "shop_lng"];

function fillSettingsForm() {
  var f = $("setForm");
  $("priceFields").innerHTML = Object.keys(PRICES).map(function (name, i) {
    var p = PRICES[name];
    return '<label>' + esc(name) + " (₱ per " + (p.unit === "kg" ? "kg" : "piece") + ')<input type="number" min="0" step="0.01" data-price="' + i + '" data-field="rate" value="' + p.rate + '"></label>' +
      "<label>" + esc(name) + " minimum (" + (p.unit === "kg" ? "kg" : "pieces") + ')<input type="number" min="0" step="0.5" data-price="' + i + '" data-field="min" value="' + p.min + '"></label>';
  }).join("");
  ["hanger", "steam", "rush"].concat(SETTING_KEYS).forEach(function (k) { f[k].value = SETTINGS[k]; });
  feeExamples();
}

function readSettingsForm() {
  var f = $("setForm"), out = { prices: {} };
  SETTING_KEYS.concat(["hanger", "steam", "rush"]).forEach(function (k) { out[k] = f[k].value === "" ? "" : Number(f[k].value); });
  Object.keys(PRICES).forEach(function (name, i) {
    out.prices[name] = {
      rate: Number(f.querySelector('[data-price="' + i + '"][data-field="rate"]').value),
      min: Number(f.querySelector('[data-price="' + i + '"][data-field="min"]').value)
    };
  });
  return out;
}

// "2 km = ₱30 · 5 km = ₱50 ..." so the owner sees what the numbers mean
function feeExamples() {
  var s = readSettingsForm(), parts = [];
  [1, 3, 5, 8].forEach(function (km) {
    if (km > s.delivery_max_km) return;
    var fee = km <= s.delivery_free_km ? 0 : s.delivery_base_fee + Math.max(0, Math.ceil(km - s.delivery_base_km)) * s.delivery_per_km;
    parts.push(km + " km = " + (fee ? peso(fee) : "free"));
  });
  $("feeExamples").textContent = parts.length ? "Examples: " + parts.join(" · ") : "";
}

function setupSettings() {
  var f = $("setForm");
  fillSettingsForm();
  f.addEventListener("input", function (e) {
    e.target.classList.remove("invalid");
    $("setErr").textContent = "";
    feeExamples();
    if ((e.target.name === "shop_lat" || e.target.name === "shop_lng") && shopMapPicker) {
      shopMapPicker.setShop(Number(f.shop_lat.value), Number(f.shop_lng.value));
    }
  });
  f.addEventListener("submit", async function (e) {
    e.preventDefault();
    var s = readSettingsForm(), errs = [];
    SETTING_KEYS.concat(["hanger", "steam", "rush"]).forEach(function (k) {
      if (s[k] === "" || !isFinite(s[k]) || s[k] < 0) { errs.push(k); f[k].classList.add("invalid"); }
    });
    if (errs.length) { $("setErr").textContent = "Fill in every box with a number (0 or more)."; return; }

    // list only what changed
    var changes = [];
    var label = function (k) { var l = f[k].closest("label"); return l ? l.firstChild.textContent.trim() : k; };
    SETTING_KEYS.concat(["hanger", "steam", "rush"]).forEach(function (k) {
      if (Number(SETTINGS[k]) !== s[k]) changes.push([label(k), SETTINGS[k], s[k]]);
    });
    Object.keys(PRICES).forEach(function (n) {
      if (PRICES[n].rate !== s.prices[n].rate) changes.push([n + " price", PRICES[n].rate, s.prices[n].rate]);
      if (PRICES[n].min !== s.prices[n].min) changes.push([n + " minimum", PRICES[n].min, s.prices[n].min]);
    });
    if (!changes.length) { $("setErr").textContent = "Nothing was changed."; return; }
    var ok = await modal({
      title: "Save these settings?",
      html: '<table class="sum"><tr><th>Setting</th><td><b>Before → After</b></td></tr>' + changes.map(function (c) {
        return "<tr><th>" + esc(c[0]) + "</th><td>" + esc(c[1]) + " → <b>" + esc(c[2]) + "</b></td></tr>";
      }).join("") + '</table><p class="muted note">New prices and delivery fees apply to new orders and edits. Saved orders keep their totals.</p>',
      ok: "Confirm and save", cancel: "Edit"
    });
    if (!ok) return;
    try {
      applyResult(await api("PUT", "/api/settings", s));
      fillSettingsForm();
      refreshTxPrices();
      toast("Settings saved.", "good");
      refresh();
    } catch (ex) {
      $("setErr").textContent = ex.message;
    }
  });

  $("staffForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    var sf = $("staffForm"), name = Rules.cleanSpaces(sf.name.value), phone = Rules.cleanPhone(sf.phone.value);
    var err = Rules.checkPersonName(name, "Staff name") || (phone ? Rules.checkPhone(phone) : "");
    if (err) { $("staffErr").textContent = err; return; }
    var ok = await modal({ title: "Add delivery staff?", html: "<p><b>" + esc(name) + "</b>" + (phone ? " · " + esc(phone) : "") + "</p>", ok: "Add staff", cancel: "Edit" });
    if (!ok) return;
    try {
      applyResult(await api("POST", "/api/staff", { name: name, phone: phone }));
      sf.reset(); $("staffErr").textContent = "";
      fillStaffSelect();
      toast("<b>" + esc(name) + "</b> added.", "good");
      refresh();
    } catch (ex) { $("staffErr").textContent = ex.message; }
  });
}

RENDER.settings = function () {
  if (!$("shopMap")) {
    // no shop map on the Settings page
  } else if (!shopMapPicker && MapPicker.available()) {
    var f = $("setForm");
    shopMapPicker = MapPicker.create($("shopMap"), {
      center: shopPoint(), shop: shopPoint(), zoom: 15, draggableShop: true,
      onShopMove: function (lat, lng) {
        f.shop_lat.value = lat.toFixed(6); f.shop_lng.value = lng.toFixed(6);
        feeExamples();
      }
    });
  } else if (!MapPicker.available()) MapPicker.create($("shopMap"), {});
  if (shopMapPicker) shopMapPicker.refresh();

  $("staffBody").innerHTML = STAFF_LIST.length ? STAFF_LIST.map(function (s) {
    return "<tr" + (s.active ? "" : ' class="dim"') + "><td>" + esc(s.name) + "</td><td>" + esc(s.phone || "—") + "</td><td>" +
      (s.active ? pill("Done", "Active") : pill("Cancelled", "Inactive")) + '</td><td><button class="btn sm ghost" data-act="staff-active" data-id="' + s.id +
      '" data-active="' + (s.active ? "0" : "1") + '">' + (s.active ? "Deactivate" : "Activate") + "</button></td></tr>";
  }).join("") : '<tr><td colspan="4" class="muted">No delivery staff yet.</td></tr>';

  // Load security log (Admin only)
  if (isAdmin() && $("securityLogBody")) {
    loadSecurityLog();
  }
};

// ===================== MY ACCOUNT (and the Cashier account, for the Admin) =====================
function accountCard(u, mine) {
  var id = u.id, who = mine ? "your" : "the Cashier's";
  var rules = Rules.PASSWORD_RULES.map(function (r) { return '<li data-rule="' + r.id + '">' + r.label + "</li>"; }).join("");
  return '<div class="card form acct" data-user="' + id + '">' +
    '<div class="ch"><h3>' + (mine ? "My account" : "Cashier account") + "</h3>" + pill(u.role === "Admin" ? "Finished" : "In progress", u.role) + "</div>" +
    '<p class="muted note">' + (u.role === "Admin" ? "Admin: management — dashboard, reports, expenses, settings, edit and delete." : "Cashier: transactions, payments, appointments and deliveries.") + "</p>" +
    (mine ? '<div class="acct-photo"><img src="' + Photo.url() + '" alt="" class="my-photo">' +
      '<div><b>Profile photo</b><p class="muted note">Shown at the top right. Use a JPG, PNG or WebP picture.</p>' +
      '<button type="button" class="btn sm ghost" data-photo="change">Change photo</button> ' +
      '<button type="button" class="btn sm ghost danger-text" data-photo="remove"' + (MY_PHOTO ? "" : " hidden") + ">Remove</button></div></div>"
      : '<div class="acct-photo"><img src="' + Photo.urlFor(u.id, u.photo) + '" alt="" data-photo-of="' + u.id + '">' +
      '<div><b>Profile photo</b><p class="muted note">The Cashier changes this from their own account. It updates here by itself.</p></div></div>') +
    '<div class="fgrid">' +
    '<label>Full name<input name="name" value="' + esc(u.name) + '"></label>' +
    '<div class="field end"><button type="button" class="btn ghost" data-acct="name">Save name</button></div>' +
    "</div>" +
    '<p class="email-line">Email: <b>' + esc(u.email) + "</b></p>" +

    '<details><summary>Change ' + who + " password</summary>" +
    '<div class="fgrid">' +
    '<label>' + (mine ? "Current password" : "YOUR Admin password") + '<input type="password" name="currentPassword" autocomplete="current-password"></label>' +
    '<label>New password<input type="password" name="newPassword" autocomplete="new-password"></label>' +
    '<label>Type the new password again<input type="password" name="confirmPassword" autocomplete="new-password"></label>' +
    "</div>" +
    '<ul class="rules">' + rules + "</ul>" +
    '<p class="muted note">A 6-digit code will be sent to ' + (mine ? "your email" : "your Admin email") + " to confirm the change.</p>" +
    '<button type="button" class="btn" data-acct="pw-request">Send verification code</button>' +
    '<div class="code-step" data-step="pw" hidden><label>6-digit code<input name="pwCode" inputmode="numeric" maxlength="6"></label>' +
    '<button type="button" class="btn" data-acct="pw-confirm">Confirm new password</button></div>' +
    "</details>" +

    '<details><summary>Change ' + who + " email</summary>" +
    '<div class="fgrid">' +
    '<label>New email<input type="email" name="newEmail" autocomplete="off"></label>' +
    '<label>' + (mine ? "Current password" : "YOUR Admin password") + '<input type="password" name="emailPassword" autocomplete="current-password"></label>' +
    "</div>" +
    '<p class="muted note">A 6-digit code will be sent to the NEW email, to make sure it is real.</p>' +
    '<button type="button" class="btn" data-acct="email-request">Send verification code</button>' +
    '<div class="code-step" data-step="email" hidden><label>6-digit code<input name="emailCode" inputmode="numeric" maxlength="6"></label>' +
    '<button type="button" class="btn" data-acct="email-confirm">Confirm new email</button></div>' +
    "</details>" +
    '<div class="err acct-msg" role="alert"></div>' +
    "</div>";
}

RENDER.account = function () {
  var cards = [accountCard(CURRENT_USER, true)];
  if (isAdmin()) {
    var cashier = ACCOUNTS.filter(function (a) { return a.role === "Cashier"; })[0];
    if (cashier) cards.push(accountCard(cashier, false));
  }
  $("accountCards").innerHTML = '<section class="row r2">' + cards.join("") + "</section>";
  Photo.show();                                   // the profile photo in "My account"
};

function setupAccount() {
  var box = $("accountCards");
  box.addEventListener("input", function (e) {
    if (e.target.name === "newPassword") {
      var card = e.target.closest(".acct"), p = e.target.value;
      Rules.PASSWORD_RULES.forEach(function (r) { card.querySelector('[data-rule="' + r.id + '"]').classList.toggle("ok", r.test(p)); });
    }
    e.target.classList.remove("invalid");
  });

  box.addEventListener("click", async function (e) {
    var b = e.target.closest("[data-acct]");
    if (!b) return;
    var card = b.closest(".acct"), userId = Number(card.dataset.user), msg = card.querySelector(".acct-msg");
    var val = function (n) { return card.querySelector('[name="' + n + '"]').value; };
    var say = function (text, ok) { msg.textContent = text; msg.classList.toggle("ok", !!ok); };
    var mine = userId === CURRENT_USER.id;
    var target = mine ? CURRENT_USER : ACCOUNTS.filter(function (a) { return a.id === userId; })[0];
    b.disabled = true;
    try {
      if (b.dataset.acct === "name") {
        var name = Rules.cleanSpaces(val("name")), err = Rules.checkPersonName(name, "Name");
        if (err) return say(err);
        if (!(await modal({ title: "Change the name?", html: "<p>" + esc(target.name) + " → <b>" + esc(name) + "</b></p>", ok: "Confirm", cancel: "Edit" }))) return;
        var r1 = await api("POST", "/api/account/name", { userId: userId, name: name });
        updateAccount(r1.user);
        say("Name saved.", true);
      } else if (b.dataset.acct === "pw-request") {
        var p1 = val("newPassword"), p2 = val("confirmPassword");
        if (!val("currentPassword")) return say("Enter " + (mine ? "your current" : "your Admin") + " password.");
        var pErr = Rules.checkPassword(p1, target.email);
        if (pErr) return say(pErr);
        if (p1 !== p2) return say("The two new passwords don't match.");
        var r2 = await api("POST", "/api/account/password/request", { userId: userId, currentPassword: val("currentPassword"), newPassword: p1, confirmPassword: p2 });
        card.querySelector('[data-step="pw"]').hidden = false;
        say("We sent a 6-digit code to " + r2.sentTo + ". Type it below.", true);
        card.querySelector('[name="pwCode"]').focus();
      } else if (b.dataset.acct === "pw-confirm") {
        var r3 = await api("POST", "/api/account/password/confirm", { userId: userId, code: val("pwCode").trim() });
        updateAccount(r3.user);
        say("Password changed.", true);
        toast("Password changed for the " + esc(target.role) + " account.", "good");
        card.querySelectorAll('input[type="password"], [name="pwCode"]').forEach(function (i) { i.value = ""; });
        card.querySelectorAll(".rules li").forEach(function (li) { li.classList.remove("ok"); });
        card.querySelector('[data-step="pw"]').hidden = true;
      } else if (b.dataset.acct === "email-request") {
        var email = val("newEmail").trim().toLowerCase(), eErr = Rules.checkEmail(email);
        if (eErr) return say(eErr);
        if (!val("emailPassword")) return say("Enter " + (mine ? "your current" : "your Admin") + " password.");
        var r4 = await api("POST", "/api/account/email/request", { userId: userId, newEmail: email, currentPassword: val("emailPassword") });
        card.querySelector('[data-step="email"]').hidden = false;
        say("We sent a 6-digit code to " + r4.sentTo + ". Type it below.", true);
        card.querySelector('[name="emailCode"]').focus();
      } else if (b.dataset.acct === "email-confirm") {
        var r5 = await api("POST", "/api/account/email/confirm", { userId: userId, code: val("emailCode").trim() });
        updateAccount(r5.user);
        toast("Email changed to " + esc(r5.user.email) + ".", "good");
        RENDER.account();
      }
    } catch (ex) {
      say(ex.message);
    } finally {
      b.disabled = false;
    }
  });
}

// ===================== FEEDBACK FORM =====================
function setupFeedback() {
  var f = $("feedbackForm");
  if (!f) return;

  var err = $("feedbackErr");
  f.addEventListener("input", function () { err.textContent = ""; err.classList.remove("ok"); });
  f.addEventListener("submit", async function (e) {
    e.preventDefault();
    var feedback = {
      type: f.type.value,
      page: f.page.value,
      subject: f.subject.value.trim(),
      message: f.message.value.trim(),
      browserInfo: navigator.userAgent
    };
    // only length checks: reports must allow "?", "!" and pasted error messages
    var problem = !feedback.type ? "Choose what kind of problem it is."
      : feedback.subject.length < 3 ? "Write a short subject (at least 3 characters)."
        : feedback.message.length < 5 ? "Describe what happened (at least 5 characters)."
          : "";
    err.classList.remove("ok");
    if (problem) { err.textContent = problem; return; }

    var btn = f.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      await api("POST", "/api/feedback", feedback);
      f.reset();
      err.textContent = "Sent. Thank you! The developer will look into it.";
      err.classList.add("ok");
      toast("Thank you! Your report has been sent to the developer.", "good");
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
    }
  });
}

function updateAccount(u) {
  if (!u) return;
  if (u.id === CURRENT_USER.id) {
    CURRENT_USER = u;
    $("whoName").textContent = u.name;
    $("whoEmail").textContent = u.email || "";
  }
  ACCOUNTS = ACCOUNTS.map(function (a) { return a.id === u.id ? Object.assign({}, a, u) : a; });
}
// Load security log when settings page is rendered
function loadSecurityLog() {
  api("GET", "/api/security-log").then(function (r) {
    var securityLogBody = $("securityLogBody");
    if (securityLogBody) {
      securityLogBody.innerHTML = r.logs && r.logs.length ? r.logs.map(function (log) {
        var eventLabel = log.event === "password_reset" ? "🔑 Password Reset" :
          log.event === "password_change" ? "🔐 Password Changed" :
            log.event === "login" ? "✅ Login" :
              log.event === "failed_login" ? "❌ Failed Login" :
                log.event === "account_locked" ? "🔒 Account Locked" : log.event;
        return "<tr><td>" + esc(log.full_name) + "</td><td>" + eventLabel + "</td><td>" + esc(log.details || "—") + "</td><td>" +
          fmtDate(log.logged_at.split(" ")[0]) + " " + log.logged_at.split(" ")[1] + "</td></tr>";
      }).join("") : '<tr><td colspan="4" class="muted">No security events in the last 30 days.</td></tr>';
    }
  }).catch(function (err) {
    var securityLogBody = $("securityLogBody");
    if (securityLogBody) securityLogBody.innerHTML = '<tr><td colspan="4" class="muted">Could not load security log</td></tr>';
  });
}

// Load user feedback
function loadUserFeedback() {
  var body = $("feedbackBody");
  if (!body) return;
  api("GET", "/api/feedback").then(function (r) {
    var list = r.feedback || [];
    body.innerHTML = list.length ? list.map(function (f) {
      var when = (f.created_at || "").split(" ");
      return "<tr><td>" + fmtDate(when[0]) + '<br><span class="muted">' + time12(when[1] || "00:00") + "</span></td>" +
        "<td>" + esc(f.full_name) + '<br><span class="muted">' + esc(f.role) + "</span></td>" +
        "<td>" + esc(f.feedback_type) + "</td><td>" + esc(f.page || "—") + "</td>" +
        '<td class="fb-text"><b>' + esc(f.subject) + "</b><br>" + esc(f.message) + "</td>" +
        "<td>" + esc(f.status) + "</td></tr>";
    }).join("") : '<tr><td colspan="6" class="muted">No problem reports yet.</td></tr>';
  }).catch(function () {
    body.innerHTML = '<tr><td colspan="6" class="muted">Could not load the problem reports.</td></tr>';
  });
}

// ===================== BACKUP =====================
// "2026-11-23 17:05" -> "Nov 23, 2026 · 5:05 PM"
function backupWhen(s) { var p = String(s || "").split(" "); return fmtDate(p[0]) + " · " + time12(p[1] || "00:00"); }
function sizeText(mb) { return mb >= 1024 ? (Math.round(mb / 102.4) / 10) + " GB" : mb + " MB"; }

// warning text when the backup needs attention ("" = all good)
function backupProblem(s) {
  if (s.lastError) return "The last backup failed (" + backupWhen(s.lastErrorAt) + "): " + s.lastError;
  if (!s.latest) return "No backup has been made yet. Press \"Back up now\".";
  if (s.hoursSince >= 72) return "No backup in " + Math.floor(s.hoursSince / 24) + " days.";
  return "";
}

function showBackup(s) {
  var info = $("backupInfo");
  if (!info) return;
  var row = function (label, value) { return "<dt>" + label + "</dt><dd>" + value + "</dd>"; };
  var problem = backupProblem(s);
  var db = s.db ? sizeText(s.db.usedMb) + (s.db.limitMb ? " used of the " + sizeText(s.db.limitMb) + " limit (" +
    Math.max(0.1, Math.round(s.db.usedMb / s.db.limitMb * 1000) / 10) + "%)" : " used") : "Can't read it right now";
  info.innerHTML =
    row("Last backup", s.latest ? backupWhen(s.latest.at) + ' <span class="muted">(' + s.latest.mb + " MB)</span>" : '<span class="muted">None yet</span>') +
    row("Automatic", s.auto ? "Once a day while Wash Track is open · keeps the newest " + s.keep : "Off (AUTO_BACKUP=off in the settings file)") +
    row("Saved in", '<span class="bk-path">' + esc(s.folder) + "</span>" + (s.count ? ' <span class="muted">· ' + s.count + " file" + (s.count === 1 ? "" : "s") + "</span>" : "")) +
    row("Database size", db) +
    (problem ? '<dt></dt><dd class="bk-bad">⚠ ' + esc(problem) + "</dd>" : "");
}

function loadBackup() {
  api("GET", "/api/backup").then(showBackup).catch(function (ex) {
    if ($("backupInfo")) $("backupInfo").innerHTML = '<dt>Last backup</dt><dd class="bk-bad">⚠ ' + esc(ex.message) + "</dd>";
  });
}

if ($("backupNow")) $("backupNow").addEventListener("click", async function () {
  var btn = this;
  btn.disabled = true;
  btn.textContent = "Backing up…";
  try {
    showBackup(await api("POST", "/api/backup"));
    toast("Backup saved.", "good");
  } catch (ex) {
    toast("⚠ " + esc(ex.message), "bad");
    loadBackup();
  }
  btn.disabled = false;
  btn.textContent = "Back up now";
});

// once after opening: tell the Admin when backups failed or are old
// (no backup at all is fine here: the automatic one starts a minute after opening)
function checkBackupOnStart() {
  api("GET", "/api/backup").then(function (s) {
    if (s.lastError || (s.latest && s.hoursSince >= 72)) toast("⚠ Backup: " + esc(backupProblem(s)) + " See Settings → Backup.", "bad");
  }).catch(function () { /* the Settings page shows it */ });
}

// Hook into RENDER.settings to load data when page renders
var originalRenderSettings = RENDER.settings;
RENDER.settings = function () {
  if (originalRenderSettings) originalRenderSettings();
  if (isAdmin()) {
    loadBackup();
    loadSecurityLog();
    loadUserFeedback();
  }
};
