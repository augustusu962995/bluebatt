const { app } = require('electron');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const Hidpp = require('../lib/hidpp');
  const h = new Hidpp();
  console.log('available', h.available);
  const t0 = Date.now();
  const r = await h.scan();
  console.log('elapsed', Date.now() - t0, 'ms');
  console.log('status', JSON.stringify(r.status));
  console.log('devices', JSON.stringify(r.devices, null, 2));
  app.quit();
});
