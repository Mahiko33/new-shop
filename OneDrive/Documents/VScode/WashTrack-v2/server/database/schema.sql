/* =====================================================================
   Wash Track System - Fronia Laundry
   Microsoft SQL Server database  (version 2)

   HOW TO RUN: open this file in SQL Server Management Studio (SSMS)
   and press Execute (F5). It (re)creates the WashTrack database, all
   tables, the price list, the settings, and the login used by Node.js.
   WARNING: running it again deletes all records. Then run "npm run seed".
   ===================================================================== */

IF DB_ID('WashTrack') IS NULL
    CREATE DATABASE WashTrack;
GO

USE WashTrack;
GO

/* ---------- Start clean (drop in reverse order of dependencies) ---------- */
DROP TABLE IF EXISTS complaint_links;
DROP TABLE IF EXISTS customer_complaints;
DROP TABLE IF EXISTS user_photos;
DROP TABLE IF EXISTS notification_state;
DROP TABLE IF EXISTS notification_marks;
DROP TABLE IF EXISTS feedback;
DROP TABLE IF EXISTS security_log;
DROP TABLE IF EXISTS transaction_log;
DROP TABLE IF EXISTS verification_codes;
DROP TABLE IF EXISTS sms_log;
DROP TABLE IF EXISTS incidents;
DROP TABLE IF EXISTS deliveries;
DROP TABLE IF EXISTS appointments;
DROP TABLE IF EXISTS transactions;
DROP TABLE IF EXISTS expenses;
DROP TABLE IF EXISTS customers;
DROP TABLE IF EXISTS delivery_staff;
DROP TABLE IF EXISTS settings;
DROP TABLE IF EXISTS fees;
DROP TABLE IF EXISTS services;
DROP TABLE IF EXISTS users;
GO

/* ---------- Login accounts: the owner has two ----------
   Admin   = management (reports, expenses, settings, edit/delete)
   Cashier = processing orders and payments                        */
CREATE TABLE users (
    user_id       INT IDENTITY(1,1) PRIMARY KEY,
    full_name     NVARCHAR(100) NOT NULL,
    email         NVARCHAR(150) NOT NULL,              -- Gmail
    password_hash NVARCHAR(100) NOT NULL,              -- bcrypt hash, never the real password
    role          NVARCHAR(10)  NOT NULL CHECK (role IN ('Admin', 'Cashier')),
    is_active     BIT           NOT NULL DEFAULT 1,
    failed_logins INT           NOT NULL DEFAULT 0,    -- locked for 10 minutes after 5 wrong passwords
    locked_until  DATETIME2(0)  NULL,
    created_at    DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT uq_users_email UNIQUE (email)
);

/* ---------- Delivery staff (not login accounts) ---------- */
CREATE TABLE delivery_staff (
    staff_id   INT IDENTITY(1,1) PRIMARY KEY,
    full_name  NVARCHAR(100) NOT NULL,
    phone      VARCHAR(11)   NULL,
    is_active  BIT           NOT NULL DEFAULT 1,
    created_at DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT uq_staff_name UNIQUE (full_name)
);

/* ---------- Price list ---------- */
CREATE TABLE services (
    service_name NVARCHAR(50)  NOT NULL PRIMARY KEY,   -- 'Wash & fold', 'Dry cleaning'
    rate         DECIMAL(10,2) NOT NULL CHECK (rate >= 0),
    unit         NVARCHAR(10)  NOT NULL,               -- 'kg' or 'pc'
    min_qty      DECIMAL(6,2)  NOT NULL DEFAULT 1
);

CREATE TABLE fees (
    fee_key NVARCHAR(30)  NOT NULL PRIMARY KEY,        -- 'hanger', 'steam', 'rush'
    label   NVARCHAR(50)  NOT NULL,
    amount  DECIMAL(10,2) NOT NULL CHECK (amount >= 0)
);

/* ---------- Shop settings (delivery fee rules, shop location, budget, target) ---------- */
CREATE TABLE settings (
    setting_key   VARCHAR(40)   NOT NULL PRIMARY KEY,
    setting_value NVARCHAR(200) NOT NULL,
    label         NVARCHAR(100) NOT NULL,
    updated_at    DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME()
);

/* ---------- Customers ---------- */
CREATE TABLE customers (
    customer_id INT IDENTITY(1,1) PRIMARY KEY,
    full_name   NVARCHAR(100) NOT NULL,
    phone       VARCHAR(11)   NOT NULL,                -- 09XXXXXXXXX, used for the SMS
    address     NVARCHAR(250) NULL,
    created_at  DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT uq_customer UNIQUE (full_name, phone)
);

