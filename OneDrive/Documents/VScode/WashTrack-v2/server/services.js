// services.js - the shop's rules. The browser can ask for something, but the
// server decides: it checks every field, computes every total and delivery fee,
// checks each step is allowed, and saves related changes together.
const crypto = require("crypto");
const Rules = require("./shared/rules");
const { repo, withTransaction } = require("./repo");
const { sendSms } = require("./services/sms");
const { sendMail } = require("./services/mailer");
const { AppError } = require("./auth");

// ---------- road distance (by car) from the shop to the customer ----------
// Uses OSRM, a free route service based on OpenStreetMap. If it can't be
// reached, the delivery fee falls back to an estimate (straight distance x
// road factor, set in Settings).
const OSRM = (process.env.OSRM_URL || "https://router.project-osrm.org").replace(/\/$/, "");
const cache = new Map();          // the same trip asked twice (page + server) is fetched once

async function roadKm(from, to) {
  const key = [from.lat, from.lng, to.lat, to.lng].map((n) => Number(n).toFixed(5)).join(",");
  if (cache.has(key)) return cache.get(key);
  try {
    const url = `${OSRM}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=false`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { "User-Agent": "WashTrack/2.0 (Fronia Laundry)" } });
    const d = await res.json();
    if (d.code === "Ok" && d.routes && d.routes[0]) {
      const km = Math.round(d.routes[0].distance / 10) / 100;
      if (cache.size > 500) cache.clear();
      cache.set(key, km);
      return km;
    }
  } catch (err) {
    console.log("[route] couldn't reach the route service, using the estimate:", err.message);
  }
  return null;
}

const CATEGORIES = ["Employee salaries", "Staff purchases", "Machine maintenance",
  "Cleaning & laundry supplies", "Utilities", "Other"];
const RETURN_REASONS = ["Stain still on garment", "Wrong items delivered", "Item damaged in transit",
  "Customer not satisfied with cleaning", "Other"];
// customer complaints (Customer Complaints page). The online form (complaint-page/) uses the same list.
const COMPLAINT_PROBLEMS = ["Stain still on garment", "Missing or wrong item", "Item damaged",
  "Not satisfied with cleaning", "Late", "Other"];
const SHOP = "Fronia Laundry";
// "P" in SMS and history (plain text everywhere); "₱" in messages shown on the pages
const peso = (n) => "P" + Number(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pesoSign = (n) => "₱" + Math.round(Number(n)).toLocaleString("en-PH");

// ---------- dates in the PC's local time (Philippines) ----------
const pad = (n) => String(n).padStart(2, "0");
function isoOf(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
function todayISO() { return isoOf(new Date()); }
function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  return isoOf(new Date(y, m - 1, d + n));
}
function nowTime() { const d = new Date(); return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
const ymd = (iso) => iso.slice(2).replace(/-/g, "");      // 2026-10-24 -> 261024

// =====================================================================
// Everything the pages need when they open (depends on the role)
// =====================================================================
async function bootstrap(user) {
  const r = await repo();
  const today = todayISO();
  const isAdmin = user.role === "Admin";
  const from = isAdmin ? (new Date().getFullYear() - 1) + "-01-01" : addDays(today, -60);

  const [priceList, settings, staff, tx, exp, appt, inc, accounts, myPhoto, photos, cmp] = await Promise.all([
    r.priceList(), r.getSettings(), r.listStaff(),
    r.transactionsSince(from, isAdmin ? { includeDeleted: true } : { orNotReleased: true }),
    isAdmin ? r.expensesSince(from) : Promise.resolve([]),
    r.appointmentsBetween(addDays(today, -30), addDays(today, 60)),
    r.incidentsSince(isAdmin ? from : addDays(today, -60)),
    isAdmin ? r.listUsers() : Promise.resolve([]),
    r.photoVersion(user.id).catch(() => null),         // no photo yet (or the database update isn't done yet)
    isAdmin ? r.photoVersions().catch(() => ({})) : Promise.resolve({}),  // the Admin also sees the Cashier's photo
    r.complaintsSince(from).catch(() => null)          // null = the database update (part 6) isn't done yet
  ]);
  return {
    settings: {
      shop: SHOP, ...priceList, ...settings, staff: staff.filter((s) => s.active).map((s) => s.name),
      categories: CATEGORIES, returnReasons: RETURN_REASONS, complaintProblems: COMPLAINT_PROBLEMS
    },
    staffList: staff, accounts: accounts.map((a) => ({ ...a, photo: photos[a.id] || null })), tx, exp, appt, inc, myPhoto,
    cmp: cmp || [], cmpReady: cmp !== null
  };
}

// =====================================================================
// Profile photo (each person's own picture, top right). The page makes it a
// small square picture first; the server checks it really is a JPG, PNG or WebP.
// =====================================================================
const PHOTO_MAX = 80 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PHOTO_UPDATE = "Profile photos need a small database update. Open server/database/update-2026-11.sql " +
  "in SQL Server Management Studio, press Execute (F5), then try again.";

function readPhoto(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl || ""));
  if (!m) throw new AppError(400, "Choose a JPG, PNG or WebP picture.");
  const bytes = Buffer.from(m[2], "base64");
  const real = m[1] === "jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : m[1] === "png" ? bytes.subarray(0, 8).equals(PNG_SIGNATURE)
    : bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";
  if (!real) throw new AppError(400, "That file isn't a picture.");
  if (bytes.length > PHOTO_MAX) throw new AppError(413, "The picture is too big. Choose a smaller one.");
  return { type: "image/" + m[1], bytes };
}
async function photoDb(work) {
  try {
    return await work();
  } catch (err) {
    if (/Invalid object name 'user_photos'/i.test(err.message || "")) throw new AppError(503, PHOTO_UPDATE);
    throw err;
  }
}
// your own photo; the Admin may also see another account's photo (the Cashier's, on My Account)
async function getPhoto(user, targetInput) {
  const target = targetInput === undefined || targetInput === "" ? user.id : Number(targetInput);
  if (!Number.isInteger(target) || target < 1) throw new AppError(400, "Unknown account.");
  if (target !== user.id && user.role !== "Admin") throw new AppError(403, "Only the Admin account can see other accounts' photos.");
  const r = await repo();
  return photoDb(() => r.getPhoto(target));
}
// which photo each account has now (the page checks this to update pictures by itself)
async function photoVersions(user) {
  const r = await repo();
  const all = await photoDb(() => r.photoVersions());
  if (user.role === "Admin") return { photos: all };
  return { photos: all[user.id] ? { [user.id]: all[user.id] } : {} };
}
async function savePhoto(user, dataUrl) {
  const p = readPhoto(dataUrl);
  const r = await repo();
  await photoDb(() => r.savePhoto(user.id, p.type, p.bytes));
  return { photo: await r.photoVersion(user.id) };
}
async function deletePhoto(user) {
  const r = await repo();
  await photoDb(() => r.deletePhoto(user.id));
  return { photo: null };
}

