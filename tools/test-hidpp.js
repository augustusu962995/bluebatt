'use strict';
// 真机验证 HID++ 2.0 电量读取：node tools/test-hidpp.js（Electron 下运行）
const { app } = require('electron');

app.disableHardwareAcceleration();

function hex(a) { return a.map((b) => b.toString(16).padStart(2, '0')).join(' '); }

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function queryDev(dev, idx) {
  const out = {};
  // IRoot.getFeature(0x1000)
  const req = [0x11, idx, 0x00, 0x0a, 0x10, 0x00, 0x00];
  dev.write(req);
  let featIdx = 0;
  for (let i = 0; i < 6; i++) {
    await sleep(60);
    try {
      const r = dev.readTimeout(200);
      if (!r) continue;
      if (r[1] !== idx) continue;
      if (r[2] === 0x00 && r[3] === 0x0a) {
        featIdx = r[4];
        out.rootRaw = hex(r.slice(0, 10));
        break;
      }
    } catch (e) { /* timeout */ }
  }
  if (!featIdx) { out.error = 'no-battery-feature'; return out; }
  out.featIdx = featIdx;

  // getBatteryLevelStatus
  dev.write([0x11, idx, featIdx, 0x0a, 0x00, 0x00, 0x00]);
  for (let i = 0; i < 6; i++) {
    await sleep(60);
    try {
      const r = dev.readTimeout(200);
      if (!r) continue;
      if (r[1] !== idx || r[2] !== featIdx) continue;
      out.raw = hex(r.slice(0, 10));
      out.battery = r[4];
      out.flags = r[5];
      out.charging = r[6];
      out.external = r[7];
      return out;
    } catch (e) {}
  }
  out.error = 'no-response';
  return out;
}

app.whenReady().then(async () => {
  let HID;
  try {
    HID = require('node-hid');
  } catch (e) {
    console.log('NODE_HID_FAIL', e.message);
    app.quit();
    return;
  }
  const all = HID.devices();
  console.log('NODE_HID_OK total=' + all.length);
  const target = all.find((d) => d.vendorId === 0x046d && d.usagePage === 0xff00 && d.usage === 1);
  if (!target) { console.log('NO_RECEIVER'); app.quit(); return; }
  console.log('TARGET', target.product, target.path.slice(0, 50));

  let dev;
  try {
    dev = new HID.HID(target.path);
  } catch (e) {
    console.log('OPEN_FAIL', e.message);
    app.quit();
    return;
  }
  console.log('OPEN_OK');

  for (let i = 1; i <= 7; i++) {
    const r = await queryDev(dev, i);
    console.log('SLOT', i, JSON.stringify(r));
  }
  try { dev.close(); } catch {}
  app.quit();
});
