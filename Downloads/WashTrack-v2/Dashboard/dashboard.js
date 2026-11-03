// =====================================================================
// dashboard.js - status labels, the chart drawing, and the Dashboard page.
// Every number is computed from the records loaded by data.js.
// =====================================================================

// ===================== STATUS LABELS =====================
// Pending -> In progress -> Finished -> Claimed (pickup) / Delivered (delivery)
function orderStatusText(t) {
  if (t.deleted) return "Deleted";
  if (t.status === "Released") return t.fulfil === "Home delivery" ? "Delivered" : "Claimed";
  return t.status;
}
var STATUS_CLASS = {
  "Pending": "s-p", "In progress": "s-t", "Finished": "s-f", "Claimed": "s-d", "Delivered": "s-d", "Deleted": "s-x",
  "In transit": "s-t", "Returned": "s-r", "Booked": "s-p", "Done": "s-d", "Cancelled": "s-x"
};
function pill(text, label) {
  return '<span class="st ' + (STATUS_CLASS[text] || "s-x") + '">' + esc(label || text) + "</span>";
}
function statusPill(t) { return pill(orderStatusText(t)); }
function deliveryPill(status) { return pill(status, status === "Returned" ? "Returned for re-cleaning" : status); }
function addonText(t) {
  var a = [];
  if (t.hanger) a.push("Coat hangers ×" + t.hanger);
  if (t.steam) a.push("Steam ×" + t.steam);
  if (t.rush) a.push("Rush");
  return a.length ? a.join(", ") : "None";
}

