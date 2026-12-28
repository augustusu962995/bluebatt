'use strict';
const { app } = require('electron');

app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (a) => Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join(' ');

app.whenReady().then(async () => {
  const HID = require('node-hid');
  const cands = HID.devices().filter((d) => d.vendorId === 0x046d && d.usagePage === 0xff00);
  console.log('CANDS', cands.length);

  for (const c of cands) {
    console.log('\n=== usage=' + c.usage + ' path=' + c.path.slice(-40));
    let dev;
    try { dev = new HID.HID(c.path); } catch (e) { console.log('  open fail:', e.message); continue; }

    for (const [label, pkt] of [
      ['short-11', [0x11, 0xff, 0x00, 0x0a, 0x00, 0x00, 0x00]],
      ['long-20', [0x20, 0xff, 0x00, 0x0a, 0x00, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ]) {
      try {
        const n = dev.write(pkt);
        console.log('  write', label, 'ok bytes=' + n);
        await sleep(80);
        try {
          const r = dev.readTimeout(300);
          console.log('  read  ', label, '->', r ? hex(r) : 'null');
        } catch (e) { console.log('  read   timeout'); }
      } catch (e) {
        console.log('  write', label, 'FAIL', e.message.slice(0, 80));
      }
    }
    try { dev.close(); } catch {}
  }
  app.quit();
});
