const { app } = require('electron');
app.disableHardwareAcceleration();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const hex = (a) => Array.from(a).map(b => b.toString(16).padStart(2,'0')).join(' ');
app.whenReady().then(async () => {
  const HID = require('node-hid');
  const t = HID.devices().find(d => d.vendorId === 0x046d && d.usagePage === 0xff00 && d.usage === 2);
  console.log('target', !!t);
  if (!t) { app.quit(); return; }
  const dev = new HID.HID(t.path);
  for (const idx of [0xff, 1, 2]) {
    dev.write([0x11, idx, 0x00, 0x1a, 0, 0, 0]);
    let got = null;
    for (let i = 0; i < 12; i++) {
      await sleep(250);
      try { const r = dev.readTimeout(250); if (r && r.length) { got = hex(r); break; } } catch(e) {}
    }
    console.log('idx', idx.toString(16), '->', got || 'no-response');
  }
  dev.close(); app.quit();
});
