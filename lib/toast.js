'use strict';

const { BrowserWindow, screen } = require('electron');
const path = require('path');

const W = 380;
const H = 108;
const GAP = 10;
const MARGIN = 18;
const LIFETIME = 6200;

/**
 * 仿 Windows 11 系统 Toast 的应用内通知（右下角、可堆叠、自动消失）
 */
class ToastManager {
  constructor(htmlPath, getParent, shouldSuppress) {
    this.htmlPath = htmlPath;
    this.getParent = getParent;
    this.shouldSuppress = typeof shouldSuppress === 'function' ? shouldSuppress : () => false;
    this.items = [];
  }

  layout() {
    const { workArea } = screen.getPrimaryDisplay();
    this.items.forEach((item, i) => {
      if (!item.win || item.win.isDestroyed()) return;
      const y = workArea.y + workArea.height - MARGIN - H - i * (H + GAP);
      const x = workArea.x + workArea.width - W - MARGIN;
      item.win.setBounds({ x, y, width: W, height: H });
    });
  }

  show({ title = 'BlueBatt', body = '', tone = 'info' }) {
    // 全屏游戏/应用时不创建弹窗：任何置顶窗口都可能让全屏游戏切回桌面。
    // 低电量提醒本身还有系统通知和声音两条路，不会漏报。
    if (this.shouldSuppress()) return null;
    const q = new URLSearchParams({ title, body, tone });
    const win = new BrowserWindow({
      width: W,
      height: H,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: { contextIsolation: true },
    });

    // 【2026-11-22】降到 normal：floating/screen-saver 级置顶在独占全屏游戏下
    // 会把游戏切回桌面。normal 级在普通窗口下依然可见，且不打断全屏。
    win.setAlwaysOnTop(true, 'normal');
    win.loadFile(this.htmlPath, { search: q.toString() });

    const item = { win, timer: null, id: Math.random() };
    this.items.push(item);
    this.layout();

    win.once('ready-to-show', () => {
      // 二次检查：从创建到页面就绪有几百毫秒，这期间用户可能已切进全屏游戏。
      // 此时宁可不显示（声音/系统通知仍会提醒），也绝不打断游戏。
      if (this.shouldSuppress()) {
        this.dismiss(item);
        return;
      }
      win.showInactive();
      item.timer = setTimeout(() => this.dismiss(item), LIFETIME);
    });

    win.webContents.on('did-finish-load', () => {
      win.webContents.executeJavaScript('window.__enter && window.__enter()').catch(() => {});
    });

    const ipc = require('electron').ipcMain;
    // 点击 toast 打开主界面
    win.on('focus', () => {});

    return item;
  }

  dismiss(item) {
    if (!item || !item.win || item.win.isDestroyed()) {
      this.items = this.items.filter((i) => i !== item);
      return;
    }
    try {
      item.win.webContents.executeJavaScript('window.__leave && window.__leave()').catch(() => {});
    } catch {}
    setTimeout(() => {
      if (item.win && !item.win.isDestroyed()) item.win.destroy();
      this.items = this.items.filter((i) => i !== item);
      this.layout();
    }, 220);
  }
}

module.exports = ToastManager;
