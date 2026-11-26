# WashTrack-v2 Project Structure

## New Organization

### `client/` - Frontend (HTML, CSS, JavaScript)
```
client/
├── pages/                 # HTML pages
│   ├── dashboard.html    # Main dashboard page
│   └── login.html        # Login page
├── styles/               # All CSS files
│   ├── dashboard.css
│   ├── login.css
│   ├── login-design.css  # Left side design
│   └── logo.css
├── scripts/              # JavaScript files organized by feature
│   ├── dashboard/        # Dashboard functionality
│   │   ├── main.js       # Main dashboard logic
│   │   ├── app.js        # App initialization
│   │   ├── pages.js      # Page management
│   │   ├── map.js        # Map features
│   │   ├── pdf.js        # PDF export
│   │   └── settings.js   # Settings page
│   ├── auth/             # Authentication
│   │   └── login.js      # Login form logic
│   └── utils/            # Shared utilities
│       └── data.js       # Data utilities
└── public/               # Static assets
    └── images/
        └── avatar.png    # User avatar image
```

### `server/` - Backend (Node.js + Express + SQL Server)
```
server/
├── server.js             # Main server file (Express app)
├── db.js                 # Database connection setup
├── repo.js               # Database queries
├── auth.js               # Authentication logic
├── services.js           # Business logic & shop rules
├── services/             # Service modules
│   ├── sms.js           # Semaphore SMS integration
│   ├── mailer.js        # Email sending
│   └── routing.js       # Road distance calculations
├── shared/               # Shared code with client
│   ├── rules.js         # Email/password validation rules
│   └── ...
├── database/             # Database scripts
│   ├── schema.sql       # Database schema
│   └── seed.js          # Seed data
├── .env                  # Environment variables (local)
├── .env.example          # Example env file
├── package.json          # Dependencies
└── node_modules/         # Installed packages
```

### `shared/` - Code Shared Between Client & Server
```
shared/
└── rules.js             # Email/password validation (used by both frontend & backend)
```

## File Serving (from server.js)

The Express server now serves files cleanly:
- `/pages/*` → `client/pages/` (HTML files)
- `/styles/*` → `client/styles/` (CSS files)
- `/scripts/*` → `client/scripts/` (JavaScript)
- `/images/*` → `client/public/images/` (Images)
- `/shared/*` → `server/shared/` (Shared rules)
- `/vendor/*` → `server/node_modules/` (Libraries)

## What Changed

### Before (Messy)
- "Login form/" folder (spaces in name, poor organization)
- "Dashboard/" folder mixed with backend
- CSS files scattered in different design folders
- No clear separation between frontend and backend

### After (Clean)
- Clear `client/` folder for all frontend code
- Clear `server/` folder for all backend code
- Organized by feature: `dashboard/`, `auth/`, etc.
- No spaces in folder names
- Consistent paths using `/` URLs

## Running the Server

```bash
cd server
npm start
```

Then open http://localhost:3000 in your browser.

## Environment Setup

The `.env` file in the `server/` folder contains:
- Database connection settings
- Email/SMS API keys (Semaphore for SMS, SMTP for email)
- Session security settings
- Admin/Cashier account credentials

## Important Notes

✅ **Frontend paths now use full URLs** (e.g., `/styles/dashboard.css` instead of relative paths)
✅ **Backwards compatibility** - Old `/Dashboard` and `/Login%20form` routes still work
✅ **All imports updated** - Server files import from new `services/` paths
✅ **No breaking changes** - Everything works as before, just better organized
