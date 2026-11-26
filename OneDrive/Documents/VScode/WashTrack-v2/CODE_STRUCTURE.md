# WashTrack System - Code Structure

## 📁 Project Folder Organization

```
WashTrack-v2/
├── server/                    # Node.js Backend
│   ├── server.js              # Main server entry (Express API)
│   ├── auth.js                # Login, password reset, 2FA
│   ├── services.js            # Business logic (orders, payments, deliveries)
│   ├── repo.js                # Database queries (SQL Server)
│   ├── db.js                  # Database connection pool
│   ├── main.js                # Electron app launcher (auto-starts server)
│   ├── preload.js             # Electron security layer
│   ├── shared/
│   │   └── rules.js           # Validation rules (email, phone, password)
│   ├── services/
│   │   ├── mailer.js          # Email sending (Gmail SMTP)
│   │   └── sms.js             # SMS sending (Semaphore API)
│   ├── database/
│   │   ├── schema.sql         # Database tables & structure
│   │   └── seed.js            # Sample data for testing
│   └── package.json           # Node dependencies
│
├── client/                    # Frontend (Windows Desktop App)
│   ├── pages/
│   │   ├── login.html         # Login & password reset page
│   │   └── dashboard.html     # Main app (all pages in one)
│   ├── scripts/
│   │   ├── utils/
│   │   │   └── data.js        # API calls & global data
│   │   ├── auth/
│   │   │   └── login.js       # Login form handling
│   │   └── dashboard/
│   │       ├── app.js         # Page switching & main logic
│   │       ├── pages.js       # Render all pages (transactions, records, etc)
│   │       ├── settings.js    # Admin settings, feedback, security log
│   │       ├── pdf.js         # Export to PDF
│   │       └── map.js         # Google Maps integration
│   ├── styles/
│   │   └── *.css              # Styling
│   └── public/
│       └── images/            # App images
│
├── main.js                    # Electron app entry point
├── package.json               # App dependencies & build config
└── dist/                      # Built Windows installer & portable app
    └── Wash Track Setup 1.0.0.exe
```

---

## 🔄 How It Works

### **1. User Opens App**
```
User clicks: Wash Track Setup.exe
         ↓
main.js starts Node.js server (auto, in background)
         ↓
Server connects to SQL Server database
         ↓
Electron window opens → http://localhost:3000/pages/login.html
```

### **2. Login Flow**
```
login.html (form)
    ↓
login.js (validate & submit)
    ↓
api("POST", "/api/login") → server.js
    ↓
auth.js (check password)
    ↓
Create session → redirect to dashboard
```

### **3. Transaction Flow**
```
User creates order in dashboard.html
    ↓
pages.js (validate form)
    ↓
api("POST", "/api/transactions") → server.js
    ↓
services.js (calculate totals, validate)
    ↓
repo.js (insert into database)
    ↓
Send SMS via services/sms.js
    ↓
Return updated data → pages.js refreshes UI
```

---

## 📊 Database (SQL Server)

**Main Tables:**
- `users` - Admin & Cashier login accounts
- `customers` - Customer names & phone numbers
- `transactions` - Orders (Wash & fold, Dry cleaning, etc)
- `deliveries` - Home delivery details
- `appointments` - Online booking
- `expenses` - Shop expenses
- `incidents` - Delivery issues
- `feedback` - User feedback & bug reports
- `security_log` - Password resets, logins
- `services` - Price list (Wash & fold, Dry cleaning)
- `fees` - Add-ons (hanger, steam, rush)

---

## 🎯 Key Features & Where They're Built

| Feature | Frontend | Backend | Database |
|---------|----------|---------|----------|
| **Login & 2FA** | login.js | auth.js | users, verification_codes |
| **New Order** | pages.js | services.js | customers, transactions |
| **Change Status** | pages.js | services.js, repo.js | transactions, transaction_log |
| **SMS Notification** | — | services.js, sms.js | sms_log |
| **Delivery Assignment** | pages.js | services.js | deliveries |
| **Expenses** | pages.js | services.js | expenses |
| **User Feedback** | settings.js | services.js | feedback |
| **Security Log** | settings.js | repo.js | security_log |
| **Password Reset** | login.js | auth.js, mailer.js | verification_codes |

---

## 🔐 Security Layers

1. **Session-based login** - Cookie stored only on client PC
2. **Password hashing** - bcrypt (never stored plain text)
3. **2FA via email** - 6-digit code, 10-minute expiry
4. **Role-based access** - Admin vs Cashier permissions
5. **SQL injection protection** - Parameterized queries
6. **HTTPS ready** - Use with SSL certificate on production

---

## 📱 API Endpoints (Backend)

**Public (no login needed):**
- `POST /api/login` - Login with email & password
- `POST /api/login/request-2fa` - Request 2FA code
- `POST /api/password/forgot` - Request password reset
- `POST /api/password/reset` - Reset with code

**Protected (login required):**
- `GET /api/bootstrap` - Load all data on startup
- `POST /api/transactions` - Create new order
- `POST /api/transactions/:id/status` - Change order status
- `GET /api/transactions/:id/history` - Order history
- `POST /api/deliveries/:id/send` - Mark out for delivery
- `GET /api/feedback` - View user feedback (Admin only)
- `GET /api/security-log` - View security events (Admin only)

---

## 🚀 Deployment

### **For Client (Standalone Windows App):**
1. Extract ZIP
2. Run `Wash Track Setup 1.0.0.exe`
3. Click "Install"
4. Done! App launches automatically

### **Requirements:**
- Windows 10 or higher
- Internet connection (for SMS & email)
- SQL Server database (local or cloud)

---

## 📝 Configuration

**Key Files:**
- `.env` - Database connection, email settings, SMS API key
- `package.json` - Version, dependencies, build config
- `schema.sql` - Database structure

**To deploy:**
1. Update `.env` with your database & email credentials
2. Run `npm run build` to create installer
3. Send ZIP to client

---

## ✅ Testing Checklist

- [ ] Login works
- [ ] 2FA email receives code
- [ ] Create transaction
- [ ] Change order status
- [ ] SMS sends (Semaphore API)
- [ ] Export to PDF
- [ ] Admin can view feedback
- [ ] Admin can view security log
- [ ] Password reset works
- [ ] Logout works

---

**All code is clean, organized, and ready for production deployment!** 🎉
