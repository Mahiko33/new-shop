// =====================================================================
// complaints.js - customer complaints and feedback.
//   * Customer Complaints page (Admin): everything customers said, with Resolve.
//   * "Complaint" button on All Transactions (Cashier and Admin): a complaint that
//     came by phone, Messenger or walk-in.
//   * Settings > Customer feedback link (Admin): the online form and the thank-you text.
// Complaints sent online (link in the thank-you text, or the QR code at the counter)
// are fetched by the server every minute and arrive here through the bell.
// =====================================================================
var cmpFilter = "All";
var CMP_SOURCE = { Link: "Online form", Call: "Phone call", Messenger: "Messenger", "Walk-in": "Walk-in" };

function cmpStars(n) { return '<span class="cmp-stars" aria-label="' + n + ' of 5 stars">' + "★★★★★".slice(0, n) + '<span class="off">' + "★★★★★".slice(n) + "</span></span>"; }
function cmpWhen(c) {
  var d = String(c.createdAt || ""), date = d.slice(0, 10), time = d.slice(11, 16);
  return fmtDate(date) + (time ? '<br><span class="muted">' + time12(time) + "</span>" : "");
}

// ===================== THE PAGE =====================
RENDER.complaints = function () {
  var all = DB.cmp;
  var open = all.filter(function (c) { return c.status === "Open"; });

  var counts = { All: all.length, Open: open.length, Resolved: 0, Complaints: 0, Feedback: 0 };
  all.forEach(function (c) {
    if (c.kind === "Feedback") counts.Feedback++; else counts.Complaints++;
    if (c.status === "Resolved") counts.Resolved++;
  });
  $("cmpTabs").innerHTML = ["All", "Open", "Resolved", "Complaints", "Feedback"].map(function (k) {
    return '<button type="button" data-cmp-filter="' + k + '" class="' + (cmpFilter === k ? "on" : "") + '">' + k + " (" + counts[k] + ")</button>";
  }).join("");

  var q = $("cmpSearch").value.trim().toLowerCase(), qDigits = q.replace(/\D/g, "");
  var list = all.filter(function (c) {
    var show = cmpFilter === "All" || (cmpFilter === "Open" && c.status === "Open") || (cmpFilter === "Resolved" && c.status === "Resolved") ||
      (cmpFilter === "Complaints" && c.kind === "Complaint") || (cmpFilter === "Feedback" && c.kind === "Feedback");
    if (!show || !q) return show;
    return c.customer.toLowerCase().indexOf(q) >= 0 || c.txId.toLowerCase().indexOf(q) >= 0 || c.id.toLowerCase().indexOf(q) >= 0 ||
      (qDigits.length >= 3 && String(c.phone).indexOf(qDigits) >= 0);
  }).sort(function (a, b) {
    var ao = a.status === "Open" ? 0 : 1, bo = b.status === "Open" ? 0 : 1;   // open complaints first, then the newest
    return ao - bo || String(b.createdAt).localeCompare(String(a.createdAt));
  });

  $("cmpNote").hidden = CMP_READY;
  $("cmpNote").textContent = CMP_READY ? "" : "Customer complaints need a small database update: open server/database/update-2026-11.sql in SQL Server Management Studio, press Execute (F5), then reload this page.";

  var admin = isAdmin();
  $("cmpBody").innerHTML = list.length ? list.map(function (c) {
    var what = c.kind === "Feedback"
      ? cmpStars(c.stars || 0) + (c.message ? '<br><span class="muted">"' + esc(c.message) + '"</span>' : "")
      : "<b>" + esc(c.problem) + "</b>" + (c.message ? '<br><span class="muted">"' + esc(c.message) + '"</span>' : "");
    var from = esc(CMP_SOURCE[c.source] || c.source) + (c.loggedBy ? '<br><span class="muted">logged by the ' + esc(c.loggedBy) + "</span>" : "");
    var status = c.kind === "Feedback" ? '<span class="st s-t">Feedback</span>'
      : c.status === "Open"
        ? '<span class="st s-r">Open</span>' + (admin ? '<button type="button" class="btn sm" data-cmp="resolve" data-id="' + esc(c.id) + '">Resolve</button>' : "")
        : '<span class="st s-d">Resolved</span>' + (c.resolution ? '<span class="muted cmp-note">' + esc(c.resolution) + (c.resolvedBy ? " · " + esc(c.resolvedBy) : "") + "</span>" : "");
    return '<tr class="' + (c.status === "Open" ? "cmp-open" : "") + '"><td>' + cmpWhen(c) + "</td>" +
      "<td><b>" + esc(c.customer) + '</b><br><span class="muted">' + esc(c.phone) + "</span></td>" +
      "<td>" + esc(c.txId) + "</td><td>" + what + "</td><td>" + from + '</td><td class="cmp-status">' + status + "</td></tr>";
  }).join("") : '<tr><td colspan="6" class="muted">' +
    (all.length ? "Nothing matches." : "No complaints or feedback yet. They appear here from the online form, or when staff log one on All Transactions.") + "</td></tr>";
};

