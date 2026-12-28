const { app } = require('electron');
app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (a) => Array.from(a || []).map((b) => b.toString(16).padStart(2, '0')).join(' ');

app.whenReady().then(async () => {
  const HID = require('node-hid');
  const all = HID.devices();
  const pad = all.filter((d) => d.vendorId === 0x045e && d.productId === 0x02ff);
  console.log('xbox-hid collections', pad.length);
  for (const p of pad) {
    console.log(` up=${p.usagePage} u=${p.usage} iface=${p.interface}`);
  }
  for (const p of pad) {
    let dev;
    try {
      dev = new HID.HID(p.path);
    } catch (e) {
      console.log(' OPEN_FAIL', String(e.message).slice(0, 50));
      continue;
    }
    console.log(`--- up=${p.usagePage} u=${p.usage} ---`);
    // feature report 扫描
    for (let rid = 0; rid <= 8; rid++) {
      try {
        const buf = dev.getFeatureReport(rid, 64);
        const body = Array.from(buf).slice(1);
        if (body.some((b) => b !== 0)) console.log(`  feat#${rid} = ${hex(body.slice(0, 20))}`);
      } catch (e) {}
    }
    // input report 样例
    try {
      const r = dev.readTimeout(500);
      console.log('  input =', r && r.length ? hex(r.slice(0, 20)) : 'none');
    } catch (e) {
      console.log('  input err', String(e.message).slice(0, 40));
    }
    try { dev.close(); } catch {}
    await sleep(200);
  }
  app.quit();
});