// =====================================================================
// Reading and checking an order form (used for new orders and edits)
// Every field must be filled - all problems are listed at once.
// =====================================================================
async function readOrder(input, priceList, settings) {
  const errors = [];
  const add = (msg) => { if (msg) errors.push(msg); };

  const customer = Rules.cleanSpaces(input.customer);
  add(Rules.checkPersonName(customer, "Customer name"));
  const phone = Rules.cleanPhone(input.phone);
  add(Rules.checkPhone(phone));

  const service = String(input.service || "");
  if (!priceList.prices[service]) add("Choose a service.");

  const unit = priceList.prices[service] ? priceList.prices[service].unit : "kg";
  const qty = Number(input.qty), hanger = Number(input.hanger), steam = Number(input.steam);
  add(Rules.checkQty(input.qty, unit));
  const pieces = unit === "pc" && Number.isInteger(qty) && qty > 0 ? qty : 0;      // dry cleaning: add-ons can't be more than the pieces
  add(Rules.checkCount(input.hanger, "hanger", "coat hangers", pieces));
  add(Rules.checkCount(input.steam, "steam", "steam pressing pieces", pieces));

  if (input.rush !== true && input.rush !== false) add("Choose if it's a rush order (Yes or No).");
  const fulfil = input.fulfil;
  if (fulfil !== "Pickup at shop" && fulfil !== "Home delivery") add("Choose how the customer gets the laundry back.");
  if (!["Unpaid", "Cash", "GCash"].includes(input.payment)) add("Choose the payment: Not yet paid, Cash or GCash.");

  const order = {
    customer, phone, service, qty, hanger, steam, rush: input.rush === true, fulfil,
    payment: input.payment === "Cash" || input.payment === "GCash" ? input.payment : null,
    address: null, landmark: null, lat: null, lng: null, distanceKm: null, deliveryFee: 0,
    staff: Rules.cleanSpaces(input.staff)
  };

  if (fulfil === "Home delivery") {
    // real road distance from the shop (falls back to an estimate if the route service is offline)
    const valid = isFinite(Number(input.lat)) && isFinite(Number(input.lng)) && input.lat !== null && input.lng !== null;
    const road = valid ? await roadKm({ lat: settings.shop_lat, lng: settings.shop_lng }, { lat: Number(input.lat), lng: Number(input.lng) }) : null;
    const quote = Rules.deliveryQuote(settings, input.lat, input.lng, road);
    if (!quote.ok) add(quote.error);
    else { order.lat = Number(Number(input.lat).toFixed(6)); order.lng = Number(Number(input.lng).toFixed(6)); order.distanceKm = quote.km; order.deliveryFee = quote.fee; }
    order.address = Rules.cleanSpaces(input.address);
    add(Rules.checkText(order.address, "Delivery address", { max: 250 }));
    order.landmark = Rules.cleanSpaces(input.landmark);
    add(Rules.checkText(order.landmark, "House no. / street / landmark", { max: 150 }));
  }

  if (errors.length) throw new AppError(400, errors.join(" "));
  order.money = Rules.computeBill(priceList, order, order.deliveryFee);
  return order;
}

async function staffIdOrError(r, name) {
  if (!name) return null;
  const id = await r.staffIdByName(name);
  if (id === undefined) throw new AppError(400, "That delivery staff member doesn't exist.");
  return id;
}

async function mustGetTx(r, id, opts = {}) {
  const t = await r.getTx(id);
  if (!t) throw new AppError(404, "Order " + id + " was not found.");
  if (t.deleted && !opts.allowDeleted) throw new AppError(409, "Order " + id + " was deleted.");
  return t;
}

// =====================================================================
// Transactions
// =====================================================================
async function createTransaction(input, user) {
  const r0 = await repo();
  const [priceList, settings] = await Promise.all([r0.priceList(), r0.getSettings()]);
  const o = await readOrder(input, priceList, settings);
  const today = todayISO();
  const apptId = Rules.cleanSpaces(input.apptId).slice(0, 20);

  return withTransaction(async (r) => {
    const staffId = o.fulfil === "Home delivery" ? await staffIdOrError(r, o.staff) : null;
    const customerId = await r.upsertCustomer(o.customer, o.phone,
      o.fulfil === "Home delivery" ? (o.landmark + ", " + o.address).slice(0, 250) : null);
    const id = await r.nextId("tx", "FL-" + ymd(today) + "-");
    await r.insertTransaction({
      id, customerId, date: today, time: nowTime(), service: o.service, qty: o.qty,
      hanger: o.hanger, steam: o.steam, rush: o.rush,
      base: o.money.base, addons: o.money.addons, rushFee: o.money.rush, deliveryFee: o.money.delivery, total: o.money.total,
      payment: o.payment, fulfil: o.fulfil, address: o.address, landmark: o.landmark,
      lat: o.lat, lng: o.lng, distanceKm: o.distanceKm, userId: user.id
    });
    if (o.fulfil === "Home delivery") await r.insertDelivery(id, staffId);
    await r.insertLog(id, "Created", `Total ${peso(o.money.total)} (service ${peso(o.money.base)}, add-ons ${peso(o.money.addons)}, rush ${peso(o.money.rush)}, delivery ${peso(o.money.delivery)})` +
      (o.payment ? `. Paid by ${o.payment}` : ". Not yet paid"), user.id);

    let appt = null;
    if (apptId) {
      const a = await r.getAppt(apptId);
      if (a && a.status === "Booked") {
        await r.updateAppointment(apptId, { status: "Done", txId: id });
        appt = await r.getAppt(apptId);
      }
    }
    return { tx: await r.getTx(id), appt };
  });
}

