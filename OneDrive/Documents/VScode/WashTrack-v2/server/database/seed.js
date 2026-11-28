// seed.js - creates the two login accounts and (optionally) sample history.
//
//   npm run seed          -> accounts + delivery staff + about a year and a half of SAMPLE orders/expenses
//   npm run seed:users    -> accounts + delivery staff only (use this for the real shop)
//
// The accounts come from server/.env:
//   ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD, CASHIER_NAME, CASHIER_EMAIL, CASHIER_PASSWORD
// WARNING: "npm run seed" deletes all existing orders, customers and expenses first,
// so it stops if the database already has orders unless you add --force (npm run seed -- --force).
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const bcrypt = require("bcryptjs");
const { getPool } = require("../db");
const Rules = require("../shared/rules");
const { todayISO, addDays } = require("../services");

const USERS_ONLY = process.argv.includes("--users-only");
const FORCE = process.argv.includes("--force");      // required to replace a database that already has orders

const ACCOUNTS = [
  { role: "Admin", name: process.env.ADMIN_NAME, email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  { role: "Cashier", name: process.env.CASHIER_NAME, email: process.env.CASHIER_EMAIL, password: process.env.CASHIER_PASSWORD }
];
const SAMPLE_STAFF = [["Jun Reyes", "09171230001"], ["Marvin Santos", "09181230002"]];

function checkAccounts() {
  const problems = [];
  for (const a of ACCOUNTS) {
    const p = a.role.toUpperCase();
    if (!a.name || !a.email || !a.password) { problems.push(`${p}_NAME, ${p}_EMAIL and ${p}_PASSWORD are missing in server/.env`); continue; }
    a.email = a.email.trim().toLowerCase();
    const errs = [Rules.checkPersonName(a.name, "Name"), Rules.checkEmail(a.email), Rules.checkPassword(a.password, a.email)].filter(Boolean);
    errs.forEach((e) => problems.push(`${a.role}: ${e}`));
  }
  if (ACCOUNTS[0].email && ACCOUNTS[0].email === ACCOUNTS[1].email) {
    problems.push("Admin and Cashier need different emails (tip: Gmail lets you use yourname+cashier@gmail.com).");
  }
  return problems;
}

// value -> SQL text (only used for the generated sample data below)
function lit(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") return String(v);
  return "N'" + String(v).replace(/'/g, "''") + "'";
}

async function insertRows(pool, table, columns, rows) {
  for (let i = 0; i < rows.length; i += 400) {             // SQL Server allows up to 1000 rows per INSERT
    const chunk = rows.slice(i, i + 400);
    const values = chunk.map((r) => "(" + r.map(lit).join(", ") + ")").join(",\n");
    await pool.request().query(`INSERT INTO ${table} (${columns.join(", ")}) VALUES\n${values}`);
  }
}

// ---------- repeatable "random" numbers ----------
function seeded(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}
const pick = (rng, list) => list[Math.floor(rng() * list.length)];
const between = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pad = (n) => String(n).padStart(2, "0");
const ymd = (iso) => iso.slice(2).replace(/-/g, "");

async function seedAccounts(pool) {
  const ids = {};
  for (const a of ACCOUNTS) {
    const hash = await bcrypt.hash(a.password, 10);
    const existing = await pool.request().input("role", a.role).query("SELECT user_id FROM users WHERE role = @role");
    if (existing.recordset[0]) {
      ids[a.role] = existing.recordset[0].user_id;
      await pool.request().input("id", ids[a.role]).input("name", a.name).input("email", a.email).input("hash", hash)
        .query("UPDATE users SET full_name = @name, email = @email, password_hash = @hash, is_active = 1, failed_logins = 0, locked_until = NULL WHERE user_id = @id");
    } else {
      const r = await pool.request().input("name", a.name).input("email", a.email).input("hash", hash).input("role", a.role)
        .query("INSERT INTO users (full_name, email, password_hash, role) OUTPUT INSERTED.user_id VALUES (@name, @email, @hash, @role)");
      ids[a.role] = r.recordset[0].user_id;
    }
    console.log(`  ${a.role.padEnd(8)} ${a.email}`);
  }
  return ids;
}

async function seedStaff(pool) {
  for (const [name, phone] of SAMPLE_STAFF) {
    await pool.request().input("name", name).input("phone", phone).query(
      "IF NOT EXISTS (SELECT 1 FROM delivery_staff WHERE full_name = @name) INSERT INTO delivery_staff (full_name, phone) VALUES (@name, @phone)");
  }
  const rows = (await pool.request().query("SELECT staff_id, full_name FROM delivery_staff WHERE is_active = 1")).recordset;
  const ids = {};
  rows.forEach((r) => { ids[r.full_name] = r.staff_id; });
  console.log("  Delivery staff: " + Object.keys(ids).join(", "));
  return ids;
}

// a random point a few km from the shop, in a random direction
function nearShop(rng, s, maxKm) {
  const km = 0.3 + rng() * maxKm, angle = rng() * 2 * Math.PI;
  const lat = s.shop_lat + (km / 111.32) * Math.cos(angle);
  const lng = s.shop_lng + (km / (111.32 * Math.cos(s.shop_lat * Math.PI / 180))) * Math.sin(angle);
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

async function seedSampleData(pool, userIds, staffIds) {
  const services = (await pool.request().query("SELECT service_name, rate, unit, min_qty FROM services")).recordset;
  const fees = (await pool.request().query("SELECT fee_key, amount FROM fees")).recordset;
  const settingRows = (await pool.request().query("SELECT setting_key, setting_value FROM settings")).recordset;
  const priceList = { prices: {}, hanger: 0, steam: 0, rush: 0 };
  services.forEach((s) => { priceList.prices[s.service_name] = { rate: Number(s.rate), unit: s.unit, min: Number(s.min_qty) }; });
  fees.forEach((f) => { priceList[f.fee_key] = Number(f.amount); });
  const settings = {};
  settingRows.forEach((r) => { settings[r.setting_key] = Number(r.setting_value); });
  const serviceNames = Object.keys(priceList.prices);
  const washFold = serviceNames.find((s) => /wash/i.test(s)) || serviceNames[0];
  const dryClean = serviceNames.find((s) => /dry/i.test(s)) || serviceNames[serviceNames.length - 1];
  const staff = Object.keys(staffIds);
  const cashierId = userIds.Cashier, adminId = userIds.Admin;

  console.log("Removing old orders, customers and expenses...");
  // the bell's read / deleted marks belong to the old history (these tables come from update-2026-11.sql)
  await pool.request().query(
    `IF OBJECT_ID('dbo.notification_state', 'U') IS NOT NULL DELETE FROM notification_state;
     IF OBJECT_ID('dbo.notification_marks', 'U') IS NOT NULL DELETE FROM notification_marks;
     IF OBJECT_ID('dbo.complaint_links', 'U') IS NOT NULL DELETE FROM complaint_links;
     IF OBJECT_ID('dbo.customer_complaints', 'U') IS NOT NULL DELETE FROM customer_complaints;`);
  for (const t of ["transaction_log", "verification_codes", "sms_log", "incidents", "deliveries", "appointments", "transactions", "expenses", "customers"]) {
    await pool.request().query(`DELETE FROM ${t}`);
  }

  // ---------- SAMPLE customers (made-up names) ----------
  const FIRST = ["Maria", "Jose", "Ana", "Mark", "Kristine", "John", "Angelica", "Paolo", "Jasmine", "Carlo",
    "Bea", "Miguel", "Liza", "Rafael", "Joanna", "Kevin", "Camille", "Ramon", "Patricia", "Nico", "Grace", "Arnel"];
  const LAST = ["Santos", "Reyes", "Cruz", "Bautista", "Ocampo", "Garcia", "Mendoza", "Torres", "Dela Cruz",
    "Villanueva", "Ramos", "Aquino", "Castillo", "Flores", "Rivera", "Lim", "Tan", "Pascual"];
  const STREETS = ["Regalado Avenue", "Commonwealth Avenue", "Quirino Highway", "Dahlia Street", "Camaro Street", "Ruby Street", "Lagro Road", "Zabarte Road"];
  const AREAS = ["North Fairview", "West Fairview", "Fairview Park", "Greater Lagro"];
  const crng = seeded("customers");
  const customers = [];
  const used = new Set();
  while (customers.length < 120) {
    const name = pick(crng, FIRST) + " " + pick(crng, LAST);
    if (used.has(name)) continue;
    used.add(name);
    const where = nearShop(crng, settings, Math.min(7, settings.delivery_max_km / settings.road_factor - 0.5));
    customers.push({
      name, ...where,
      phone: "09" + between(crng, 15, 99) + String(between(crng, 1000000, 9999998)).padStart(7, "0"),
      address: pick(crng, STREETS) + ", " + pick(crng, AREAS) + ", Quezon City",
      landmark: "Blk " + between(crng, 1, 40) + " Lot " + between(crng, 1, 30)
    });
  }
  await insertRows(pool, "customers", ["full_name", "phone", "address"],
    customers.map((c) => [c.name, c.phone, c.landmark + ", " + c.address]));
  const idRows = (await pool.request().query("SELECT customer_id, full_name FROM customers")).recordset;
  const customerId = {};
  idRows.forEach((r) => { customerId[r.full_name] = r.customer_id; });

  // ---------- SAMPLE orders, deliveries, incidents, expenses ----------
  const today = todayISO();
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const txRows = [], dlvRows = [], incRows = [], expRows = [];
  const start = (now.getFullYear() - 1) + "-01-01";

  for (let iso = start; iso <= today; iso = addDays(iso, 1)) {
    const rng = seeded("day" + iso);
    const [y, m, d] = iso.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    const age = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - date) / 86400000);
    const count = between(rng, 9, 15) + (date.getDay() === 0 || date.getDay() === 6 ? 3 : 0);
    const times = [];
    for (let i = 0; i < count; i++) times.push(between(rng, 480, 1079));
    times.sort((a, b) => a - b);

    times.forEach((mins, i) => {
      if (age === 0 && mins > nowMin) return;
      const c = pick(rng, customers);
      const service = rng() < 0.8 ? washFold : dryClean;
      const o = {
        service,
        qty: service === washFold ? between(rng, 3, 10) : between(rng, 1, 4),
        hanger: rng() < 0.25 ? between(rng, 1, 6) : 0,
        steam: rng() < 0.2 ? between(rng, 1, 5) : 0,
        rush: rng() < 0.15
      };
      const delivery = rng() < 0.35;
      const quote = delivery ? Rules.deliveryQuote(settings, c.lat, c.lng) : null;
      const money = Rules.computeBill(priceList, o, quote && quote.ok ? quote.fee : 0);
      let status = "Released";
      if (age === 0) { const r = rng(); status = r < 0.3 ? "Pending" : r < 0.62 ? "In progress" : r < 0.9 ? "Finished" : "Released"; }
      if (age === 1 && rng() < 0.2) status = "Finished";
      const paid = status === "Released" || rng() < 0.45;
      const payment = paid ? (rng() < 0.65 ? "Cash" : "GCash") : null;
      const releasedOn = status === "Released" ? (age === 0 ? iso : addDays(iso, Math.min(age, between(rng, 1, 2)))) : null;
      const time = pad(Math.floor(mins / 60)) + ":" + pad(mins % 60);
      const paidAt = payment ? (status === "Released" ? releasedOn : iso) + " " + time : null;
      const id = "FL-" + ymd(iso) + "-" + pad(i + 1);

      txRows.push([id, customerId[c.name], iso, time, service, o.qty, o.hanger, o.steam, o.rush,
        money.base, money.addons, money.rush, money.delivery, money.total, payment, paidAt, status,
        status === "Finished" || status === "Released", releasedOn,
        delivery ? "Home delivery" : "Pickup at shop", delivery ? c.address : null, delivery ? c.landmark : null,
        delivery ? c.lat : null, delivery ? c.lng : null, delivery && quote.ok ? quote.km : null,
        rng() < 0.8 ? cashierId : adminId]);

      if (delivery) {
        let ds = "Pending";
        if (status === "Released") ds = "Delivered";
        else if (status === "Finished" && rng() < 0.45) ds = "In transit";
        const who = pick(rng, staff);
        dlvRows.push([id, staffIds[who], ds]);
        if (status === "Released" && age > 2 && rng() < 0.03) {
          incRows.push(["INC-" + ymd(iso) + "-" + pad(i + 1), id, iso, staffIds[who],
            pick(rng, ["Stain still on garment", "Wrong items delivered", "Item damaged in transit"]),
            "Re-cleaned and redelivered", true]);
        }
      }
    });

    // expenses for the day
    const erng = seeded("exp" + iso);
    let n = 0;
    const last = new Date(y, m, 0).getDate();
    const addExp = (cat, desc, amount, details) => expRows.push(["EX-" + ymd(iso) + "-" + pad(++n), iso, cat, desc, details || null, amount, adminId]);
    if (erng() < 0.8) addExp("Staff purchases", pick(erng, ["Drinking water for staff", "Plastic bags", "Tape and marker", "Prepaid load for shop phone"]), between(erng, 6, 35) * 10);
    if (d === 15 || d === last) {
      staff.forEach((s) => addExp("Employee salaries", "Half-month salary - " + s, 6500));
      addExp("Employee salaries", "Half-month salary - Counter staff", 6000);
    }
    if (d === 5) addExp("Utilities", "Electricity bill (Meralco)", between(erng, 90, 125) * 100);
    if (d === 8) addExp("Utilities", "Water bill (Maynilad)", between(erng, 24, 36) * 100);
    if (d % 7 === 2) addExp("Cleaning & laundry supplies", pick(erng, ["Detergent and fabric conditioner", "Bleach and stain remover", "Laundry bags"]), between(erng, 15, 32) * 100);
    if (erng() < 0.035) addExp("Machine maintenance", pick(erng, ["Washer repair", "Dryer belt replacement", "Steam iron repair"]), between(erng, 8, 45) * 100);
    if (d === 20) addExp("Other", "Barangay business permit", 1500, "Yearly permit renewal, paid at the barangay hall");
  }

  console.log(`Adding ${txRows.length} SAMPLE orders, ${dlvRows.length} deliveries, ${expRows.length} expenses...`);
  await insertRows(pool, "transactions", ["tx_id", "customer_id", "tx_date", "tx_time", "service_name", "qty", "hanger", "steam",
    "rush", "base_amount", "addons_amount", "rush_fee", "delivery_fee", "total", "payment", "paid_at", "status", "sms_sent",
    "released_on", "fulfil", "address", "landmark", "lat", "lng", "distance_km", "created_by"], txRows);
  await insertRows(pool, "deliveries", ["tx_id", "staff_id", "status"], dlvRows);
  if (incRows.length) await insertRows(pool, "incidents", ["incident_id", "tx_id", "incident_date", "staff_id", "reason", "resolution", "resolved"], incRows);
  await insertRows(pool, "expenses", ["expense_id", "expense_date", "category", "description", "details", "amount", "created_by"], expRows);

  // ---------- SAMPLE online appointments: 3 days back to 4 days ahead ----------
  const SLOTS = ["8:00 AM", "9:00 AM", "10:00 AM", "11:00 AM", "1:00 PM", "2:00 PM", "3:00 PM", "4:00 PM", "5:00 PM"];
  const slotMin = (s) => { const [t, ap] = s.split(" "); let [h, mm] = t.split(":").map(Number); if (ap === "PM" && h !== 12) h += 12; return h * 60 + mm; };
  const apptRows = [];
  for (let off = -3; off <= 4; off++) {
    const iso = addDays(today, off), rng = seeded("ap" + iso);
    const slots = SLOTS.slice().sort(() => rng() - 0.5).slice(0, between(rng, 3, 6)).sort((a, b) => slotMin(a) - slotMin(b));
    slots.forEach((slot, i) => {
      const c = pick(rng, customers), type = rng() < 0.55 ? "Home pickup" : "Drop-off at shop";
      const passed = off < 0 || (off === 0 && slotMin(slot) < nowMin - 60);
      const staffName = type === "Home pickup" && (off <= 0 || rng() < 0.4) ? pick(rng, staff) : null;
      const pickup = type === "Home pickup";
      apptRows.push(["AP-" + ymd(iso) + "-" + pad(i + 1), customerId[c.name], iso, slot, type,
        pickup ? c.landmark + ", " + c.address : null, pickup ? c.lat : null, pickup ? c.lng : null,
        rng() < 0.8 ? washFold : dryClean, staffName ? staffIds[staffName] : null,
        passed ? (rng() < 0.88 ? "Done" : "Cancelled") : "Booked"]);
    });
  }
  await insertRows(pool, "appointments", ["appt_id", "customer_id", "appt_date", "slot", "appt_type", "address", "lat", "lng",
    "service_name", "staff_id", "status"], apptRows);
  console.log(`Adding ${apptRows.length} SAMPLE appointments... done.`);
}

(async () => {
  const problems = checkAccounts();
  if (problems.length) {
    console.error("\nCan't create the accounts. Fix these in server/.env, then run this again:\n  - " + problems.join("\n  - "));
    console.error("\nExample (no # in passwords):\n  ADMIN_NAME=Juan Dela Cruz\n  ADMIN_EMAIL=yourname@gmail.com\n  ADMIN_PASSWORD=Admin@2026\n  CASHIER_NAME=Maria Santos\n  CASHIER_EMAIL=yourname+cashier@gmail.com\n  CASHIER_PASSWORD=Cashier@2026\n");
    process.exit(1);
  }
  try {
    const pool = await getPool();
    if (!USERS_ONLY && !FORCE) {
      const orders = (await pool.request().query("SELECT COUNT(*) AS n FROM transactions")).recordset[0].n;
      if (orders > 0) {
        console.error(`\nStopped: this database already has ${orders} orders. "npm run seed" would DELETE them and all customers and expenses.`);
        console.error('Only the accounts and staff: npm run seed:users\nReally replace everything with sample data: npm run seed -- --force\n');
        process.exit(1);
      }
    }
    console.log("Connected to SQL Server. Accounts:");
    const ids = await seedAccounts(pool);
    const staffIds = await seedStaff(pool);
    if (!USERS_ONLY) await seedSampleData(pool, ids, staffIds);
    console.log("\nAll set. Run \"npm start\" and open http://localhost:" + (process.env.PORT || 3000));
    console.log("Log in with the ADMIN_EMAIL / ADMIN_PASSWORD (or CASHIER_...) from server/.env");
    process.exit(0);
  } catch (err) {
    console.error("\nSeeding failed:", err.message);
    if (/Invalid object name|Invalid column name/i.test(err.message)) {
      console.error("The database is still the old version. Run database/schema.sql in SSMS first (File > Open > schema.sql > F5).");
    } else {
      console.error("Check that SQL Server is running, you ran database/schema.sql, and server/.env is correct.");
    }
    process.exit(1);
  }
})();
