'use strict';

const { BrowserWindow } = require('electron');

/**
 * 托盘图标工厂：用离屏窗口的 Canvas 预渲染各电量档位的图标，
 * 避免额外安装图像处理依赖。
 */
class IconFactory {
  constructor(htmlPath) {
    this.htmlPath = htmlPath;
    this.cache = new Map();
    this.win = null;
  }

  async init() {
    this.win = new BrowserWindow({
      show: false,
      width: 200,
      height: 200,
      webPreferences: { offscreen: false, contextIsolation: true },
    });
    await this.win.loadFile(this.htmlPath);
    try {
      const all = await this.win.webContents.executeJavaScript('window.__renderAll()');
      for (const [style, map] of Object.entries(all || {})) {
        for (const [k, v] of Object.entries(map || {})) this.cache.set(`${style}|${k}`, v);
      }
    } catch (e) {
      console.error('托盘图标渲染失败', e);
    }
  }

  key(level, charging) {
    const lv =
      level === null || level === undefined || level < 0
        ? 'u'
        : String(Math.max(0, Math.min(100, Math.round(level / 5) * 5)));
    return lv + (charging ? 'c' : '');
  }

  get(level, charging, style = 'battery') {
    const k = `${style}|${this.key(level, charging)}`;
    if (this.cache.has(k)) return this.cache.get(k);
    const fallback = this.cache.get(`${style}|u`) || this.cache.get('battery|u') || '';
    return fallback;
  }
}

module.exports = { IconFactory };