/* ---------- Transactions (one row per laundry order) ---------- */
CREATE TABLE transactions (
    tx_id         VARCHAR(20)   NOT NULL PRIMARY KEY,  -- e.g. FL-261024-01
    customer_id   INT           NOT NULL,
    tx_date       DATE          NOT NULL,              -- drop-off date
    tx_time       TIME(0)       NOT NULL,
    service_name  NVARCHAR(50)  NOT NULL,
    qty           DECIMAL(6,2)  NOT NULL CHECK (qty > 0),
    hanger        INT           NOT NULL CHECK (hanger >= 0),
    steam         INT           NOT NULL CHECK (steam >= 0),
    rush          BIT           NOT NULL,
    base_amount   DECIMAL(10,2) NOT NULL,              -- all amounts are computed by the server
    addons_amount DECIMAL(10,2) NOT NULL,
    rush_fee      DECIMAL(10,2) NOT NULL,
    delivery_fee  DECIMAL(10,2) NOT NULL DEFAULT 0,    -- automatic, from the distance
    total         DECIMAL(10,2) NOT NULL,
    payment       VARCHAR(10)   NULL CHECK (payment IN ('Cash', 'GCash')),   -- NULL = not yet paid
    paid_at       DATETIME2(0)  NULL,
    status        VARCHAR(12)   NOT NULL DEFAULT 'Pending'
                  CHECK (status IN ('Pending', 'In progress', 'Finished', 'Released')),
    sms_sent      BIT           NOT NULL DEFAULT 0,
    released_on   DATE          NULL,                  -- date it was claimed / delivered
    fulfil        VARCHAR(20)   NOT NULL DEFAULT 'Pickup at shop'
                  CHECK (fulfil IN ('Pickup at shop', 'Home delivery')),
    address       NVARCHAR(250) NULL,                  -- delivery address (from the map)
    landmark      NVARCHAR(150) NULL,                  -- house no., street, landmark
    lat           DECIMAL(9,6)  NULL,                  -- map pin
    lng           DECIMAL(9,6)  NULL,
    distance_km   DECIMAL(6,2)  NULL,
    is_deleted    BIT           NOT NULL DEFAULT 0,    -- deleted orders are kept for the record
    deleted_at    DATETIME2(0)  NULL,
    deleted_by    INT           NULL,
    delete_reason NVARCHAR(200) NULL,
    created_by    INT           NULL,
    created_at    DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    updated_by    INT           NULL,
    updated_at    DATETIME2(0)  NULL,
    CONSTRAINT fk_tx_customer   FOREIGN KEY (customer_id) REFERENCES customers(customer_id),
    CONSTRAINT fk_tx_service    FOREIGN KEY (service_name) REFERENCES services(service_name),
    CONSTRAINT fk_tx_created_by FOREIGN KEY (created_by) REFERENCES users(user_id),
    CONSTRAINT fk_tx_updated_by FOREIGN KEY (updated_by) REFERENCES users(user_id),
    CONSTRAINT fk_tx_deleted_by FOREIGN KEY (deleted_by) REFERENCES users(user_id)
);
CREATE INDEX ix_transactions_date ON transactions(tx_date);

/* ---------- Every change made to a transaction (who, what, when) ---------- */
CREATE TABLE transaction_log (
    log_id    INT IDENTITY(1,1) PRIMARY KEY,
    tx_id     VARCHAR(20)   NOT NULL,
    action    VARCHAR(20)   NOT NULL,                  -- Created, Edited, Deleted, Status, Payment, Delivery
    details   NVARCHAR(500) NULL,
    user_id   INT           NULL,
    logged_at DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT fk_log_tx   FOREIGN KEY (tx_id) REFERENCES transactions(tx_id),
    CONSTRAINT fk_log_user FOREIGN KEY (user_id) REFERENCES users(user_id)
);

/* ---------- The bell: what each person has read or deleted ----------
   The notifications are the rows of transaction_log; deleting one only hides it for that person. */
CREATE TABLE notification_marks (
    user_id    INT          NOT NULL PRIMARY KEY,
    read_upto  INT          NOT NULL DEFAULT 0,          -- everything up to this log_id is read ("Mark all as read")
    updated_at DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT fk_notif_marks_user FOREIGN KEY (user_id) REFERENCES users(user_id)
);
CREATE TABLE notification_state (
    user_id    INT          NOT NULL,
    log_id     INT          NOT NULL,                    -- the transaction_log row
    is_read    BIT          NOT NULL DEFAULT 0,
    is_deleted BIT          NOT NULL DEFAULT 0,
    updated_at DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT pk_notif_state PRIMARY KEY (user_id, log_id),
    CONSTRAINT fk_notif_state_user FOREIGN KEY (user_id) REFERENCES users(user_id)
);

