'use strict';

const http = require('http');

/**
 * 统一标准数据接口（本地 HTTP）
 *  GET /                     → 可视化面板
 *  GET /api/v1/status        → 完整状态
 *  GET /api/v1/devices       → 设备数组
 *  GET /api/v1/device        → 第 1 台可见设备（免费版导出范围）
 *  GET /api/v1/primary       → 同上（别名）
 */
class ApiServer {
  constructor() {
    this.server = null;
    this.payload = null;
    this.getPayload = null;
    this.port = 0;
    this.startedAt = 0;
    this.requests = 0;
  }

  setPayload(p) { this.payload = p; }

  start(port, getPayload) {
    this.getPayload = getPayload;
    this.stop();
    this.tryListen(port, 0);
  }

  tryListen(port, attempt) {
    if (attempt > 6) return;
    const server = http.createServer((req, res) => this.handle(req, res));
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        this.tryListen(port + 1, attempt + 1);
      } else {
        console.error('数据接口启动失败', err.message);
      }
    });
    server.listen(port, '127.0.0.1', () => {
      this.server = server;
      this.port = port;
      this.startedAt = Date.now();
      console.log('[BlueBatt] 数据接口 http://127.0.0.1:' + port);
    });
  }

  stop() {
    if (this.server) {
      try { this.server.close(); } catch {}
      this.server = null;
    }
  }

  info() {
    return {
      running: !!this.server,
      port: this.port,
      baseUrl: this.server ? `http://127.0.0.1:${this.port}` : '',
      startedAt: this.startedAt,
      requests: this.requests,
    };
  }

  current() {
    if (this.getPayload) return this.getPayload();
    return this.payload || {};
  }

  json(res, code, obj) {
    const body = JSON.stringify(obj, null, 2);
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }

  handle(req, res) {
    this.requests++;
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      });
      return res.end();
    }

    if (p === '/api/v1/status') return this.json(res, 200, this.current());
    if (p === '/api/v1/devices') {
      const cur = this.current();
      return this.json(res, 200, { timestamp: cur.timestamp, count: cur.count, devices: cur.devices || [] });
    }
    if (p === '/api/v1/device' || p === '/api/v1/primary') {
      const cur = this.current();
      if (!cur.primary) return this.json(res, 404, { error: 'no_visible_device', message: '当前没有可见设备' });
      return this.json(res, 200, cur.primary);
    }
    if (p === '/health') return this.json(res, 200, { ok: true, uptime: Date.now() - this.startedAt });

    if (p === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(DASHBOARD_HTML.replace('__PORT__', String(this.port)));
    }

    this.json(res, 404, { error: 'not_found' });
  }
}

const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8" />
<title>BlueBatt 数据接口</title>
<style>
  :root{color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;font-family:"Segoe UI Variable Display","Segoe UI","Microsoft YaHei UI",sans-serif;background:#f3f3f4;color:#1a1a1a;padding:32px}
  .wrap{max-width:820px;margin:0 auto}
  header{display:flex;align-items:center;gap:12px;margin-bottom:20px}
  .dot{width:10px;height:10px;border-radius:50%;background:#16a34a;box-shadow:0 0 0 4px rgba(22,163,74,.15)}
  h1{font-size:20px;margin:0;font-weight:600}
  .sub{color:#6b6b6b;font-size:13px;margin-top:2px}
  .grid{display:grid;gap:12px}
  .card{background:#fff;border:1px solid rgba(0,0,0,.06);border-radius:12px;padding:16px 18px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
  .row{display:flex;align-items:center;justify-content:space-between}
  .name{font-weight:600;font-size:15px}
  .meta{font-size:12px;color:#6b6b6b;margin-top:2px}
  .pct{font-size:22px;font-weight:600;font-variant-numeric:tabular-nums}
  .bar{height:6px;border-radius:3px;background:#ececef;margin-top:12px;overflow:hidden}
  .bar > i{display:block;height:100%;border-radius:3px;background:#16a34a}
  .low .pct{color:#d97706}.low .bar>i{background:#d97706}
  .crit .pct{color:#dc2626}.crit .bar>i{background:#dc2626}
  .empty{color:#6b6b6b;text-align:center;padding:36px;font-size:14px}
  .foot{margin-top:18px;font-size:12px;color:#6b6b6b;line-height:1.8}
  code{background:#ececef;padding:1px 6px;border-radius:5px;font-size:12px}
  a{color:#0067c0;text-decoration:none}
</style></head>
<body><div class="wrap">
  <header>
    <span class="dot"></span>
    <div><h1>BlueBatt 统一标准数据接口</h1><div class="sub">本地服务 · <code>http://127.0.0.1:__PORT__</code></div></div>
  </header>
  <div id="list" class="grid"></div>
  <div class="foot">
    可用端点：<code>/api/v1/status</code> <code>/api/v1/devices</code> <code>/api/v1/device</code><br/>
    该页面每 3 秒自动刷新，可直接被 Rainmeter / Wallpaper Engine / 硬件屏读取。
  </div>
</div>
<script>
async function tick(){
  try{
    const r = await fetch('/api/v1/status',{cache:'no-store'});
    const d = await r.json();
    const list = document.getElementById('list');
    if(!d.devices || !d.devices.length){ list.innerHTML = '<div class="card empty">当前没有可见设备。请确认蓝牙外设已配对并处于连接状态。</div>'; return; }
    list.innerHTML = d.devices.map(x=>{
      const cls = x.battery<=15?'crit':(x.battery<=40?'low':'');
      return '<div class="card '+cls+'"><div class="row"><div><div class="name">'+x.name+'</div>'+
        '<div class="meta">'+x.typeName+' · '+(x.connected?'已连接':'未连接')+(x.charging?' · 充电中':'')+'</div></div>'+
        '<div class="pct">'+x.battery+'%</div></div><div class="bar"><i style="width:'+x.battery+'%"></i></div></div>';
    }).join('');
  }catch(e){}
}
tick(); setInterval(tick,3000);
</script></body></html>`;

module.exports = ApiServer;
