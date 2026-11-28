// =====================================================================
// pages.js - Transactions, Deliveries, Expenses, Income Reports.
// main.js switches pages and starts everything.
// =====================================================================

var RENDER = {};           // RENDER.pageName() redraws that page
var editingId = "";        // order being edited (Admin)
var txShown = 20;
var repMode = "month";
var txMapPicker = null;
var pickedLat = null, pickedLng = null, lastQuote = null, autoAddress = true;
// road route from the shop to the customer (blue line on the map)
var routeKm = null, routeState = "", routeLine = null, routeReq = 0, addrLoading = false;

// ===================== small shared helpers =====================
function downloadCSV(filename, rows) {
  var csv = rows.map(function (r) {
    return r.map(function (v) {
      var s = String(v == null ? "" : v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(",");
  }).join("\r\n");
  var a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
}
function newest(list) {
  return list.slice().sort(function (a, b) { return (b.date + b.time).localeCompare(a.date + a.time); });
}
function staffSelect(currentName, kind, id) {
  return '<select class="mini" data-assign="' + kind + '" data-id="' + esc(id) + '" aria-label="Staff">' +
    '<option value="">Assign staff</option>' +
    STAFF.map(function (s) { return "<option" + (s === currentName ? " selected" : "") + ">" + esc(s) + "</option>"; }).join("") +
    "</select>";
}
function unitWord(service) { var p = PRICES[service]; return p ? (p.unit === "kg" ? "kg" : "pcs") : ""; }
function shopPoint() { return [Number(SETTINGS.shop_lat), Number(SETTINGS.shop_lng)]; }

// ===================== TRANSACTIONS: the form =====================
// limits (from /shared/rules.js)
function unitOf() { var p = PRICES[$("txForm").service.value]; return p ? p.unit : "kg"; }
function fieldMax(name) { return name === "qty" ? Rules.LIMITS[unitOf()] : Rules.LIMITS[name]; }

// keeps a typed number inside the limit, while typing
function limitTyping(input) {
  var name = input.name;
  if (["qty", "hanger", "steam"].indexOf(name) < 0 || input.value === "") return;
  var n = Number(input.value), max = fieldMax(name), fixed = n;
  var decimalOk = name === "qty" && unitOf() === "kg";
  if (!isFinite(n) || n < 0) fixed = 0;
  else if (!decimalOk) fixed = Math.floor(n);
  else fixed = Math.floor(n * 10) / 10;                     // kilos: 1 decimal at most
  if (fixed > max) {
    fixed = max;
    var what = name === "qty" ? (unitOf() === "pc" ? " pieces" : " kg") : name === "hanger" ? " coat hangers" : " pieces for steam pressing";
    toast("The limit is " + max + what + " per order.", "warn");
  }
  if (fixed !== n) input.value = fixed;
}

// price labels on the form (called again after the Admin changes prices)
function refreshTxPrices() {
  var f = $("txForm");
  if (!f) return;
  var chosen = f.service.value;
  f.service.innerHTML = '<option value="" disabled selected>-- Choose service --</option>' + Object.keys(PRICES).map(function (s) {
    return '<option value="' + esc(s) + '">' + esc(s) + " (" + peso(PRICES[s].rate) + "/" + unitWord(s) + ")</option>";
  }).join("");
  f.service.value = chosen;
  $("hangerFee").textContent = "(" + peso(SETTINGS.hanger) + " each, max " + Rules.LIMITS.hanger + ")";
  $("steamFee").textContent = "(" + peso(SETTINGS.steam) + " per piece, max " + Rules.LIMITS.steam + ")";
  f.hanger.max = Rules.LIMITS.hanger;
  f.steam.max = Rules.LIMITS.steam;
  $("rushFee").textContent = "(+" + peso(SETTINGS.rush) + ", done first)";
  if (txMapPicker) txMapPicker.setShop(SETTINGS.shop_lat, SETTINGS.shop_lng);
  updateBill();
}

// Real-time field validation - turns field red if invalid
function validateFieldRealTime(field, fieldName) {
  var value = field.value.trim();
  var isValid = true;

  if (fieldName === "customer") {
    // Customer name: must have first and last name (contain space), no numbers/special chars
    if (value) {
      var hasSpace = value.includes(" ");
      var hasNumbers = /\d/.test(value);
      var hasSpecialChars = /[!@#$%^&*()_+=\[\]{};:'",.<>?/\\|`~]/.test(value);
      isValid = hasSpace && !hasNumbers && !hasSpecialChars && value.length >= 3;
    }
  }
  else if (fieldName === "phone") {
    // Phone: must be exactly 11 digits (09XXXXXXXXX)
    if (value) {
      isValid = /^\d{11}$/.test(value) && value.startsWith("09");
    }
  }
  else if (fieldName === "qty") {
    // Weight/count: must be positive number
    if (value) {
      var num = Number(value);
      isValid = isFinite(num) && num > 0;
    }
  }

  if (value && !isValid) {
    field.classList.add("invalid");
  } else {
    field.classList.remove("invalid");
  }
}

function setupTxForm() {
  var f = $("txForm");
  var layoutBtn = $("txLayoutToggle");
  function applyTxLayout(stacked) {
    f.classList.toggle("stacked", stacked);
    layoutBtn.textContent = stacked ? "Grid layout" : "Stacked layout";
  }
  try { applyTxLayout(localStorage.getItem("wt.txLayout") === "stacked"); } catch (e) { applyTxLayout(false); }
  layoutBtn.addEventListener("click", function () {
    var stacked = !f.classList.contains("stacked");
    applyTxLayout(stacked);
    try { localStorage.setItem("wt.txLayout", stacked ? "stacked" : "grid"); } catch (e) { }
  });
  refreshTxPrices();
  fillStaffSelect();
  // known customers: typing a past customer's full name fills in their mobile number (no dropdown list)
  var names = {};
  DB.tx.forEach(function (t) { names[t.customer] = t.phone; });

  // + / − buttons
  f.addEventListener("click", function (e) {
    var b = e.target.closest("[data-step]");
    if (!b) return;
    var input = f[b.dataset.for], step = Number(b.dataset.step), max = fieldMax(b.dataset.for);
    if (b.dataset.for === "qty" && unitOf() === "pc") step = step > 0 ? 1 : -1;     // pieces: whole numbers
    var v = Math.min(max, Math.max(0, Math.round(((Number(input.value) || 0) + step) * 10) / 10));
    if (v === max && step > 0) toast("The limit is " + max + " " + (b.dataset.for === "qty" ? (unitOf() === "pc" ? "pieces" : "kg") : "") + " per order.", "warn");
    input.value = v;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  // number boxes: no "-", "+" or "e" (decimals are cut while typing, except kilos)
  f.addEventListener("keydown", function (e) {
    var n = e.target.name;
    if (["qty", "hanger", "steam"].indexOf(n) < 0) return;
    if (["e", "E", "+", "-"].indexOf(e.key) >= 0) e.preventDefault();
  });

  f.addEventListener("input", function (e) {
    limitTyping(e.target);
    if (e.target.name === "customer" && names[e.target.value] && !f.phone.value) f.phone.value = names[e.target.value];
    if (e.target.name === "address") autoAddress = false;
    clearInvalid(e.target);

    // Real-time validation for customer name and phone
    if (e.target.name === "customer") validateFieldRealTime(e.target, "customer");
    if (e.target.name === "phone") validateFieldRealTime(e.target, "phone");
    if (e.target.name === "qty") validateFieldRealTime(e.target, "qty");

    updateBill();
    refreshErrors();
  });
  f.addEventListener("change", function (e) {
    if (e.target.name === "service") limitTyping(f.qty);      // kilos -> pieces: re-check the number
    clearInvalid(e.target); updateBill(); refreshErrors();
  });
  f.addEventListener("submit", reviewTransaction);
  $("cancelEdit").addEventListener("click", function () { resetTxForm(); });

  // map search (Enter in the search box must not save the form)
  $("mapQuery").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); searchAddress(); } });
  $("mapSearchBtn").addEventListener("click", function () { searchAddress(); });
  // typing the address in "Delivery address" and pressing Enter also finds it on the map
  f.address.addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (f.address.value.trim().length < 3) return;
    $("mapQuery").value = f.address.value.trim();
    searchAddress(true);
  });
  $("mapResults").addEventListener("click", function (e) {
    var li = e.target.closest("li[data-lat]");
    if (!li) return;
    $("mapResults").hidden = true;
    goToPlace({ lat: +li.dataset.lat, lng: +li.dataset.lng, name: li.dataset.name }, false);
  });
  updateBill();
}