/* ---------- Each person's own profile picture (top right) ---------- */
CREATE TABLE user_photos (
    user_id      INT            NOT NULL PRIMARY KEY,
    content_type VARCHAR(20)    NOT NULL,            -- image/jpeg, image/png or image/webp
    image        VARBINARY(MAX) NOT NULL,            -- the page makes it 256 x 256 first (about 20 KB)
    updated_at   DATETIME2(3)   NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT fk_photo_user FOREIGN KEY (user_id) REFERENCES users(user_id)
);

/* ---------- Deliveries (only for Home delivery orders) ---------- */
CREATE TABLE deliveries (
    tx_id      VARCHAR(20)  NOT NULL PRIMARY KEY,
    staff_id   INT          NULL,
    status     VARCHAR(12)  NOT NULL DEFAULT 'Pending'
               CHECK (status IN ('Pending', 'In transit', 'Delivered', 'Returned')),
    updated_at DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT fk_delivery_tx    FOREIGN KEY (tx_id) REFERENCES transactions(tx_id),
    CONSTRAINT fk_delivery_staff FOREIGN KEY (staff_id) REFERENCES delivery_staff(staff_id)
);

/* ---------- Online appointments ---------- */
CREATE TABLE appointments (
    appt_id      VARCHAR(20)   NOT NULL PRIMARY KEY,   -- e.g. AP-261024-01
    customer_id  INT           NOT NULL,
    appt_date    DATE          NOT NULL,
    slot         VARCHAR(10)   NOT NULL,               -- '9:00 AM'
    appt_type    VARCHAR(20)   NOT NULL CHECK (appt_type IN ('Home pickup', 'Drop-off at shop')),
    address      NVARCHAR(250) NULL,
    lat          DECIMAL(9,6)  NULL,
    lng          DECIMAL(9,6)  NULL,
    service_name NVARCHAR(50)  NOT NULL,
    staff_id     INT           NULL,
    status       VARCHAR(10)   NOT NULL DEFAULT 'Booked' CHECK (status IN ('Booked', 'Done', 'Cancelled')),
    tx_id        VARCHAR(20)   NULL,
    created_at   DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT fk_appt_customer FOREIGN KEY (customer_id) REFERENCES customers(customer_id),
    CONSTRAINT fk_appt_service  FOREIGN KEY (service_name) REFERENCES services(service_name),
    CONSTRAINT fk_appt_staff    FOREIGN KEY (staff_id) REFERENCES delivery_staff(staff_id),
    CONSTRAINT fk_appt_tx       FOREIGN KEY (tx_id) REFERENCES transactions(tx_id)
);
CREATE INDEX ix_appointments_date ON appointments(appt_date);

/* ---------- Returned deliveries ---------- */
CREATE TABLE incidents (
    incident_id   VARCHAR(20)   NOT NULL PRIMARY KEY,  -- e.g. INC-261024-01
    tx_id         VARCHAR(20)   NOT NULL,
    incident_date DATE          NOT NULL,
    staff_id      INT           NULL,
    reason        NVARCHAR(100) NOT NULL,
    resolution    NVARCHAR(200) NULL,
    resolved      BIT           NOT NULL DEFAULT 0,
    CONSTRAINT fk_incident_tx    FOREIGN KEY (tx_id) REFERENCES transactions(tx_id),
    CONSTRAINT fk_incident_staff FOREIGN KEY (staff_id) REFERENCES delivery_staff(staff_id)
);

/* ---------- Customer complaints and feedback (the Customer Complaints page) ----------
   From the online link in the thank-you text, or typed in by staff (call, Messenger, walk-in). */
