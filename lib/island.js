'use strict';
/**
 * island.js — BlueBatt 灵动岛窗口管理器
 *
 * 参考岛仔：顶部刘海胶囊、靠近展开、任务栏闪动上岛；
 * 并移植「全屏隐藏 / 游戏全屏防误触 / 浏览器与自定义应用避让」。
 */

const { BrowserWindow, screen } = require('electron');
const path = require('path');
const IslandMessenger = require('./island-messenger');

const BROWSERS = new Set([
  'chrome.exe', 'msedge.exe', 'firefox.exe', '360se.exe', '360chrome.exe',
  'qqbrowser.exe', 'sogouexplorer.exe', 'opera.exe', 'brave.exe', 'vivaldi.exe',
  'iexplore.exe', 'centrbrowser.exe', 'ucbrowser.exe',
]);

class BlueBattIsland {
  constructor({ preload, desktopLayer, shouldSuppress }) {
    this.preload = preload;
    this.desktopLayer = desktopLayer;
    this.shouldSuppress = typeof shouldSuppress === 'function' ? shouldSuppress : () => false;
    this.settings = {};
    this.messenger = new IslandMessenger();
    this.win = null;
    this.enabled = false;
    this._guardTimer = null;
    this._avoidReason = null;
    this._weatherTimer = null;
    this.weather = null;
    this._lastBounds = { winW: 520, winH: 56 };

    this.messenger.on('unread', () => {
      this._broadcast('island:unread', this.messenger.snapshot().unread);
    });
    this.messenger.on('read', () => {
      this._broadcast('island:unread', this.messenger.snapshot().unread);
    });
    this.messenger.on('message', (msg) => {
      if (!this.enabled || this._avoidReason) return;
      this._broadcast('island:message', msg);
    });
    this.messenger.on('started', () => this._broadcast('island:listener', this.messenger.snapshot()));
  }

  _broadcast(channel, payload) {
    if (this.win && !this.win.isDestroyed()) {
      try { this.win.webContents.send(channel, payload); } catch {}
    }
  }

  setSettings(settings) {
    const prev = this.settings.islandCity;
    this.settings = settings || {};
    if (JSON.stringify(prev) !== JSON.stringify(this.settings.islandCity)) {
      this.refreshWeather();
    }
  }

