'use strict';
const { app, BrowserWindow, desktopCapturer } = require('electron');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 200, height: 200 });
  await win.loadURL('data:text/html,<html><body></body></html>');
  await new Promise((r) => setTimeout(r, 900));
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1600, height: 900 } });
  if (sources[0]) {
    fs.writeFileSync(path.join(__dirname, '..', 'screen-live.png'), sources[0].thumbnail.toPNG());
    console.log('SCREEN_OK');
  }
  app.quit();
});
