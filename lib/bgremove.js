'use strict';
/**
 * bgremove.js — 上传海报图自动抠图（去背景转透明）
 *
 * 用离屏 BrowserWindow + Canvas 做边缘 flood-fill：
 *   1. 采样四角/四边得到背景色
 *   2. 从图像边缘像素开始 BFS，把与背景色接近的连通区域置为透明
 *   3. 轻度羽化边缘、自动裁掉全透明边框
 * 适合纯色/接近纯色背景的产品图（白底、灰底最常见）。
 * 不依赖任何 Node 图像库（Electron 自带渲染层）。
 */

const fs = require('fs');
const path = require('path');
const { BrowserWindow, app } = require('electron');

// 离屏页：加载 data URL，把抠图函数挂到 window.removeBg
const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body><script>
window.removeBg = function(dataUrl, tolerance, feather) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const idata = ctx.getImageData(0, 0, c.width, c.height);
      const d = idata.data, W = c.width, H = c.height;

      // 采样背景色：四条边每隔若干像素取一个，取中位数
      const samples = [];
      const step = Math.max(1, Math.floor(Math.min(W, H) / 30));
      const push = (x, y) => { const i = (y * W + x) * 4; samples.push([d[i], d[i+1], d[i+2]]); };
      for (let x = 0; x < W; x += step) { push(x, 0); push(x, H - 1); }
      for (let y = 0; y < H; y += step) { push(0, y); push(W - 1, y); }
      const med = (arr) => { arr.sort((a,b)=>a-b); return arr[Math.floor(arr.length/2)] || 0; };
      const bg = [med(samples.map(s=>s[0])), med(samples.map(s=>s[1])), med(samples.map(s=>s[2]))];

      const tol = Math.max(6, Math.min(120, tolerance || 34));
      const tol2 = tol * tol;
      const near = (r, g, b) => {
        const dr = r - bg[0], dg = g - bg[1], db = b - bg[2];
        return dr*dr + dg*dg + db*db <= tol2;
      };

      // 边缘 flood-fill（4 邻接），把连到边缘且接近背景色的像素透明化
      const visited = new Uint8Array(W * H);
      const stack = [];
      const seed = (x, y) => { const p = y*W+x; const i = p*4; if (!visited[p] && near(d[i], d[i+1], d[i+2])) { visited[p]=1; stack.push(p); } };
      for (let x = 0; x < W; x++) { seed(x, 0); seed(x, H-1); }
      for (let y = 0; y < H; y++) { seed(0, y); seed(W-1, y); }
      while (stack.length) {
        const p = stack.pop(), x = p % W, y = (p / W) | 0;
        d[p*4+3] = 0;
        if (x > 0) seed(x-1, y);
        if (x < W-1) seed(x+1, y);
        if (y > 0) seed(x, y-1);
        if (y < H-1) seed(x, y+1);
      }

      // 轻度羽化：对紧邻透明区的不透明像素降低 alpha，减少锯齿白边
      if (feather !== false) {
        const alpha = new Uint8Array(W*H);
        for (let p = 0; p < W*H; p++) alpha[p] = d[p*4+3];
        for (let y = 1; y < H-1; y++) for (let x = 1; x < W-1; x++) {
          const p = y*W+x;
          if (alpha[p] < 8) continue;
          let edge = 0;
          if (alpha[p-1] < 8) edge++;
          if (alpha[p+1] < 8) edge++;
          if (alpha[p-W] < 8) edge++;
          if (alpha[p+W] < 8) edge++;
          if (edge) d[p*4+3] = Math.round(alpha[p] * (1 - Math.min(0.55, edge*0.18)));
        }
      }

      ctx.putImageData(idata, 0, 0);

      // 自动裁掉全透明边框
      let minX = W, minY = H, maxX = -1, maxY = -1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (d[(y*W+x)*4+3] > 8) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
      if (maxX < 0) { resolve({ ok:false, message:'抠图后无剩余内容' }); return; }
      const pad = Math.round(Math.min(W,H) * 0.02);
      minX = Math.max(0, minX-pad); minY = Math.max(0, minY-pad);
      maxX = Math.min(W-1, maxX+pad); maxY = Math.min(H-1, maxY+pad);
      const cw = maxX-minX+1, ch = maxY-minY+1;
      const out = document.createElement('canvas'); out.width = cw; out.height = ch;
      out.getContext('2d').drawImage(c, minX, minY, cw, ch, 0, 0, cw, ch);
      resolve({ ok:true, dataUrl: out.toDataURL('image/png'), width:cw, height:ch, bg });
    };
    img.onerror = (e) => resolve({ ok:false, message:'图片解码失败' });
    img.src = dataUrl;
  });
};
</script></body></html>`;

let sharedWin = null;
async function getWindow() {
  if (sharedWin && !sharedWin.isDestroyed()) return sharedWin;
  sharedWin = new BrowserWindow({
    show: false,
    width: 100, height: 100,
    webPreferences: { nodeIntegration: false, contextIsolation: false, offscreen: true },
  });
  await sharedWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE));
  return sharedWin;
}

/**
 * 对本地图片文件自动抠图，结果保存为 PNG。
 * @param {string} srcPath 源图片路径
 * @param {string} outPath 输出 PNG 路径
 * @param {number} tolerance 背景色容差（默认 34）
 * @returns {Promise<{ok:boolean, message?:string, width?:number, height?:number}>}
 */
async function removeBackground(srcPath, outPath, tolerance = 34) {
  if (!fs.existsSync(srcPath)) return { ok: false, message: '源文件不存在' };
  const ext = path.extname(srcPath).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp', '.bmp'].includes(ext)) return { ok: false, message: '不支持的图片格式' };
  let win;
  try {
    win = await getWindow();
    const dataUrl = 'data:image/' + (ext === '.jpg' ? 'jpeg' : ext.slice(1)) + ';base64,' + fs.readFileSync(srcPath).toString('base64');
    const r = await win.webContents.executeJavaScript(
      `window.removeBg(${JSON.stringify(dataUrl)}, ${Number(tolerance) || 34}, true)`
    );
    if (!r || !r.ok) return { ok: false, message: (r && r.message) || '抠图失败' };
    const buf = Buffer.from(r.dataUrl.split(',')[1], 'base64');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, buf);
    return { ok: true, width: r.width, height: r.height, bytes: buf.length };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

function closeWindow() {
  if (sharedWin && !sharedWin.isDestroyed()) { try { sharedWin.close(); } catch {} }
  sharedWin = null;
}

module.exports = { removeBackground, closeWindow };