// Admin only: change an order. Totals and the delivery fee are computed again.
async function editTransaction(id, input, user) {
  const r0 = await repo();
  const [priceList, settings] = await Promise.all([r0.priceList(), r0.getSettings()]);
  const o = await readOrder(input, priceList, settings);

  return withTransaction(async (r) => {
    const t = await mustGetTx(r, id);
    const d = t.delivery;

    // delivery <-> pickup changes are only allowed before the order goes out
    if (t.fulfil !== o.fulfil) {
      if (t.status === "Released") throw new AppError(409, "This order was already released, so pickup/delivery can't be changed.");
      if (d && (d.status === "In transit" || d.status === "Delivered")) throw new AppError(409, "The delivery is already on the way. Change it after it comes back.");
    }
    const staffId = o.fulfil === "Home delivery" ? await staffIdOrError(r, o.staff) : null;
    const customerId = await r.upsertCustomer(o.customer, o.phone,
      o.fulfil === "Home delivery" ? (o.landmark + ", " + o.address).slice(0, 250) : null);

    // list what changed, for the history
    const changes = [];
    const show = (v) => (v === null || v === undefined || v === "" ? "-" : v);
    const note = (label, before, after) => { if (String(show(before)) !== String(show(after))) changes.push(`${label}: ${show(before)} -> ${show(after)}`); };
    note("customer", t.customer, o.customer);
    note("phone", t.phone, o.phone);
    note("service", t.service, o.service);
    note("qty", t.qty, o.qty);
    note("hangers", t.hanger, o.hanger);
    note("steam", t.steam, o.steam);
    note("rush", t.rush ? "Yes" : "No", o.rush ? "Yes" : "No");
    note("return by", t.fulfil, o.fulfil);
    note("address", t.address, o.address || "");
    note("landmark", t.landmark, o.landmark || "");
    note("payment", t.payment || "Unpaid", o.payment || "Unpaid");
    note("total", peso(t.total), peso(o.money.total));
    if (d && o.fulfil === "Home delivery") note("delivery staff", d.staff, o.staff);
    if (!changes.length) throw new AppError(400, "Nothing was changed.");

    await r.updateTransaction(id, {
      customerId, service: o.service, qty: o.qty, hanger: o.hanger, steam: o.steam, rush: o.rush,
      base: o.money.base, addons: o.money.addons, rushFee: o.money.rush, deliveryFee: o.money.delivery, total: o.money.total,
      payment: o.payment, fulfil: o.fulfil, address: o.address, landmark: o.landmark,
      lat: o.lat, lng: o.lng, distanceKm: o.distanceKm, updatedBy: user.id
    });
    if (o.fulfil === "Home delivery" && !d) await r.insertDelivery(id, staffId);
    else if (o.fulfil === "Home delivery" && d && (d.status === "Pending" || d.status === "Returned")) await r.updateDelivery(id, { staffId });
    else if (o.fulfil !== "Home delivery" && d) await r.deleteDelivery(id);

    await r.insertLog(id, "Edited", changes.join("; "), user.id);
    return { tx: await r.getTx(id) };
  });
}

// Admin only: deleted orders are kept (marked deleted) and left out of all totals and reports
async function deleteTransaction(id, reasonInput, user) {
  const reason = Rules.cleanSpaces(reasonInput);
  const err = Rules.checkText(reason, "Reason", { min: 5, max: 200 });
  if (err) throw new AppError(400, err);
  return withTransaction(async (r) => {
    const t = await mustGetTx(r, id);
    if (t.delivery && t.delivery.status === "In transit") throw new AppError(409, "This order is out for delivery. Wait until it comes back before deleting it.");
    await r.softDeleteTransaction(id, user.id, reason);
    await r.insertLog(id, "Deleted", "Reason: " + reason, user.id);
    return { tx: await r.getTx(id) };
  });
}

async function transactionHistory(id) {
  const r = await repo();
  await mustGetTx(r, id, { allowDeleted: true });
  return { log: await r.txLog(id) };
}

// Pending -> In progress -> Finished (Finished also texts the customer)
async function advanceOrder(id, user) {
  const result = await withTransaction(async (r) => {
    const t = await mustGetTx(r, id);
    if (t.status === "Pending") {
      await r.updateTransaction(id, { status: "In progress" });
      await r.insertLog(id, "Status", "Pending -> In progress", user.id);
      return { tx: await r.getTx(id) };
    }
    if (t.status !== "In progress") throw new AppError(409, id + " is already " + t.status.toLowerCase() + ".");

    await r.updateTransaction(id, { status: "Finished", smsSent: true });
    if (t.delivery && t.delivery.status === "Returned") await r.updateDelivery(id, { status: "Pending" });
    await r.insertLog(id, "Status", "In progress -> Finished (SMS sent to customer)", user.id);
    const first = t.customer.split(" ")[0];
    const message = "Hi " + first + "! Your laundry (" + id + ") is ready" +
      (t.delivery ? " and will be delivered soon." : " for pickup at " + SHOP + ".") +
      " Total: " + peso(t.total) + (t.payment ? " (paid)." : ".") + " Thank you! - " + SHOP;
    const smsId = await r.insertSms(id, t.phone, message);
    return { tx: await r.getTx(id), sms: { id: smsId, phone: t.phone, message } };
  });

  if (result.sms) {                                    // sent after the order is saved
    const sent = await sendSms(result.sms.phone, result.sms.message);
    await (await repo()).setSmsStatus(result.sms.id, sent.status);
    result.sms.status = sent.status;
  }
  return result;
}

// customer picked it up at the shop
async function claimOrder(id, user) {
  const result = await withTransaction(async (r) => {
    const t = await mustGetTx(r, id);
    if (t.delivery) throw new AppError(409, "This is a delivery order. Use the Deliveries page.");
    if (t.status !== "Finished") throw new AppError(409, "Only Finished orders can be claimed.");
    if (!t.payment) throw new AppError(409, "Record the payment first (Cash or GCash).");
    await r.updateTransaction(id, { status: "Released", releasedOn: todayISO() });
    await r.insertLog(id, "Status", "Finished -> Claimed by the customer", user.id);
    return { tx: await r.getTx(id), sms: await thankYouText(r, t) };
  });
  return sendQueuedSms(result);
}

async function recordPayment(id, method, user) {
  if (method !== "Cash" && method !== "GCash") throw new AppError(400, "Payment must be Cash or GCash.");
  return withTransaction(async (r) => {
    const t = await mustGetTx(r, id);
    if (t.payment) throw new AppError(409, id + " is already paid (" + t.payment + ").");
    await r.updateTransaction(id, { payment: method });
    await r.insertLog(id, "Payment", `Paid ${peso(t.total)} by ${method}`, user.id);
    return { tx: await r.getTx(id) };
  });
}

// =====================================================================
// Deliveries
// =====================================================================
async function mustGetDelivery(r, id) {
  const t = await mustGetTx(r, id);
  if (!t.delivery) throw new AppError(409, id + " is not a delivery order.");
  return t;
}

async function assignDelivery(id, staffName, user) {
  return withTransaction(async (r) => {
    const t = await mustGetDelivery(r, id);
    if (t.delivery.status !== "Pending" && t.delivery.status !== "Returned") {
      throw new AppError(409, "Staff can only be changed before the order is sent out.");
    }
    const staffId = await staffIdOrError(r, Rules.cleanSpaces(staffName));
    await r.updateDelivery(id, { staffId });
    await r.insertLog(id, "Delivery", "Assigned to " + (staffName || "nobody"), user.id);
    return { tx: await r.getTx(id) };
  });
}

