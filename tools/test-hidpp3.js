'use strict';
const { app } = require('electron');
app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (a) => Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join(' ');

async function drain(dev) {
  const got = [];
  for (let i = 0; i < 8; i++) {
    try {
      const r = dev.readTimeout(120);
      if (r && r.length) got.push(hex(r));
    } catch (e) {}
    await sleep(20);
  }
  return got;
}

app.whenReady().then(async () => {
  const HID = require('node-hid');
  const cands = HID.devices().filter((d) => d.vendorId === 0x046d && d.usagePage === 0xff00);
  const paths = cands.map((c) => c.path);

  for (const p of paths) {
    const usage = cands.find((c) => c.path === p).usage;
    let dev;
    try { dev = new HID.HID(p); } catch (e) { continue; }
    console.log('\n=== usage=' + usage);
    await drain(dev);

    for (const idx of [0xff, 0x00, 0x01, 0x02]) {
      // IRoot ping (function 1)
      const pkt = [0x11, idx, 0x00, 0x1a, 0x00, 0x00, 0x00];
      try {
        dev.write(pkt);
      } catch (e) { console.log('  idx', idx, 'write fail'); continue; }
      await sleep(120);
      const got = await drain(dev);
      console.log('  idx=0x' + idx.toString(16), got.length ? got.join(' | ') : '(no response)');
    }
    try { dev.close(); } catch {}
  }
  app.quit();
});
