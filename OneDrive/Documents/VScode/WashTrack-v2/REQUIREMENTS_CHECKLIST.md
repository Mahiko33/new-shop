# WashTrack-v2 Requirements Checklist

## ✅ ADMIN/ACCOUNT REQUIREMENTS

### 1. Email & Account Setup
- ✅ **Email Validation** - Only Gmail, Yahoo, Microsoft (Outlook/Hotmail/Live)
  - Location: `server/shared/rules.js` lines 17-34
  - Blocks temporary/throwaway emails
  - Verification codes sent via email

- ✅ **Password Requirements** - Special character + other validations
  - Location: `server/shared/rules.js` lines 39-56
  - Requirements: 8+ chars, uppercase, lowercase, number, special character (! @ $ % & *)
  - Password verification on change

- ✅ **Account Verification** - 6-digit codes sent to email
  - Location: `server/auth.js`, `server/services/mailer.js`
  - Valid for 10 minutes
  - Cancelled after 5 wrong tries
  - Max 10-minute account lockout

### 2. Status Management
- ✅ **Order Status Tracking** - Pending → In progress → Finished → Claimed/Delivered
  - Location: `client/scripts/dashboard/pages.js`
  - Visual status pills/badges
  - Status history available

- ⚠️ **Status Flow Issues** - Missing "Rejected" status
  - Only has: Pending, In progress, Finished, Released
  - No rejection workflow currently

### 3. Reports & Analytics
- ✅ **Graph Visualization** - Numbers displayed on charts
  - Location: `client/scripts/dashboard/main.js`
  - Income vs Expenses charts with amounts
  - Sales breakdown pie chart
  - Delivery status tracking
  - Orders per weekday

- ✅ **Time Period Selection** - Daily, Weekly, Monthly, Yearly
  - Location: `client/scripts/dashboard/pages.js` (RENDER.reports)
  - Line 305-310: Tab switching for different periods
  - Full date range support

- ✅ **Yearly Reports Available**
  - Location: `client/scripts/dashboard/pages.js`
  - Yearly income reports
  - Year-over-year comparison
  - Expense reports by category

- ✅ **Expense & Income Alerts**
  - Location: `server/services.js`
  - Budget warnings when expenses reach threshold
  - Sales target notifications
  - Warning percentage configurable in settings

---

## ✅ CLIENT/USER REQUIREMENTS

### 1. Input Validation
- ✅ **Manual Number Entry** - Spinners/stepper controls (+ / −)
  - Location: `client/pages/dashboard.html` lines 134-145
  - Qty, coat hangers, steam pressing controls

- ✅ **Gibberish Prevention** - Error messages for invalid input
  - Location: `server/shared/rules.js` lines 59-91
  - Detects: keyboard mashing (asdf), repeated letters (aaaa), no vowels
  - Applied to: names, addresses, descriptions
  - Error message shown to user

- ✅ **Field Validation** - Required fields check
  - Location: `server/services.js`
  - Cannot save if customer, service, qty missing
  - Cannot save incomplete transactions

### 2. Delivery Management
- ✅ **Automatic Delivery Fee Calculation**
  - Location: `server/services.js` (roadKm function)
  - Distance-based pricing
  - Free delivery up to configurable km
  - Extra charge per km over base distance
  - Fallback to straight-line estimate if route service unavailable

- ✅ **Distance Charge Based on Address**
  - Location: `server/routing.js`
  - Uses OSRM (OpenStreetMap routing)
  - Real road distance calculation (not as-the-crow-flies)
  - Configurable road factor (roads longer than straight line)

### 3. Transaction Management
- ✅ **Edit Transactions** - Admin can modify orders
  - Location: `client/scripts/dashboard/pages.js` line 526
  - Data-act="edit" button
  - Re-calculates totals and fees on edit

- ✅ **Delete Transactions** - Soft delete with reason
  - Location: `client/scripts/dashboard/pages.js` line 94-105
  - Required reason for deletion
  - Kept in records as "Deleted" status
  - Left out of all calculations

### 4. Expense Information
- ✅ **Additional Expense Details**
  - Location: `client/scripts/dashboard/pages.js` (RENDER.expenses)
  - Fields: Date, Category, Description, Amount
  - Categories: Employee salaries, Machine maintenance, Utilities, Other
  - "Other" requires specific description

### 5. Verification Before Save
- ✅ **Review & Confirmation Popup**
  - Location: `client/scripts/dashboard/pages.js` (reviewTransaction function)
  - Shows customer, service, total, delivery fee
  - Modal shows summary before save
  - Can edit or cancel from review screen

### 6. Required Field Validation
- ✅ **Mandatory Fields Check**
  - Location: `server/services.js`
  - Customer name required
  - Service type required
  - Quantity required (kg or pieces)
  - Cannot proceed without all required info
  - Validation error messages shown

---

## ✅ ADDITIONAL SYSTEM FEATURES

### 1. Advanced Features
- ✅ **Automatic Delivery Fee Calculation**
  - Real road distance via OSRM
  - Configurable base fee and per-km rate
  - Farthest distance limit
  - Free delivery threshold

- ✅ **Map Integration**
  - Location: `client/scripts/dashboard/map.js`
  - Leaflet maps for address selection
  - Drag-to-adjust pin location
  - Road route visualization (blue line)
  - Automatic address search
  - Manual address fallback