async function sendOut(id, user) {
  return withTransaction(async (r) => {
    const t = await mustGetDelivery(r, id);
    if (t.status !== "Finished" || t.delivery.status !== "Pending") throw new AppError(409, "Only Finished orders can be sent out.");
    if (!t.delivery.staff) throw new AppError(409, "Assign a delivery staff member first.");
    await r.updateDelivery(id, { status: "In transit" });
    await r.insertLog(id, "Delivery", "Out for delivery with " + t.delivery.staff, user.id);
    return { tx: await r.getTx(id) };
  });
}

async function markDelivered(id, method, user) {
  const result = await withTransaction(async (r) => {
    const t = await mustGetDelivery(r, id);
    if (t.delivery.status !== "In transit") throw new AppError(409, "Only orders in transit can be marked delivered.");
    const changes = { status: "Released", releasedOn: todayISO() };
    if (!t.payment) {
      if (method !== "Cash" && method !== "GCash") throw new AppError(400, "Choose how the customer paid (Cash or GCash).");
      changes.payment = method;
    }
    await r.updateTransaction(id, changes);
    await r.updateDelivery(id, { status: "Delivered" });
    await r.resolveIncidents(id, "Re-cleaned and redelivered");
    await r.insertLog(id, "Delivery", "Delivered by " + t.delivery.staff + (changes.payment ? `, paid ${peso(t.total)} by ${changes.payment}` : ""), user.id);
    return { tx: await r.getTx(id), incidents: await r.incidentsForTx(id), sms: await thankYouText(r, t) };
  });
  return sendQueuedSms(result);
}

async function markReturned(id, reason, user) {
  if (!RETURN_REASONS.includes(reason)) throw new AppError(400, "Choose a reason for the return.");
  return withTransaction(async (r) => {
    const t = await mustGetDelivery(r, id);
    if (t.delivery.status !== "In transit") throw new AppError(409, "Only orders in transit can be returned.");
    const today = todayISO();
    const incidentId = await r.nextId("inc", "INC-" + ymd(today) + "-");
    await r.insertIncident({ id: incidentId, txId: id, date: today,
      staffId: t.delivery.staffId || null, reason });
    await r.updateTransaction(id, { status: "In progress", smsSent: false });
    await r.updateDelivery(id, { status: "Returned" });
    await r.insertLog(id, "Delivery", "Returned for re-cleaning: " + reason, user.id);
    const incident = (await r.incidentsForTx(id)).find((i) => i.id === incidentId);
    return { tx: await r.getTx(id), incident };
  });
}

// The owner talked to the customer about a returned delivery: mark that incident resolved.
// The note says what was agreed (optional); it is saved on the incident and in the order's history.
async function resolveIncident(id, noteInput, user) {
  const note = Rules.cleanSpaces(noteInput || "");
  if (note) {
    const problem = Rules.checkText(note, "Note", { min: 3, max: 200 });
    if (problem) throw new AppError(400, problem);
  }
  return withTransaction(async (r) => {
    const inc = await r.getIncident(String(id || ""));
    if (!inc) throw new AppError(404, "That incident wasn't found. Reload the page.");
    if (inc.resolved) throw new AppError(409, "This incident is already resolved.");
    const resolution = note || "Talked to the customer";
    await r.resolveIncident(inc.id, resolution);
    await r.insertLog(inc.txId, "Delivery", "Incident " + inc.id + " resolved: " + resolution, user.id);
    return { incident: await r.getIncident(inc.id) };
  });
}

// =====================================================================
// Customer complaints and feedback (Customer Complaints page)
// Three ways in, one list for the owner:
//   1. staff type in a complaint that came by phone, Messenger or walk-in (logComplaint)
//   2. and 3. the customer sends it online, from the link in the thank-you text or the QR code
//      at the counter. The online form (complaint-page/) saves it in the shop's Google Sheet,
//      and WashTrack fetches new ones every minute (syncComplaintInbox).
// The shop PC is never opened to the internet: it only asks the online inbox for new items.
// =====================================================================
const COMPLAINT_SOURCES = { "Call": "by phone", "Messenger": "on Messenger", "Walk-in": "walk-in" };
const LINK_DAYS = 7;                                       // the link in the thank-you text works for 7 days
const CMP_UPDATE = "Customer complaints need a small database update. Open server/database/update-2026-11.sql " +
  "in SQL Server Management Studio, press Execute (F5), then reload this page.";
async function cmpDb(work) {
  try {
    return await work();
  } catch (err) {
    if (/Invalid object name '(customer_complaints|complaint_links)'/i.test(err.message || "")) throw new AppError(503, CMP_UPDATE);
    throw err;
  }
}

// a complaint that came by phone, Messenger or walk-in (Cashier or Admin, on All Transactions)
async function logComplaint(txId, input, user) {
  const problem = String(input.problem || "");
  const source = String(input.source || "");
  const message = Rules.cleanSpaces(input.message || "");
  if (!COMPLAINT_PROBLEMS.includes(problem)) throw new AppError(400, "Choose what the problem is.");
  if (!COMPLAINT_SOURCES[source]) throw new AppError(400, "Choose how the customer contacted the shop.");
  if (message.length < 5) throw new AppError(400, "Write what the customer said (at least 5 characters).");
  if (message.length > 500) throw new AppError(400, "Keep what the customer said under 500 characters.");
  return cmpDb(() => withTransaction(async (r) => {
    const t = await mustGetTx(r, String(txId || ""));
    if (t.status !== "Finished" && t.status !== "Released") {
      throw new AppError(409, "Complaints can be logged for finished, claimed or delivered orders.");
    }
    const id = await r.nextId("cmp", "CMP-" + ymd(todayISO()) + "-");
    await r.insertComplaint({ id, txId: t.id, kind: "Complaint", problem, message, source, status: "Open", loggedBy: user.id });
    await r.insertLog(t.id, "Complaint", `Complaint ${id} logged (${COMPLAINT_SOURCES[source]}): ${problem}`, user.id);
    return { complaint: await r.getComplaint(id) };
  }));
}

// the owner talked to the customer: mark the complaint resolved (Admin only)
async function resolveComplaint(id, noteInput, user) {
  const note = Rules.cleanSpaces(noteInput || "");
  if (note) {
    const problem = Rules.checkText(note, "Note", { min: 3, max: 200 });
    if (problem) throw new AppError(400, problem);
  }
  return cmpDb(() => withTransaction(async (r) => {
    const c = await r.getComplaint(String(id || ""));
    if (!c) throw new AppError(404, "That complaint wasn't found. Reload the page.");
    if (c.kind !== "Complaint") throw new AppError(409, "Feedback doesn't need resolving.");
    if (c.status !== "Open") throw new AppError(409, "This complaint is already resolved.");
    const resolution = note || "Talked to the customer";
    await r.resolveComplaint(c.id, resolution, user.id);
    await r.insertLog(c.txId, "Complaint", `Complaint ${c.id} resolved: ${resolution}`, user.id);
    return { complaint: await r.getComplaint(c.id) };
  }));
}

