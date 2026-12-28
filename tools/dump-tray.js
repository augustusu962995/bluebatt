const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 200, height: 200 });
  await win.loadFile(path.join(__dirname, '..', 'src', 'tray.html'));
  const all = await win.webContents.executeJavaScript('window.__renderAll()');
  const dir = path.join(__dirname, '..', 'tray-previews');
  fs.mkdirSync(dir, { recursive: true });
  for (const style of Object.keys(all)) {
    for (const lv of ['u', '20', '90', '90c']) {
      if (all[style][lv]) fs.writeFileSync(path.join(dir, `${style}-${lv}.png`), Buffer.from(all[style][lv].split(',')[1], 'base64'));
    }
  }
  console.log('TRAY_OK', Object.keys(all).join(','));
  app.quit();
});
