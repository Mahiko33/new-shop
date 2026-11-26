// main.js - the Wash Track desktop app: runs the server inside the app, then opens the window.
const { app, BrowserWindow, dialog, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");
const { spawn } = require("child_process");

let mainWindow = null;

// the installed app keeps server/ and client/ next to app.asar ("extraResources" in package.json)
const SERVER_DIR = app.isPackaged ? path.join(process.resourcesPath, "server") : path.join(__dirname, "server");

// settings: server/.env while developing; %APPDATA%\Wash Track\.env once installed,
// so passwords never travel inside the installer
function settingsFile() {
  return app.isPackaged ? path.join(app.getPath("userData"), ".env") : path.join(SERVER_DIR, ".env");
}

function serverAnswers(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/`, (res) => { res.resume(); resolve(res.statusCode < 500); });
    req.on("error", () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

function openInEditor(file) {
  if (process.platform === "win32") spawn("notepad.exe", [file], { detached: true, stdio: "ignore" }).unref();
  else shell.showItemInFolder(file);
}

// returns the port the server listens on, or null when the app can't start yet
async function startServer() {
  const file = settingsFile();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(SERVER_DIR, ".env.example"), file);
    await dialog.showMessageBox({
      type: "info", title: "Wash Track setup", buttons: ["Open the settings file"],
      message: "Fill in the Wash Track settings, save the file, then start Wash Track again.",
      detail: "Put the SQL Server and email settings in:\n" + file
    });
    openInEditor(file);
    return null;
  }

  process.env.WASHTRACK_ENV = file;
  process.env.WASHTRACK_DOCS = app.getPath("documents");   // backups go to Documents\Wash Track Backups
  const server = require(path.join(SERVER_DIR, "server.js"));
  try {
    await server.start();
    return server.PORT;
  } catch (err) {
    // a Wash Track server is already running on this port (for example "npm start"): use it
    if (err.code === "EADDRINUSE" && await serverAnswers(server.PORT)) return server.PORT;
    dialog.showErrorBox("Wash Track couldn't start", err.code === "EADDRINUSE"
      ? `Port ${server.PORT} is used by another program. Close it, or change PORT in:\n${file}`
      : err.message);
    return null;
  }
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: { preload: path.join(__dirname, "preload.js"), nodeIntegration: false, contextIsolation: true }
  });
  mainWindow.loadURL(`http://localhost:${port}/pages/login.html`);
  mainWindow.on("closed", () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  const port = await startServer();
  if (!port) { app.quit(); return; }
  createWindow(port);
  app.on("activate", () => { if (!mainWindow) createWindow(port); });
});

app.on("window-all-closed", () => app.quit());