// ---------- the online inbox (server/.env: COMPLAINT_PAGE_URL, COMPLAINT_INBOX_URL, COMPLAINT_INBOX_KEY) ----------
function inboxConfigured() {
  return !!(process.env.COMPLAINT_PAGE_URL && process.env.COMPLAINT_INBOX_URL && process.env.COMPLAINT_INBOX_KEY);
}
// fronialaundry.github.io/c/?k=K7Q2XA  (no "https://" in the text: shorter, and phones still make it a link)
function linkUrl(code) {
  let base = String(process.env.COMPLAINT_PAGE_URL || "").trim().replace(/^https?:\/\//i, "");
  if (!base.endsWith("/")) base += "/";
  return base + "?k=" + code;
}
// 6 characters, the first one a letter; no 0/O, 1/I/L, so it can be read out over the phone
const CODE_FIRST = "ABCDEFGHJKMNPQRSTUVWXYZ", CODE_REST = CODE_FIRST + "23456789";
async function newLinkCode(r) {
  for (let i = 0; i < 10; i++) {
    const b = crypto.randomBytes(6);
    let code = CODE_FIRST[b[0] % CODE_FIRST.length];
    for (let j = 1; j < 6; j++) code += CODE_REST[b[j] % CODE_REST.length];
    if (!(await r.getLinkByCode(code))) return code;
  }
  throw new Error("Couldn't make a unique feedback link code.");
}

// After pickup / delivery (same database transaction as the claim). When the online form is set up, every
// released order gets its link for 7 days, so the customer can also use the form from the QR code at the
// counter (order number + mobile number). The thank-you TEXT with the link is only sent when the owner
// switched it on in Settings; one link and one text per order. The text is sent after saving (sendQueuedSms).
async function thankYouText(r, t) {
  if (!inboxConfigured()) return null;
  const settings = await r.getSettings();
  if (settings.feedback_sms === undefined) return null;    // the database update (part 6) isn't done yet
  if (await r.getLink(t.id)) return null;                  // this order already has its link (and text)
  const code = await newLinkCode(r);
  await r.insertLink(t.id, code, addDays(todayISO(), LINK_DAYS));
  if (settings.feedback_sms !== 1) return null;            // the text is switched off
  const message = `Thank you for choosing ${SHOP}! Feedback or problem with ${t.id}? ${linkUrl(code)}`;
  const smsId = await r.insertSms(t.id, t.phone, message);
  return { id: smsId, phone: t.phone, message };
}
async function sendQueuedSms(result) {
  if (result && result.sms) {
    try {
      const sent = await sendSms(result.sms.phone, result.sms.message);
      await (await repo()).setSmsStatus(result.sms.id, sent.status);
      result.sms.status = sent.status;
    } catch (err) {
      console.error("[sms] the thank-you text couldn't be sent:", err.message);
      result.sms.status = "failed";
    }
  }
  return result;
}

// Settings > Customer feedback link: the switch for the thank-you text (Admin only)
async function setFeedbackSms(on, user) {
  if (on && !inboxConfigured()) {
    throw new AppError(409, "Set up the online complaint form first (complaint-page/SETUP.md), then restart the server.");
  }
  const r = await repo();
  await r.updateSetting("feedback_sms", on ? 1 : 0);
  const settings = await r.getSettings();
  if (settings.feedback_sms === undefined) throw new AppError(503, CMP_UPDATE);
  return { settings: { feedback_sms: settings.feedback_sms }, inbox: inboxStatus() };
}

// The online inbox (a Google Sheet behind a small Google Apps Script, complaint-page/Code.gs) holds, per
// link, only keyed fingerprints, the order number and the last day; never the customer's name or number.
// It keeps what the customer typed until WashTrack has saved it.
const inboxState = { lastCheck: null, lastOk: null, lastError: "", lastFound: 0, pendingAck: [] };
let inboxBusy = false;
const fingerprint = (text) => "h" + crypto.createHmac("sha256", process.env.COMPLAINT_INBOX_KEY).update(text).digest("hex");
const phoneDigits = (p) => String(p || "").replace(/\D/g, "");
function cleanCustomerText(value, max) {
  return String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^'(?=[=+\-@])/, "").slice(0, max);
}

function inboxStatus() {
  const time = (d) => (d ? d.toISOString() : null);
  return {
    configured: inboxConfigured(), pageUrl: process.env.COMPLAINT_PAGE_URL || "",
    lastCheck: time(inboxState.lastCheck), lastOk: time(inboxState.lastOk), lastError: inboxState.lastError, lastFound: inboxState.lastFound
  };
}

// one complaint or rating sent online -> the database. true = saved, false = skip it (no such link, already saved)
async function saveInboxItem(item) {
  const inboxId = String(item.id || "").slice(0, 40);
  const order = String(item.order || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
  if (!inboxId || !order) return false;
  return withTransaction(async (r) => {
    if (await r.inboxItemSaved(inboxId)) return false;
    const link = await r.getLink(order);                  // only released orders that got a link
    if (!link) return false;
    const t = await r.getTx(link.txId);
    if (!t) return false;
    const message = cleanCustomerText(item.message, 500);
    if (item.kind === "Feedback") {
      const stars = Math.min(5, Math.max(1, Math.round(Number(item.stars) || 5)));
      const id = await r.nextId("cmp", "FB-" + ymd(todayISO()) + "-");
      await r.insertComplaint({ id, txId: t.id, kind: "Feedback", stars, message: message || null, source: "Link", inboxId });
      await r.insertLog(t.id, "Feedback", `Feedback ${id}: ${stars} of 5 stars` + (message ? ` - ${message}` : ""), null);
    } else {
      const problem = COMPLAINT_PROBLEMS.includes(item.problem) ? item.problem : "Other";
      const id = await r.nextId("cmp", "CMP-" + ymd(todayISO()) + "-");
      await r.insertComplaint({ id, txId: t.id, kind: "Complaint", problem, message: message || null, source: "Link", status: "Open", inboxId });
      await r.insertLog(t.id, "Complaint", `Complaint ${id} sent online: ${problem}`, null);
    }
    await r.markLinkUsed(t.id);
    return true;
  });
}

// Every minute: tell the online inbox about new links, collect what customers sent, and confirm (ack)
// what was saved last time so the inbox deletes it. Anything not confirmed is simply sent again.
async function syncComplaintInbox() {
  if (!inboxConfigured() || inboxBusy) return inboxStatus();
  inboxBusy = true;
  try {
    const r = await repo();
    const links = await cmpDb(() => r.linksToPush());
    const ack = inboxState.pendingAck.slice();
    const body = {
      action: "sync", key: process.env.COMPLAINT_INBOX_KEY, ack,
      links: links.map((l) => ({
        lookup: fingerprint(l.code),                                            // the link: ?k=CODE
        check: fingerprint(l.code + "|" + phoneDigits(l.phone)),                // link + the right number
        orderCheck: fingerprint(l.txId.toUpperCase() + "|" + phoneDigits(l.phone)), // QR code: order no. + number
        order: l.txId, expires: Number(l.expiresOn.replace(/-/g, ""))
      }))
    };
    const res = await fetch(process.env.COMPLAINT_INBOX_URL, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body),
      redirect: "follow", signal: AbortSignal.timeout(20000)
    });
    let data;
    try { data = JSON.parse(await res.text()); } catch (e) {
      throw new Error("The online inbox didn't answer properly. Check COMPLAINT_INBOX_URL, and that the Google script is deployed for \"Anyone\".");
    }
    if (!data.ok) {
      throw new Error(data.error === "key" ? "The online inbox refused the key. COMPLAINT_INBOX_KEY in server/.env must match SHOP_KEY in the Google script."
        : "The online inbox refused the request: " + (data.error || "unknown problem") + ".");
    }
    await r.markLinksPushed(links.map((l) => l.txId));
    inboxState.pendingAck = inboxState.pendingAck.filter((id) => !ack.includes(id));
    let found = 0;
    for (const item of data.items || []) {
      try {
        if (await saveInboxItem(item)) found++;
        inboxState.pendingAck.push(String(item.id));
      } catch (err) {
        console.error("[complaints] couldn't save an item from the online inbox (will try again):", err.message);
      }
    }
    if (found) console.log(`[complaints] ${found} new from the online form.`);
    inboxState.lastOk = new Date();
    inboxState.lastError = "";
    inboxState.lastFound = found;
  } catch (err) {
    inboxState.lastError = err.name === "TimeoutError" || err.name === "AbortError"
      ? "The online inbox didn't answer in time. Check the internet connection."
      : /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN/i.test(err.message + (err.cause ? " " + err.cause.code : ""))
        ? "Can't reach the online inbox. Check the internet connection." : err.message;
  } finally {
    inboxState.lastCheck = new Date();
    inboxBusy = false;
  }
  return inboxStatus();
}

