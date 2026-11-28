/* Wash Track database update (November 2026) - for databases made with an older schema.sql.
   Safe to run more than once. In SSMS: File > Open > this file > Execute (F5).
     1. security_log table (Settings > Security Log)
     2. lets verification_codes hold the 6-digit login code ("login_2fa")
     3. lets the app's database login make backups (Settings > Backup)
     4. notification_marks + notification_state (the bell: Mark as read / Delete)
     5. user_photos (each person's own profile picture, top right) */
USE WashTrack;
GO

IF OBJECT_ID('dbo.security_log', 'U') IS NULL
BEGIN
    CREATE TABLE security_log (
        log_id    INT IDENTITY(1,1) PRIMARY KEY,
        user_id   INT           NOT NULL,
        event     NVARCHAR(50)  NOT NULL CHECK (event IN ('password_reset', 'password_change', 'login', 'failed_login', 'account_locked')),
        details   NVARCHAR(200) NULL,
        logged_at DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT fk_seclog_user FOREIGN KEY (user_id) REFERENCES users(user_id)
    );
    CREATE INDEX ix_security_log_date ON security_log(logged_at);
END
GO

DECLARE @old sysname = (
    SELECT TOP 1 cc.name FROM sys.check_constraints cc
    JOIN sys.columns c ON c.object_id = cc.parent_object_id AND c.column_id = cc.parent_column_id
    WHERE cc.parent_object_id = OBJECT_ID('dbo.verification_codes') AND c.name = 'purpose');
DECLARE @drop nvarchar(300) = N'ALTER TABLE dbo.verification_codes DROP CONSTRAINT ' + QUOTENAME(@old);
IF @old IS NOT NULL EXEC sp_executesql @drop;
ALTER TABLE dbo.verification_codes ADD CONSTRAINT ck_codes_purpose
    CHECK (purpose IN ('reset_password', 'change_password', 'change_email', 'login_2fa'));
GO

IF DATABASE_PRINCIPAL_ID('washtrack_app') IS NOT NULL
    ALTER ROLE db_backupoperator ADD MEMBER washtrack_app;
GO

/* 4. The bell: what each person has read or deleted. The notifications themselves are
      the order history (transaction_log); deleting one only hides it for that person. */
IF OBJECT_ID('dbo.notification_marks', 'U') IS NULL
    CREATE TABLE notification_marks (
        user_id    INT          NOT NULL PRIMARY KEY,
        read_upto  INT          NOT NULL DEFAULT 0,        -- everything up to this log_id is read ("Mark all as read")
        updated_at DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT fk_notif_marks_user FOREIGN KEY (user_id) REFERENCES users(user_id)
    );
IF OBJECT_ID('dbo.notification_state', 'U') IS NULL
    CREATE TABLE notification_state (
        user_id    INT          NOT NULL,
        log_id     INT          NOT NULL,                  -- the transaction_log row
        is_read    BIT          NOT NULL DEFAULT 0,
        is_deleted BIT          NOT NULL DEFAULT 0,
        updated_at DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT pk_notif_state PRIMARY KEY (user_id, log_id),
        CONSTRAINT fk_notif_state_user FOREIGN KEY (user_id) REFERENCES users(user_id)
    );
GO

/* 5. Each person's own profile picture (top right). The page makes it a small 256 x 256 picture first. */
IF OBJECT_ID('dbo.user_photos', 'U') IS NULL
    CREATE TABLE user_photos (
        user_id      INT            NOT NULL PRIMARY KEY,
        content_type VARCHAR(20)    NOT NULL,          -- image/jpeg, image/png or image/webp
        image        VARBINARY(MAX) NOT NULL,          -- about 20 KB
        updated_at   DATETIME2(3)   NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT fk_photo_user FOREIGN KEY (user_id) REFERENCES users(user_id)
    );
GO

/* 6. Customer complaints and feedback (the Customer Complaints page).
      They come from the online link in the thank-you text, or are typed in by staff (call, Messenger, walk-in). */
IF OBJECT_ID('dbo.customer_complaints', 'U') IS NULL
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
IF OBJECT_ID('dbo.complaint_links', 'U') IS NULL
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
/* Settings > Customer feedback link: send the thank-you text with the link (0 = off until it has been tested) */
IF NOT EXISTS (SELECT 1 FROM settings WHERE setting_key = 'feedback_sms')
    INSERT INTO settings (setting_key, setting_value, label)
    VALUES ('feedback_sms', N'0', N'Thank-you text with the feedback link (1 = on)');
GO