function fillStaffSelect() {
  $("txForm").staff.innerHTML = '<option value="">Assign later</option>' + STAFF.map(function (s) { return "<option>" + esc(s) + "</option>"; }).join("");
}

function ensureTxMap() {
  if (txMapPicker || !MapPicker.available()) {
    if (!txMapPicker && !MapPicker.available()) MapPicker.create($("txMap"), {});
    if (txMapPicker) txMapPicker.refresh();
    return;
  }
  txMapPicker = MapPicker.create($("txMap"), {
    center: shopPoint(), shop: shopPoint(), zoom: 15, pinLabel: "Customer",   // the map starts at the shop
    onPick: function (lat, lng) { onMapPick(lat, lng, false); }
  });
  if (!txMapPicker) return;
  if (pickedLat !== null) {
    txMapPicker.setPin(pickedLat, pickedLng);
    if (routeLine) txMapPicker.showRoute(routeLine, routeState === "estimate");
  }
}

// draws the BLUE route line from the shop to the customer and gets the road distance
function drawRoute(lat, lng) {
  var my = ++routeReq, shop = shopPoint();
  routeState = "loading"; routeKm = null; routeLine = null;
  if (txMapPicker) txMapPicker.clearRoute();
  updateBill();
  MapPicker.route(shop, [lat, lng]).then(function (r) {
    if (my !== routeReq) return;                  // the pin moved again, ignore the old answer
    routeKm = r.km; routeState = "road"; routeLine = r.latlngs;
  }).catch(function () {
    if (my !== routeReq) return;                  // no internet / route service busy: straight dashed line
    routeKm = null; routeState = "estimate"; routeLine = [shop, [lat, lng]];
  }).then(function () {
    if (my !== routeReq) return;
    if (txMapPicker) txMapPicker.showRoute(routeLine, routeState === "estimate");
    updateBill();
  });
}

function clearRouteInfo() {
  routeReq++; routeKm = null; routeState = ""; routeLine = null;
  if (txMapPicker) txMapPicker.clearRoute();
}

// a search result was chosen: pin it, fill the address, draw the route
function goToPlace(r, keepTypedAddress) {
  var f = $("txForm");
  if (txMapPicker) txMapPicker.setPin(r.lat, r.lng);
  if (!keepTypedAddress || !f.address.value.trim()) { f.address.value = r.name; autoAddress = true; }
  clearInvalid(f.address);
  onMapPick(r.lat, r.lng, true);
}

function onMapPick(lat, lng, haveName) {
  pickedLat = Number(lat.toFixed(6));
  pickedLng = Number(lng.toFixed(6));
  $("txMap").classList.remove("invalid");
  drawRoute(pickedLat, pickedLng);                // blue line + road distance
  var f = $("txForm");
  if (haveName || (!autoAddress && f.address.value.trim())) return;
  addrLoading = true; updateBill();
  MapPicker.reverse(pickedLat, pickedLng).then(function (name) {
    f.address.value = name;
    autoAddress = true;
    clearInvalid(f.address);
  }).catch(function () {
    if (!f.address.value.trim()) f.address.placeholder = "Couldn't get the address name. Please type it.";
  }).then(function () { addrLoading = false; updateBill(); });
}

