// =====================================================================
// pdf.js - "Export to PDF" for All Transactions, Expenses and Income Reports.
// Uses jsPDF + AutoTable (served by our own server from /vendor, so it works offline).
// The PDF fonts have no peso sign, so amounts are written as "PHP 1,234.00".
// =====================================================================
var PDF = (function () {
  var INDIGO = [79, 70, 229], DARK = [23, 27, 52], GREY = [110, 116, 150];

  function ready() { return window.jspdf && typeof window.autoTable === "function"; }

  // text the PDF fonts can show
  function plain(t) {
    return String(t == null ? "" : t).replace(/₱/g, "PHP ").replace(/−/g, "-").replace(/\s+/g, " ").trim();
  }
  function money(n) {
    var v = Number(n) || 0;
    return (v < 0 ? "-PHP " : "PHP ") + Math.abs(v).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // page with the shop header; returns { doc, y } (y = where the content starts)
  function start(title, subtitle, landscape) {
    var doc = new window.jspdf.jsPDF({ orientation: landscape ? "landscape" : "portrait", unit: "pt", format: "a4", compress: true });
    var W = doc.internal.pageSize.getWidth();
    doc.setFillColor(DARK[0], DARK[1], DARK[2]);
    doc.rect(0, 0, W, 70, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold"); doc.setFontSize(16);
    doc.text(plain(SHOP) + " - Wash Track System", 40, 32);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9);
    doc.setTextColor(200, 204, 230);
    doc.text("Fairview, Quezon City", 40, 50);
    var now = new Date();
    doc.text("Generated " + now.toLocaleDateString("en-PH", { year: "numeric", month: "short", day: "numeric" }) + " " +
      now.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" }) + " by " + plain(CURRENT_USER.name) + " (" + CURRENT_USER.role + ")",
      W - 40, 50, { align: "right" });

    doc.setTextColor(DARK[0], DARK[1], DARK[2]);
    doc.setFont("helvetica", "bold"); doc.setFontSize(15);
    doc.text(plain(title), 40, 100);
    var y = 100;
    if (subtitle) {
      doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(GREY[0], GREY[1], GREY[2]);
      doc.text(plain(subtitle), 40, 117);
      y = 117;
    }
    return { doc: doc, y: y + 16 };
  }

  // a row of summary boxes: items = [[label, value], ...]
  function boxes(r, items) {
    var doc = r.doc, W = doc.internal.pageSize.getWidth(), gap = 10, x = 40;
    var w = (W - 80 - gap * (items.length - 1)) / items.length;
    items.forEach(function (it, i) {
      var bx = x + i * (w + gap);
      doc.setDrawColor(220, 222, 235); doc.setFillColor(i === 0 ? 238 : 247, i === 0 ? 240 : 248, 255);
      doc.roundedRect(bx, r.y, w, 46, 4, 4, "FD");
      doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(GREY[0], GREY[1], GREY[2]);
      doc.text(plain(it[0]), bx + 8, r.y + 15);
      doc.setFont("helvetica", "bold"); doc.setFontSize(12);
      var neg = /^-/.test(plain(it[1]));
      doc.setTextColor(neg ? 190 : DARK[0], neg ? 24 : DARK[1], neg ? 70 : DARK[2]);
      doc.text(plain(it[1]), bx + 8, r.y + 34);
    });
    r.y += 62;
  }

  function heading(r, text) {
    ensureRoom(r, 40);
    r.doc.setFont("helvetica", "bold"); r.doc.setFontSize(11); r.doc.setTextColor(DARK[0], DARK[1], DARK[2]);
    r.doc.text(plain(text), 40, r.y + 4);
    r.y += 12;
  }

  function ensureRoom(r, h) {
    if (r.y + h > r.doc.internal.pageSize.getHeight() - 50) { r.doc.addPage(); r.y = 50; }
  }

  // rightCols: column numbers to right-align (amounts)
  function table(r, head, body, opts) {
    opts = opts || {};
    var colStyles = {};
    (opts.rightCols || []).forEach(function (c) { colStyles[c] = { halign: "right" }; });
    window.autoTable(r.doc, {
      startY: r.y, head: [head.map(plain)], body: body.map(function (row) { return row.map(plain); }),
      foot: opts.foot ? [opts.foot.map(plain)] : undefined, showFoot: "lastPage",
      theme: "grid", margin: { left: 40, right: 40 },
      styles: { font: "helvetica", fontSize: opts.fontSize || 8.5, cellPadding: 4, lineColor: [225, 227, 238], lineWidth: 0.5, textColor: [40, 44, 70] },
      headStyles: { fillColor: INDIGO, textColor: 255, fontStyle: "bold" },
      footStyles: { fillColor: [238, 240, 255], textColor: DARK, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 249, 253] },
      columnStyles: colStyles
    });
    r.y = r.doc.lastAutoTable.finalY + 18;
  }

  // a chart from the page, as a picture
  function chartImage(svg) {
    return new Promise(function (resolve) {
      try {
        var vb = (svg.getAttribute("viewBox") || "0 0 720 270").split(" ").map(Number), w = vb[2], h = vb[3];
        var xml = new XMLSerializer().serializeToString(svg);
        if (xml.indexOf("xmlns=") < 0) xml = xml.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
        xml = xml.replace("<svg", '<svg width="' + w + '" height="' + h + '"')
                 .replace(/(<svg[^>]*>)/, '$1<style>text{font-family:Arial,Helvetica,sans-serif}</style>');
        var img = new Image();
        img.onload = function () {
          var c = document.createElement("canvas"), scale = 2;
          c.width = w * scale; c.height = h * scale;
          var g = c.getContext("2d");
          g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--card").trim() || "#171b34"; g.fillRect(0, 0, c.width, c.height);
          g.drawImage(img, 0, 0, c.width, c.height);
          resolve({ data: c.toDataURL("image/jpeg", 0.92), w: w, h: h });
        };
        img.onerror = function () { resolve(null); };
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
      } catch (e) { resolve(null); }
    });
  }

  async function chart(r, svg, legend) {
    var pic = await chartImage(svg);
    if (!pic) return;
    var W = r.doc.internal.pageSize.getWidth() - 80, H = W * pic.h / pic.w;
    ensureRoom(r, H + 30);
    if (legend) {
      r.doc.setFont("helvetica", "normal"); r.doc.setFontSize(8); r.doc.setTextColor(GREY[0], GREY[1], GREY[2]);
      r.doc.text(legend, 40, r.y + 2); r.y += 8;
    }
    r.doc.addImage(pic.data, "JPEG", 40, r.y, W, H);
    r.y += H + 16;
  }

  // page numbers + file download
  function finish(r, filename) {
    var doc = r.doc, n = doc.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    for (var i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(GREY[0], GREY[1], GREY[2]);
      doc.text(plain(SHOP) + " - confidential business record", 40, H - 22);
      doc.text("Page " + i + " of " + n, W - 40, H - 22, { align: "right" });
    }
    doc.save(filename);
  }

  // rows of a bar list on the page (Where sales came from, Payments, Expenses by category)
  function listRows(id) {
    return [].slice.call(document.querySelectorAll("#" + id + " li")).map(function (li) {
      var label = li.querySelector("div span"), value = li.querySelector("div b"), pct = li.querySelector("div em");
      if (!label || !value) return null;
      return [label.textContent, value.firstChild.textContent, pct ? pct.textContent : ""];
    }).filter(Boolean);
  }

  function notReady() {
    toast("⚠ The PDF tool didn't load. Restart the server (npm start) after running npm install.", "bad");
  }

  // ===================== ALL TRANSACTIONS =====================
  function transactions() {
    if (!ready()) return notReady();
    var list = txList(), sel = $("txFilter"), term = $("txSearch").value.trim();
    var r = start("Transactions Report", "Showing: " + sel.options[sel.selectedIndex].text + (term ? ' · search "' + term + '"' : "") + " · " + list.length + " orders", true);
    var paid = function (m) { return sum(list.filter(function (t) { return t.payment === m; }), function (t) { return t.total; }); };
    boxes(r, [["Orders", String(list.length)], ["Total amount", money(sum(list, function (t) { return t.total; }))],
      ["Paid in cash", money(paid("Cash"))], ["Paid by GCash", money(paid("GCash"))],
      ["Not yet paid", money(sum(list.filter(function (t) { return !t.payment; }), function (t) { return t.total; }))]]);
    table(r, ["Order no.", "Date", "Customer", "Phone", "Service", "Add-ons", "Delivery", "Total", "Payment", "Status"],
      list.map(function (t) {
        return [t.id, fmtDate(t.date) + " " + time12(t.time), t.customer, t.phone, t.service + " - " + t.qty + " " + unitWord(t.service),
          addonText(t), t.fulfil === "Home delivery" ? money(t.deliveryFee) + (t.distanceKm !== null ? " (" + t.distanceKm + " km)" : "") : "Pickup",
          money(t.total), t.payment || "Unpaid", orderStatusText(t) + (t.deleted ? ": " + t.deleteReason : "")];
      }),
      { rightCols: [7], fontSize: 8, foot: ["Total", "", "", "", "", "", "", money(sum(list, function (t) { return t.total; })), "", ""] });
    finish(r, "transactions-report-" + todayISO() + ".pdf");
  }

  // ===================== EXPENSES =====================
  function expenses() {
    if (!ready()) return notReady();
    var list = expList().slice().reverse(), total = sum(list, function (e) { return e.amount; });
    var monthName = MONTHS_LONG[$("expMonth").value - 1] + " " + $("expYear").value, budget = SETTINGS.expense_budget;
    var r = start("Expenses Report", monthName + " · " + list.length + " entries");
    boxes(r, [["Total expenses", money(total)], ["Monthly budget", budget > 0 ? money(budget) : "Not set"],
      ["Budget used", budget > 0 ? Math.round(total / budget * 100) + "%" : "-"], ["Left in budget", budget > 0 ? money(budget - total) : "-"]]);
    heading(r, "By category");
    var cats = EXPENSE_CATEGORIES.map(function (c) { return [c, sum(list.filter(function (e) { return e.category === c; }), function (e) { return e.amount; })]; })
      .filter(function (c) { return c[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; });
    table(r, ["Category", "Amount", "Share"], cats.map(function (c) { return [c[0], money(c[1]), (total ? Math.round(c[1] / total * 100) : 0) + "%"]; }),
      { rightCols: [1, 2] });
    heading(r, "All entries");
    table(r, ["Date", "Category", "Description", "Details (Other)", "Amount"],
      list.map(function (e) { return [fmtDate(e.date), e.category, e.description, e.details || "", money(e.amount)]; }),
      { rightCols: [4], foot: ["Total", "", "", "", money(total)] });
    finish(r, "expenses-report-" + $("expYear").value + "-" + pad($("expMonth").value) + ".pdf");
  }

  // ===================== INCOME REPORT (daily / weekly / monthly / yearly) =====================
  async function report() {
    if (!ready()) return notReady();
    var r = start("Income Report", $("repTitle").textContent);
    boxes(r, [].slice.call(document.querySelectorAll("#repKpis .kpi")).map(function (k) {
      return [k.querySelector("span").textContent, k.querySelector("b").textContent];
    }));
    heading(r, $("repChartTitle").textContent);
    await chart(r, $("repChart"), repMode === "day" ? "Income (cyan)" : "Income (cyan) vs Expenses (pink)");

    // the breakdown table exactly as shown on the page
    var t = $("repTable");
    var head = [].map.call(t.querySelectorAll("thead th"), function (c) { return c.textContent; });
    var body = [].map.call(t.querySelectorAll("tbody tr"), function (tr) {
      return [].map.call(tr.children, function (c) { return c.textContent; });
    }).filter(function (row) { return row.length === head.length; });
    var foot = [].map.call(t.querySelectorAll("tfoot th"), function (c) { return c.textContent; });
    if (foot.length && foot.length < head.length) {           // "Total" spans several columns on the daily report
      while (foot.length < head.length) foot.splice(1, 0, "");
    }
    heading(r, $("repTableTitle").textContent);
    table(r, head, body.length ? body : [["Nothing recorded for this period."].concat(head.slice(1).map(function () { return ""; }))],
      { rightCols: head.map(function (h, i) { return /income|expenses|net|total|orders/i.test(h) ? i : -1; }).filter(function (i) { return i > 0; }),
        foot: foot.length === head.length ? foot : undefined });

    [["Where sales came from", "repBreak"], ["Payments", "repPay"], ["Expenses by category", "repExp"]].forEach(function (x) {
      var rows = listRows(x[1]);
      if (!rows.length) return;
      heading(r, x[0]);
      table(r, ["", "Amount", "Share"], rows, { rightCols: [1, 2] });
    });
    r.doc.setFont("helvetica", "italic"); r.doc.setFontSize(8); r.doc.setTextColor(GREY[0], GREY[1], GREY[2]);
    ensureRoom(r, 20);
    r.doc.text("Taxes and government contributions are not computed by the system.", 40, r.y);
    finish(r, "income-report-" + ($("repTitle").dataset.key || todayISO()) + ".pdf");
  }

  return { transactions: transactions, expenses: expenses, report: report };
})();