// started by server.js (not by tests): the first check after 5 seconds, then every minute
function startComplaintSync() {
  if (!inboxConfigured()) {
    console.log("  Online complaint form: not set up yet (see complaint-page/SETUP.md).");
    return;
  }
  console.log("  Online complaint form: checking for new complaints every minute.");
  setTimeout(syncComplaintInbox, 5000).unref();
  setInterval(syncComplaintInbox, 60 * 1000).unref();
}

// =====================================================================
// Appointments
// =====================================================================
async function mustGetBookedAppt(r, id) {
  const a = await r.getAppt(id);
  if (!a) throw new AppError(404, "Appointment " + id + " was not found.");
  if (a.status !== "Booked") throw new AppError(409, "This appointment is already " + a.status.toLowerCase() + ".");
  return a;
}

async function assignPickup(id, staffName) {
  return withTransaction(async (r) => {
    const a = await mustGetBookedAppt(r, id);
    if (a.type !== "Home pickup") throw new AppError(409, "Only home pickups need a staff member.");
    const staffId = await staffIdOrError(r, Rules.cleanSpaces(staffName));
    await r.updateAppointment(id, { staffId });
    return { appt: await r.getAppt(id) };
  });
}

async function cancelAppointment(id) {
  return withTransaction(async (r) => {
    await mustGetBookedAppt(r, id);
    await r.updateAppointment(id, { status: "Cancelled" });
    return { appt: await r.getAppt(id) };
  });
}

// =====================================================================
// Expenses (Admin only). "Other" must say what it was for.
// =====================================================================
async function createExpense(input, user) {
  const errors = [];
  const e = {
    date: String(input.date || ""),
    category: String(input.category || ""),
    description: Rules.cleanSpaces(input.description),
    details: Rules.cleanSpaces(input.details) || null,
    amount: Rules.round2(Number(input.amount))
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date) || e.date > todayISO()) errors.push("Choose a date that isn't in the future.");
  if (!CATEGORIES.includes(e.category)) errors.push("Choose a category.");
  const descErr = Rules.checkText(e.description, "Description", { max: 200 });
  if (descErr) errors.push(descErr);
  if (e.category === "Other") {
    const detErr = e.details ? Rules.checkText(e.details, "Details for \"Other\"", { min: 5, max: 200 }) : "Please specify what \"Other\" is for.";
    if (detErr) errors.push(detErr);
  } else e.details = null;
  if (!(e.amount > 0 && e.amount < 10000000)) errors.push("Enter an amount greater than zero.");
  if (errors.length) throw new AppError(400, errors.join(" "));

  const saved = await withTransaction(async (r) => {
    const id = await r.nextId("exp", "EX-" + ymd(e.date) + "-");
    await r.insertExpense({ id, ...e, userId: user.id });
    return { expense: await r.getExpense(id) };
  });

  // budget alert for that month
  const r = await repo();
  const s = await r.getSettings();
  const monthTotal = await r.expenseTotalForMonth(e.date.slice(0, 7) + "-01");
  if (s.expense_budget > 0) {
    const pct = Math.round((monthTotal / s.expense_budget) * 100);
    if (pct >= 100) saved.alert = `Expenses for this month are now ${pesoSign(monthTotal)}, which is over the ${pesoSign(s.expense_budget)} budget (${pct}%).`;
    else if (pct >= s.budget_warn_pct) saved.alert = `Expenses for this month are now ${pesoSign(monthTotal)}, ${pct}% of the ${pesoSign(s.expense_budget)} budget.`;
  }
  return saved;
}

// =====================================================================
// Settings (Admin only): prices, delivery fee rules, shop location, budget, target
// =====================================================================
const SETTING_LIMITS = {
  shop_lat: [4, 22, "Shop latitude"], shop_lng: [116, 127, "Shop longitude"], road_factor: [1, 3, "Road distance factor"],
  delivery_free_km: [0, 50, "Free delivery distance"], delivery_base_fee: [0, 5000, "Delivery fee"],
  delivery_base_km: [0, 50, "Distance covered by the delivery fee"], delivery_per_km: [0, 1000, "Extra fee per km"],
  delivery_max_km: [1, 100, "Farthest delivery"], expense_budget: [0, 100000000, "Monthly expense budget"],
  sales_target: [0, 100000000, "Monthly sales target"], budget_warn_pct: [10, 100, "Warning level"]
};

