// =====================================================================
// notifications.js - the bell at the top right of every page.
// The server writes every change to an order in transaction_log (saved,
// paid, in progress, finished, claimed, assigned, out for delivery,
// delivered, returned, edited, deleted). The bell shows the newest ones.
// Each person can mark them as read or delete them. Deleting only hides
// the notification for that person; the order's history is kept.
// app.js calls Notif.start() after the records are loaded.
// =====================================================================
var Notif = (function () {
  var POLL_MS = 20000;            // look for new ones every 20 seconds
  var LIMIT = 6;                  // how many the bell shows ("View all" shows 50)
  var items = [], unread = 0, latestId = 0, fetchedAt = 0;
  var failed = "", busy = null, again = false, changes = 0, pending = 0, timer = null, soon = null;

  var ICON = {
    success: '<path d="M20 6 9 17l-5-5"/>',
    warning: '<path d="M12 7v6M12 17h.01"/>',
    info: '<path d="M12 11v6M12 7h.01"/>'
  };
  var CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  var CHECKS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 7 17l-5-5M22 10l-7.5 7.5L13 16"/></svg>';
  var TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/></svg>';

  // ----- reading from the server (if the login ran out, the bell stops checking instead of leaving the page) -----
  async function getJSON(url) {
    var res;
    try { res = await fetch(url, { headers: { Accept: "application/json" } }); }
    catch (e) { throw new Error("Can't reach the server. Is it still running?"); }
    checkAccount(res);                                  // another tab logged in as the other account? (data.js)
    if (res.status === 401) { stop(); throw new Error("Please log in again."); }
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || "Couldn't load the notifications (" + res.status + ").");
    return data;
  }

  // ----- "just now", "2m ago", "1h ago", "3d ago", then the date -----
  function ago(n, base) {
    var s = n.ageSec + (Date.now() - base) / 1000;
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    if (s < 7 * 86400) return Math.floor(s / 86400) + "d ago";
    return fmtShort(n.at.slice(0, 10));
  }

  // one notification: the main part opens the order; ✓ (mark as read) and the bin (delete) show on hover
  function itemHtml(n, base) {
    var isNew = !n.read;
    return '<div class="notif-item' + (isNew ? " is-new" : "") + '" data-notif-id="' + n.id + '">' +
      '<button type="button" class="notif-open" data-notif-tx="' + esc(n.txId) + '"' + (n.deleted ? ' data-notif-deleted="1"' : "") +
      ' title="' + esc(fmtDate(n.at.slice(0, 10)) + " · " + time12(n.at.slice(11, 16)) + " · " + n.who) + '">' +
      '<span class="notif-ico ' + esc(n.kind) + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + (ICON[n.kind] || ICON.info) + "</svg></span>" +
      '<span class="notif-body">' +
      '<span class="notif-top"><b class="notif-title">' + (isNew ? '<span class="notif-sr">Unread: </span>' : "") + esc(n.title) + "</b>" +
      '<time class="notif-time" datetime="' + esc(n.at.replace(" ", "T")) + '">' + ago(n, base) + "</time>" +
      (isNew ? '<i class="notif-dot" aria-hidden="true"></i>' : "") + "</span>" +
      '<span class="notif-text">' + esc(n.text) + "</span>" +
      "</span>" +
      "</button>" +
      '<span class="notif-acts">' +
      (isNew ? '<button type="button" class="notif-act" data-notif-read title="Mark as read" aria-label="Mark as read: ' + esc(n.title) + '">' + CHECK + "</button>" : "") +
      '<button type="button" class="notif-act del" data-notif-del title="Delete" aria-label="Delete: ' + esc(n.title) + '">' + TRASH + "</button>" +
      "</span></div>";
  }

  function emptyHtml() {
    return failed
      ? '<p class="notif-empty">Can\'t load the notifications right now.<span>' + esc(failed) + "</span></p>"
      : '<p class="notif-empty">No notifications.<span>Saved orders, payments and deliveries will show up here.</span></p>';
  }

  // ----- the red badge, the count and "Mark all as read" -----
  function renderBadge() {
    var count = unread > 99 ? "99+" : String(unread);
    $("notifBadge").textContent = count;
    $("notifBadge").hidden = !unread;
    $("notifCount").textContent = count;
    $("notifCount").hidden = !unread;
    $("notifFoot").hidden = !unread;
    $("notifBtn").setAttribute("aria-label", unread ? "Notifications, " + unread + " unread" : "Notifications");
  }
  // ...and the list, while it's open
  function render() {
    renderBadge();
    if (!isOpen()) return;
    var list = $("notifList"), top = list.scrollTop;
    list.innerHTML = items.length ? items.map(function (n) { return itemHtml(n, fetchedAt); }).join("") : emptyHtml();
    list.scrollTop = top;
  }

  function ring() {
    var b = $("notifBtn");
    b.classList.remove("ring");
    void b.offsetWidth;                         // restart the animation
    b.classList.add("ring");
    setTimeout(function () { b.classList.remove("ring"); }, 1200);
  }

  // ----- ask the server for the newest -----
  function fetchNow() {
    if (busy) { again = true; return busy; }
    var mark = changes;
    busy = getJSON("/api/notifications?limit=" + LIMIT).then(function (data) {
      if (mark !== changes || pending) return;          // something was marked or deleted meanwhile: that brings a fresh copy
      var before = latestId;
      items = data.items || [];
      unread = data.unread || 0;
      latestId = data.latestId || 0;
      fetchedAt = Date.now();
      failed = "";
      render();
      if (before && latestId > before) {
        ring();
        // someone else changed an order (e.g. the Cashier on another device): get the newest records too
        if (items.some(function (n) { return n.id > before && !n.byMe; })) syncRecords();
      }
    }).catch(function (ex) {
      failed = ex.message;
      render();
    }).then(function () {
      busy = null;
      if (again && timer) { again = false; fetchSoon(); }
    });
    return busy;
  }
  function fetchSoon() { clearTimeout(soon); soon = setTimeout(fetchNow, 250); }

  function syncRecords() {
    loadAll().then(function () {
      if (["dashboard", "records", "deliveries", "reports", "complaints"].indexOf(current) >= 0) refresh();
      else updateBadges();
    }).catch(function () { /* the next change tries again */ });
  }

  // ----- mark as read / delete: the page changes right away, the server is told in the background -----
  function send(method, url, body) {
    changes++;
    pending++;
    return api(method, url, body).then(function (r) {
      if (r && typeof r.unread === "number") { unread = r.unread; latestId = Math.max(latestId, r.latestId || 0); renderBadge(); }
    }).catch(function (ex) {
      toast(esc(ex.message), "bad");             // the next refresh shows how it really is
    }).then(function () {
      pending--;
      if (!pending) fetchSoon();
    });
  }
  function sameItems(id) { return document.querySelectorAll('.notif-item[data-notif-id="' + id + '"]'); }   // the bell and "View all"
  function showRead(el) {
    el.classList.remove("is-new");
    ["[data-notif-read]", ".notif-dot", ".notif-sr"].forEach(function (s) { var x = el.querySelector(s); if (x) x.remove(); });
  }

  function markRead(el) {
    if (!el.classList.contains("is-new")) return;
    var id = Number(el.dataset.notifId);
    sameItems(id).forEach(showRead);
    items.forEach(function (n) { if (n.id === id) n.read = true; });
    unread = Math.max(0, unread - 1);
    renderBadge();
    send("POST", "/api/notifications/" + id + "/read");
  }

  function remove(el) {
    var id = Number(el.dataset.notifId);
    if (el.classList.contains("is-new")) unread = Math.max(0, unread - 1);
    sameItems(id).forEach(function (x) {
      x.classList.add("is-going");
      setTimeout(function () {
        var list = x.parentNode;
        x.remove();
        if (list && !list.querySelector(".notif-item")) list.innerHTML = emptyHtml();
      }, 180);
    });
    items = items.filter(function (n) { return n.id !== id; });
    renderBadge();
    send("DELETE", "/api/notifications/" + id);         // then the next older one moves up into the bell
  }

  function markAllRead() {
    document.querySelectorAll(".notif-item.is-new").forEach(showRead);
    document.querySelectorAll(".notif-tools").forEach(function (x) { x.remove(); });
    items.forEach(function (n) { n.read = true; });
    unread = 0;
    renderBadge();
    send("POST", "/api/notifications/read-all", { upto: latestId });
  }

  // ----- open / close (closing doesn't mark anything as read) -----
  function isOpen() { return !$("notifPanel").hidden; }

  // line the list up with the right end of the header; the little arrow points at the bell
  function place() {
    var panel = $("notifPanel"), who = $("who").getBoundingClientRect(), bell = $("notifBtn").getBoundingClientRect();
    var width = panel.offsetWidth, right = who.right;
    if (right - width < 8) right = Math.min(document.documentElement.clientWidth - 8, width + 8);   // keep it on the screen
    panel.style.right = (who.right - right) + "px";
    var caret = right - (bell.left + bell.width / 2) - 7;
    panel.style.setProperty("--caret-right", Math.max(14, Math.min(width - 28, caret)) + "px");
  }

  function open() {
    $("notifPanel").hidden = false;
    $("notifBtn").setAttribute("aria-expanded", "true");
    $("notifBtn").classList.add("on");
    render();
    place();
    fetchNow();
  }
  function close() {
    if (!isOpen()) return;
    $("notifPanel").hidden = true;
    $("notifBtn").setAttribute("aria-expanded", "false");
    $("notifBtn").classList.remove("on");
  }

  // "View all": the last 50 in a pop-up, with the same buttons
  async function viewAll() {
    var html;
    close();
    try {
      var data = await getJSON("/api/notifications?limit=50"), base = Date.now();
      latestId = Math.max(latestId, data.latestId || 0);
      html = (data.unread ? '<div class="notif-tools"><button type="button" class="notif-readall" data-notif-readall>' + CHECKS + "Mark all as read</button></div>" : "") +
        '<div class="notif-list notif-list-all">' +
        (data.items.length ? data.items.map(function (n) { return itemHtml(n, base); }).join("") : emptyHtml()) + "</div>";
    } catch (ex) {
      html = '<p class="err">' + esc(ex.message) + "</p>";
    }
    modal({ title: "Notifications", html: html, ok: "Close", cancel: false });
  }

  // clicking a notification opens that order in All Transactions (and counts as reading it)
  function openOrder(txId, deleted, inModal) {
    if (inModal && $("modalOk")) $("modalOk").click();       // close "View all" first
    close();
    var t = dbFind("tx", txId);
    if (deleted || (t && t.deleted)) {
      toast("Order <b>" + esc(txId) + "</b> was deleted" + (t && t.deleteReason ? ": " + esc(t.deleteReason) : "") + ".", "warn");
      return;
    }
    if (t) { showOrder(txId); return; }
    // made after this page was opened: get the newest records first
    loadAll().then(function () {
      if (dbFind("tx", txId)) showOrder(txId);
      else toast("Order <b>" + esc(txId) + "</b> isn't in the list anymore.", "warn");
    }).catch(function (ex) { toast(esc(ex.message), "bad"); });
  }
  function showOrder(txId) {
    $("txSearch").value = txId;
    $("txFilter").value = "all";
    txShown = 20;
    if (current === "records") refresh();
    else location.hash = "#records";
  }

  // The bell used to remember "read" in this browser only. Move that to the server once.
  function moveOldReadMark() {
    var key = "washtrack-notif-seen-" + CURRENT_USER.id, v = null;
    try { v = localStorage.getItem(key); } catch (e) { return Promise.resolve(); }
    if (!/^\d+$/.test(v || "")) return Promise.resolve();
    return api("POST", "/api/notifications/read-all", { upto: Number(v) })
      .then(function () { try { localStorage.removeItem(key); } catch (e) { /* fine */ } })
      .catch(function () { /* e.g. the database update isn't done yet: try again next time */ });
  }

  // ----- start / stop -----
  function start() {
    if (timer) return;
    timer = setInterval(function () { if (!document.hidden) fetchNow(); }, POLL_MS);
    render();
    moveOldReadMark().then(fetchNow);
  }
  function stop() { clearInterval(timer); timer = null; }

  document.addEventListener("visibilitychange", function () { if (!document.hidden && timer) fetchNow(); });
  // something was saved on this page (new order, payment, status, delivery...): show it right away
  document.addEventListener("washtrack:saved", function (e) {
    if (timer && /^\/api\/(transactions|deliveries)/.test(e.detail.url)) fetchSoon();
  });
  window.addEventListener("resize", function () { if (isOpen()) place(); });

  document.addEventListener("click", function (e) {
    var t = e.target, el;
    if (t.closest("#notifBtn")) { if (isOpen()) close(); else open(); return; }
    if (t.closest("#notifAll")) { viewAll(); return; }
    if (t.closest("#notifReadAll, [data-notif-readall]")) { markAllRead(); return; }
    var act = t.closest("[data-notif-read], [data-notif-del]");
    if (act && (el = act.closest(".notif-item"))) {
      if (act.hasAttribute("data-notif-del")) remove(el); else markRead(el);
      return;
    }
    var openBtn = t.closest("[data-notif-tx]");
    if (openBtn) {
      if ((el = openBtn.closest(".notif-item"))) markRead(el);
      openOrder(openBtn.dataset.notifTx, openBtn.dataset.notifDeleted === "1", !!openBtn.closest("#modal"));
      return;
    }
    if (isOpen() && !t.closest("#notifPanel")) close();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && isOpen()) { close(); $("notifBtn").focus(); }
  });

  return { start: start, refresh: fetchSoon };
})();
