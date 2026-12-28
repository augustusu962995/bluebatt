'use strict';
const { app } = require('electron');
app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (a) => Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join(' ');

async function req(dev, idx, featIdx, func, params = []) {
  const pkt = [0x11, idx, featIdx, ((func & 0x0f) << 4) | 0x0a, ...params, 0, 0, 0].slice(0, 7);
  try { dev.write(pkt); } catch (e) { return null; }
  for (let i = 0; i < 10; i++) {
    await sleep(45);
    try {
      const r = dev.readTimeout(90);
      if (!r || !r.length) continue;
      if (r[0] === 0x11 && r[1] === idx && r[2] === featIdx) return Array.from(r);
    } catch (e) {}
  }
  return null;
}

async function getFeature(dev, idx, featureId) {
  const r = await req(dev, idx, 0x00, 0, [featureId >> 8, featureId & 0xff]);
  if (!r) return 0;
  return r[4];
}

async function getName(dev, idx) {
  const fi = await getFeature(dev, idx, 0x0005);
  if (!fi) return '';
  const cnt = await req(dev, idx, fi, 0, [0x00]);
  const n = cnt ? cnt[4] : 1;
  let out = '';
  for (let i = 0; i < Math.min(n, 3); i++) {
    const r = await req(dev, idx, fi, 1, [i]);
    if (!r) break;
    out += r.slice(4).map((b) => String.fromCharCode(b)).join('');
  }
  return out.replace(/\0.*$/, '').trim();
}

app.whenReady().then(async () => {
  const HID = require('node-hid');
  const t = HID.devices().find((d) => d.vendorId === 0x046d && d.usagePage === 0xff00 && d.usage === 2);
  if (!t) { console.log('NO_TARGET'); app.quit(); return; }
  const dev = new HID.HID(t.path);
  console.log('OPEN', t.product, t.productId.toString(16));

  for (let idx = 1; idx <= 6; idx++) {
    const ping = await req(dev, idx, 0x00, 1, [0, 0, 0]);
    if (!ping) { console.log('slot', idx, 'empty'); continue; }
    const ver = ping[4] + '.' + ping[5];
    const fi = await getFeature(dev, idx, 0x1000);
    let batt = null, charging = null, flags = null;
    if (fi) {
      const r = await req(dev, idx, fi, 0, [0]);
      if (r) { batt = r[4]; flags = r[5]; charging = r[6]; }
    }
    const name = await getName(dev, idx);
    console.log('slot', idx, 'proto', ver, '| battery', batt, '| flags', flags, '| charging', charging, '| name', JSON.stringify(name));
    if (batt !== null) console.log('   raw', hex((await req(dev, idx, fi, 0, [0])) || []));
  }
  dev.close();
  app.quit();
});
