// server.js - starts the Wash Track System.
// Run "npm start", then open http://localhost:3000 in the browser.
require("dotenv").config();
const path = require("path");
const express = require("express");
const session = require("express-session");
const auth = require("./auth");
const svc = require("./services");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ROOT = path.join(__dirname, "..");              // the main project folder
const LOGIN_PAGE = "/Login%20form/login.html";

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
app.get("/", (req, res) => res.redirect(req.session.user ? "/Dashboard/dashboard.html" : LOGIN_PAGE));
app.use("/Login%20form", express.static(path.join(ROOT, "Login form")));
app.use("/shared", express.static(path.join(__dirname, "shared")));
app.use("/vendor/leaflet", express.static(path.join(__dirname, "node_modules", "leaflet", "dist")));
app.use("/vendor/jspdf", express.static(path.join(__dirname, "node_modules", "jspdf", "dist")));                     // Export to PDF
app.use("/vendor/jspdf-autotable", express.static(path.join(__dirname, "node_modules", "jspdf-autotable", "dist")));
app.use("/Dashboard", (req, res, next) => {
  if (!req.session.user) return res.redirect(LOGIN_PAGE);
  next();
}, express.static(path.join(ROOT, "Dashboard")));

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
app.post("/api/login", route(async (req) => {
  const user = await auth.login(req.body.email, req.body.password);
  // new session id on every login (prevents session fixation)
  await new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
  req.session.user = user;
  return { user };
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

app.get("/api/me", (req, res) => res.json({ user: me(req) }));
app.get("/api/bootstrap", route(async (req) => ({ user: me(req), ...(await svc.bootstrap(me(req))) })));

// orders and payments: Admin and Cashier
app.post("/api/transactions", route((req) => svc.createTransaction(req.body, me(req))));
app.post("/api/transactions/:id/advance", route((req) => svc.advanceOrder(req.params.id, me(req))));
app.post("/api/transactions/:id/claim", route((req) => svc.claimOrder(req.params.id, me(req))));
app.post("/api/transactions/:id/pay", route((req) => svc.recordPayment(req.params.id, req.body.method, me(req))));
app.get("/api/transactions/:id/history", route((req) => svc.transactionHistory(req.params.id)));

// edit and delete: Admin only
app.put("/api/transactions/:id", adminOnly, route((req) => svc.editTransaction(req.params.id, req.body, me(req))));
app.delete("/api/transactions/:id", adminOnly, route((req) => svc.deleteTransaction(req.params.id, req.body.reason, me(req))));

app.post("/api/deliveries/:id/assign", route((req) => svc.assignDelivery(req.params.id, req.body.staff, me(req))));
app.post("/api/deliveries/:id/send", route((req) => svc.sendOut(req.params.id, me(req))));
app.post("/api/deliveries/:id/delivered", route((req) => svc.markDelivered(req.params.id, req.body.method, me(req))));
app.post("/api/deliveries/:id/returned", route((req) => svc.markReturned(req.params.id, req.body.reason, me(req))));

app.post("/api/appointments/:id/assign", route((req) => svc.assignPickup(req.params.id, req.body.staff)));
app.post("/api/appointments/:id/cancel", route((req) => svc.cancelAppointment(req.params.id)));

// management: Admin only
app.post("/api/expenses", adminOnly, route((req) => svc.createExpense(req.body, me(req))));
app.put("/api/settings", adminOnly, route((req) => svc.updateSettings(req.body, me(req))));
app.post("/api/staff", adminOnly, route((req) => svc.addStaff(req.body)));
app.post("/api/staff/:id/active", adminOnly, route((req) => svc.setStaffActive(req.params.id, req.body.active === true)));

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

app.use("/api", (req, res) => res.status(404).json({ error: "Unknown API address." }));

// ---------- start ----------
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Wash Track System is running: http://localhost:${PORT}`);
    if (!process.env.SMTP_HOST) console.log("  Emails (verification codes) will be printed here, because SMTP is not set in .env.");
    if (!process.env.SEMAPHORE_API_KEY) console.log("  SMS will be printed here, because SEMAPHORE_API_KEY is not set in .env.");
  });
}

module.exports = app;