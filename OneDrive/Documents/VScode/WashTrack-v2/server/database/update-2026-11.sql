/* Wash Track database update (November 2026) - for databases made with an older schema.sql.
   Safe to run more than once. In SSMS: File > Open > this file > Execute (F5).
     1. security_log table (Settings > Security Log)
     2. lets verification_codes hold the 6-digit login code ("login_2fa")
     3. lets the app's database login make backups (Settings > Backup) */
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