async function updateSettings(input, user) {
  const errors = [];
  const values = {};
  for (const [key, [min, max, label]] of Object.entries(SETTING_LIMITS)) {
    const v = Number(input[key]);
    if (input[key] === undefined || input[key] === "" || !isFinite(v) || v < min || v > max) errors.push(`${label} must be from ${min} to ${max}.`);
    else values[key] = key === "shop_lat" || key === "shop_lng" ? Number(v.toFixed(6)) : Rules.round2(v);
  }
  const r0 = await repo();
  const priceList = await r0.priceList();
  const services = input.prices || {};
  for (const name of Object.keys(priceList.prices)) {
    const p = services[name] || {};
    if (!(Number(p.rate) >= 0 && Number(p.rate) <= 10000)) errors.push(`${name} price must be from 0 to 10,000.`);
    if (!(Number(p.min) > 0 && Number(p.min) <= 100)) errors.push(`${name} minimum must be from 0 to 100.`);
  }
  for (const key of ["hanger", "steam", "rush"]) {
    if (!(Number(input[key]) >= 0 && Number(input[key]) <= 10000)) errors.push(`The ${key} fee must be from 0 to 10,000.`);
  }
  if (values.delivery_free_km > values.delivery_max_km) errors.push("Free delivery distance can't be more than the farthest delivery.");
  if (errors.length) throw new AppError(400, errors.join(" "));

  await withTransaction(async (r) => {
    for (const [key, v] of Object.entries(values)) await r.updateSetting(key, v);
    for (const name of Object.keys(priceList.prices)) await r.updateService(name, Rules.round2(services[name].rate), Rules.round2(services[name].min));
    for (const key of ["hanger", "steam", "rush"]) await r.updateFee(key, Rules.round2(input[key]));
  });
  const r = await repo();
  return { settings: { ...(await r.priceList()), ...(await r.getSettings()) } };
}

async function addStaff(input) {
  const name = Rules.cleanSpaces(input.name);
  const phone = Rules.cleanPhone(input.phone);
  const errors = [Rules.checkPersonName(name, "Staff name"), phone ? Rules.checkPhone(phone) : ""].filter(Boolean);
  if (errors.length) throw new AppError(400, errors.join(" "));
  const r = await repo();
  if (await r.staffNameTaken(name)) throw new AppError(409, "There's already a staff member with that name.");
  await r.insertStaff(name, phone);
  return { staffList: await r.listStaff() };
}

async function setStaffActive(id, active) {
  const r = await repo();
  await r.setStaffActive(Number(id), active ? 1 : 0);
  return { staffList: await r.listStaff() };
}

// ========== FEEDBACK (error reporting and suggestions) ==========
async function submitFeedback(input, user) {
  const type = String(input.type || "").trim();
  const subject = String(input.subject || "").trim();
  const message = String(input.message || "").trim();
  const page = String(input.page || "").trim().slice(0, 50);
  const browserInfo = String(input.browserInfo || "").trim().slice(0, 200);

  if (!["Bug", "Error", "Suggestion", "Other"].includes(type)) throw new AppError(400, "Invalid feedback type.");
  if (subject.length < 3 || subject.length > 150) throw new AppError(400, "Subject must be 3-150 characters.");
  if (message.length < 5 || message.length > 1000) throw new AppError(400, "Message must be 5-1000 characters.");

  const r = await repo();
  let id;
  try {
    id = await r.insertFeedback({
      userId: user.id,
      type: type,
      subject: subject,
      message: message,
      page: page || null,
      browserInfo: browserInfo || null
    });
  } catch (err) {
    console.error("Feedback insert error:", err);
    throw new AppError(500, "Failed to save feedback. Please try again.");
  }

  emailDeveloper(id, { type, subject, message, page, browserInfo }, user);
  return { ok: true, message: "Thank you for your feedback! The developer will review it soon." };
}

// The report is already saved; the email is a copy for the developer (DEVELOPER_EMAIL in .env)
function emailDeveloper(id, f, user) {
  const to = (process.env.DEVELOPER_EMAIL || "").trim();
  if (!to) return;
  const text = [
    "A new problem report was sent from the Wash Track System.",
    "",
    "Report no.: " + id,
    "Type:       " + f.type,
    "From:       " + user.name + " (" + user.role + ", " + user.email + ")",
    "Page:       " + (f.page || "not given"),
    "Sent:       " + new Date().toLocaleString("en-PH"),
    "",
    "Subject: " + f.subject,
    "",
    f.message,
    "",
    "App: " + (f.browserInfo || "unknown")
  ].join("\n");
  sendMail(to, "[Wash Track] " + f.type + ": " + f.subject.replace(/\s+/g, " "), text).catch(() => {});
}

