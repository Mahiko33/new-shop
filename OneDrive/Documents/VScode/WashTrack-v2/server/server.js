// server.js - starts the Wash Track System.
// Run "npm start", then open http://localhost:3000 in the browser.
const path = require("path");
// settings come from server/.env; the desktop app passes its own file in WASHTRACK_ENV
require("dotenv").config({ path: process.env.WASHTRACK_ENV || path.join(__dirname, ".env") });
const express = require("express");
const session = require("express-session");
const auth = require("./auth");
const svc = require("./services");
const { repo } = require("./repo");
const backup = require("./backup");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";          // this PC only; HOST=0.0.0.0 lets other devices on the network connect
const ROOT = path.join(__dirname, "..");              // the main project folder
const LOGIN_PAGE = "/pages/login.html";

app.use(express.json({ limit: "100kb" }));
app.use(session({
  name: "washtrack.sid",
  secret: process.env.SESSION_SECRET || "change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", maxAge: 8 * 60 * 60 * 1000 }   // logged in for 8 hours
}));

// ---------- pages ----------
// Public: the login page, the shared rules, and the map library.
// The dashboard is only sent to someone who is logged in.
app.get("/", (req, res) => res.redirect(req.session.user ? "/pages/dashboard.html" : LOGIN_PAGE));
app.use("/pages", express.static(path.join(ROOT, "client", "pages")));
app.use("/styles", express.static(path.join(ROOT, "client", "styles")));
app.use("/scripts", express.static(path.join(ROOT, "client", "scripts")));
app.use("/images", express.static(path.join(ROOT, "client", "public", "images")));
app.use("/shared", express.static(path.join(__dirname, "shared")));
app.use("/vendor/leaflet", express.static(path.join(__dirname, "node_modules", "leaflet", "dist")));
app.use("/vendor/jspdf", express.static(path.join(__dirname, "node_modules", "jspdf", "dist")));                     // Export to PDF
app.use("/vendor/jspdf-autotable", express.static(path.join(__dirname, "node_modules", "jspdf-autotable", "dist")));

// ---------- helpers ----------
// wraps each route so errors become a clear JSON message instead of crashing the server
const route = (fn) => async (req, res) => {
  try {
    res.json(await fn(req, res));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error(err);
    const dbDown = /ConnectionError|ESOCKET|ELOGIN|ETIMEOUT|Failed to connect|Login failed/i.test(err.name + " " + err.message);
    res.status(dbDown ? 503 : 500).json({
      error: dbDown ? "Can't reach the database. Check that SQL Server is running and the settings in server/.env."
                    : "Something went wrong on the server. Check the terminal for details."
    });
  }
};

function requireLogin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Please log in again." });
  next();
}

// Admin = management; Cashier = orders and payments
function requireRole(role) {
  return (req, res, next) => {
    if (req.session.user.role !== role) return res.status(403).json({ error: "Only the " + role + " account can do this." });
    next();
  };
}
const adminOnly = requireRole("Admin");
const me = (req) => req.session.user;

// ---------- login / logout / forgot password (no login needed) ----------
// Step 1: email + password -> { needCode } (a 6-digit code is emailed). Step 2: the same + twoFaCode -> logged in.
app.post("/api/login", route(async (req) => {
  const result = await auth.login(req.body.email, req.body.password, req.body.twoFaCode);
  if (result.needCode) return result;
  // new session id on every login (prevents session fixation)
  await new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
  req.session.user = result.user;
  return { user: result.user };
}));

app.post("/api/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("washtrack.sid");
    res.json({ ok: true });
  });
});

app.post("/api/password/forgot", route((req) => auth.requestReset(req.body.email)));
app.post("/api/password/reset", route((req) => auth.resetPassword(req.body)));

// ---------- everything below needs a logged-in user ----------
app.use("/api", requireLogin);
// Says which account this browser is logged in as. One browser holds one login, so if another
// tab logs in with the other account, the page can notice and say so (data.js: checkAccount).
app.use("/api", (req, res, next) => { res.set("X-WashTrack-User", String(me(req).id)); next(); });

app.get("/api/me", (req, res) => res.json({ user: me(req) }));
app.get("/api/bootstrap", route(async (req) => ({ user: me(req), ...(await svc.bootstrap(me(req))) })));
// the bell: every change to an order (saved, paid, status, delivery, edited, deleted).
// Read / deleted is per person; deleting a notification never deletes the order's history.
app.get("/api/notifications", route((req) => svc.notifications(me(req), req.query.limit)));
app.post("/api/notifications/read-all", route((req) => svc.markAllNotificationsRead(me(req), req.body.upto)));
app.post("/api/notifications/:id/read", route((req) => svc.markNotificationRead(me(req), req.params.id)));
app.delete("/api/notifications/:id", route((req) => svc.deleteNotification(me(req), req.params.id)));

// orders and payments: Admin and Cashier
app.post("/api/transactions", route((req) => svc.createTransaction(req.body, me(req))));
app.post("/api/transactions/:id/advance", route((req) => svc.advanceOrder(req.params.id, me(req))));
app.post("/api/transactions/:id/claim", route((req) => svc.claimOrder(req.params.id, me(req))));
app.post("/api/transactions/:id/pay", route((req) => svc.recordPayment(req.params.id, req.body.method, me(req))));
app.post("/api/transactions/:id/status", route((req) => svc.updateTransactionStatus(req.params.id, req.body.status, me(req))));
app.get("/api/transactions/:id/history", route((req) => svc.transactionHistory(req.params.id)));

// edit and delete: Admin only
app.put("/api/transactions/:id", adminOnly, route((req) => svc.editTransaction(req.params.id, req.body, me(req))));
app.delete("/api/transactions/:id", adminOnly, route((req) => svc.deleteTransaction(req.params.id, req.body.reason, me(req))));

