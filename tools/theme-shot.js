'use strict';
// 切换主题后截取设备页：node tools/theme-shot.js <theme> <out> <port>
const fs = require('fs');
const theme = process.argv[2] || 'classic';
const out = process.argv[3] || `theme-${theme}.png`;
const port = process.argv[4] || '9343';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  const t = list.find((p) => (p.title || '').includes('BlueBatt'));
  if (!t) { console.log('NO_TARGET'); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((res) => {
    const mid = ++id; pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  ws.onmessage = (e) => {
    const d = JSON.parse(e.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
  };
  await new Promise((r) => { ws.onopen = r; });

  await send('Runtime.evaluate', { expression: `document.querySelector('.nav-item[data-view="settings"]').click(); 'ok'` });
  await sleep(500);
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-theme="${theme}"]').click(); 'ok'` });
  await sleep(600);
  await send('Runtime.evaluate', { expression: `document.querySelector('.nav-item[data-view="devices"]').click(); 'ok'` });
  await sleep(900);

  const res = await send('Page.captureScreenshot', { format: 'png' });
  if (res && res.data) {
    fs.writeFileSync(out, Buffer.from(res.data, 'base64'));
    console.log('THEME_OK', theme, out);
  }
  process.exit(0);
})();