$("cmpSearch").addEventListener("input", debounce(function () { if (current === "complaints") refresh(); }, 250));

// ===================== BUTTONS =====================
document.addEventListener("click", async function (e) {
  var f = e.target.closest("[data-cmp-filter]");
  if (f) { cmpFilter = f.dataset.cmpFilter; refresh(); return; }

  var b = e.target.closest("[data-cmp]");
  if (!b || b.disabled) return;
  var id = b.dataset.id;

  if (b.dataset.cmp === "log") {                       // a complaint by phone, Messenger or walk-in
    var t = dbFind("tx", id);
    if (!t) return;
    var problems = SETTINGS.complaintProblems || ["Stain still on garment", "Missing or wrong item", "Item damaged", "Not satisfied with cleaning", "Late", "Other"];
    var ok = await modal({
      title: "Log a complaint", ok: "Log complaint",
      html: "<p>Order <b>" + esc(t.id) + "</b> · " + esc(t.customer) + " · " + esc(t.phone) + "</p>" +
        '<label class="mlabel">What\'s the problem?<select id="cmpProblem">' +
        problems.map(function (p) { return "<option>" + esc(p) + "</option>"; }).join("") + "</select></label>" +
        '<label class="mlabel">How did they contact the shop?<select id="cmpSource">' +
        '<option value="Call">Phone call</option><option value="Messenger">Messenger</option><option value="Walk-in">Walk-in (came to the shop)</option></select></label>' +
        '<label class="mlabel">What did the customer say?<textarea id="cmpMessage" rows="3" maxlength="500" ' +
        'placeholder="e.g. One white blouse still has a coffee stain on the front."></textarea></label>' +
        '<p class="muted note">The owner is notified, and it appears on Customer Complaints until it is resolved.</p>',
      validate: function () {
        var m = Rules.cleanSpaces($("cmpMessage").value);
        return m.length < 5 ? "Write what the customer said (at least 5 characters)." : m.length > 500 ? "Keep it under 500 characters." : "";
      }
    });
    if (!ok) return;
    var body = { problem: $("cmpProblem").value, source: $("cmpSource").value, message: Rules.cleanSpaces($("cmpMessage").value) };
    run(api("POST", "/api/transactions/" + encodeURIComponent(id) + "/complaints", body), function (r) {
      return "Complaint <b>" + esc(r.complaint.id) + "</b> logged." + (isAdmin() ? "" : " The owner has been notified.");
    });
    return;
  }

  if (b.dataset.cmp === "resolve") {                   // the owner talked to the customer
    var c = dbFind("cmp", id);
    if (!c) return;
    var okRes = await modal({
      title: "Mark " + id + " as resolved?", ok: "Mark as resolved",
      html: "<p>Order <b>" + esc(c.txId) + "</b> · " + esc(c.customer) + " · " + esc(c.phone) + "</p>" +
        '<p class="muted note">Problem: ' + esc(c.problem) + (c.message ? ' · "' + esc(c.message) + '"' : "") + "</p>" +
        '<label class="mlabel">What did you agree with the customer? <small>(optional)</small>' +
        '<textarea id="cmpNoteInput" rows="2" maxlength="200" placeholder="e.g. Called the customer. Free re-clean, they will bring it tomorrow."></textarea></label>',
      validate: function () {
        var v = Rules.cleanSpaces($("cmpNoteInput").value);
        return v ? Rules.checkText(v, "Note", { min: 3, max: 200 }) : "";
      }
    });
    if (!okRes) return;
    run(api("POST", "/api/complaints/" + encodeURIComponent(id) + "/resolve", { note: Rules.cleanSpaces($("cmpNoteInput").value) }),
      "<b>" + esc(id) + "</b> marked as resolved.");
    return;
  }

  if (b.dataset.cmp === "check") {                     // Settings: check the online form now
    b.disabled = true;
    api("POST", "/api/complaints/inbox/check").then(function (r) {
      showCmpInbox(r.inbox);
      if (r.inbox.lastError) toast(esc(r.inbox.lastError), "bad");
      else {
        toast("The online form is connected." + (r.inbox.lastFound ? " " + r.inbox.lastFound + " new." : ""), "good");
        if (r.inbox.lastFound) loadAll().then(updateBadges);
      }
    }).catch(function (ex) { toast(esc(ex.message), "bad"); }).then(function () { b.disabled = false; });
  }
});