  /** 天气：Open-Meteo 免费接口，默认沿用岛仔保存的涞水坐标 */
  async refreshWeather() {
    const city = this.settings.islandCity || { lat: 39.39151, lon: 115.70464, label: '涞水' };
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}` +
        `&current=temperature_2m,relative_humidity_2m,weather_code` +
        `&daily=temperature_2m_max,temperature_2m_min&timezone=Asia%2FShanghai&forecast_days=1`;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 8000);
      let resp;
      try { resp = await fetch(url, { signal: ac.signal }); } finally { clearTimeout(timer); }
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const d = await resp.json();
      const c = d.current || {}, dy = d.daily || {};
      this.weather = {
        temperature: c.temperature_2m,
        humidity: c.relative_humidity_2m,
        code: c.weather_code,
        max: dy.temperature_2m_max && dy.temperature_2m_max[0],
        min: dy.temperature_2m_min && dy.temperature_2m_min[0],
        city: city.label || '本地',
        updatedAt: Date.now(),
      };
      this._broadcast('island:weather', this.weather);
    } catch (e) {
      if (process.env.BLUEBATT_DEBUG) console.log('[island] weather failed', e.message);
    }
  }

  _startWeather() {
    if (this._weatherTimer) return;
    this.refreshWeather();
    this._weatherTimer = setInterval(() => this.refreshWeather(), 30 * 60 * 1000);
  }

  _stopWeather() {
    if (this._weatherTimer) clearInterval(this._weatherTimer);
    this._weatherTimer = null;
  }

  _boundsFor(winW, winH) {
    const b = screen.getPrimaryDisplay().bounds;
    return {
      x: Math.round(b.x + (b.width - winW) / 2),
      y: b.y,
      width: winW,
      height: winH,
    };
  }

  /** 渲染进程根据形态与内容计算好后回传，保证 SVG 轮廓与窗口尺寸一致 */
  islandBounds({ winW, winH }) {
    this._lastBounds = { winW, winH };
    if (!this.win || this.win.isDestroyed()) return;
    try { this.win.setBounds(this._boundsFor(winW, winH), false); } catch {}
  }

  /** 岛仔避让规则：全屏隐藏、游戏防误触、浏览器与自定义应用 */
  _shouldAvoid() {
    const s = this.settings;
    if (s.islandHideFullscreen !== false && this.shouldSuppress()) return 'fullscreen';
    const avoidBrowsers = s.islandAvoidBrowsers !== false;
    const apps = Array.isArray(s.islandAvoidApps) ? s.islandAvoidApps : [];
    if (avoidBrowsers || apps.length) {
      const pid = this.messenger._foregroundPid();
      const exe = this.messenger._exeOf(pid);
      const full = this.messenger._imagePathOf(pid).toLowerCase();
      if (avoidBrowsers && BROWSERS.has(exe)) return 'browser';
      if (apps.some((a) => {
        const t = String(a).trim().toLowerCase().replace(/\//g, '\\');
        if (!t) return false;
        if (t.includes('\\')) return full === t || full.endsWith(t);
        return exe === t || (t.endsWith('.exe') && full.endsWith('\\' + t));
      })) return 'app';
    }
    return null;
  }

  enable() {
    if (this.enabled) return;
    this.enabled = true;
    const start = this.messenger.start();
    this._startWeather();
    if (process.env.BLUEBATT_DEBUG) console.log('[island] messenger start', start);

    if (!this.win || this.win.isDestroyed()) {
      const pos = this._boundsFor(this._lastBounds.winW, this._lastBounds.winH);
      this.win = new BrowserWindow({
        ...pos,
        frame: false,
        transparent: true,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        skipTaskbar: true,
        focusable: false,
        alwaysOnTop: true,
        hasShadow: false,
        show: false,
        type: 'toolbar',
        backgroundColor: '#00000000',
        webPreferences: { preload: this.preload, contextIsolation: true },
      });
      this.win.setAlwaysOnTop(true, 'normal');
      this.win.loadFile(path.join(__dirname, '..', 'src', 'island.html'));
      this.win.once('ready-to-show', () => {
        if (!this.win || this.win.isDestroyed() || !this.enabled) return;
        this._avoidReason = this._shouldAvoid();
        if (!this._avoidReason) this.win.showInactive();
        this._broadcast('island:unread', this.messenger.snapshot().unread);
        this._broadcast('island:listener', this.messenger.snapshot());
        if (this.weather) this._broadcast('island:weather', this.weather);
      });
      this.win.on('closed', () => { this.win = null; });
    }
    this._startGuard();
  }

  disable() {
    this.enabled = false;
    this._stopGuard();
    this._stopWeather();
    this.messenger.stop();
    if (this.win && !this.win.isDestroyed()) this.win.close();
    this.win = null;
  }

  _startGuard() {
    if (this._guardTimer) return;
    this._guardTimer = setInterval(() => {
      if (!this.enabled || !this.win || this.win.isDestroyed()) return;
      const reason = this._shouldAvoid();
      if (reason === this._avoidReason) return;
      this._avoidReason = reason;
      if (reason) {
        try { this.win.hide(); } catch {}
      } else {
        try { this.win.showInactive(); } catch {}
      }
      if (process.env.BLUEBATT_DEBUG) console.log('[island] avoid=', reason || 'none');
    }, 600);
  }

  _stopGuard() {
    if (this._guardTimer) clearInterval(this._guardTimer);
    this._guardTimer = null;
    this._avoidReason = null;
  }

  openClient(key) { return this.messenger.openClient(key); }
  simulate(key) { return this.messenger.simulate(key); }
  status() { return { ...this.messenger.snapshot(), avoidReason: this._avoidReason, weather: this.weather }; }
}

module.exports = BlueBattIsland;
