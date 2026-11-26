-- Add feedback table if it doesn't exist
IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'feedback')
BEGIN
    CREATE TABLE feedback (
        feedback_id   INT IDENTITY(1,1) PRIMARY KEY,
        user_id       INT           NOT NULL,
        feedback_type NVARCHAR(20)  NOT NULL CHECK (feedback_type IN ('Bug', 'Error', 'Suggestion', 'Other')),
        subject       NVARCHAR(150) NOT NULL,
        message       NVARCHAR(1000) NOT NULL,
        page          NVARCHAR(50)  NULL,
        browser_info  NVARCHAR(200) NULL,
        status        NVARCHAR(20)  NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Read', 'In Progress', 'Resolved')),
        developer_notes NVARCHAR(500) NULL,
        created_at    DATETIME2(0)  NOT NULL DEFAULT SYSDATETIME(),
        resolved_at   DATETIME2(0)  NULL,
        CONSTRAINT fk_feedback_user FOREIGN KEY (user_id) REFERENCES users(user_id)
    );
    CREATE INDEX ix_feedback_date ON feedback(created_at);
    CREATE INDEX ix_feedback_status ON feedback(status);
    PRINT 'Feedback table created successfully!';
END
ELSE
BEGIN
    PRINT 'Feedback table already exists!';
END