CREATE TABLE customer_complaints (
    complaint_id VARCHAR(20)   NOT NULL PRIMARY KEY,  -- CMP-261128-01 (complaint) or FB-261128-01 (feedback)
    tx_id        VARCHAR(20)   NOT NULL,
    kind         VARCHAR(10)   NOT NULL,              -- Complaint or Feedback
    problem      NVARCHAR(60)  NULL,                  -- complaints: what went wrong
    stars        TINYINT       NULL,                  -- feedback: 1 to 5
    message      NVARCHAR(500) NULL,                  -- what the customer said
    source       VARCHAR(12)   NOT NULL,              -- Link, Call, Messenger or Walk-in
    status       VARCHAR(10)   NULL,                  -- complaints: Open or Resolved (feedback: empty)
    resolution   NVARCHAR(200) NULL,                  -- what the owner agreed with the customer
    logged_by    INT           NULL,                  -- who typed it in (empty = the customer sent it online)
    resolved_by  INT           NULL,
    inbox_id     VARCHAR(40)   NULL,                  -- the online inbox's id, so nothing is saved twice
    created_at   DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    resolved_at  DATETIME2(0)  NULL,
    CONSTRAINT fk_cmp_tx       FOREIGN KEY (tx_id) REFERENCES transactions(tx_id),
    CONSTRAINT fk_cmp_logged   FOREIGN KEY (logged_by) REFERENCES users(user_id),
    CONSTRAINT fk_cmp_resolved FOREIGN KEY (resolved_by) REFERENCES users(user_id),
    CONSTRAINT ck_cmp_kind     CHECK (kind IN ('Complaint', 'Feedback')),
    CONSTRAINT ck_cmp_source   CHECK (source IN ('Link', 'Call', 'Messenger', 'Walk-in')),
    CONSTRAINT ck_cmp_stars    CHECK (stars IS NULL OR stars BETWEEN 1 AND 5)
);

/* the random code in each order's feedback link (?k=K7Q2XA), made when the order is claimed or delivered */
CREATE TABLE complaint_links (
    tx_id      VARCHAR(20)  NOT NULL PRIMARY KEY,
    code       VARCHAR(10)  NOT NULL,
    expires_on DATE         NOT NULL,                 -- the link works for 7 days
    pushed     BIT          NOT NULL DEFAULT 0,       -- already sent to the online inbox?
    used_at    DATETIME2(0) NULL,                     -- the customer sent their report
    created_at DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT uq_link_code UNIQUE (code),
    CONSTRAINT fk_link_tx FOREIGN KEY (tx_id) REFERENCES transactions(tx_id)
);

/* ---------- Expenses ("Other" must say what it was) ---------- */
CREATE TABLE expenses (
    expense_id   VARCHAR(20)   NOT NULL PRIMARY KEY,   -- e.g. EX-261024-01
    expense_date DATE          NOT NULL,
    category     NVARCHAR(40)  NOT NULL CHECK (category IN ('Employee salaries', 'Staff purchases',
                 'Machine maintenance', 'Cleaning & laundry supplies', 'Utilities', 'Other')),
    description  NVARCHAR(200) NOT NULL,
    details      NVARCHAR(200) NULL,                   -- required when category = 'Other'
    amount       DECIMAL(10,2) NOT NULL CHECK (amount > 0),
    created_by   INT           NULL,
    created_at   DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT ck_expense_other_details CHECK (category <> N'Other' OR details IS NOT NULL),
    CONSTRAINT fk_expense_user FOREIGN KEY (created_by) REFERENCES users(user_id)
);
CREATE INDEX ix_expenses_date ON expenses(expense_date);

/* ---------- Security log: password resets, logins, account changes ---------- */
CREATE TABLE security_log (
    log_id    INT IDENTITY(1,1) PRIMARY KEY,
    user_id   INT           NOT NULL,
    event     NVARCHAR(50)  NOT NULL CHECK (event IN ('password_reset', 'password_change', 'login', 'failed_login', 'account_locked')),
    details   NVARCHAR(200) NULL,                       -- IP, device, etc
    logged_at DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT fk_seclog_user FOREIGN KEY (user_id) REFERENCES users(user_id)
);
CREATE INDEX ix_security_log_date ON security_log(logged_at);

/* ---------- Every SMS the system tried to send ---------- */
CREATE TABLE sms_log (
    sms_id  INT IDENTITY(1,1) PRIMARY KEY,
    tx_id   VARCHAR(20)   NOT NULL,
    phone   VARCHAR(11)   NOT NULL,
    message NVARCHAR(320) NOT NULL,
    status  NVARCHAR(120) NOT NULL DEFAULT N'Queued',  -- Sent, Failed: ..., Simulated
    sent_at DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT fk_sms_tx FOREIGN KEY (tx_id) REFERENCES transactions(tx_id)
);