// =====================================================================
// Notifications (the bell at the top right): every change to an order,
// newest first. Built from transaction_log, so anything logged shows up.
// =====================================================================
const pesoIn = (n) => {                     // "1,250.50" -> "₱1,250.50", "5,810.00" -> "₱5,810"
  const v = Number(String(n).replace(/,/g, ""));
  return "₱" + v.toLocaleString("en-PH", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
};
const moneyIn = (text) => {                 // first "P5,810.00" in the history -> "₱5,810"
  const m = /P([\d,]+(?:\.\d+)?)/.exec(text || "");
  return m ? pesoIn(m[1]) : "";
};
const prettyChanges = (text) => String(text || "")
  .replace(/P([\d,]+(?:\.\d+)?)/g, (s, n) => pesoIn(n))
  .replace(/ -> /g, " → ");
const sentence = (s) => String(s).replace(/[.\s]+$/, "") + ".";

function describeLog(n, user) {
  const id = "#" + n.txId, d = n.details || "";
  const byMe = n.userId === user.id;
  const by = !byMe && n.byRole ? " by the " + n.byRole : "";
  let m, kind = "info", title = n.action, text = sentence("Order " + id + (d ? ": " + prettyChanges(d) : ""));

  if (n.action === "Created") {
    const total = moneyIn(d);
    kind = "success"; title = "Transaction Saved";
    text = "Transaction " + id + (n.customer ? " for " + n.customer : "") + (total ? " (" + total + ")" : "") +
      " has been saved" + by + "." + (/Not yet paid/.test(d) ? " Not paid yet." : "");
  } else if (n.action === "Payment") {
    m = /by (\w+)$/.exec(d);
    kind = "success"; title = "Payment Received";
    text = (moneyIn(d) || "Payment") + " paid" + (m ? " by " + m[1] : "") + " for " + id + by + ".";
  } else if (n.action === "Status") {
    if (/-> In progress/.test(d)) {
      title = "Order In Progress"; text = "Order " + id + (by ? " was started" + by : " is now in progress") + ".";
    } else if (/-> Finished/.test(d)) {
      kind = "success"; title = "Order Finished";
      text = "Order " + id + " is ready." + (/SMS/.test(d) ? " SMS sent to the customer." : "");
    } else if (/Claimed/.test(d)) {
      kind = "success"; title = "Order Claimed"; text = "Order " + id + " was picked up by the customer.";
    }
  } else if (n.action === "Delivery") {
    if ((m = /^Assigned to (.+)$/.exec(d))) {
      title = "Delivery Assigned";
      text = m[1] === "nobody" ? "Delivery " + id + " has no staff assigned now." : "Delivery " + id + " was assigned to " + m[1] + by + ".";
    } else if ((m = /^Out for delivery with (.+)$/.exec(d))) {
      title = "New Delivery"; text = "Delivery " + id + " is on the way with " + m[1] + ".";
    } else if ((m = /^Delivered by ([^,]+)(, paid .+ by (\w+))?$/.exec(d))) {
      kind = "success"; title = "Order Delivered";
      text = "Delivery " + id + " was delivered by " + m[1] + "." + (m[2] ? " Paid " + moneyIn(m[2]) + " by " + m[3] + "." : "");
    } else if ((m = /^Returned for re-cleaning: (.+)$/.exec(d))) {
      kind = "warning"; title = "Delivery Returned"; text = sentence("Delivery " + id + " came back for re-cleaning: " + m[1]);
    } else if ((m = /^Incident (\S+) resolved: (.+)$/.exec(d))) {
      kind = "success"; title = "Incident Resolved";
      text = "Incident " + m[1] + " for order " + id + " was resolved" + by + ". " + sentence(m[2]);
    }
  } else if (n.action === "Edited") {
    const changes = prettyChanges(d);
    title = "Transaction Edited";
    text = "Transaction " + id + " was edited" + by + "." + (changes ? " " + sentence(changes.charAt(0).toUpperCase() + changes.slice(1)) : "");
  } else if (n.action === "Deleted") {
    kind = "warning"; title = "Transaction Deleted";
    text = "Transaction " + id + " was deleted" + by + "." + (d ? " " + sentence(d) : "");
  } else if (n.action === "Complaint") {
    const who = n.customer || "A customer";
    if ((m = /^Complaint (\S+) logged \(([^)]+)\): (.+)$/.exec(d))) {
      kind = "warning"; title = "New Complaint";
      text = who + " complained about order " + id + " " + m[2] + ": " + sentence(m[3]) + (by ? " Logged" + by + "." : "");
    } else if ((m = /^Complaint (\S+) sent online: (.+)$/.exec(d))) {
      kind = "warning"; title = "New Complaint";
      text = who + " sent a complaint about order " + id + " from the online form: " + sentence(m[2]);
    } else if ((m = /^Complaint (\S+) resolved: (.+)$/.exec(d))) {
      kind = "success"; title = "Complaint Resolved";
      text = "The complaint on order " + id + " was resolved" + by + ". " + sentence(m[2]);
    }
  } else if (n.action === "Feedback") {
    if ((m = /^Feedback (\S+): (\d) of 5 stars(?: - (.+))?$/.exec(d))) {
      kind = "success"; title = "New Feedback";
      text = (n.customer || "A customer") + " rated order " + id + " " + m[2] + " of 5 stars." + (m[3] ? " \"" + m[3] + "\"" : "");
    }
  }
  return {
    id: n.id, txId: n.txId, kind, title, text, at: n.at, ageSec: Math.max(0, n.ageSec),
    who: n.byName ? n.byName + " (" + n.byRole + ")" : "System", byMe, deleted: !!n.deleted, read: !!n.isRead
  };
}

// "read" and "deleted" are kept in two small tables made by update-2026-11.sql
const NOTIF_UPDATE = "The notifications need a small database update. Open server/database/update-2026-11.sql " +
  "in SQL Server Management Studio, press Execute (F5), then reload this page.";
async function notifDb(work) {
  try {
    return await work();
  } catch (err) {
    if (/Invalid object name 'notification_(state|marks)'/i.test(err.message || "")) throw new AppError(503, NOTIF_UPDATE);
    throw err;
  }
}
function notifId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) throw new AppError(400, "Unknown notification.");
  return id;
}

// the newest notifications for this person (limit = how many), with how many are unread
async function notifications(user, limitInput) {
  const limit = Math.min(Math.max(parseInt(limitInput, 10) || 10, 1), 100);
  const r = await repo();
  const res = await notifDb(() => r.notifications(user.id, limit));
  return { items: res.rows.map((n) => describeLog(n, user)), unread: res.unread, latestId: res.latestId };
}

async function markNotificationRead(user, idInput) {
  const id = notifId(idInput), r = await repo();
  if (!(await notifDb(() => r.setNotifState(user.id, id, "is_read")))) throw new AppError(404, "That notification doesn't exist anymore.");
  return notifDb(() => r.notifCounts(user.id));
}

// hides the notification for this person only; the order's history is kept
async function deleteNotification(user, idInput) {
  const id = notifId(idInput), r = await repo();
  if (!(await notifDb(() => r.setNotifState(user.id, id, "is_deleted")))) throw new AppError(404, "That notification doesn't exist anymore.");
  return notifDb(() => r.notifCounts(user.id));
}

// upto = the newest notification the page has shown (so one that just arrived stays unread)
async function markAllNotificationsRead(user, uptoInput) {
  const upto = /^\d{1,9}$/.test(String(uptoInput == null ? "" : uptoInput)) ? Number(uptoInput) : 2147483647;
  const r = await repo();
  await notifDb(() => r.markAllNotifRead(user.id, upto));
  return notifDb(() => r.notifCounts(user.id));
}

// The status list on All Transactions: one step forward, through the same rules as the buttons
// (Finished sends the SMS; Released needs a paid pickup order). Cancelling is done with Delete.
const NEXT_STATUS = { "Pending": "In progress", "In progress": "Finished", "Finished": "Released" };

async function updateTransactionStatus(txId, newStatus, user) {
  const t = await mustGetTx(await repo(), txId);
  if (t.status === newStatus) throw new AppError(400, txId + " is already " + newStatus + ".");
  if (NEXT_STATUS[t.status] !== newStatus) {
    throw new AppError(409, t.status === "Released" ? txId + " was already released."
      : "Orders move one step at a time: Pending → In progress → Finished → Released. " + txId + " is " + t.status + ".");
  }
  return newStatus === "Released" ? claimOrder(txId, user) : advanceOrder(txId, user);
}

module.exports = {
  CATEGORIES, RETURN_REASONS, todayISO, addDays,
  bootstrap, createTransaction, editTransaction, deleteTransaction, transactionHistory,
  advanceOrder, claimOrder, recordPayment, updateTransactionStatus,
  assignDelivery, sendOut, markDelivered, markReturned, resolveIncident,
  COMPLAINT_PROBLEMS, logComplaint, resolveComplaint, setFeedbackSms, inboxStatus, syncComplaintInbox, startComplaintSync,
  assignPickup, cancelAppointment, createExpense, updateSettings, addStaff, setStaffActive,
  submitFeedback, notifications, markNotificationRead, deleteNotification, markAllNotificationsRead,
  getPhoto, savePhoto, deletePhoto, photoVersions
};