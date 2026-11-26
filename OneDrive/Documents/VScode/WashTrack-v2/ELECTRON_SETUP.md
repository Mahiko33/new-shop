# Wash Track Electron Desktop App Setup Guide

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Start the Development App (Two terminals)

**Terminal 1 - Start the backend server:**
```bash
npm start
```
This starts the Node.js server on `http://localhost:3000`

**Terminal 2 - Start Electron (wait for server to start first):**
```bash
npm run electron
```

The app will launch automatically!

---

## Build for Windows

### 1. Install Build Dependencies
```bash
npm install
```

### 2. Create App Icon (Optional)
Place a 256x256 PNG icon at: `assets/icon.png`
Or use a pre-existing icon and convert to `.ico` format.

### 3. Build the Executable
```bash
npm run build
```

This creates:
- **WashTrack-1.0.0.exe** - Installer (installs to Program Files)
- **WashTrack-1.0.0-portable.exe** - Portable version (no installation)

Built files are in: `dist/`

---

## File Structure

```
WashTrack-v2/
├── main.js              ← Electron main process
├── preload.js           ← Security bridge
├── package.json         ← App configuration
├── server/              ← Node.js backend
│   ├── server.js
│   ├── auth.js
│   └── services.js
├── client/              ← Frontend (HTML/CSS/JS)
│   ├── pages/
│   ├── scripts/
│   └── styles/
└── dist/                ← Built .exe files
```

---

## How It Works

1. **main.js** - Electron main process
   - Creates the app window
   - Loads `http://localhost:3000` in development
   - Loads `client/pages/login.html` in production

2. **preload.js** - Security bridge
   - Restricts Node.js access from the frontend
   - Exposes safe APIs only

3. **Backend** - Runs independently
   - Same Node.js server as web version
   - Listens on `http://localhost:3000`
   - Connects to SQL Server database

4. **Frontend** - Same as web version
   - HTML/CSS/JavaScript
   - Makes API calls to backend
   - Works exactly like the web app

---

## Troubleshooting

### "Cannot find module" errors
```bash
npm install
rm -rf node_modules
npm install
```

### App won't connect to database
- Check SQL Server is running
- Verify `.env` database credentials
- Check `server/.env` file

### Port 3000 already in use
```bash
npx kill-port 3000
npm start
```

### Building fails
```bash
npm install electron-builder --save-dev
npm run build
```

---

## Features

✅ Same functionality as web version  
✅ Runs offline (after caching)  
✅ One-click installer  
✅ Auto-updates ready (configure in main.js)  
✅ Windows native look and feel  

---

## Next Steps

1. Test the app thoroughly
2. Create a proper icon (`assets/icon.ico`)
3. Update version in `package.json` and build
4. Distribute the `.exe` to users

---

**Questions?** Check the console (Ctrl+Shift+I) for errors.