/* ---------- 6-digit email codes: login, password reset / change, email change ---------- */
CREATE TABLE verification_codes (
    code_id      INT IDENTITY(1,1) PRIMARY KEY,
    user_id      INT           NOT NULL,               -- the account being changed
    requested_by INT           NULL,                   -- who asked (Admin can manage the Cashier)
    purpose      VARCHAR(20)   NOT NULL CONSTRAINT ck_codes_purpose
                 CHECK (purpose IN ('reset_password', 'change_password', 'change_email', 'login_2fa')),
    code_hash    NVARCHAR(100) NOT NULL,               -- bcrypt hash of the code
    new_value    NVARCHAR(150) NULL,                   -- new email, or bcrypt hash of the new password
    sent_to      NVARCHAR(150) NOT NULL,
    expires_at   DATETIME2(0)  NOT NULL,               -- 10 minutes
    attempts     INT           NOT NULL DEFAULT 0,     -- 5 wrong tries cancels the code
    used         BIT           NOT NULL DEFAULT 0,
    created_at   DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT fk_code_user      FOREIGN KEY (user_id) REFERENCES users(user_id),
    CONSTRAINT fk_code_requester FOREIGN KEY (requested_by) REFERENCES users(user_id)
);

/* ---------- User Feedback for error reporting and feature requests ---------- */
CREATE TABLE feedback (
    feedback_id   INT IDENTITY(1,1) PRIMARY KEY,
    user_id       INT           NOT NULL,
    feedback_type NVARCHAR(20)  NOT NULL CHECK (feedback_type IN ('Bug', 'Error', 'Suggestion', 'Other')),
    subject       NVARCHAR(150) NOT NULL,
    message       NVARCHAR(1000) NOT NULL,
    page          NVARCHAR(50)  NULL,                     -- which page the error occurred on
    browser_info  NVARCHAR(200) NULL,                     -- browser and OS info
    status        NVARCHAR(20)  NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Read', 'In Progress', 'Resolved')),
    developer_notes NVARCHAR(500) NULL,
    created_at    DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
    resolved_at   DATETIME2(0)  NULL,
    CONSTRAINT fk_feedback_user FOREIGN KEY (user_id) REFERENCES users(user_id)
);
CREATE INDEX ix_feedback_date ON feedback(created_at);
CREATE INDEX ix_feedback_status ON feedback(status);
GO

/* ---------- Price list (SAMPLE values - Admin can change them in Settings) ---------- */
INSERT INTO services (service_name, rate, unit, min_qty) VALUES
    (N'Wash & fold', 40, N'kg', 3),
    (N'Dry cleaning', 150, N'pc', 1);

INSERT INTO fees (fee_key, label, amount) VALUES
    (N'hanger', N'Coat hanger (each)', 10),
    (N'steam',  N'Steam pressing (per piece)', 30),
    (N'rush',   N'Rush order', 80);

/* ---------- Settings (SAMPLE values - Admin can change them in Settings) ---------- */
INSERT INTO settings (setting_key, setting_value, label) VALUES
    ('shop_lat',          N'14.713900', N'Shop location - latitude'),
    ('shop_lng',          N'121.071700', N'Shop location - longitude'),
    ('road_factor',       N'1.3',       N'Road distance = straight distance x this'),
    ('delivery_free_km',  N'1',         N'Free delivery up to (km)'),
    ('delivery_base_fee', N'30',        N'Delivery fee (PHP)'),
    ('delivery_base_km',  N'3',         N'Delivery fee covers up to (km)'),
    ('delivery_per_km',   N'10',        N'Extra fee per km after that (PHP)'),
    ('delivery_max_km',   N'10',        N'Farthest delivery (km)'),
    ('expense_budget',    N'75000',     N'Monthly expense budget (PHP)'),
    ('sales_target',      N'120000',    N'Monthly sales target (PHP)'),
    ('budget_warn_pct',   N'80',        N'Warn when expenses reach this % of the budget'),
    ('feedback_sms',      N'0',         N'Thank-you text with the feedback link (1 = on)');
GO

/* ---------- Login used by the Node.js server ----------
   Change the password here AND in server/.env (DB_PASSWORD). Avoid the # character. */
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = 'washtrack_app')
    CREATE LOGIN washtrack_app WITH PASSWORD = 'WashTrack2026', CHECK_POLICY = OFF;
ELSE
    ALTER LOGIN washtrack_app WITH PASSWORD = 'WashTrack2026', CHECK_POLICY = OFF;
GO
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = 'washtrack_app')
    CREATE USER washtrack_app FOR LOGIN washtrack_app;
ALTER ROLE db_datareader ADD MEMBER washtrack_app;
ALTER ROLE db_datawriter ADD MEMBER washtrack_app;
ALTER ROLE db_backupoperator ADD MEMBER washtrack_app;   -- Settings > Backup
GO

PRINT 'WashTrack database (version 2) is ready. Next: run "npm run seed" in the server folder.';