app.post("/api/deliveries/:id/assign", route((req) => svc.assignDelivery(req.params.id, req.body.staff, me(req))));
app.post("/api/deliveries/:id/send", route((req) => svc.sendOut(req.params.id, me(req))));
app.post("/api/deliveries/:id/delivered", route((req) => svc.markDelivered(req.params.id, req.body.method, me(req))));
app.post("/api/deliveries/:id/returned", route((req) => svc.markReturned(req.params.id, req.body.reason, me(req))));
// the owner talked to the customer: mark the incident resolved (Admin only)
app.post("/api/incidents/:id/resolve", adminOnly, route((req) => svc.resolveIncident(req.params.id, req.body.note, me(req))));

// customer complaints and feedback: anyone logs a complaint that came by phone / Messenger / walk-in;
// only the Admin resolves them and manages the online complaint form
app.post("/api/transactions/:id/complaints", route((req) => svc.logComplaint(req.params.id, req.body, me(req))));
app.post("/api/complaints/:id/resolve", adminOnly, route((req) => svc.resolveComplaint(req.params.id, req.body.note, me(req))));
app.get("/api/complaints/inbox", adminOnly, route(() => ({ inbox: svc.inboxStatus() })));
app.post("/api/complaints/inbox/check", adminOnly, route(async () => ({ inbox: await svc.syncComplaintInbox() })));
app.put("/api/complaints/link-setting", adminOnly, route((req) => svc.setFeedbackSms(req.body.on === true, me(req))));

app.post("/api/appointments/:id/assign", route((req) => svc.assignPickup(req.params.id, req.body.staff)));
app.post("/api/appointments/:id/cancel", route((req) => svc.cancelAppointment(req.params.id)));

// management: Admin only
app.post("/api/expenses", adminOnly, route((req) => svc.createExpense(req.body, me(req))));
app.put("/api/settings", adminOnly, route((req) => svc.updateSettings(req.body, me(req))));
app.post("/api/staff", adminOnly, route((req) => svc.addStaff(req.body)));
app.post("/api/staff/:id/active", adminOnly, route((req) => svc.setStaffActive(req.params.id, req.body.active === true)));

// security: Admin only
app.get("/api/security-log", adminOnly, route(async () => {
  const r = await repo();
  const logs = await r.getSecurityLog(30);
  return { logs };
}));

// accounts: your own; the Admin can also manage the Cashier account
async function refreshSession(req, result) {
  if (result.user && result.user.id === me(req).id) req.session.user = result.user;
  return result;
}
app.post("/api/account/name", route(async (req) => refreshSession(req, await auth.renameAccount(me(req), req.body))));
app.post("/api/account/password/request", route((req) => auth.requestPasswordChange(me(req), req.body)));
app.post("/api/account/password/confirm", route(async (req) => refreshSession(req, await auth.confirmPasswordChange(me(req), req.body))));
app.post("/api/account/email/request", route((req) => auth.requestEmailChange(me(req), req.body)));
app.post("/api/account/email/confirm", route(async (req) => refreshSession(req, await auth.confirmEmailChange(me(req), req.body))));

// your own profile photo (top right). GET sends the picture itself; its ?v= changes whenever the photo changes.
app.get("/api/account/photo", async (req, res) => {
  try {
    const p = await svc.getPhoto(me(req), req.query.user);       // ?user=ID: the Admin viewing the Cashier's photo
    if (!p) return res.status(404).end();
    res.set({
      "Content-Type": p.content_type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": req.query.v ? "private, max-age=31536000, immutable" : "no-cache"
    });
    res.send(p.image);
  } catch (err) {
    res.status(err.status || 500).end();
  }
});
app.get("/api/account/photos", route((req) => svc.photoVersions(me(req))));
app.put("/api/account/photo", route((req) => svc.savePhoto(me(req), req.body.image)));
app.delete("/api/account/photo", route((req) => svc.deletePhoto(me(req))));

// feedback: any logged-in user can submit
app.post("/api/feedback", route((req) => svc.submitFeedback(req.body, me(req))));

// feedback: Admin can view all feedback
app.get("/api/feedback", adminOnly, route(async () => {
  const r = await repo();
  const feedback = await r.getAllFeedback();
  return { feedback };
}));

// backup: Admin only (Settings > Backup); the daily backup starts in start()
app.get("/api/backup", adminOnly, route(() => backup.status()));
app.post("/api/backup", adminOnly, route(() => backup.backupNow()));

app.use("/api", (req, res) => res.status(404).json({ error: "Unknown API address." }));

// ---------- start ----------
function start() {
  return new Promise((resolve, reject) => {
    const server = app.listen(PORT, HOST, () => {
      console.log(`Wash Track System is running: http://localhost:${PORT}`);
      if (!process.env.SMTP_HOST) console.log("  Emails (verification codes) will be printed here, because SMTP is not set in .env.");
      if (!process.env.SEMAPHORE_API_KEY) console.log("  SMS will be printed here, because SEMAPHORE_API_KEY is not set in .env.");
      if (!process.env.DEVELOPER_EMAIL) console.log("  Problem reports are saved in the database only, because DEVELOPER_EMAIL is not set in .env.");
      console.log("  Backups are saved in: " + backup.folder());
      backup.startAutoBackup();
      svc.startComplaintSync();                         // the online complaint form (if set up in .env)
      resolve(server);
    });
    server.on("error", reject);
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.error(err.code === "EADDRINUSE" ? `Port ${PORT} is already in use. Is Wash Track already running?` : err.message);
    process.exit(1);
  });
}

module.exports = { app, start, PORT };