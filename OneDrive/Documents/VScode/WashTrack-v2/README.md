# Wash Track System — Fronia Laundry (version 2)

Web-based laundry management system.
**Front end:** HTML, CSS, JavaScript · **Back end:** Node.js (Express) · **Database:** Microsoft SQL Server

```
main/
├── Login form/          login page + "Forgot password?" (login.html, login.css, login.js, designs, avatar)
├── Dashboard/
│   ├── dashboard.html   all pages of the dashboard
│   ├── dashboard.css
│   ├── data.js          talks to the server; alerts; pop-ups
│   ├── map.js           address map (Leaflet + OpenStreetMap)
│   ├── dashboard.js     status labels, charts with numbers, Dashboard page
│   ├── pages.js         Transactions, Appointments, Deliveries, Expenses, Income Reports
│   ├── settings.js      Settings and My Account
│   └── main.js          menu, who can see what, buttons, start-up
├── server/
│   ├── server.js        starts the website + API (npm start); Admin/Cashier permissions
│   ├── services.js      shop rules: totals, delivery fee, statuses, edit/delete, expenses, settings
│   ├── auth.js          login, lock after 5 wrong passwords, verification codes
│   ├── repo.js          every SQL query
│   ├── db.js            SQL Server connection (reads .env)
│   ├── sms.js           "laundry is ready" text through Semaphore
│   ├── mailer.js        emails the 6-digit verification codes
│   ├── shared/rules.js  checks used by BOTH the pages and the server (email, password, gibberish, fees)
│   ├── .env.example     settings template -> copy to .env
│   └── database/
│       ├── schema.sql   creates the database and tables (run in SSMS)
│       └── seed.js      creates the 2 accounts (+ optional sample history)
└── README.md
```

---

## Updating from version 1 (you already have SQL Server set up)

1. Replace your **Dashboard**, **Login form** and **server** folders with the ones in this zip
   (keep your old `server/.env` somewhere first).
2. In **SSMS**: File → Open → `server/database/schema.sql` → **F5**. This rebuilds the tables
   (all old records are removed).
3. Open `server/.env.example`, copy the new parts (**the 2 accounts**, and optionally email and SMS)
   into your `server/.env`. Put **your own** Gmail in `ADMIN_EMAIL` and `CASHIER_EMAIL`.
4. In the `server` folder terminal:
   ```bash
   npm install
   npm run seed
   npm start
   ```
5. Open **http://localhost:3000** and log in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env`.

---

## The two accounts

| Account | Can do |
|---|---|
| **Admin** (management) | Everything: Dashboard, Transactions (+ **edit / delete / history**), Appointments, Deliveries, **Expenses**, **Income Reports**, **Settings**, both accounts |
| **Cashier** (processing payments) | New transactions, payments, order status, Appointments, Deliveries, own account |

The server checks the role on every request, so the Cashier can't reach Admin features even by typing the address.

**Emails** must be Gmail, Yahoo or Microsoft (Outlook/Hotmail/Live). Temporary emails are rejected,
because the verification codes are sent there. **Passwords** need 8+ characters with an uppercase letter,
a lowercase letter, a number and a special character. 5 wrong passwords lock the account for 10 minutes.

**Verification codes** (6 digits, valid 10 minutes, 5 tries) are emailed for:
forgot password (login page), changing a password, and changing an email (the code goes to the new email).
Without email settings, the code is **printed in the terminal** — read it there.

---

## What's new in version 2 (from the panel and client notes)

| Note | What the system does now |
|---|---|
| 2 accounts: Admin + Cashier | Role-based menu and server permissions |
| Temporary account / Gmail / Yahoo / Microsoft | Only real providers; disposable emails rejected |
| Password: special character, verification | Password rules + emailed 6-digit code + confirm password |
| Status: pending, progress, finished | **Pending → In progress → Finished** (SMS) → Claimed / Delivered |
| Numbers on the graphs | Every bar shows its amount (dashboard and reports) |
| Separate daily, weekly, monthly, yearly | Dashboard chart and Income Reports have all four |
| Yearly reports | Yearly report with month-by-month table, export and print |
| Alert when expenses are too much / targets not met | Monthly budget and sales target in Settings; alerts on Dashboard, Expenses and Reports; warning before saving an expense |
| Pressing the numbers manually | **+ / −** buttons for kg, hangers and steam |
| No gibberish | Names, addresses, descriptions and reasons are checked ("asdf", "qwrty", "aaaa" are rejected) |
| Delivery charge if far / automatic delivery fee | Fee computed from the distance to the shop (rules in Settings) |
| Map instead of typing the address | Search or click the map; the address fills in |
| Edit and delete transactions | Admin only; totals recomputed; delete needs a reason and keeps the record; full history |
| "Other" expenses need more information | Required "please specify" field |
| Pop-up to verify before saving | Summary pop-up with **Edit details** / **Confirm and save** |
| Can't save until hangers, steam, kg are filled | Every field is required (type 0 for none) |

