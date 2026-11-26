// backup.js - saves a copy of the whole database in a .bak file:
//   * automatically, once a day, while Wash Track is open
//   * whenever the Admin presses Settings > Backup > "Back up now"
// The newest BACKUP_KEEP files are kept; older ones are deleted.
//
// SQL Server itself writes the file, so it must be on THIS computer, and the backup folder
// must let the SQL Server service write there. This file gives it that permission (icacls).
// To bring a backup back: SQL Server Management Studio > right-click "Databases" >
// "Restore Database..." > Device > choose the .bak file (steps also shown in Settings > Backup).
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { sql, getPool, config } = require("./db");

const FILE_PATTERN = /^WashTrack_\d{4}-\d{2}-\d{2}_\d{4}\.bak$/;   // only files this app made
const EVERY_HOURS = 24;

const keep = () => Math.max(1, Math.floor(Number(process.env.BACKUP_KEEP) || 14));
const autoOn = () => String(process.env.AUTO_BACKUP || "on").trim().toLowerCase() !== "off";

// BACKUP_DIR, or "Wash Track Backups" in Documents (the desktop app passes the real Documents folder)
function folder() {
  const docs = process.env.WASHTRACK_DOCS || path.join(os.homedir(), "Documents");
  return path.resolve(String(process.env.BACKUP_DIR || "").trim() || path.join(docs, "Wash Track Backups"));
}

function isLocalServer() {
  const host = String(config.server || "").split("\\")[0].trim().toLowerCase();
  return ["", ".", "(local)", "localhost", "127.0.0.1", "::1", os.hostname().toLowerCase()].includes(host);
}

const pad = (n) => String(n).padStart(2, "0");
const day = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const stamp = (d) => day(d) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());   // "2026-11-23 17:05"

// the backups in the folder, newest first
function listBackups(dir = folder()) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => FILE_PATTERN.test(n)); } catch (e) { return []; }
  return names.sort().reverse().map((name) => {
    const st = fs.statSync(path.join(dir, name));
    return { name, at: st.mtime, mb: Math.round(st.size / 1048576 * 10) / 10 };
  });
}

// lets the SQL Server service write in the folder (once per folder)
let grantedFor = "";
async function letSqlServerWrite(pool, dir) {
  if (process.platform !== "win32" || grantedFor === dir) return;
  const svc = (await pool.request().query("SELECT @@SERVICENAME AS name")).recordset[0].name;
  const account = svc === "MSSQLSERVER" ? "NT Service\\MSSQLSERVER" : "NT Service\\MSSQL$" + svc;
  await new Promise((resolve) => execFile("icacls", [dir, "/grant", account + ":(OI)(CI)M"], { windowsHide: true }, () => resolve()));
  grantedFor = dir;
}

function friendly(err, dir) {
  const m = String(err && err.message || err);
  if (err && err.syscall === "mkdir") return "Can't make the backup folder " + dir + ". Check BACKUP_DIR in the settings file.";
  if (/permission denied|not have permission|BACKUP DATABASE permission/i.test(m)) {
    return "The database login isn't allowed to make backups yet. Run server/database/update-2026-11.sql once in SQL Server Management Studio.";
  }
  if (/Operating system error 5|Access is denied/i.test(m)) {
    return "SQL Server isn't allowed to save in " + dir + ". Put another folder in BACKUP_DIR in the settings file.";
  }
  if (/Operating system error 3|cannot find the path/i.test(m)) return "The backup folder can't be found: " + dir;
  if (/ConnectionError|ESOCKET|ELOGIN|ETIMEOUT|Failed to connect|Login failed/i.test(m)) return "Can't reach the database, so no backup was made.";
  return "The backup failed: " + m.slice(0, 200);
}

let running = null;
let lastError = "";
let lastErrorAt = "";

// makes one backup now; resolves with status(), or throws an error with a clear message
function backupNow() {
  if (running) return running;                 // a backup is already being made: wait for it
  running = (async () => {
    const dir = folder();
    const pool = new sql.ConnectionPool({ ...config, requestTimeout: 10 * 60 * 1000, pool: { max: 1, min: 0 } });
    try {
      if (!isLocalServer()) throw new Error("Backups only work when SQL Server is on this computer (DB_SERVER is " + config.server + ").");
      fs.mkdirSync(dir, { recursive: true });
      await pool.connect();
      await letSqlServerWrite(pool, dir);
      const file = path.join(dir, "WashTrack_" + stamp(new Date()).replace(" ", "_").replace(":", "") + ".bak");
      await pool.request()
        .input("db", sql.NVarChar(128), config.database)
        .input("file", sql.NVarChar(400), file)
        .input("label", sql.NVarChar(128), "Wash Track backup " + stamp(new Date()))
        .query("BACKUP DATABASE @db TO DISK = @file WITH INIT, CHECKSUM, NAME = @label");
      if (!fs.existsSync(file)) throw new Error("The backup file wasn't created.");
      listBackups(dir).slice(keep()).forEach((b) => { try { fs.unlinkSync(path.join(dir, b.name)); } catch (e) { /* in use: next time */ } });
      lastError = ""; lastErrorAt = "";
      console.log("[BACKUP saved] " + file);
    } catch (err) {
      const msg = String((err && err.message) || err);
      lastError = msg.startsWith("Backups only work") ? msg : friendly(err, dir);
      lastErrorAt = stamp(new Date());
      console.error("[BACKUP failed] " + (err && err.message));
      const e = new Error(lastError);
      e.status = 500;
      throw e;
    } finally {
      pool.close().catch(() => {});
    }
    return status();
  })();
  running.finally(() => { running = null; }).catch(() => {});
  return running;
}

// how big the database is, and the most it may grow (SQL Server Express has a limit)
async function databaseSize() {
  const pool = await getPool();
  const r = (await pool.request().query(`
    SELECT CAST(SUM(CASE WHEN type = 0 THEN CAST(FILEPROPERTY(name, 'SpaceUsed') AS bigint) ELSE 0 END) * 8 / 1024.0 AS decimal(12, 1)) AS usedMb,
           CAST(SERVERPROPERTY('EngineEdition') AS int) AS engine,
           CAST(SERVERPROPERTY('ProductMajorVersion') AS int) AS major
    FROM sys.database_files`)).recordset[0];
  // Express: 50 GB from SQL Server 2025 (version 17), 10 GB before that; other editions: no practical limit
  const limitMb = r.engine === 4 ? (r.major >= 17 ? 50 : 10) * 1024 : null;
  return { usedMb: Number(r.usedMb), limitMb };
}

async function status() {
  const files = listBackups();
  let db = null;
  try { db = await databaseSize(); } catch (e) { /* database down: the page says so */ }
  const latest = files[0] ? { file: files[0].name, at: stamp(files[0].at), mb: files[0].mb } : null;
  return {
    folder: folder(), keep: keep(), auto: autoOn(), count: files.length, latest,
    hoursSince: files[0] ? Math.floor((Date.now() - files[0].at) / 3600000) : null,
    running: !!running, lastError, lastErrorAt, db
  };
}

// checks every hour; makes a backup when the newest one is a day old (or there is none)
function startAutoBackup() {
  if (!autoOn()) return;
  const check = () => {
    const newest = listBackups()[0];
    if (!newest || Date.now() - newest.at >= EVERY_HOURS * 3600000) backupNow().catch(() => { /* shown in Settings */ });
  };
  setTimeout(check, 60 * 1000).unref();          // a minute after start, so opening the app stays fast
  setInterval(check, 60 * 60 * 1000).unref();
}

module.exports = { backupNow, status, startAutoBackup, folder };