- ✅ **Staff Management & Permissions**
  - Location: `server/auth.js`, `client/scripts/dashboard/pages.js`
  - Admin vs Cashier roles
  - Staff accounts (no login, assigned only)
  - Delivery staff assignment
  - Staff status tracking (active/inactive)

### 2. Audit & History
- ✅ **Transaction History & Audit Log**
  - Location: `client/scripts/dashboard/pages.js` (data-act="history")
  - Shows all changes to transactions
  - Timestamp for each action
  - Who made the change
  - Change details

- ✅ **Staff Activity Tracking**
  - Location: `server/database` (sms_log, transaction history)
  - Staff assignments logged
  - Delivery staff performance tracked
  - SMS sent logs with results

### 3. Role-Based Access
- ✅ **Admin Role** - Full system access
  - All pages accessible
  - Can edit/delete orders
  - Can manage staff and settings
  - Can view reports and expenses
  - Can modify prices and delivery fees

- ✅ **Cashier Role** - Limited access
  - Can view and create transactions
  - Can record payments
  - Can view appointments
  - Cannot delete or modify settings
  - Cannot view expenses and reports (Admin only)

### 4. User Experience
- ⚠️ **User-Friendly Flow** - Partially implemented
  - ✅ Clean dashboard layout
  - ✅ Clear transaction workflow
  - ✅ Modal confirmations
  - ⚠️ Could improve: Form field organization, help text
  - ⚠️ Could improve: Responsive design for mobile

- ✅ **Progress Notifications**
  - Transaction status updates
  - SMS sent confirmations
  - Payment recorded messages
  - Toast notifications for all actions
  - Status change history

### 5. Payment Tracking
- ✅ **Unpaid vs Paid Balance**
  - Location: `client/scripts/dashboard/pages.js`
  - Payment status: Cash, GCash, Unpaid
  - Payment buttons for unpaid orders
  - Payment method tracking
  - Can record payment any time before release

- ✅ **Payment Recording**
  - Date-time stamped
  - Payment method tracked
  - Historical record maintained

### 6. Progress Tracking
- ✅ **Order Status Workflow**
  - Pending → In progress → Finished → Claimed (pickup) / Delivered (delivery)
  - Status changes logged with timestamps
  - Each step shows appropriate actions
  - Progress visible to all users

- ⚠️ **Missing Status States**
  - No "Rejected" status
  - No "Hold" status
  - No "Waiting for customer approval" status

### 7. Staff Accounts
- ✅ **Staff Accounts for Delivery**
  - Location: `server/services.js`, `client/scripts/dashboard/pages.js`
  - Assigned to deliveries (no login)
  - Staff list management (Admin only)
  - Can be set active/inactive
  - Mobile number tracked

- ⚠️ **Incomplete Staff Roles**
  - No separate staff login account
  - No staff member can log in to view own deliveries
  - No staff member dashboard
  - No staff performance metrics

### 8. DOLE Compliance
- ❌ **Staff Salary Calculation** - NOT IMPLEMENTED
  - No salary management system
  - No payroll tracking
  - No DOLE law compliance checks
  - No benefits calculation
  - **Status**: Needs to be built

---

## 📋 SUMMARY

### ✅ Fully Implemented (32)
- Email validation (Gmail, Yahoo, Microsoft only)
- Password special character requirements
- 6-digit verification codes
- Account lockout after failed tries
- Order status tracking (4 main statuses)
- Income vs Expenses graphs with numbers
- Daily/Weekly/Monthly/Yearly reports
- Expense & income alerts
- Manual number entry with spinners
- Gibberish prevention
- Required field validation
- Automatic delivery fee calculation
- Distance-based pricing
- Map integration with Leaflet
- Edit & delete transactions
- Expense categories & descriptions
- Review & confirmation before save
- Admin vs Cashier roles
- Staff assignment to deliveries
- Transaction history & audit logs
- User-friendly dashboard
- Progress tracking & notifications
- Unpaid/Paid balance tracking
- Payment method recording
- SMS notifications
- Dark/Light theme support
- Transaction search & filtering
- Appointment management
- Delivery management
- Settings management
- Multi-user support

### ⚠️ Partially Implemented (5)
- User-friendly flow (needs mobile optimization & more help text)
- Staff role system (delivery staff only, no staff login)
- Status tracking (has 4 states, missing rejected/hold states)
- Expense information (basic, could add more fields)
- Progress tracking (works but limited states)

### ❌ Not Implemented (2)
- **DOLE Staff Salary Compliance** - Major feature needed
- **Staff Login Accounts** - Staff members cannot log in

---

## 🔧 RECOMMENDED NEXT STEPS

1. **HIGH PRIORITY**
   - Add staff login accounts
   - Implement staff member dashboard
   - Add salary/payroll management
   - Add DOLE compliance features

2. **MEDIUM PRIORITY**
   - Add more status states (Rejected, Hold, etc.)
   - Improve mobile responsiveness
   - Add more expense field options
   - Add help text & tooltips

3. **LOW PRIORITY**
   - Add staff performance metrics
   - Add more alert types
   - Add email notification preferences
   - Add SMS template customization

---

**Last Updated**: Nov 5, 2026
**Version**: WashTrack-v2 (Reorganized Structure)
