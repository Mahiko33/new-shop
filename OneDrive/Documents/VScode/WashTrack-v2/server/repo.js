// repo.js - EVERY SQL query the system runs is in this file.
// Values always go in as parameters (@name), never pasted into the SQL text,
// which protects the database from SQL injection.
const { sql, getPool } = require("./db");

function makeRepo(runner) {
  async function query(text, params = {}) {
    const request = new sql.Request(runner);
    for (const [name, value] of Object.entries(params)) request.input(name, value);
    const result = await request.query(text);
    return result.recordset || [];
  }

  // Builds "SET a = @a, b = @b" from an allow-list, so only known columns can change
  function setClause(allowed, fields, params) {
    const sets = [];
    for (const [key, column] of Object.entries(allowed)) {
      if (key in fields) { sets.push(`${column} = @${key}`); params[key] = fields[key]; }
    }
    return sets;
  }

  // ---------- transactions: the columns the pages need ----------
  const TX_SELECT = `
    SELECT t.tx_id AS id, CONVERT(char(10), t.tx_date, 23) AS date, CONVERT(char(5), t.tx_time, 108) AS time,
           c.full_name AS customer, c.phone, t.service_name AS service, t.qty, t.hanger, t.steam, t.rush,
           t.base_amount AS base, t.addons_amount AS addons, t.rush_fee AS rushFee, t.delivery_fee AS deliveryFee,
           t.total, ISNULL(t.payment, '') AS payment, ISNULL(CONVERT(char(16), t.paid_at, 120), '') AS paidAt,
           t.status, t.sms_sent AS smsSent, ISNULL(CONVERT(char(10), t.released_on, 23), '') AS releasedOn,
           t.fulfil, ISNULL(t.address, '') AS address, ISNULL(t.landmark, '') AS landmark,
           t.lat, t.lng, t.distance_km AS distanceKm, t.is_deleted AS deleted, ISNULL(t.delete_reason, '') AS deleteReason,
           d.status AS deliveryStatus, d.staff_id AS deliveryStaffId, ISNULL(s.full_name, '') AS deliveryStaff
    FROM transactions t
    JOIN customers c ON c.customer_id = t.customer_id
    LEFT JOIN deliveries d ON d.tx_id = t.tx_id
    LEFT JOIN delivery_staff s ON s.staff_id = d.staff_id`;

  const num = (v) => (v === null || v === undefined ? null : Number(v));

  function toTx(r) {
    const tx = {
      id: r.id, date: r.date, time: String(r.time).trim(), customer: r.customer, phone: r.phone,
      service: r.service, qty: Number(r.qty), hanger: r.hanger, steam: r.steam, rush: !!r.rush,
      base: Number(r.base), addons: Number(r.addons), rushFee: Number(r.rushFee), deliveryFee: Number(r.deliveryFee),
      total: Number(r.total), payment: r.payment, paidAt: String(r.paidAt).trim(), status: r.status,
      smsSent: !!r.smsSent, releasedOn: String(r.releasedOn).trim(), fulfil: r.fulfil,
      address: r.address, landmark: r.landmark, lat: num(r.lat), lng: num(r.lng), distanceKm: num(r.distanceKm),
      deleted: !!r.deleted, deleteReason: r.deleteReason, delivery: null
    };
    if (r.deliveryStatus) tx.delivery = { staff: r.deliveryStaff, staffId: r.deliveryStaffId, status: r.deliveryStatus };
    return tx;
  }

  const APPT_SELECT = `
    SELECT a.appt_id AS id, CONVERT(char(10), a.appt_date, 23) AS date, a.slot, c.full_name AS customer, c.phone,
           a.appt_type AS type, ISNULL(a.address, '') AS address, a.lat, a.lng, a.service_name AS service,
           ISNULL(s.full_name, '') AS staff, a.status, ISNULL(a.tx_id, '') AS txId
    FROM appointments a
    JOIN customers c ON c.customer_id = a.customer_id
    LEFT JOIN delivery_staff s ON s.staff_id = a.staff_id`;
  const toAppt = (r) => ({ ...r, lat: num(r.lat), lng: num(r.lng) });

  const INC_SELECT = `
    SELECT i.incident_id AS id, CONVERT(char(10), i.incident_date, 23) AS date, i.tx_id AS txId,
           c.full_name AS customer, c.phone, ISNULL(s.full_name, '') AS staff, i.reason,
           ISNULL(i.resolution, '') AS resolution, i.resolved
    FROM incidents i
    JOIN transactions t ON t.tx_id = i.tx_id
    JOIN customers c ON c.customer_id = t.customer_id
    LEFT JOIN delivery_staff s ON s.staff_id = i.staff_id`;
  const toInc = (r) => ({ ...r, resolved: !!r.resolved });

  // customer complaints and feedback (update-2026-11.sql, part 6)
  const CMP_SELECT = `
    SELECT c.complaint_id AS id, c.tx_id AS txId, c.kind, ISNULL(c.problem, '') AS problem, c.stars,
           ISNULL(c.message, '') AS message, c.source, c.status, ISNULL(c.resolution, '') AS resolution,
           CONVERT(varchar(16), c.created_at, 120) AS createdAt, CONVERT(varchar(16), c.resolved_at, 120) AS resolvedAt,
           cu.full_name AS customer, cu.phone, ISNULL(lu.role, '') AS loggedBy, ISNULL(ru.full_name, '') AS resolvedBy
    FROM customer_complaints c
    JOIN transactions t ON t.tx_id = c.tx_id
    JOIN customers cu ON cu.customer_id = t.customer_id
    LEFT JOIN users lu ON lu.user_id = c.logged_by
    LEFT JOIN users ru ON ru.user_id = c.resolved_by`;
  const toCmp = (r) => ({ ...r, stars: r.stars === null ? null : Number(r.stars) });

  const EXP_SELECT = `
    SELECT expense_id AS id, CONVERT(char(10), expense_date, 23) AS date, category, description,
           ISNULL(details, '') AS details, amount, CONVERT(varchar(19), created_at, 121) AS createdAt
    FROM expenses`;
  const toExp = (r) => ({ ...r, amount: Number(r.amount) });

  const ID_COLUMNS = {
    tx: ["transactions", "tx_id"], appt: ["appointments", "appt_id"],
    inc: ["incidents", "incident_id"], exp: ["expenses", "expense_id"], cmp: ["customer_complaints", "complaint_id"]
  };

  // ---------- the bell: what each person has read / deleted ----------
  // Everything up to read_upto is read ("Mark all as read"). The first time, anything older than a day counts as read.
  async function notifReadUpto(userId) {
    const rows = await query(
      `INSERT INTO notification_marks (user_id, read_upto)
       SELECT @userId, ISNULL((SELECT MAX(log_id) FROM transaction_log WHERE logged_at < DATEADD(DAY, -1, SYSDATETIME())), 0)
       WHERE NOT EXISTS (SELECT 1 FROM notification_marks WITH (UPDLOCK, HOLDLOCK) WHERE user_id = @userId);
       SELECT read_upto FROM notification_marks WHERE user_id = @userId`, { userId });
    return rows[0].read_upto;
  }
  async function notifCounts(userId) {
    const upto = await notifReadUpto(userId);
    const row = (await query(
      `SELECT (SELECT COUNT(*) FROM transaction_log l
               LEFT JOIN notification_state s ON s.user_id = @userId AND s.log_id = l.log_id
               WHERE l.log_id > @upto AND ISNULL(s.is_read, 0) = 0 AND ISNULL(s.is_deleted, 0) = 0) AS unread,
              (SELECT ISNULL(MAX(log_id), 0) FROM transaction_log) AS latestId`, { userId, upto }))[0];
    return { upto, unread: row.unread, latestId: row.latestId };
  }

  return {
    query,

    // =================== users ===================
    async findUserByEmail(email) {
      const rows = await query(
        `SELECT user_id, full_name, email, password_hash, role, is_active, failed_logins, locked_until
         FROM users WHERE email = @email`, { email });
      return rows[0] || null;
    },
    async getUser(id) {
      const rows = await query(
        "SELECT user_id, full_name, email, password_hash, role, is_active FROM users WHERE user_id = @id", { id });
      return rows[0] || null;
    },
    async listUsers() {
      return query("SELECT user_id AS id, full_name AS name, email, role, is_active AS active FROM users ORDER BY role");
    },
    async setFailedLogins(id, fails) {
      await query("UPDATE users SET failed_logins = @fails, locked_until = NULL WHERE user_id = @id", { id, fails });
    },
    async lockUser(id, lockUntil) {
      await query("UPDATE users SET failed_logins = 0, locked_until = @lockUntil WHERE user_id = @id", { id, lockUntil });
    },
    async clearFailedLogins(id) {
      await query("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE user_id = @id", { id });
    },
    async updateUser(id, fields) {
      const params = { id };
      const sets = setClause({ name: "full_name", email: "email", passwordHash: "password_hash" }, fields, params);
      if (sets.length) await query(`UPDATE users SET ${sets.join(", ")} WHERE user_id = @id`, params);
    },
    // =================== profile photos (each person's own picture, top right) ===================
    async photoVersion(userId) {             // changes every time the photo changes (it goes in the photo's address)
      const rows = await query("SELECT CONVERT(varchar(23), updated_at, 126) AS v FROM user_photos WHERE user_id = @userId", { userId });
      return rows[0] ? rows[0].v : null;
    },
    async photoVersions() {                   // every account's photo version: { userId: version }
      const rows = await query("SELECT user_id, CONVERT(varchar(23), updated_at, 126) AS v FROM user_photos");
      const out = {};
      rows.forEach((r) => { out[r.user_id] = r.v; });
      return out;
    },
    async getPhoto(userId) {
      const rows = await query("SELECT content_type, image FROM user_photos WHERE user_id = @userId", { userId });
      return rows[0] || null;
    },
    async savePhoto(userId, contentType, image) {
      await query(
        `MERGE user_photos WITH (HOLDLOCK) AS p
         USING (SELECT @userId AS user_id) AS v ON p.user_id = v.user_id
         WHEN MATCHED THEN UPDATE SET content_type = @contentType, image = @image, updated_at = SYSDATETIME()
         WHEN NOT MATCHED THEN INSERT (user_id, content_type, image) VALUES (@userId, @contentType, @image);`,
        { userId, contentType, image });
    },
    async deletePhoto(userId) {
      await query("DELETE FROM user_photos WHERE user_id = @userId", { userId });
    },
    async emailInUse(email, exceptId) {
      const rows = await query("SELECT 1 AS x FROM users WHERE email = @email AND user_id <> @exceptId",
        { email, exceptId: exceptId || 0 });
      return rows.length > 0;
    },

    // =================== verification codes ===================
    async insertCode(c) {
      // only one live code per account and purpose
      await query("UPDATE verification_codes SET used = 1 WHERE user_id = @userId AND purpose = @purpose AND used = 0",
        { userId: c.userId, purpose: c.purpose });
      await query(
        `INSERT INTO verification_codes (user_id, requested_by, purpose, code_hash, new_value, sent_to, expires_at)
         VALUES (@userId, @requestedBy, @purpose, @codeHash, @newValue, @sentTo, DATEADD(MINUTE, 10, SYSDATETIME()))`,
        { requestedBy: null, newValue: null, ...c });
    },
    async activeCode(userId, purpose) {
      const rows = await query(
        `SELECT TOP 1 code_id, user_id, requested_by, code_hash, new_value, sent_to, attempts,
                CASE WHEN expires_at < SYSDATETIME() THEN 1 ELSE 0 END AS expired
         FROM verification_codes
         WHERE user_id = @userId AND purpose = @purpose AND used = 0
         ORDER BY code_id DESC`, { userId, purpose });
      return rows[0] || null;
    },
    async secondsSinceLastCode(userId, purpose) {
      const rows = await query(
        `SELECT TOP 1 DATEDIFF(SECOND, created_at, SYSDATETIME()) AS secs
         FROM verification_codes WHERE user_id = @userId AND purpose = @purpose ORDER BY code_id DESC`,
        { userId, purpose });
      return rows[0] ? rows[0].secs : null;
    },
    async addCodeAttempt(codeId) {
      await query("UPDATE verification_codes SET attempts = attempts + 1, used = CASE WHEN attempts + 1 >= 5 THEN 1 ELSE 0 END WHERE code_id = @codeId", { codeId });
    },
    async useCode(codeId) {
      await query("UPDATE verification_codes SET used = 1 WHERE code_id = @codeId", { codeId });
    },

    // =================== delivery staff ===================
    async listStaff() {
      return query("SELECT staff_id AS id, full_name AS name, ISNULL(phone, '') AS phone, is_active AS active FROM delivery_staff ORDER BY full_name");
    },
    async staffIdByName(name) {
      if (!name) return null;
      const rows = await query("SELECT staff_id FROM delivery_staff WHERE full_name = @name AND is_active = 1", { name });
      return rows[0] ? rows[0].staff_id : undefined;   // undefined = not an active staff member
    },
    async insertStaff(name, phone) {
      const rows = await query(
        "INSERT INTO delivery_staff (full_name, phone) OUTPUT INSERTED.staff_id VALUES (@name, @phone)",
        { name, phone: phone || null });
      return rows[0].staff_id;
    },
    async staffNameTaken(name) {
      return (await query("SELECT 1 AS x FROM delivery_staff WHERE full_name = @name", { name })).length > 0;
    },
    async setStaffActive(id, active) {
      await query("UPDATE delivery_staff SET is_active = @active WHERE staff_id = @id", { id, active });
    },

    // =================== price list + settings ===================
    async priceList() {
      const services = await query("SELECT service_name, rate, unit, min_qty FROM services");
      const fees = await query("SELECT fee_key, amount FROM fees");
      const prices = {};
      services.forEach((s) => { prices[s.service_name] = { rate: Number(s.rate), unit: s.unit, min: Number(s.min_qty) }; });
      const fee = {};
      fees.forEach((f) => { fee[f.fee_key] = Number(f.amount); });
      return { prices, hanger: fee.hanger || 0, steam: fee.steam || 0, rush: fee.rush || 0 };
    },
    async updateService(name, rate, min) {
      await query("UPDATE services SET rate = @rate, min_qty = @min WHERE service_name = @name", { name, rate, min });
    },
    async updateFee(key, amount) {
      await query("UPDATE fees SET amount = @amount WHERE fee_key = @key", { key, amount });
    },
    async getSettings() {
      const rows = await query("SELECT setting_key, setting_value FROM settings");
      const s = {};
      rows.forEach((r) => { s[r.setting_key] = Number(r.setting_value); });
      return s;
    },
    async updateSetting(key, value) {
      await query("UPDATE settings SET setting_value = @value, updated_at = SYSDATETIME() WHERE setting_key = @key",
        { key, value: String(value) });
    },

    // =================== reading records ===================
    // includeDeleted: Admin sees deleted orders (marked); onlyOpenOrSince: Cashier view
    async transactionsSince(fromDate, opts = {}) {
      let where = " WHERE (t.tx_date >= @from";
      if (opts.orNotReleased) where += " OR t.status <> 'Released'";
      where += ")";
      if (!opts.includeDeleted) where += " AND t.is_deleted = 0";
      return (await query(TX_SELECT + where, { from: fromDate })).map(toTx);
    },
    async getTx(id) {
      const rows = await query(TX_SELECT + " WHERE t.tx_id = @id", { id });
      return rows[0] ? toTx(rows[0]) : null;
    },
    async txLog(txId) {
      return [];
    },
    // the bell: newest changes to orders for this person (ones they deleted are left out), read or not
    async notifications(userId, limit) {
      const counts = await notifCounts(userId);
      const rows = await query(
        `SELECT TOP (@limit) l.log_id AS id, l.tx_id AS txId, l.action, ISNULL(l.details, '') AS details,
                l.user_id AS userId, ISNULL(u.full_name, '') AS byName, ISNULL(u.role, '') AS byRole,
                CONVERT(varchar(19), l.logged_at, 120) AS at, DATEDIFF(SECOND, l.logged_at, SYSDATETIME()) AS ageSec,
                ISNULL(c.full_name, '') AS customer, ISNULL(t.is_deleted, 0) AS deleted,
                CASE WHEN l.log_id <= @upto OR s.is_read = 1 THEN 1 ELSE 0 END AS isRead
         FROM transaction_log l
         LEFT JOIN notification_state s ON s.user_id = @userId AND s.log_id = l.log_id
         LEFT JOIN users u ON u.user_id = l.user_id
         LEFT JOIN transactions t ON t.tx_id = l.tx_id
         LEFT JOIN customers c ON c.customer_id = t.customer_id
         WHERE ISNULL(s.is_deleted, 0) = 0
         ORDER BY l.log_id DESC`, { limit, userId, upto: counts.upto });
      return { rows, unread: counts.unread, latestId: counts.latestId };
    },
    notifCounts,
    // one notification marked read or deleted for this person. `field` comes from the code, never from the page.
    // Returns false when there is no such notification.
    async setNotifState(userId, logId, field) {
      const col = field === "is_deleted" ? "is_deleted" : "is_read";
      const rows = await query(
        `MERGE notification_state WITH (HOLDLOCK) AS s
         USING (SELECT @userId AS user_id, log_id FROM transaction_log WHERE log_id = @logId) AS v
            ON s.user_id = v.user_id AND s.log_id = v.log_id
         WHEN MATCHED THEN UPDATE SET ${col} = 1, updated_at = SYSDATETIME()
         WHEN NOT MATCHED THEN INSERT (user_id, log_id, ${col}) VALUES (v.user_id, v.log_id, 1)
         OUTPUT $action AS done;`, { userId, logId });
      return rows.length > 0;
    },
    // "Mark all as read": everything up to `upto` (the newest one the page has shown) is read
    async markAllNotifRead(userId, upto) {
      await notifReadUpto(userId);
      await query(
        `DECLARE @newest INT = (SELECT ISNULL(MAX(log_id), 0) FROM transaction_log);
         DECLARE @to INT = CASE WHEN @upto < @newest THEN @upto ELSE @newest END;
         UPDATE notification_marks SET read_upto = @to, updated_at = SYSDATETIME() WHERE user_id = @userId AND read_upto < @to;
         DELETE FROM notification_state WHERE user_id = @userId AND is_deleted = 0
           AND log_id <= (SELECT read_upto FROM notification_marks WHERE user_id = @userId);`, { userId, upto });
    },
    async expensesSince(fromDate) {
      return (await query(EXP_SELECT + " WHERE expense_date >= @from", { from: fromDate })).map(toExp);
    },
    async getExpense(id) {
      const rows = await query(EXP_SELECT + " WHERE expense_id = @id", { id });
      return rows[0] ? toExp(rows[0]) : null;
    },
    async expenseTotalForMonth(monthStart) {
      const rows = await query(
        `SELECT ISNULL(SUM(amount), 0) AS total FROM expenses
         WHERE expense_date >= @start AND expense_date < DATEADD(MONTH, 1, @start)`, { start: monthStart });
      return Number(rows[0].total);
    },
    async appointmentsBetween(fromDate, toDate) {
      return (await query(APPT_SELECT + " WHERE a.appt_date BETWEEN @from AND @to", { from: fromDate, to: toDate })).map(toAppt);
    },
    async getAppt(id) {
      const rows = await query(APPT_SELECT + " WHERE a.appt_id = @id", { id });
      return rows[0] ? toAppt(rows[0]) : null;
    },
    async incidentsSince(fromDate) {
      return (await query(INC_SELECT + " WHERE i.incident_date >= @from", { from: fromDate })).map(toInc);
    },
    async incidentsForTx(txId) {
      return (await query(INC_SELECT + " WHERE i.tx_id = @txId", { txId })).map(toInc);
    },
    async getIncident(id) {
      const rows = await query(INC_SELECT + " WHERE i.incident_id = @id", { id });
      return rows[0] ? toInc(rows[0]) : null;
    },

    // =================== writing records ===================
    // next number for a day, e.g. FL-261024-14. UPDLOCK/HOLDLOCK stops two users getting the same number.
    async nextId(kind, prefix) {
      const [table, column] = ID_COLUMNS[kind];
      const rows = await query(
        `SELECT ISNULL(MAX(CAST(SUBSTRING(${column}, LEN(@prefix) + 1, 10) AS INT)), 0) + 1 AS n
         FROM ${table} WITH (UPDLOCK, HOLDLOCK) WHERE ${column} LIKE @prefix + '%'`,
        { prefix });
      return prefix + String(rows[0].n).padStart(2, "0");
    },

    // finds the customer by name + phone, or adds them; returns customer_id
    async upsertCustomer(name, phone, address) {
      const found = await query(
        "SELECT customer_id FROM customers WHERE full_name = @name AND phone = @phone", { name, phone });
      if (found[0]) {
        if (address) await query("UPDATE customers SET address = @address WHERE customer_id = @id",
          { address, id: found[0].customer_id });
        return found[0].customer_id;
      }
      const rows = await query(
        `INSERT INTO customers (full_name, phone, address) OUTPUT INSERTED.customer_id
         VALUES (@name, @phone, @address)`, { name, phone, address: address || null });
      return rows[0].customer_id;
    },

    async insertTransaction(t) {
      await query(
        `INSERT INTO transactions (tx_id, customer_id, tx_date, tx_time, service_name, qty, hanger, steam, rush,
            base_amount, addons_amount, rush_fee, delivery_fee, total, payment, paid_at, status, sms_sent,
            fulfil, address, landmark, lat, lng, distance_km, created_by)
         VALUES (@id, @customerId, @date, @time, @service, @qty, @hanger, @steam, @rush,
            @base, @addons, @rushFee, @deliveryFee, @total, @payment,
            CASE WHEN @payment IS NULL THEN NULL ELSE SYSDATETIME() END, 'Pending', 0,
            @fulfil, @address, @landmark, @lat, @lng, @distanceKm, @userId)`,
        t);
    },

    async updateTransaction(id, fields) {
      const params = { id };
      const sets = setClause({
        customerId: "customer_id", service: "service_name", qty: "qty", hanger: "hanger", steam: "steam",
        rush: "rush", base: "base_amount", addons: "addons_amount", rushFee: "rush_fee", deliveryFee: "delivery_fee",
        total: "total", payment: "payment", status: "status", smsSent: "sms_sent", releasedOn: "released_on",
        fulfil: "fulfil", address: "address", landmark: "landmark", lat: "lat", lng: "lng", distanceKm: "distance_km",
        updatedBy: "updated_by"
      }, fields, params);
      if ("payment" in fields) sets.push("paid_at = CASE WHEN @payment IS NULL THEN NULL ELSE ISNULL(paid_at, SYSDATETIME()) END");
      if ("updatedBy" in fields) sets.push("updated_at = SYSDATETIME()");
      if (sets.length) await query(`UPDATE transactions SET ${sets.join(", ")} WHERE tx_id = @id`, params);
    },

    async softDeleteTransaction(id, userId, reason) {
      await query(
        `UPDATE transactions SET is_deleted = 1, deleted_at = SYSDATETIME(), deleted_by = @userId, delete_reason = @reason
         WHERE tx_id = @id`, { id, userId, reason });
    },

    async insertLog(txId, action, details, userId) {
      await query("INSERT INTO transaction_log (tx_id, action, details, user_id) VALUES (@txId, @action, @details, @userId)",
        { txId, action, details: details ? String(details).slice(0, 500) : null, userId: userId || null });
    },

    async insertDelivery(txId, staffId) {
      await query("INSERT INTO deliveries (tx_id, staff_id, status) VALUES (@txId, @staffId, 'Pending')",
        { txId, staffId: staffId || null });
    },
    async updateDelivery(txId, fields) {
      const params = { txId };
      const sets = ["updated_at = SYSDATETIME()"].concat(setClause({ staffId: "staff_id", status: "status" }, fields, params));
      await query(`UPDATE deliveries SET ${sets.join(", ")} WHERE tx_id = @txId`, params);
    },
    async deleteDelivery(txId) {
      await query("DELETE FROM deliveries WHERE tx_id = @txId", { txId });
    },

    async updateAppointment(id, fields) {
      const params = { id };
      const sets = setClause({ status: "status", staffId: "staff_id", txId: "tx_id" }, fields, params);
      if (sets.length) await query(`UPDATE appointments SET ${sets.join(", ")} WHERE appt_id = @id`, params);
    },

    async insertIncident(i) {
      await query(
        `INSERT INTO incidents (incident_id, tx_id, incident_date, staff_id, reason, resolved)
         VALUES (@id, @txId, @date, @staffId, @reason, 0)`, i);
    },
    async resolveIncidents(txId, resolution) {
      await query("UPDATE incidents SET resolved = 1, resolution = @resolution WHERE tx_id = @txId AND resolved = 0",
        { txId, resolution });
    },
    async resolveIncident(id, resolution) {      // one incident (the owner's Resolve button)
      await query("UPDATE incidents SET resolved = 1, resolution = @resolution WHERE incident_id = @id AND resolved = 0",
        { id, resolution });
    },

    // ---------- customer complaints and feedback ----------
    async complaintsSince(fromDate) {
      return (await query(CMP_SELECT + " WHERE c.created_at >= @from", { from: fromDate })).map(toCmp);
    },
    async getComplaint(id) {
      const rows = await query(CMP_SELECT + " WHERE c.complaint_id = @id", { id });
      return rows[0] ? toCmp(rows[0]) : null;
    },
    async insertComplaint(c) {
      await query(
        `INSERT INTO customer_complaints (complaint_id, tx_id, kind, problem, stars, message, source, status, logged_by, inbox_id)
         VALUES (@id, @txId, @kind, @problem, @stars, @message, @source, @status, @loggedBy, @inboxId)`,
        { problem: null, stars: null, message: null, status: null, loggedBy: null, inboxId: null, ...c });
    },
    async resolveComplaint(id, resolution, userId) {
      await query(
        `UPDATE customer_complaints SET status = 'Resolved', resolution = @resolution, resolved_by = @userId, resolved_at = SYSDATETIME()
         WHERE complaint_id = @id AND status = 'Open'`, { id, resolution, userId });
    },
    async inboxItemSaved(inboxId) {             // the online inbox may send an item again; save it once
      return (await query("SELECT 1 AS x FROM customer_complaints WHERE inbox_id = @inboxId", { inboxId })).length > 0;
    },

    // each order's feedback link: ?k=CODE
    async getLink(txId) {
      const rows = await query("SELECT tx_id AS txId, code, CONVERT(char(10), expires_on, 23) AS expiresOn, used_at AS usedAt FROM complaint_links WHERE tx_id = @txId", { txId });
      return rows[0] || null;
    },
    async getLinkByCode(code) {
      const rows = await query("SELECT tx_id AS txId, code, CONVERT(char(10), expires_on, 23) AS expiresOn, used_at AS usedAt FROM complaint_links WHERE code = @code", { code });
      return rows[0] || null;
    },
    async insertLink(txId, code, expiresOn) {
      await query("INSERT INTO complaint_links (tx_id, code, expires_on) VALUES (@txId, @code, @expiresOn)", { txId, code, expiresOn });
    },
    async linksToPush() {                        // new links the online inbox doesn't know yet (with the customer's number)
      return query(
        `SELECT l.tx_id AS txId, l.code, CONVERT(char(10), l.expires_on, 23) AS expiresOn, cu.phone
         FROM complaint_links l
         JOIN transactions t ON t.tx_id = l.tx_id
         JOIN customers cu ON cu.customer_id = t.customer_id
         WHERE l.pushed = 0 AND l.expires_on >= CAST(SYSDATETIME() AS date)`);
    },
    async markLinksPushed(txIds) {
      for (const txId of txIds) await query("UPDATE complaint_links SET pushed = 1 WHERE tx_id = @txId", { txId });
    },
    async markLinkUsed(txId) {
      await query("UPDATE complaint_links SET used_at = SYSDATETIME() WHERE tx_id = @txId AND used_at IS NULL", { txId });
    },

    async insertExpense(e) {
      await query(
        `INSERT INTO expenses (expense_id, expense_date, category, description, details, amount, created_by)
         VALUES (@id, @date, @category, @description, @details, @amount, @userId)`, e);
    },

    async insertSms(txId, phone, message) {
      const rows = await query(
        "INSERT INTO sms_log (tx_id, phone, message) OUTPUT INSERTED.sms_id VALUES (@txId, @phone, @message)",
        { txId, phone, message });
      return rows[0].sms_id;
    },
    async setSmsStatus(smsId, status) {
      await query("UPDATE sms_log SET status = @status WHERE sms_id = @smsId", { smsId, status: String(status).slice(0, 120) });
    },
    async insertFeedback(feedback) {
      const rows = await query(
        `INSERT INTO feedback (user_id, feedback_type, subject, message, page, browser_info)
         OUTPUT INSERTED.feedback_id
         VALUES (@userId, @type, @subject, @message, @page, @browserInfo)`,
        { userId: feedback.userId, type: feedback.type, subject: feedback.subject, message: feedback.message,
          page: feedback.page, browserInfo: feedback.browserInfo });
      return rows[0].feedback_id;
    },
    async logSecurityEvent(userId, event, details) {
      await query("INSERT INTO security_log (user_id, event, details) VALUES (@userId, @event, @details)",
        { userId, event, details: details ? String(details).slice(0, 200) : null });
    },
    async getSecurityLog(days = 30) {
      return query(
        `SELECT TOP 100 u.full_name, u.email, s.event, s.details, CONVERT(varchar(16), s.logged_at, 120) AS logged_at
         FROM security_log s
         JOIN users u ON s.user_id = u.user_id
         WHERE s.logged_at >= DATEADD(DAY, -@days, SYSDATETIME())
         ORDER BY s.logged_at DESC`, { days });
    },
    async getAllFeedback() {
      return query(
        `SELECT TOP 200 f.feedback_id AS id, u.full_name, u.role, f.feedback_type, f.subject, f.message,
                ISNULL(f.page, '') AS page, f.status, CONVERT(varchar(16), f.created_at, 120) AS created_at
         FROM feedback f
         JOIN users u ON f.user_id = u.user_id
         ORDER BY f.created_at DESC`);
    }
  };
}

// Runs several queries as ONE database transaction: all succeed, or none are saved
async function withTransaction(work) {
  const pool = await getPool();
  const trx = new sql.Transaction(pool);
  await trx.begin();
  try {
    const result = await work(makeRepo(trx));
    await trx.commit();
    return result;
  } catch (err) {
    try { await trx.rollback(); } catch (e) { /* already rolled back */ }
    throw err;
  }
}

// Plain (non-transaction) queries
async function repo() {
  return makeRepo(await getPool());
}

module.exports = { repo, withTransaction, makeRepo };
