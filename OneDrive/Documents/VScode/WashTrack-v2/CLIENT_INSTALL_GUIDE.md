# 🚀 Wash Track System - Client Installation Guide

## What You're Getting

**Wash Track** is a complete laundry management system for **Fronia Laundry**. This guide will help you install and use it.

---

## ✅ System Requirements

- **Windows 10 or later** (64-bit)
- **Internet connection** (for data sync)
- **SQL Server 2019+** (with database set up)
- **2GB RAM minimum**

---

## 📦 Installation Steps

### Step 1: Install the Application

1. Download: **WashTrack-1.0.0.exe**
2. Double-click the file
3. Follow the installer wizard
4. Click "Install"
5. Wait for installation to complete

**Installation location:** `C:\Program Files\Wash Track`

### Step 2: Start the Backend Server

⚠️ **IMPORTANT**: You must start the backend server BEFORE opening the app!

1. Open **PowerShell** or **Command Prompt**
2. Navigate to the Wash Track folder:
   ```
   cd "C:\Program Files\Wash Track"
   ```
3. Start the server:
   ```
   npm start
   ```
4. Wait for this message:
   ```
   Wash Track System is running: http://localhost:3000
   ```
5. Keep this window open!

### Step 3: Launch the App

1. Find **Wash Track** shortcut on your desktop
2. Double-click to open
3. You should see the login screen

---

## 🔐 Login Credentials

### Admin Account
- **Email:** `rowelmatigas@gmail.com`
- **Password:** `Admin@2026`

Use this for:
- Dashboard & reports
- Settings & pricing
- Expenses
- User management

### Cashier Account
- **Email:** `aileenbasi762@gmail.com`
- **Password:** `Cashier@2026`

Use this for:
- Creating transactions
- Recording payments
- Managing deliveries

---

## 📋 Features

✅ **Create Orders** - Add customer laundry orders  
✅ **Track Status** - See order progress (Pending → In Progress → Finished → Released)  
✅ **Record Payments** - Cash or GCash payments  
✅ **Deliveries** - Manage home delivery with staff assignment  
✅ **Dashboard** - View sales, expenses, and reports  
✅ **Real-time Validation** - Form fields turn red for invalid input  
✅ **SMS Notifications** - Auto-send SMS to customers  
✅ **Feedback System** - Report errors to developer  

---

## 🛠️ Troubleshooting

### "Can't connect to server"
- ❌ Backend server not running
- ✅ **Solution:** Start the backend (Step 2 above)
- ✅ Keep the PowerShell window open

### "Server is already running"
- ❌ Another instance is running
- ✅ **Solution:**
  ```powershell
  npx kill-port 3000
  npm start
  ```

### App won't start
- ❌ Check if backend is running
- ✅ Make sure port 3000 is available
- ✅ Check Windows Firewall isn't blocking

### "Wrong password" on login
- ❌ Password is case-sensitive
- ✅ Make sure Caps Lock is off
- ✅ Copy-paste the password to avoid typos

### Database connection error
- ❌ SQL Server not running or not configured
- ✅ Contact your IT administrator
- ✅ Check `server/.env` configuration

---

## 📞 Support

### Common Tasks

**Change Password:**
- Login → My Account → Change Password → Follow prompts

**Report a Bug:**
- Login → My Account → Report a Problem → Describe the issue

**Reset a Customer Order:**
- Only Admin can delete orders
- Admin → All Transactions → Select order → Delete

---

## 📱 Usage Tips

1. **Use Tab key** to move between fields (faster than mouse)
2. **Press Enter** to submit forms quickly
3. **Ctrl+Shift+I** to open developer console if needed
4. **Close app** using the X button (doesn't close backend)
5. **Stop backend** with Ctrl+C in PowerShell

---

## 🔄 Daily Workflow

1. **Morning:** Start backend server, open app
2. **Throughout day:** Create orders, record payments
3. **End of day:** Check dashboard for daily sales
4. **When done:** Close app (backend keeps running)

---

## ⚡ Quick Reference

| Task | Steps |
|------|-------|
| Create order | New Transaction → Fill form → Submit |
| Record payment | All Transactions → Select order → Pay button |
| Assign delivery | Deliveries → Select order → Choose staff → Send |
| View reports | Dashboard (Admin only) |
| Change settings | Settings (Admin only) |
| Report error | My Account → Report a Problem |

---

## 📝 Notes

- Data is saved in SQL Server database (persistent)
- SMS requires Semaphore API key (pre-configured)
- Email notifications require SMTP setup (pre-configured)
- Backup database regularly!

---

## ❓ Still Have Questions?

Contact the developer with:
1. What you were doing
2. The error message
3. Screenshot if possible
4. Use the **Report a Problem** feature in the app

---

**Version:** 1.0.0  
**Last Updated:** November 2026  
**Developer:** Fronia Laundry Team
