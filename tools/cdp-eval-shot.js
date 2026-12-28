const fs = require('fs');
const expr = process.argv[2]; const out = process.argv[3]; const port = process.argv[4] || '9345';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
  const t = list.find(p => (p.title || '').includes('BlueBatt'));
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  const send = (m, p = {}) => new Promise(res => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method: m, params: p })); });
  ws.onmessage = e => { const d = JSON.parse(e.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); } };
  await new Promise(r => { ws.onopen = r; });
  await send('Runtime.evaluate', { expression: expr });
  await sleep(900);
  const res = await send('Page.captureScreenshot', { format: 'png' });
  if (res && res.data) { fs.writeFileSync(out, Buffer.from(res.data, 'base64')); console.log('EVAL_SHOT_OK', out); }
  process.exit(0);
})();