// ===================== CHART DRAWING (SVG) =====================
// chart colors for the current theme (set in dashboard.css: --chart-grid, --chart-axis, --chart-label)
function tc(name) {
  var v = getComputedStyle(document.documentElement).getPropertyValue("--chart-" + name).trim();
  return v || { grid: "#262b4d", axis: "#8e94bb", label: "#e8eaf8" }[name];
}
var NS = "http://www.w3.org/2000/svg";
function el(tag, attrs, parent) {
  var e = document.createElementNS(NS, tag);
  for (var k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
function niceMax(value) {
  if (value <= 0) return 4;
  var raw = value / 4, p = Math.pow(10, Math.floor(Math.log10(raw)));
  var steps = [1, 2, 2.5, 5, 10];
  for (var i = 0; i < steps.length; i++) if (steps[i] * p >= raw) return steps[i] * p * 4;
  return 40 * p;
}

// Grouped bar chart WITH THE NUMBER ON EVERY BAR.
// series = [{ name, color, values: [...] }]; opts.format turns a value into its label
function drawBars(svg, labels, series, opts) {
  opts = opts || {};
  var W = opts.width || 720, H = opts.height || 270, L = 52, R = 8, T = 16, B = 28;
  var fmt = opts.format || pesoShort;
  svg.setAttribute("viewBox", "0 0 " + W + " " + H);
  svg.innerHTML = "";
  var all = [];
  series.forEach(function (s) { all = all.concat(s.values); });
  var max = niceMax(Math.max.apply(null, all.concat([0])));
  var plotH = H - T - B;

  for (var g = 0; g <= 4; g++) {
    var gy = T + plotH * g / 4;
    el("line", { x1: L, x2: W - R, y1: gy, y2: gy, stroke: tc("grid"), "stroke-width": 1 }, svg);
    el("text", { x: L - 6, y: gy + 4, "text-anchor": "end", fill: tc("axis"), "font-size": 10 }, svg).textContent = fmt(max * (1 - g / 4));
  }

  var n = Math.max(labels.length, 1), gw = (W - L - R) / n;
  var bw = Math.max(4, Math.min(30, (gw * 0.82) / series.length));
  var every = Math.ceil(n / (opts.maxLabels || 14));

  labels.forEach(function (label, i) {
    var gx = L + i * gw, start = gx + (gw - bw * series.length) / 2;
    series.forEach(function (s, j) {
      var v = s.values[i] || 0, h = plotH * v / max, x = start + j * bw, top = T + plotH - h;
      var r = el("rect", { x: x + 0.5, y: top, width: Math.max(1, bw - 1), height: Math.max(0, h), rx: 3, fill: s.color }, svg);
      el("title", {}, r).textContent = label + " · " + s.name + ": " + (opts.tipFormat || peso)(v);
      if (v === 0 && !opts.showZero) return;

      // the number: straight above wide bars, sideways on narrow bars
      var text = fmt(v), cx = x + bw / 2, len = text.length * 5.6;
      if (bw >= len + 2) {
        el("text", { x: cx, y: top - 4, "text-anchor": "middle", fill: tc("label"), "font-size": 9.5, "font-weight": 700 }, svg).textContent = text;
      } else if (h >= len + 8) {             // inside the bar
        el("text", { x: cx + 3.5, y: top + 4, "text-anchor": "end", fill: "#0c0e1d", "font-size": 9.5, "font-weight": 700,
          transform: "rotate(-90 " + (cx + 3.5) + " " + (top + 4) + ")" }, svg).textContent = text;
      } else {                               // above the bar
        el("text", { x: cx + 3.5, y: top - 3, "text-anchor": "start", fill: tc("label"), "font-size": 9.5, "font-weight": 700,
          transform: "rotate(-90 " + (cx + 3.5) + " " + (top - 3) + ")" }, svg).textContent = text;
      }
    });
    if (i % every === 0) {
      el("text", { x: gx + gw / 2, y: H - 9, "text-anchor": "middle", fill: tc("axis"), "font-size": 10 }, svg).textContent = label;
    }
  });
}

// donut: data = [[label, value, color, optional text]]
function donut(svgId, listId, data, centerText, centerLabel) {
  var svg = $(svgId), ul = $(listId), r = 42, C = 2 * Math.PI * r, total = 0, acc = 0;
  svg.innerHTML = ""; ul.innerHTML = "";
  data.forEach(function (d) { total += d[1]; });
  el("circle", { cx: 60, cy: 60, r: r, fill: "none", stroke: tc("grid"), "stroke-width": 14 }, svg);
  data.forEach(function (d) {
    var len = total ? C * d[1] / total : 0;
    if (len > 0) {
      el("circle", { cx: 60, cy: 60, r: r, fill: "none", stroke: d[2], "stroke-width": 14,
        "stroke-dasharray": len + " " + (C - len), "stroke-dashoffset": -acc, transform: "rotate(-90 60 60)" }, svg);
    }
    acc += len;
    var li = document.createElement("li");
    li.innerHTML = '<i style="background:' + d[2] + '"></i>' + esc(d[0]) + "<em>" + esc(d[3] || d[1]) + "</em>";
    ul.appendChild(li);
  });
  el("text", { x: 60, y: 60, "text-anchor": "middle", fill: tc("label"), "font-size": centerText.length > 7 ? 11 : 16, "font-weight": 700 }, svg).textContent = centerText;
  el("text", { x: 60, y: 74, "text-anchor": "middle", fill: tc("axis"), "font-size": 8 }, svg).textContent = centerLabel;
}

// income and expenses for a list of periods; keyFn(date) says which period a date belongs to
function incomeExpenseSeries(keys, keyOf) {
  var inc = {}, exp = {};
  keys.forEach(function (k) { inc[k] = 0; exp[k] = 0; });
  activeTx().forEach(function (t) { var k = keyOf(t.date); if (k in inc) inc[k] += t.total; });
  DB.exp.forEach(function (e) { var k = keyOf(e.date); if (k in exp) exp[k] += e.amount; });
  return [
    { name: "Income", color: "#22d3ee", values: keys.map(function (k) { return inc[k]; }) },
    { name: "Expenses", color: "#d946ef", values: keys.map(function (k) { return exp[k]; }) }
  ];
}

// ===================== DASHBOARD PAGE (Admin) =====================
var dashPeriod = "monthly";

function drawDashboard() {
  var today = todayISO(), now = new Date(), year = now.getFullYear(), m = now.getMonth();
  var month = today.slice(0, 7);
  var tx = activeTx();

  // ===== KPIs =====
  var txToday = tx.filter(function (t) { return t.date === today; });
  var mt = monthTotals(month);
  var p = new Date(year, m - 1, 1), prevMonth = p.getFullYear() + "-" + pad(p.getMonth() + 1), dd = today.slice(8);
  var prevIncome = sum(tx.filter(function (t) { return t.date.indexOf(prevMonth) === 0 && t.date.slice(8) <= dd; }), function (t) { return t.total; });

  $("k-today").textContent = peso(sum(txToday, function (t) { return t.total; }));
  $("k-today-n").textContent = txToday.length + " orders so far";
  $("k-income").textContent = peso(mt.income);
  $("k-exp").textContent = peso(mt.expenses);
  $("k-net").textContent = peso(mt.income - mt.expenses);
  $("k-delta").textContent = prevIncome
    ? ((mt.income >= prevIncome ? "▲ " : "▼ ") + Math.abs((mt.income - prevIncome) / prevIncome * 100).toFixed(1) + "% vs same days last month") : "";
  var budget = SETTINGS.expense_budget;
  $("k-exp-note").textContent = budget > 0 ? Math.round(mt.expenses / budget * 100) + "% of the " + peso(budget) + " budget" : "";
  $("k-exp-note").className = budget > 0 && mt.expenses >= budget ? "bad" : "";
  $("k-net").parentElement.classList.toggle("is-neg", mt.income - mt.expenses < 0);

  // ===== INCOME vs EXPENSES with numbers: Daily / Weekly / Monthly / Yearly =====
  document.querySelectorAll("#dashTabs button").forEach(function (b) { b.classList.toggle("on", b.dataset.period === dashPeriod); });
  var keys = [], labels = [], keyOf, title;
  if (dashPeriod === "daily") {
    for (var i = 6; i >= 0; i--) { var d = addDays(today, -i); keys.push(d); labels.push(DAY_NAMES[parseISO(d).getDay()] + " " + parseISO(d).getDate()); }
    keyOf = function (s) { return s; };
    title = "Income vs Expenses — last 7 days";
  } else if (dashPeriod === "weekly") {
    var mon = mondayOf(today);
    for (var w = 7; w >= 0; w--) { var wk = addDays(mon, -7 * w); keys.push(wk); labels.push(fmtShort(wk)); }
    keyOf = mondayOf;
    title = "Income vs Expenses — last 8 weeks (by week starting Monday)";
  } else if (dashPeriod === "yearly") {
    var first = year;
    activeTx().forEach(function (t) { first = Math.min(first, +t.date.slice(0, 4)); });
    for (var y = first; y <= year; y++) { keys.push(String(y)); labels.push(String(y)); }
    keyOf = function (s) { return s.slice(0, 4); };
    title = "Income vs Expenses — by year";
  } else {
    for (var mm = 0; mm <= m; mm++) { keys.push(year + "-" + pad(mm + 1)); labels.push(MONTHS[mm]); }
    keyOf = function (s) { return s.slice(0, 7); };
    title = "Income vs Expenses — " + year + " by month";
  }
  $("lineTitle").textContent = title;
  // charts are drawn at the box's real width, so they fit wherever the box is moved
  drawBars($("line"), labels, incomeExpenseSeries(keys, keyOf), { width: chartWidth("line", 720), height: 270 });

  // ===== ORDERS PER WEEKDAY (last 4 weeks) =====
  var names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], counts = [0, 0, 0, 0, 0, 0, 0];
  var from = addDays(today, -27);
  tx.forEach(function (t) { if (t.date >= from && t.date <= today) counts[(parseISO(t.date).getDay() + 6) % 7]++; });
  drawBars($("bars"), names, [{ name: "Orders", color: "#7c3aed", values: counts }],
    { width: chartWidth("bars", 320), height: 270, format: function (v) { return String(Math.round(v)); }, tipFormat: function (v) { return v + " orders"; } });

  // ===== DONUTS =====
  var txMonth = tx.filter(function (t) { return t.date.indexOf(month) === 0; });
  var income = mt.income;
  var parts = [["Base service", sum(txMonth, function (t) { return t.base; }), "#7c3aed"],
               ["Add-ons", sum(txMonth, function (t) { return t.addons; }), "#22d3ee"],
               ["Rush fees", sum(txMonth, function (t) { return t.rushFee; }), "#d946ef"],
               ["Delivery fees", sum(txMonth, function (t) { return t.deliveryFee; }), "#facc15"]];
  parts.forEach(function (x) { x.push(peso(x[1]) + " · " + (income ? Math.round(x[1] / income * 100) : 0) + "%"); });
  donut("d1", "l1", parts, pesoShort(income), "this month");

  var dlv = txMonth.filter(function (t) { return t.delivery; });
  var byStatus = function (s) { return dlv.filter(function (t) { return t.delivery.status === s; }).length; };
  donut("d2", "l2", [["Pending", byStatus("Pending"), "#facc15"], ["In transit", byStatus("In transit"), "#22d3ee"],
                      ["Delivered", byStatus("Delivered"), "#14b8a6"], ["Returned for re-cleaning", byStatus("Returned"), "#d946ef"]],
        String(dlv.length), "deliveries");

  // ===== RECENT TRANSACTIONS =====
  var recent = tx.slice().sort(function (a, b) { return (b.date + b.time).localeCompare(a.date + a.time); }).slice(0, 6);
  $("tx").innerHTML = recent.map(function (t) {
    return "<tr><td>" + esc(t.customer) + "</td><td>" + esc(t.service) + "</td><td>" + addonText(t) + "</td><td>" + peso(t.total) +
           "</td><td>" + statusPill(t) + "</td></tr>";
  }).join("");
}

function chartWidth(svgId, fallback) {
  var w = $(svgId).parentElement.clientWidth - 36;      // card width minus its padding
  return w > 0 ? Math.max(280, Math.round(w)) : fallback;
}

// ===================== MOVABLE DASHBOARD BOXES =====================
// Drag a box by its ⠿ handle and drop it on another box: the two swap places.
// The layout is remembered in this browser (each user/PC keeps their own).
var DASH_KEY = "washtrack-dashboard-layout";
var DASH_DEFAULT = ["income", "weekday", "breakdown", "delivery", "recent"];

function dashCards() { return [].slice.call(document.querySelectorAll("#page-dashboard .row > .card[data-card]")); }

function swapCards(a, b) {
  var aWide = a.classList.contains("wide"), bWide = b.classList.contains("wide");
  a.classList.toggle("wide", bWide);                    // the full-width spot stays full-width
  b.classList.toggle("wide", aWide);
  var marker = document.createElement("div");
  a.parentNode.insertBefore(marker, a);
  b.parentNode.insertBefore(a, b);
  marker.parentNode.insertBefore(b, marker);
  marker.remove();
}

function applyLayout(order) {
  if (!order || order.length !== DASH_DEFAULT.length) return;
  for (var i = 0; i < order.length; i++) {
    var cards = dashCards(), want = cards.filter(function (c) { return c.dataset.card === order[i]; })[0];
    if (want && cards[i] !== want) swapCards(cards[i], want);
  }
}

function saveLayout() {
  try { localStorage.setItem(DASH_KEY, JSON.stringify(dashCards().map(function (c) { return c.dataset.card; }))); } catch (e) { /* storage blocked */ }
}

function moved(a, b) {
  swapCards(a, b);
  saveLayout();
  drawDashboard();
}

function setupDashDrag() {
  try { applyLayout(JSON.parse(localStorage.getItem(DASH_KEY))); } catch (e) { /* no saved layout */ }
  var dragging = null;

  dashCards().forEach(function (card) {
    var handle = card.querySelector(".drag");
    handle.addEventListener("mousedown", function () { card.draggable = true; });
    handle.addEventListener("mouseup", function () { card.draggable = false; });

    // keyboard: arrow keys move the box one spot
    handle.addEventListener("keydown", function (e) {
      var cards = dashCards(), i = cards.indexOf(card);
      var j = e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : -2;
      if (j === -2) return;
      e.preventDefault();
      if (j >= 0 && j < cards.length) { moved(card, cards[j]); handle.focus(); }
    });

    card.addEventListener("dragstart", function (e) {
      dragging = card;
      card.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", card.dataset.card);
    });
    card.addEventListener("dragend", function () {
      card.draggable = false;
      card.classList.remove("dragging");
      dashCards().forEach(function (c) { c.classList.remove("drop-target"); });
      dragging = null;
    });
    card.addEventListener("dragover", function (e) {
      if (dragging && dragging !== card) { e.preventDefault(); card.classList.add("drop-target"); }
    });
    card.addEventListener("dragleave", function (e) {
      if (!card.contains(e.relatedTarget)) card.classList.remove("drop-target");
    });
    card.addEventListener("drop", function (e) {
      e.preventDefault();
      card.classList.remove("drop-target");
      if (dragging && dragging !== card) moved(dragging, card);
    });
  });

  $("resetLayout").addEventListener("click", function () {
    applyLayout(DASH_DEFAULT);
    try { localStorage.removeItem(DASH_KEY); } catch (e) { /* ignore */ }
    drawDashboard();
  });

  // redraw the charts at the new size when the window is resized
  var t;
  window.addEventListener("resize", function () {
    clearTimeout(t);
    t = setTimeout(function () { if (window.current === "dashboard") drawDashboard(); }, 200);
  });
}