'use strict';
// 通过 CDP 切换页面并强制截取最新帧：node tools/cdp-capture.js <view> <outfile> <port>
const fs = require('fs');

const view = process.argv[2] || 'devices';
const out = process.argv[3] || `shot-${view}.png`;
const port = process.argv[4] || '9334';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  const t = list.find((p) => (p.title || '').includes('BlueBatt'));
  if (!t) { console.log('NO_TARGET'); process.exit(1); }

  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();

  const send = (method, params = {}) => new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

  ws.onmessage = (e) => {
    const d = JSON.parse(e.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
  };

  await new Promise((r) => { ws.onopen = r; });

  if (view !== 'devices') {
    await send('Runtime.evaluate', {
      expression: `document.querySelector('.nav-item[data-view="${view}"]').click(); 'ok'`,
    });
    await sleep(1400);
  }

  const scroll = Number(process.argv[5] || 0);
  if (scroll) {
    await send('Runtime.evaluate', {
      expression: `document.getElementById('pages').scrollTop = ${scroll}; 'ok'`,
    });
    await sleep(600);
  }
  await sleep(400);

  const res = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  if (res && res.data) {
    fs.writeFileSync(out, Buffer.from(res.data, 'base64'));
    console.log('CAPTURE_OK', out);
  } else {
    console.log('CAPTURE_FAIL');
  }
  process.exit(0);
})();