// ===================== SETTINGS > CUSTOMER FEEDBACK LINK =====================
function showCmpInbox(s) {
  var box = $("cmpInbox");
  if (!box) return;
  if (!CMP_READY) {
    box.innerHTML = '<p class="bad">This needs a small database update first: open server/database/update-2026-11.sql in SQL Server Management Studio and press Execute (F5).</p>';
    return;
  }
  var on = SETTINGS.feedback_sms === 1;
  var when = function (iso) { return iso ? new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" }) : ""; };
  var state = !s.configured
    ? '<p class="muted">Not set up yet. Follow <b>complaint-page/SETUP.md</b> in the project folder (about 20 minutes): it puts the form online for free and connects it here. Then restart the server.</p>'
    : s.lastError
      ? '<p class="bad">' + esc(s.lastError) + "</p>"
      : '<p class="good">Connected.' + (s.lastOk ? " Last checked at " + when(s.lastOk) + "." : " Checking every minute.") + "</p>";
  var formUrl = s.pageUrl ? s.pageUrl.replace(/\/?$/, "/") : "";
  box.innerHTML = state +
    (formUrl ? '<p class="muted">The form: <b class="cmp-url">' + esc(formUrl) + "</b><br>Put a QR code of this address on a sign at the counter. Customers type their order number and mobile number.</p>" : "") +
    '<label class="check cmp-switch"><input type="checkbox" id="cmpSmsSwitch"' + (on ? " checked" : "") + (s.configured ? "" : " disabled") + ">" +
    "<span>Send a thank-you text with the feedback link after pickup and delivery</span></label>" +
    '<p class="muted note">One extra text per order. Some telcos block texts with links: if customers say they didn\'t get it, turn this off. ' +
    "The form still works from the QR code. The \"laundry is ready\" text never has a link.</p>" +
    (s.configured ? '<div><button type="button" class="btn ghost sm" data-cmp="check">Check now</button></div>' : "");
}

function loadCmpInbox() {
  if (!isAdmin() || !$("cmpInbox")) return;
  api("GET", "/api/complaints/inbox").then(function (r) { showCmpInbox(r.inbox); })
    .catch(function (ex) { $("cmpInbox").innerHTML = '<p class="bad">' + esc(ex.message) + "</p>"; });
}

document.addEventListener("change", function (e) {
  if (e.target.id !== "cmpSmsSwitch") return;
  var box = e.target, on = box.checked;
  box.disabled = true;
  api("PUT", "/api/complaints/link-setting", { on: on }).then(function (r) {
    applySettings(r.settings);
    showCmpInbox(r.inbox);
    toast(on ? "The thank-you text with the feedback link is on." : "The thank-you text is off. The form still works from the QR code.", "good");
  }).catch(function (ex) {
    box.checked = !on;
    box.disabled = false;
    toast(esc(ex.message), "bad");
  });
});

// load the status when Settings opens
var renderSettingsBeforeCmp = RENDER.settings;
RENDER.settings = function () { renderSettingsBeforeCmp(); loadCmpInbox(); };
