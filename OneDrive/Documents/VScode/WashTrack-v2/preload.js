// preload.js - Security bridge between main and renderer processes
// This file is loaded before the page, with access to Node APIs
// but the page cannot access Node directly
const { contextBridge } = require('electron');

// Expose safe APIs to the frontend
contextBridge.exposeInMainWorld('electron', {
  isElectron: true,
  platform: process.platform,
  version: process.env.npm_package_version || '1.0.0'
});

// Log that the app is running
console.log('Wash Track Desktop App v' + (process.env.npm_package_version || '1.0.0'));
console.log('Platform: ' + process.platform);
