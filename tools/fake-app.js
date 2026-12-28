const { app, BrowserWindow } = require('electron');
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 900, height: 600, title: 'Fake Other App', x: 120, y: 80 });
  w.loadURL('data:text/html,<body style="background:%23f0f0f0;font:16px sans-serif;padding:40px">其他应用窗口（用于验证 Widget 隐藏）</body>');
  w.once('ready-to-show', () => { w.show(); w.focus(); });
  setTimeout(() => app.quit(), 12000);
});