### Delivery fee
`distance = straight-line distance × road factor (1.3)`. Up to **1 km free**, **₱30** up to 3 km,
then **₱10 per extra km**, up to 10 km max. All of these are SAMPLE values — change them in **Settings**
and drag the "Shop" pin to the shop's exact location.

### Map
The map library is served by our server. The map pictures and the address search come from
OpenStreetMap, so they need internet. OpenStreetMap allows light use like this; the search runs only
when you press Search.

### SMS (Semaphore)
Sign up at semaphore.co, buy credits, register a **Sender Name** (Semaphore must approve it), then put
`SEMAPHORE_API_KEY` and `SEMAPHORE_SENDER` in `.env` and restart. Without a key, SMS are printed in the
terminal. Every attempt is saved in `sms_log` with its result.

### Email (verification codes)
For Gmail: turn on 2-Step Verification, create an **App password**, and set `SMTP_HOST=smtp.gmail.com`,
`SMTP_PORT=465`, `SMTP_USER`, `SMTP_PASS` in `.env`.

---

## First-time setup (new PC)
1. Install **SQL Server Express** (Basic), **SSMS**, **Node.js LTS**.
2. SSMS: right-click the server → Properties → Security → **SQL Server and Windows Authentication mode**.
3. SQL Server Configuration Manager → Protocols for SQLEXPRESS → **TCP/IP Enable** → IPAll: TCP Dynamic Ports empty,
   **TCP Port 1433** → restart **SQL Server (SQLEXPRESS)**.
4. Run `schema.sql` in SSMS, then do steps 3–5 of "Updating from version 1".

Always open the system through **http://localhost:3000** (not by double-clicking the HTML, not Live Server),
and keep the terminal open while using it.

## Troubleshooting
| Message | Fix |
|---|---|
| `Login failed for user 'washtrack_app'` | `DB_PASSWORD` in `.env` must be `WashTrack2026` (no `#`). Run `schema.sql` again. |
| `Invalid object name` / `Invalid column name` when seeding | The database is still version 1 — run `schema.sql` in SSMS. |
| Seed says the accounts are missing | Add the `ADMIN_...` and `CASHIER_...` lines to `.env`. |
| Map is grey | No internet (the map pictures come from OpenStreetMap). You can still click to place the pin. |
| "Can't reach the server" | Run `npm start` in the `server` folder. |

---

## For the paper

**Tables:** `users`, `delivery_staff`, `services`, `fees`, `settings`, `customers`, `transactions`,
`transaction_log`, `deliveries`, `appointments`, `incidents`, `expenses`, `sms_log`, `verification_codes`.

**Security:** bcrypt password hashes, parameterized SQL (no SQL injection), sessions with a new ID on
login, role checks on the server, account lock after 5 wrong passwords, codes stored as hashes,
the server recomputes every total and fee (a changed total from the browser is ignored).

### API
| Method | Address | Who |
|---|---|---|
| POST | /api/login, /api/logout | anyone |
| POST | /api/password/forgot, /api/password/reset | anyone |
| GET | /api/bootstrap | both |
| POST | /api/transactions · /:id/advance · /:id/claim · /:id/pay | both |
| GET | /api/transactions/:id/history | both |
| PUT / DELETE | /api/transactions/:id | Admin |
| POST | /api/deliveries/:id/assign · send · delivered · returned | both |
| POST | /api/appointments/:id/assign · cancel | both |
| POST | /api/expenses | Admin |
| PUT | /api/settings | Admin |
| POST | /api/staff · /api/staff/:id/active | Admin |
| POST | /api/account/name · password/request · password/confirm · email/request · email/confirm | both (Admin can manage the Cashier) |

### Not included yet
- A customer-facing online booking page (appointments are stored and managed here).
- Taxes and government contributions are not computed (record them as expenses).
- The sample orders, customers and expenses from `npm run seed` are made up for the demo.
