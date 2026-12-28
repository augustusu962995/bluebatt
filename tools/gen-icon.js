'use strict';
// 用 Electron 的 Canvas 生成应用图标（PNG + 多尺寸 ICO）
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.commandLine.appendSwitch('disable-gpu');
app.disableHardwareAcceleration();

function drawIconData(size) {
  const s = size;
  const cv = document.createElement('canvas');
  cv.width = s; cv.height = s;
  const c = cv.getContext('2d');

  // 圆角底
  const r = s * 0.225;
  const g = c.createLinearGradient(0, 0, s, s);
  g.addColorStop(0, '#3AA0FF');
  g.addColorStop(0.55, '#0A84FF');
  g.addColorStop(1, '#0057A8');
  c.beginPath();
  c.moveTo(r, 0);
  c.arcTo(s, 0, s, s, r);
  c.arcTo(s, s, 0, s, r);
  c.arcTo(0, s, 0, 0, r);
  c.arcTo(0, 0, s, 0, r);
  c.closePath();
  c.fillStyle = g;
  c.fill();

  // 顶部高光
  const hg = c.createLinearGradient(0, 0, 0, s * 0.5);
  hg.addColorStop(0, 'rgba(255,255,255,0.22)');
  hg.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = hg;
  c.fill();

  // 蓝牙符文
  const cx = s * 0.5;
  c.strokeStyle = '#ffffff';
  c.lineWidth = s * 0.075;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const top = s * 0.235, bottom = s * 0.765;
  const rightX = s * 0.685, leftX = s * 0.33;
  const midY = s * 0.5;
  const upperY = s * 0.355, lowerY = s * 0.645;

  c.beginPath();
  c.moveTo(cx, top);
  c.lineTo(cx, bottom);
  c.moveTo(cx, top);
  c.lineTo(rightX, upperY);
  c.lineTo(leftX, lowerY);
  c.moveTo(cx, bottom);
  c.lineTo(rightX, lowerY);
  c.lineTo(leftX, upperY);
  c.stroke();

  return cv.toDataURL('image/png');
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 600, height: 600, webPreferences: { contextIsolation: true } });
  await win.loadURL('data:text/html,<html><head><meta charset="utf-8"></head><body></body></html>');

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const results = {};

  for (const size of sizes) {
    const code = `(${drawIconData.toString()})(${size})`;
    results[size] = await win.webContents.executeJavaScript(code);
  }

  const assetsDir = path.join(__dirname, '..', 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const toBuf = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64');

  fs.writeFileSync(path.join(assetsDir, 'icon.png'), toBuf(results[256]));

  // 组装 ICO（每个条目内嵌 PNG）
  const entries = sizes.map((s) => ({ s, buf: toBuf(results[s]) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  const dirSize = 6 + entries.length * 16;
  const dirEntries = [];
  let offset = dirSize;

  for (const e of entries) {
    const b = Buffer.alloc(16);
    b.writeUInt8(e.s >= 256 ? 0 : e.s, 0);
    b.writeUInt8(e.s >= 256 ? 0 : e.s, 1);
    b.writeUInt8(0, 2);
    b.writeUInt8(0, 3);
    b.writeUInt16LE(1, 4);
    b.writeUInt16LE(32, 6);
    b.writeUInt32LE(e.buf.length, 8);
    b.writeUInt32LE(offset, 12);
    offset += e.buf.length;
    dirEntries.push(b);
  }

  fs.writeFileSync(path.join(assetsDir, 'icon.ico'), Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.buf)]));
  console.log('ICON_OK', sizes.join(','));
  app.quit();
});