// search the customer's address -> the map goes straight to the best match
function searchAddress(keepTypedAddress) {
  var q = $("mapQuery").value.trim(), box = $("mapResults");
  if (q.length < 3) { box.hidden = false; box.innerHTML = '<li class="muted">Type at least 3 letters.</li>'; return; }
  box.hidden = false;
  box.innerHTML = '<li class="muted">Searching…</li>';
  MapPicker.search(q, shopPoint()).then(function (rows) {
    if (rows.length) return rows;
    // house numbers like "Blk 5 Lot 12" are often not on the map: try again without them
    var simpler = q.replace(/\b(blk|block|lot|ph|phase|unit|no\.?|#)\s*[\w-]+/gi, "").replace(/^[\s,]*\d+[\w-]*\s+/, "").replace(/^[\s,]+/, "").trim();
    return simpler && simpler !== q ? MapPicker.search(simpler, shopPoint()) : rows;
  }).then(function (rows) {
    if (!rows.length) { box.innerHTML = '<li class="muted">No place found. Try the street and barangay only (e.g. Ruby St, North Fairview), or click the house on the map.</li>'; return; }
    goToPlace(rows[0], keepTypedAddress);           // straight to the best match
    var others = rows.slice(1);
    box.innerHTML = '<li class="muted">Found: <b>' + esc(rows[0].name) + "</b>" + (others.length ? ". Not the right place? Choose another:" : ". Not exact? Drag the pin onto the house.") + "</li>" +
      others.map(function (r) {
        return '<li data-lat="' + r.lat + '" data-lng="' + r.lng + '" data-name="' + esc(r.name) + '" tabindex="0">' + esc(r.name) + "</li>";
      }).join("");
  }).catch(function (err) {
    box.innerHTML = '<li class="muted">' + esc(err.message || "Search needs internet.") + " You can click the map instead.</li>";
  });
}

function radioValue(name) {
  var f = $("txForm");
  if (!f) return "";
  var r = f.querySelector('input[name="' + name + '"]:checked');
  return r ? r.value : "";
}
function setRadio(name, value) {
  $("txForm").querySelectorAll('input[name="' + name + '"]').forEach(function (r) { r.checked = r.value === value; });
}

function readTxForm() {
  var f = $("txForm");
  if (!f) return { customer: "", phone: "", service: "", qty: "", hanger: "", steam: "", rush: "", fulfil: "", payment: "", address: "", landmark: "", staff: "", lat: null, lng: null };
  return {
    customer: Rules.cleanSpaces(f.customer.value), phone: Rules.cleanPhone(f.phone.value), service: f.service.value,
    qty: f.qty.value.trim(), hanger: f.hanger.value.trim(), steam: f.steam.value.trim(),
    rush: radioValue("rush"), fulfil: radioValue("fulfil"), payment: radioValue("payment"),
    address: Rules.cleanSpaces(f.address.value), landmark: Rules.cleanSpaces(f.landmark.value), staff: f.staff.value,
    lat: pickedLat, lng: pickedLng
  };
}

// every field must be filled in; returns [{ field, msg }]
function validateTx(o) {
  var errs = [];
  function add(field, msg) { if (msg) errs.push({ field: field, msg: msg }); }
  add("customer", Rules.checkPersonName(o.customer, "Customer name"));
  add("phone", Rules.checkPhone(o.phone));
  if (!o.service) add("service", "Choose a service.");
  var unit = PRICES[o.service] ? PRICES[o.service].unit : "kg";
  add("qty", Rules.checkQty(o.qty, unit));
  var pieces = unit === "pc" && /^\d+$/.test(o.qty) && Number(o.qty) > 0 ? Number(o.qty) : 0;
  add("hanger", Rules.checkCount(o.hanger, "hanger", "coat hangers", pieces));
  add("steam", Rules.checkCount(o.steam, "steam", "steam pressing pieces", pieces));
  if (!o.rush) add("rush", "Choose if it's a rush order (Yes or No).");
  if (!o.fulfil) add("fulfil", "Choose pickup at shop or home delivery.");
  if (o.fulfil === "Home delivery") {
    if (o.lat === null) add("map", "Put the pin on the customer's house on the map.");
    else if (lastQuote && !lastQuote.ok) add("map", lastQuote.error);
    add("address", Rules.checkText(o.address, "Delivery address", { max: 250 }));
    add("landmark", Rules.checkText(o.landmark, "House no. / street / landmark", { max: 150 }));
  }
  if (!o.payment) add("payment", "Choose the payment: Pending payment, Cash or GCash.");
  return errs;
}

// after a failed save, the list of problems shrinks as each one is fixed
function refreshErrors() {
  if (!$("txErr").dataset.shown) return;
  var errs = validateTx(readTxForm());
  $("txErr").innerHTML = errs.length ? "<b>Please complete these before saving:</b><ul>" +
    errs.map(function (x) { return "<li>" + esc(x.msg) + "</li>"; }).join("") + "</ul>" : "";
  if (!errs.length) delete $("txErr").dataset.shown;
}

function markInvalid(field) {
  var f = $("txForm");
  if (field === "map") $("txMap").classList.add("invalid");
  else if (f.querySelector('.choices[data-name="' + field + '"]')) f.querySelector('.choices[data-name="' + field + '"]').classList.add("invalid");
  else if (f[field]) f[field].classList.add("invalid");
}
function clearInvalid(target) {
  if (!target) return;
  target.classList.remove("invalid");
  var group = target.closest && target.closest(".choices");
  if (group) group.classList.remove("invalid");
}

function txBill(o) {
  var fee = o.fulfil === "Home delivery" && lastQuote && lastQuote.ok ? lastQuote.fee : 0;
  return Rules.computeBill(SETTINGS, {
    service: o.service, qty: Number(o.qty) || 0, hanger: Number(o.hanger) || 0, steam: Number(o.steam) || 0, rush: o.rush === "yes"
  }, fee);
}

// each bill line: [text, amount, name, detail]
// (text is the one-line form for the bill card; name + detail are shown apart in the review pop-up)
function billLines(o, b) {
  var p = PRICES[o.service];
  var baseDetail = b.billed + " " + unitWord(o.service) + " × " + peso(p.rate) +
    (Number(o.qty) > 0 && b.billed > Number(o.qty) ? " (minimum " + p.min + ")" : "");
  var lines = [[o.service + ", " + baseDetail, b.base, o.service, baseDetail]];
  if (Number(o.hanger)) lines.push(["Coat hangers × " + o.hanger, b.hanger, "Coat hangers", o.hanger + " × " + peso(SETTINGS.hanger)]);
  if (Number(o.steam)) lines.push(["Steam pressing × " + o.steam, b.steam, "Steam pressing", o.steam + " × " + peso(SETTINGS.steam)]);
  if (o.rush === "yes") lines.push(["Rush order", b.rush, "Rush order", "done first"]);
  if (o.fulfil === "Home delivery") {
    var quoted = lastQuote && lastQuote.ok;
    lines.push([quoted ? "Delivery fee (" + lastQuote.km + " km)" : "Delivery fee (pin the address)",
      quoted ? b.delivery : 0, "Delivery fee", quoted ? lastQuote.km + " km" + (b.delivery ? "" : " · free") : "pin the address"]);
  }
  return lines;
}

function billHTML(o, b) {
  if (!PRICES[o.service]) return '<p class="muted">Choose a service to see the bill.</p>';
  return billLines(o, b).map(function (l) {
    return '<div class="line"><span>' + esc(l[0]) + "</span><b>" + peso2(l[1]) + "</b></div>";
  }).join("") + '<div class="line total"><span>Total</span><b>' + peso2(b.total) + "</b></div>";
}

function updateBill() {
  var f = $("txForm");
  if (!f || !f.qty) return;
  var o = readTxForm(), p = PRICES[o.service];
  $("qtyUnit").textContent = p ? "(" + (p.unit === "kg" ? "kg" : "pieces") + (p.min > 1 ? ", minimum " + p.min : "") + ", max " + Rules.LIMITS[p.unit] + ")" : "";
  $("qtySuffix").textContent = p && p.unit === "pc" ? "pcs" : "kg";     // unit shown inside the box
  var qi = $("txForm").qty;
  qi.max = p ? Rules.LIMITS[p.unit] : Rules.LIMITS.kg;
  qi.step = p && p.unit === "pc" ? "1" : "0.5";
  var delivery = o.fulfil === "Home delivery";
  $("deliveryBox").hidden = !delivery;
  if (delivery) ensureTxMap();

  lastQuote = delivery && pickedLat !== null ? Rules.deliveryQuote(SETTINGS, pickedLat, pickedLng, routeKm) : null;
  var fl = $("feeLine");
  if (!delivery) fl.innerHTML = "";
  else if (!lastQuote) fl.innerHTML = '<span class="muted">No address yet. Type the customer\'s address above and press Enter, or click the house on the map.</span>';
  else if (routeState === "loading") fl.innerHTML = '<span class="muted">Finding the road route from the shop…</span>';
  else if (!lastQuote.ok) fl.innerHTML = '<span class="bad">' + esc(lastQuote.error) + "</span>";
  else fl.innerHTML = (lastQuote.byRoad
    ? '<span class="route-key"></span>Road distance from the shop <b>' + lastQuote.km + " km</b>"
    : "Distance about <b>" + lastQuote.km + ' km</b> <span class="muted">(estimate, the route service couldn\'t be reached)</span>') +
    " · Delivery fee <b>" + (lastQuote.fee ? peso(lastQuote.fee) : "FREE") + "</b>";
  if (delivery && addrLoading) fl.insertAdjacentHTML("beforeend", ' <span class="muted">· finding the address…</span>');

  $("billLines").innerHTML = billHTML(o, txBill(o)) +
    '<p class="muted">' + (o.payment === "Cash" || o.payment === "GCash" ? "Paid · " + o.payment : o.payment === "Unpaid" ? "Pending Payment" : "Payment not chosen yet") + "</p>";
}

// 09244617235 -> 0924 461 7235 (easier to read back to the customer)
function fmtMobile(p) {
  var d = String(p || "").replace(/\D/g, "");
  return d.length === 11 && d.slice(0, 2) === "09" ? d.slice(0, 4) + " " + d.slice(4, 7) + " " + d.slice(7) : String(p || "");
}

// has this mobile number ordered before? (only the loaded orders are checked: Admin sees
// since January last year, staff the last 60 days, so "no" just means "not seen lately")
function isReturning(phone) {
  var d = String(phone || "").replace(/\D/g, "");
  return !!d && activeTx().some(function (t) { return t.id !== editingId && String(t.phone || "").replace(/\D/g, "") === d; });
}

// the "Save this transaction?" pop-up: who and how, then the bill
function summaryHTML(o) {
  var b = txBill(o), delivery = o.fulfil === "Home delivery";
  var row = function (label, valueHTML) { return "<tr><th>" + esc(label) + "</th><td>" + valueHTML + "</td></tr>"; };
  var rows = row("Customer", "<b>" + esc(o.customer) + "</b>" + (isReturning(o.phone) ? ' <span class="muted">· returning</span>' : "")) +
    row("Mobile number", esc(fmtMobile(o.phone))) +
    row("Return by", esc(o.fulfil)) +
    (delivery ? row("Address", esc(o.address || "-")) + row("House no. / landmark", esc(o.landmark || "-")) +
      row("Delivery staff", esc(o.staff || "Assign later")) : "") +
    row("Payment", esc(o.payment === "Unpaid" ? "Pending payment" : o.payment));
  var bill = billLines(o, b).map(function (l) {
    return '<div class="line"><span>' + esc(l[2]) + ' <span class="muted">' + esc(l[3]) + "</span></span><b>" + peso2(l[1]) + "</b></div>";
  }).join("");
  return '<table class="sum">' + rows + "</table>" +
    '<div class="bill">' + bill + '<div class="line total"><span>Total</span><b>' + peso2(b.total) + "</b></div></div>";
}

async function reviewTransaction(e) {
  e.preventDefault();
  var f = $("txForm"), o = readTxForm();
  f.querySelectorAll(".invalid").forEach(function (x) { x.classList.remove("invalid"); });
  $("txMap").classList.remove("invalid");
  var errs = validateTx(o);
  if (errs.length) {
    errs.forEach(function (x) { markInvalid(x.field); });
    $("txErr").dataset.shown = "1";
    $("txErr").innerHTML = "<b>Please complete these before saving:</b><ul>" + errs.map(function (x) { return "<li>" + esc(x.msg) + "</li>"; }).join("") + "</ul>";
    var first = f.querySelector(".invalid") || $("txMap");
    first.scrollIntoView({ behavior: "smooth", block: "center" });
    if (first.focus) first.focus({ preventScroll: true });
    return;
  }
  $("txErr").innerHTML = "";

  var ok = await modal({
    cls: "tx-review",
    title: editingId ? "Save the changes to " + editingId + "?" : "Save this transaction?",
    html: summaryHTML(o),
    ok: editingId ? "Save changes" : "Save", cancel: "Go back"
  });
  if (!ok) return;

  var body = {
    customer: o.customer, phone: o.phone, service: o.service, qty: Number(o.qty), hanger: Number(o.hanger), steam: Number(o.steam),
    rush: o.rush === "yes", fulfil: o.fulfil, payment: o.payment, address: o.address, landmark: o.landmark,
    staff: o.staff, lat: o.lat, lng: o.lng, apptId: fromAppt
  };
  var btn = $("saveTxBtn");
  btn.disabled = true;
  try {
    var wasEditing = editingId;
    var result = applyResult(wasEditing
      ? await api("PUT", "/api/transactions/" + encodeURIComponent(wasEditing), body)
      : await api("POST", "/api/transactions", body));   // the server computes the total again
    resetTxForm();
    toast("<b>" + result.tx.id + "</b> " + (wasEditing ? "updated" : "saved") + " · " + peso2(result.tx.total), "good");
    if (wasEditing) location.hash = "#records";   // back to the list after an edit
    refresh();
  } catch (ex) {
    $("txErr").textContent = ex.message;
  } finally {
    btn.disabled = false;
  }
}

function resetTxForm() {
  var f = $("txForm");
  f.reset();
  f.querySelectorAll(".invalid").forEach(function (x) { x.classList.remove("invalid"); });
  f.address.placeholder = "";
  pickedLat = pickedLng = null; lastQuote = null; autoAddress = true; addrLoading = false;
  clearRouteInfo();
  if (txMapPicker) txMapPicker.clearPin();      // back to the shop
  fromAppt = ""; editingId = "";
  $("fromAppt").textContent = "";
  $("editBanner").hidden = true;
  $("formTitle").textContent = "New transaction";
  $("saveTxBtn").textContent = "Review and save";
  $("txErr").innerHTML = "";
  delete $("txErr").dataset.shown;
  $("mapResults").hidden = true;
  updateBill();
}

// fill the form with an order (Admin edit) or an appointment
function fillTxForm(v) {
  var f = $("txForm");
  resetTxForm();
  f.customer.value = v.customer || "";
  f.phone.value = v.phone || "";
  f.service.value = v.service || "";
  if (v.qty !== undefined) f.qty.value = v.qty;
  if (v.hanger !== undefined) f.hanger.value = v.hanger;
  if (v.steam !== undefined) f.steam.value = v.steam;
  if (v.rush !== undefined) setRadio("rush", v.rush ? "yes" : "no");
  if (v.fulfil) setRadio("fulfil", v.fulfil);
  if (v.payment !== undefined) setRadio("payment", v.payment || "Unpaid");
  if (v.fulfil === "Home delivery") {
    f.address.value = v.address || "";
    f.landmark.value = v.landmark || "";
    f.staff.value = v.staff || "";
    autoAddress = !v.address;
    if (v.lat !== null && v.lat !== undefined) { pickedLat = v.lat; pickedLng = v.lng; }
  }
  updateBill();
  if (pickedLat !== null) {
    if (txMapPicker) txMapPicker.setPin(pickedLat, pickedLng);
    drawRoute(pickedLat, pickedLng);              // show the route of a saved order / appointment
  }
}

function startEdit(id) {
  var t = dbFind("tx", id);
  location.hash = "#transactions";
  fillTxForm({
    customer: t.customer, phone: t.phone, service: t.service, qty: t.qty, hanger: t.hanger, steam: t.steam,
    rush: t.rush, fulfil: t.fulfil, payment: t.payment, address: t.address, landmark: t.landmark,
    staff: t.delivery ? t.delivery.staff : "", lat: t.lat, lng: t.lng
  });
  editingId = id;
  $("editId").textContent = id;
  $("editBanner").hidden = false;
  $("formTitle").textContent = "Edit order " + id;
  $("saveTxBtn").textContent = "Review and save changes";
  $("txForm").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ===================== TRANSACTIONS: the list =====================
function txList() {
  var term = $("txSearch").value.trim().toLowerCase(), filter = $("txFilter").value, today = todayISO();
  return newest(DB.tx.filter(function (t) {
    if (filter === "deleted") { if (!t.deleted) return false; }
    else if (t.deleted) return false;
    if (filter === "active" && t.status === "Released") return false;
    if (filter === "unpaid" && t.payment) return false;
    if (filter === "today" && t.date !== today) return false;
    if (term && (t.customer + " " + t.id + " " + t.phone).toLowerCase().indexOf(term) < 0) return false;
    return true;
  }));
}

function cashKpis() {
  var today = todayISO(), tx = activeTx();
  var paidToday = function (m) { return sum(tx.filter(function (t) { return t.payment === m && t.paidAt.indexOf(today) === 0; }), function (t) { return t.total; }); };
  var unpaid = tx.filter(function (t) { return !t.payment; });
  $("cashKpis").innerHTML = [
    ["Orders today", tx.filter(function (t) { return t.date === today; }).length, ""],
    ["Cash received today", peso(paidToday("Cash")), ""],
    ["GCash received today", peso(paidToday("GCash")), ""],
    ["Unpaid orders", unpaid.length + " · " + peso(sum(unpaid, function (t) { return t.total; })), unpaid.length ? "warn" : ""]
  ].map(function (k) { return '<div class="kpi mini ' + k[2] + '"><span>' + k[0] + "</span><b>" + k[1] + "</b></div>"; }).join("");
}

// "New Transaction" page: the form keeps itself up to date
RENDER.transactions = function () {
  cashKpis();
  updateBill();
};

// "All Transactions" page: today's payments and the list
RENDER.records = function () {
  cashKpis();
  var list = txList(), shown = list.slice(0, txShown), admin = isAdmin();
  $("txBody").innerHTML = shown.length ? shown.map(function (t) {
    var next = "—", pay;
    if (!t.deleted) {
      if (t.status === "Pending") next = '<button class="btn sm" data-act="advance" data-id="' + t.id + '">Start (In progress)</button>';
      else if (t.status === "In progress") next = '<button class="btn sm" data-act="advance" data-id="' + t.id + '">Finished + SMS</button>';
      else if (t.status === "Finished" && !t.delivery) next = '<button class="btn sm" data-act="claim" data-id="' + t.id + '">Claimed</button>';
      else if (t.status === "Finished") next = '<a class="link" href="#deliveries">Deliveries ›</a>';
      // a customer complained by phone, Messenger or at the shop (complaints.js)
      if (CMP_READY && (t.status === "Finished" || t.status === "Released")) {
        var openCmp = DB.cmp.some(function (c) { return c.txId === t.id && c.status === "Open"; });
        next = (next === "—" ? "" : next) + '<button class="btn sm ghost" data-cmp="log" data-id="' + t.id + '">Complaint</button>' +
          (openCmp ? '<span class="muted small cmp-open-note">Complaint open</span>' : "");
      }
    }
    if (t.payment) pay = '<span class="st s-d">' + t.payment + "</span>";
    else if (t.deleted) pay = '<span class="muted">Unpaid</span>';
    else pay = '<button class="btn sm ghost" data-act="pay" data-method="Cash" data-id="' + t.id + '">Cash</button>' +
      '<button class="btn sm ghost" data-act="pay" data-method="GCash" data-id="' + t.id + '">GCash</button>';
    var fee = t.fulfil === "Home delivery"
      ? '<br><span class="muted">delivery ' + (t.deliveryFee ? peso(t.deliveryFee) : "free") + (t.distanceKm !== null ? " · " + t.distanceKm + " km" : "") + "</span>"
      : '<br><span class="muted">pickup</span>';
    var manage = "";
    if (admin) {
      manage = '<td class="acts">' +
        (t.deleted
          ? '<span class="muted" title="' + esc(t.deleteReason || "") + '">Deleted</span> '
          : '<button class="btn sm ghost" data-act="edit" data-id="' + t.id + '">Edit</button>' +
          '<button class="btn sm ghost danger-text" data-act="delete" data-id="' + t.id + '">Delete</button>') +
        '<button class="btn sm ghost" data-act="history" data-id="' + t.id + '">History</button></td>';
    }
    return "<tr" + (t.deleted ? ' class="dim"' : "") + "><td><b>" + t.id + "</b>" + (t.rush ? ' <span class="st s-r">Rush</span>' : "") + "</td>" +
      "<td>" + fmtDate(t.date) + '<br><span class="muted">' + time12(t.time) + "</span></td>" +
      "<td><button type='button' class='link-btn customer-info' data-customer='" + esc(t.customer) + "' data-phone='" + esc(t.phone) + "' title='Click to view customer details'>" + esc(t.customer) + "</button>" + '<br><span class="muted">' + t.phone + "</span></td>" +
      "<td>" + esc(t.service) + " · " + t.qty + " " + unitWord(t.service) + '<br><span class="muted">' + addonText(t) + "</span></td>" +
      "<td><b>" + peso2(t.total) + "</b>" + fee + '</td><td class="acts">' + pay + "</td>" +
      "<td>" + statusCell(t) + (t.delivery && !t.deleted && t.status !== "Released" && t.status !== "Pending"
        ? '<br><span class="muted small">Delivery: ' + esc(t.delivery.status) + "</span>" : "") +
      '</td><td class="acts">' + next + "</td>" + manage + "</tr>";
  }).join("") : '<tr><td colspan="9" class="muted">No transactions match.</td></tr>';
  $("txCount").textContent = "Showing " + shown.length + " of " + list.length + " · total " + peso(sum(list, function (t) { return t.total; }));
  $("txMore").hidden = shown.length >= list.length;
};

// status list: only the next step (delivery orders are released on the Deliveries page)
function statusCell(t) {
  var next = t.deleted ? "" : { "Pending": "In progress", "In progress": "Finished", "Finished": t.delivery ? "" : "Released" }[t.status];
  if (!next) return statusPill(t);
  return '<select class="status-select" data-id="' + t.id + '"><option value="' + t.status + '" selected>' + t.status +
    '</option><option value="' + next + '">' + next + "</option></select>";
}

// ===================== DELIVERIES =====================
RENDER.deliveries = function () {
  var today = todayISO(), month = today.slice(0, 7), tx = activeTx();
  var active = tx.filter(function (t) { return t.delivery && t.status !== "Released"; });
  var doneToday = tx.filter(function (t) { return t.delivery && t.status === "Released" && t.releasedOn === today; });
  var count = function (fn) { return active.filter(fn).length; };

  $("dlvKpis").innerHTML = [
    ["Ready to send out", count(function (t) { return t.status === "Finished" && t.delivery.status === "Pending"; })],
    ["In transit", count(function (t) { return t.delivery.status === "In transit"; })],
    ["Delivered today", doneToday.length],
    ["Returned for re-cleaning", count(function (t) { return t.delivery.status === "Returned"; })]
  ].map(function (k) { return '<div class="kpi mini"><span>' + k[0] + "</span><b>" + k[1] + "</b></div>"; }).join("");

  var order = function (t) { return t.delivery.status === "In transit" ? 0 : t.status === "Finished" ? 1 : t.delivery.status === "Returned" ? 2 : 3; };
  $("dlvBody").innerHTML = active.length ? active.sort(function (a, b) { return order(a) - order(b); }).map(function (t) {
    var d = t.delivery, status = deliveryPill(d.status), actions = "";
    if (d.status === "Pending" && t.status !== "Finished") {
      status = pill("Pending", "Being washed (" + t.status.toLowerCase() + ")");
    } else if (d.status === "Pending") {
      actions = '<button class="btn sm" data-act="send" data-id="' + t.id + '"' + (d.staff ? "" : ' disabled title="Assign staff first"') + ">Send out</button>";
    } else if (d.status === "In transit") {
      actions = t.payment
        ? '<button class="btn sm" data-act="delivered" data-id="' + t.id + '">Delivered</button>'
        : '<button class="btn sm" data-act="delivered" data-method="Cash" data-id="' + t.id + '">Delivered · Cash</button>' +
        '<button class="btn sm" data-act="delivered" data-method="GCash" data-id="' + t.id + '">Delivered · GCash</button>';
      actions += '<button class="btn sm danger" data-act="returned" data-id="' + t.id + '">Returned</button>';
    } else if (d.status === "Returned") {
      actions = '<span class="muted">Re-cleaning. Mark it Finished on All Transactions.</span>';
    }
    var canAssign = d.status === "Pending" || d.status === "Returned";
    return "<tr><td><b>" + t.id + "</b>" + (t.rush ? ' <span class="st s-r">Rush</span>' : "") + '<br><span class="muted">' + peso(t.total) + (t.payment ? " · " + t.payment : " · unpaid") + "</span></td>" +
      "<td>" + esc(t.customer) + '<br><span class="muted">' + t.phone + "</span></td>" +
      '<td class="wrap">' + esc(t.landmark) + (t.landmark ? "<br>" : "") + '<span class="muted">' + esc(t.address) + "</span></td>" +
      "<td>" + (t.distanceKm !== null ? t.distanceKm + " km" : "—") + '<br><span class="muted">' + (t.deliveryFee ? peso(t.deliveryFee) : "Free") + "</span></td>" +
      "<td>" + (canAssign ? staffSelect(d.staff, "tx", t.id) : esc(d.staff)) + "</td><td>" + status + '</td><td class="acts">' + actions + "</td></tr>";
  }).join("") : '<tr><td colspan="7" class="muted">No active deliveries.</td></tr>';

  $("staffCards").innerHTML = '<div class="ch"><h3>Delivery staff</h3><span class="muted">this month</span></div>' + (STAFF.length ? STAFF.map(function (s) {
    var mine = function (t) { return t.delivery && t.delivery.staff === s; };
    var onRoad = active.filter(function (t) { return mine(t) && t.delivery.status === "In transit"; }).length;
    var monthDone = tx.filter(function (t) { return mine(t) && t.status === "Released" && t.releasedOn.indexOf(month) === 0; }).length;
    var returns = DB.inc.filter(function (i) { return i.staff === s && i.date.indexOf(month) === 0; }).length;
    return '<div class="staff"><span class="ava">' + esc(s.split(" ").map(function (w) { return w[0]; }).join("")) + "</span>" +
      "<div><b>" + esc(s) + '</b><br><span class="muted">' + onRoad + " on the road now · " + monthDone + " delivered · " + returns + " returned</span></div></div>";
  }).join("") : '<p class="muted">No delivery staff yet. The Admin can add them in Settings.</p>');

  // every open incident first (so none is hidden), then the latest resolved ones, 8 rows in all
  var byDate = function (a, b) { return b.date.localeCompare(a.date); };
  var openIncs = DB.inc.filter(function (i) { return !i.resolved; }).sort(byDate);
  var doneIncs = DB.inc.filter(function (i) { return i.resolved; }).sort(byDate);
  var incs = openIncs.concat(doneIncs.slice(0, Math.max(0, 8 - openIncs.length)));
  $("incCount").textContent = openIncs.length + " open";
  $("incBody").innerHTML = incs.length ? incs.map(function (i) {
    var status = i.resolved
      ? pill("Done", "Resolved") + (i.resolution ? '<br><span class="muted inc-note">' + esc(i.resolution) + "</span>" : "")
      : pill("Returned", "Open") +
        (isAdmin() ? ' <button type="button" class="btn sm" data-act="resolve-incident" data-id="' + esc(i.id) + '">Resolve</button>' : "");
    return "<tr><td>" + fmtDate(i.date) + "</td><td>" + i.txId + "</td><td>" + esc(i.phone) + "</td><td>" + esc(i.staff) + "</td><td>" + esc(i.reason) + "</td><td>" +
      status + "</td></tr>";
  }).join("") : '<tr><td colspan="6" class="muted">No incidents logged.</td></tr>';
};

// ===================== EXPENSES (Admin) =====================
function yearOptions() {
  var y = new Date().getFullYear(), first = y;
  DB.exp.concat(DB.tx).forEach(function (r) { first = Math.min(first, +r.date.slice(0, 4)); });
  var out = [];
  for (var i = y; i >= first; i--) out.push("<option>" + i + "</option>");
  return out.join("");
}

function setupExpenses() {
  var now = new Date(), f = $("expForm");
  $("expMonth").innerHTML = MONTHS_LONG.map(function (m, i) { return '<option value="' + (i + 1) + '">' + m + "</option>"; }).join("");
  $("expMonth").value = now.getMonth() + 1;
  $("expYear").innerHTML = yearOptions();
  f.category.innerHTML = '<option value="" disabled selected>Choose category</option>' + EXPENSE_CATEGORIES.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join("");
  f.date.value = f.date.max = todayISO();
  $("expMonth").addEventListener("change", refresh);
  $("expYear").addEventListener("change", refresh);
  f.category.addEventListener("change", function () {
    $("detailsRow").hidden = f.category.value !== "Other";
    if (f.category.value === "Other") f.details.focus();
  });
  f.addEventListener("input", function (e) { e.target.classList.remove("invalid"); $("expErr").textContent = ""; });
  f.addEventListener("submit", reviewExpense);
  $("expExport").addEventListener("click", function () { PDF.expenses(); });      // see pdf.js
}

async function reviewExpense(e) {
  e.preventDefault();
  var f = $("expForm");
  var x = {
    date: f.date.value, category: f.category.value, description: Rules.cleanSpaces(f.description.value),
    details: Rules.cleanSpaces(f.details.value), amount: Number(f.amount.value)
  };
  var errs = [];
  if (!x.date || x.date > todayISO()) { errs.push("Choose a date that isn't in the future."); f.date.classList.add("invalid"); }
  if (!x.category) { errs.push("Choose a category."); f.category.classList.add("invalid"); }
  if (x.category === "Other") {
    var dErr = x.details ? Rules.checkText(x.details, "Details for \"Other\"", { min: 5 }) : "Please specify what \"Other\" is for.";
    if (dErr) { errs.push(dErr); f.details.classList.add("invalid"); }
  }
  var descErr = Rules.checkText(x.description, "Description");
  if (descErr) { errs.push(descErr); f.description.classList.add("invalid"); }
  if (!(x.amount > 0)) { errs.push("Enter an amount greater than zero."); f.amount.classList.add("invalid"); }
  if (errs.length) { $("expErr").innerHTML = "<ul>" + errs.map(function (m) { return "<li>" + esc(m) + "</li>"; }).join("") + "</ul>"; return; }

  // what the month's total will be after saving
  var key = x.date.slice(0, 7), after = monthTotals(key).expenses + x.amount, budget = SETTINGS.expense_budget;
  var pct = budget > 0 ? Math.round(after / budget * 100) : 0;
  var warn = budget > 0 && pct >= (SETTINGS.budget_warn_pct || 80)
    ? '<div class="alert ' + (pct >= 100 ? "danger" : "warn") + '"><b>' + (pct >= 100 ? "Over budget" : "Warning") + ":</b> after this, expenses for " +
    MONTHS_LONG[+key.slice(5) - 1] + " will be " + peso(after) + " (" + pct + "% of the " + peso(budget) + " budget).</div>" : "";
  var ok = await modal({
    title: "Save this expense?",
    html: '<table class="sum"><tr><th>Date</th><td>' + fmtDate(x.date) + "</td></tr><tr><th>Category</th><td>" + esc(x.category) + "</td></tr>" +
      (x.category === "Other" ? "<tr><th>Details</th><td>" + esc(x.details) + "</td></tr>" : "") +
      "<tr><th>Description</th><td>" + esc(x.description) + "</td></tr><tr><th>Amount</th><td><b>" + peso2(x.amount) + "</b></td></tr></table>" + warn,
    ok: "Confirm and save", cancel: "Edit details"
  });
  if (!ok) return;
  try {
    var result = applyResult(await api("POST", "/api/expenses", x));
    $("expMonth").value = +x.date.slice(5, 7);
    $("expYear").value = x.date.slice(0, 4);
    f.description.value = ""; f.amount.value = ""; f.details.value = "";
    toast("Expense of <b>" + peso2(x.amount) + "</b> added." + (result.alert ? "<br>" + esc(result.alert) : ""), result.alert ? "warn" : "good");
    refresh();
  } catch (ex) {
    $("expErr").textContent = ex.message;
  }
}

function expList() {
  var key = $("expYear").value + "-" + pad($("expMonth").value);
  return DB.exp.filter(function (e) { return e.date.indexOf(key) === 0; })
    .sort(function (a, b) { return b.date.localeCompare(a.date) || b.id.localeCompare(a.id); });
}

function barRows(rows, total) {
  if (!rows.length) return '<li class="muted">Nothing recorded.</li>';
  return rows.map(function (r) {
    var pct = total ? Math.round(r[1] / total * 100) : 0;
    return "<li><div><span>" + esc(r[0]) + "</span><b>" + peso(r[1]) + " <em>" + pct + '%</em></b></div><i><s style="width:' + Math.min(100, pct) + '%"></s></i></li>';
  }).join("");
}

RENDER.expenses = function () {
  var month = $("expMonth"), year = $("expYear");
  if (!month || !year || !month.value || !year.value) return;
  var list = expList(), total = sum(list, function (e) { return e.amount; }), budget = SETTINGS.expense_budget;
  $("expTitle").textContent = MONTHS_LONG[month.value - 1] + " " + year.value;
  $("expTotal").innerHTML = peso2(total) + ' <span class="muted">total · ' + list.length + " entries</span>";

  if (budget > 0) {
    var pct = Math.round(total / budget * 100), lvl = pct >= 100 ? "over" : pct >= (SETTINGS.budget_warn_pct || 80) ? "near" : "";
    $("expBudget").innerHTML = '<div class="bline"><span>Budget ' + peso(budget) + "</span><b class=\"" + lvl + "\">" + pct + "% used</b></div>" +
      '<i class="' + lvl + '"><s style="width:' + Math.min(100, pct) + '%"></s></i>';
  } else $("expBudget").innerHTML = "";
  $("expBody").innerHTML = list.length ? list.map(function (e) {
    var d = parseISO(e.date);
    var month = MONTHS_LONG[d.getMonth()];
    var day = d.getDate();
    var timeStr = "—";
    if (e.createdAt) {
      var time = e.createdAt.split(" ")[1];
      if (time) {
        var parts = time.split(":");
        var hour = parseInt(parts[0]);
        var min = parts[1];
        var ampm = hour >= 12 ? "PM" : "AM";
        hour = hour % 12 || 12;
        timeStr = pad(hour) + ":" + min + " " + ampm;
      }
    }
    var dateTime = month + " " + day + " at " + timeStr;
    return "<tr><td>" + dateTime + "</td><td>" + esc(e.category) + '</td><td class="wrap">' + esc(e.description) +
      (e.details ? '<br><span class="muted">' + esc(e.details) + "</span>" : "") + "</td><td><b>" + peso2(e.amount) + "</b></td></tr>";
  }).join("") : '<tr><td colspan="4" class="muted">No expenses this month.</td></tr>';
  $("expCats").innerHTML = barRows(EXPENSE_CATEGORIES.map(function (c) {
    return [c, sum(list.filter(function (e) { return e.category === c; }), function (e) { return e.amount; })];
  }).filter(function (r) { return r[1] > 0; }), total);
};

// ===================== INCOME REPORTS (Admin): Daily / Weekly / Monthly / Yearly =====================
function setupReports() {
  var now = new Date();
  $("repDay").value = $("repDay").max = todayISO();
  $("repWeek").value = $("repWeek").max = todayISO();
  $("repMonth").innerHTML = MONTHS_LONG.map(function (m, i) { return '<option value="' + (i + 1) + '">' + m + "</option>"; }).join("");
  $("repMonth").value = now.getMonth() + 1;
  $("repYear").innerHTML = yearOptions();
  ["repDay", "repWeek", "repMonth", "repYear"].forEach(function (id) { $(id).addEventListener("change", refresh); });
  $("repTabs").addEventListener("click", function (e) {
    if (e.target.dataset.mode) { repMode = e.target.dataset.mode; refresh(); }
  });
  $("repPrint").addEventListener("click", function () { window.print(); });
  $("repExport").addEventListener("click", function () { PDF.report(); });        // see pdf.js
}

RENDER.reports = function () {
  var year = $("repYear"), month = $("repMonth"), dayWrap = $("repDayWrap"), weekWrap = $("repWeekWrap");
  if (!year || !month || !dayWrap || !weekWrap) return;
  if (!year.value || !month.value) return;
  var y = year.value, m = pad(month.value);
  document.querySelectorAll("#repTabs button").forEach(function (b) { b.classList.toggle("on", b.dataset.mode === repMode); });
  dayWrap.hidden = repMode !== "day";
  weekWrap.hidden = repMode !== "week";
  $("repMonth").hidden = repMode !== "month";
  $("repYear").hidden = repMode !== "month" && repMode !== "year";

  // which days belong to the report
  var inRange, title, key;
  if (repMode === "day") {
    var day = $("repDay").value || todayISO();
    inRange = function (d) { return d === day; };
    title = "Daily report · " + fmtDate(day); key = day;
  } else if (repMode === "week") {
    var mon = mondayOf($("repWeek").value || todayISO()), sun = addDays(mon, 6);
    inRange = function (d) { return d >= mon && d <= sun; };
    title = "Weekly report · " + fmtDate(mon) + " to " + fmtDate(sun); key = "week-of-" + mon;
  } else if (repMode === "month") {
    key = y + "-" + m;
    inRange = function (d) { return d.indexOf(key) === 0; };
    title = "Monthly report · " + MONTHS_LONG[m - 1] + " " + y;
  } else {
    key = y;
    inRange = function (d) { return d.indexOf(y) === 0; };
    title = "Yearly report · " + y;
  }
  $("repTitle").textContent = title;
  $("repTitle").dataset.key = key;

  var tx = activeTx().filter(function (t) { return inRange(t.date); });
  var exp = DB.exp.filter(function (e) { return inRange(e.date); });
  var sales = sum(tx, function (t) { return t.total; }), costs = sum(exp, function (e) { return e.amount; });

  $("repKpis").innerHTML =
    '<div class="kpi mini net' + (sales - costs < 0 ? " is-neg" : "") + '"><span>Net income</span><b>' + peso(sales - costs) + "</b></div>" +
    '<div class="kpi mini"><span>Gross sales</span><b>' + peso(sales) + "</b></div>" +
    '<div class="kpi mini"><span>Expenses</span><b>' + peso(costs) + "</b></div>" +
    '<div class="kpi mini"><span>Orders</span><b>' + tx.length + "</b><small>avg " + peso(tx.length ? sales / tx.length : 0) + " per order</small></div>";

  // ---------- chart with the amounts on the bars ----------
  var labels = [], keys = [], keyOf, chartTitle;
  $("repExpDot").hidden = $("repExpLegend").hidden = repMode === "day";
  if (repMode === "day") {
    for (var h = 7; h <= 19; h++) { keys.push(pad(h)); labels.push(((h % 12) || 12) + (h < 12 ? "am" : "pm")); }
    var byHour = keys.map(function (k) { return sum(tx.filter(function (t) { return t.time.slice(0, 2) === k; }), function (t) { return t.total; }); });
    drawBars($("repChart"), labels, [{ name: "Income", color: C_INCOME, values: byHour }], { height: 260 });
    $("repChartTitle").textContent = "Income by hour";
  } else {
    if (repMode === "week") {
      var start = mondayOf($("repWeek").value || todayISO());
      for (var i = 0; i < 7; i++) { var d = addDays(start, i); keys.push(d); labels.push(DAY_NAMES[parseISO(d).getDay()] + " " + parseISO(d).getDate()); }
      keyOf = function (s) { return s; };
      chartTitle = "Income vs Expenses by day";
    } else if (repMode === "month") {
      // weeks of the month (1-7, 8-14, 15-21, 22-28, 29-end)
      var last = new Date(+y, +m, 0).getDate();
      for (var w = 0; w * 7 < last; w++) {
        var a = w * 7 + 1, b = Math.min(last, a + 6);
        keys.push(String(w)); labels.push(MONTHS[m - 1] + " " + a + "–" + b);
      }
      keyOf = function (s) { return String(Math.floor((+s.slice(8) - 1) / 7)); };
      chartTitle = "Income vs Expenses by week of the month";
    } else {
      for (var mm = 1; mm <= 12; mm++) { keys.push(pad(mm)); labels.push(MONTHS[mm - 1]); }
      keyOf = function (s) { return s.slice(5, 7); };
      chartTitle = "Income vs Expenses by month";
    }
    var inc = {}, ex = {};
    keys.forEach(function (k) { inc[k] = 0; ex[k] = 0; });
    tx.forEach(function (t) { var k = keyOf(t.date); if (k in inc) inc[k] += t.total; });
    exp.forEach(function (e) { var k = keyOf(e.date); if (k in ex) ex[k] += e.amount; });
    drawBars($("repChart"), labels, [
      { name: "Income", color: C_INCOME, values: keys.map(function (k) { return inc[k]; }) },
      { name: "Expenses", color: C_EXPENSE, ink: "#0c0e1d", values: keys.map(function (k) { return ex[k]; }) }
    ], { height: 280 });
    $("repChartTitle").textContent = chartTitle;
  }

  // ---------- table ----------
  var table = $("repTable");
  if (repMode === "day") {
    $("repTableTitle").textContent = tx.length + " transactions";
    table.innerHTML = "<thead><tr><th>Order no.</th><th>Time</th><th>Customer</th><th>Service</th><th>Payment</th><th>Total</th></tr></thead><tbody>" +
      (newest(tx).map(function (t) {
        return "<tr><td>" + t.id + "</td><td>" + time12(t.time) + "</td><td>" + esc(t.customer) + "</td><td>" + esc(t.service) + (t.rush ? " · Rush" : "") +
          "</td><td>" + (t.payment || "Unpaid") + "</td><td>" + peso2(t.total) + "</td></tr>";
      }).join("") || '<tr><td colspan="6" class="muted">No transactions on this day.</td></tr>') +
      '</tbody><tfoot><tr><th colspan="5">Total</th><th>' + peso2(sales) + "</th></tr></tfoot>";
  } else {
    var rowKeys = [], rowLabels = [], rowOf;
    if (repMode === "year") {
      for (var k = 1; k <= 12; k++) { rowKeys.push(y + "-" + pad(k)); rowLabels.push(MONTHS_LONG[k - 1]); }
      rowOf = function (s) { return s.slice(0, 7); };
    } else {
      var from = repMode === "week" ? mondayOf($("repWeek").value || todayISO()) : y + "-" + m + "-01";
      var count = repMode === "week" ? 7 : new Date(+y, +m, 0).getDate();
      for (var j = 0; j < count; j++) { var dd = addDays(from, j); rowKeys.push(dd); rowLabels.push(DAY_NAMES[parseISO(dd).getDay()] + ", " + fmtDate(dd)); }
      rowOf = function (s) { return s; };
    }
    $("repTableTitle").textContent = repMode === "year" ? "Month by month" : "Day by day";
    var body = rowKeys.map(function (rk, i) {
      var t = tx.filter(function (x) { return rowOf(x.date) === rk; }), e = exp.filter(function (x) { return rowOf(x.date) === rk; });
      if (!t.length && !e.length) return "";
      var s = sum(t, function (x) { return x.total; }), c = sum(e, function (x) { return x.amount; });
      return "<tr><td>" + rowLabels[i] + "</td><td>" + t.length + "</td><td>" + peso(s) + "</td><td>" + peso(c) + "</td><td" + (s - c < 0 ? ' class="neg"' : "") + ">" + peso(s - c) + "</td></tr>";
    }).join("");
    table.innerHTML = "<thead><tr><th>" + (repMode === "year" ? "Month" : "Date") + "</th><th>Orders</th><th>Income</th><th>Expenses</th><th>Net</th></tr></thead><tbody>" +
      (body || '<tr><td colspan="5" class="muted">Nothing recorded.</td></tr>') + "</tbody>" +
      "<tfoot><tr><th>Total</th><th>" + tx.length + "</th><th>" + peso(sales) + "</th><th>" + peso(costs) + "</th><th>" + peso(sales - costs) + "</th></tr></tfoot>";
  }

  $("repBreak").innerHTML = barRows([
    ["Base service", sum(tx, function (t) { return t.base; })],
    ["Add-ons (hangers, steam pressing)", sum(tx, function (t) { return t.addons; })],
    ["Rush fees", sum(tx, function (t) { return t.rushFee; })],
    ["Delivery fees", sum(tx, function (t) { return t.deliveryFee; })]
  ], sales);
  $("repPay").innerHTML = barRows([
    ["Cash", sum(tx.filter(function (t) { return t.payment === "Cash"; }), function (t) { return t.total; })],
    ["GCash", sum(tx.filter(function (t) { return t.payment === "GCash"; }), function (t) { return t.total; })],
    ["Pending Payment", sum(tx.filter(function (t) { return !t.payment; }), function (t) { return t.total; })]
  ], sales);
  $("repExp").innerHTML = barRows(EXPENSE_CATEGORIES.map(function (c) {
    return [c, sum(exp.filter(function (e) { return e.category === c; }), function (e) { return e.amount; })];
  }).filter(function (r) { return r[1] > 0; }), costs);
};
// Handle status dropdown changes
document.addEventListener("change", function (e) {
  if (e.target.classList.contains("status-select")) {
    var txId = e.target.dataset.id;
    var newStatus = e.target.value;
    e.target.disabled = true;
    run(api("POST", "/api/transactions/" + encodeURIComponent(txId) + "/status", { status: newStatus }),
      "<b>" + txId + "</b> status changed to <b>" + newStatus + "</b>.");
    e.target.disabled = false;
  }
});
