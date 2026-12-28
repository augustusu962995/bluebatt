'use strict';

const { BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const AUDIO_EXT = new Set(['.wav', '.mp3', '.ogg', '.m4a']);

/**
 * 语音提醒：内置 SAPI 语音合成 + 自定义语音包（把音频文件放进 voicepacks/<包名>/）
 */
class VoiceService {
  constructor(htmlPath, userDataDir) {
    this.htmlPath = htmlPath;
    this.baseDir = path.join(userDataDir, 'voicepacks');
    this.win = null;
    this.ready = false;
  }

  ensure() {
    if (this.win && !this.win.isDestroyed()) return this.win;
    this.win = new BrowserWindow({
      show: false,
      width: 400,
      height: 300,
      skipTaskbar: true,
      webPreferences: { contextIsolation: true, backgroundThrottling: false, webSecurity: false },
    });
    this.win.loadFile(this.htmlPath);
    this.win.webContents.on('did-finish-load', () => { this.ready = true; });
    return this.win;
  }

  packDir() {
    try { fs.mkdirSync(this.baseDir, { recursive: true }); } catch {}
    return this.baseDir;
  }

  /**
   * 列出可用语音包。支持两种存放方式：
   *   1) 子目录 voicepacks/<包名>/*.mp3 —— 一个包可放多条音频轮播（原有方式）
   *   2) 根目录 voicepacks/晓晓.mp3 —— 单个音频文件即一个语音包（文件名=包名）
   * 【2026-11-22 修复】之前只认子目录，用户把 mp3 直接丢根目录时下拉框只有"默认"，
   * 导致无法更换语音包。现在两种都识别。
   */
  listPacks() {
    const dir = this.packDir();
    const packs = new Set();
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
          packs.add(e.name);
        } else if (e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())) {
          // 根目录音频文件：去掉扩展名作为包名
          packs.add(path.basename(e.name, path.extname(e.name)));
        }
      }
    } catch {}
    // 目录优先排序，再排根目录文件；default 恒在首位
    return ['default', ...Array.from(packs).sort((a, b) => a.localeCompare(b, 'zh-CN'))];
  }

  /** 解析包名对应的音频文件：单文件包（根目录 mp3）直接命中；目录包走原有轮播逻辑 */
  _audioForSingleFile(pack) {
    if (!pack || pack === 'default') return null;
    const base = this.packDir();
    // 先找同名子目录（目录包优先）
    try { if (fs.statSync(path.join(base, pack)).isDirectory()) return null; } catch {}
    // 再找根目录同名音频文件
    for (const ext of AUDIO_EXT) {
      const f = path.join(base, pack + ext);
      try { if (fs.statSync(f).isFile()) return f; } catch {}
    }
    return null;
  }

  pickAudio(pack, rotate) {
    if (!pack || pack === 'default') return null;
    // 单文件语音包（根目录 mp3）
    const single = this._audioForSingleFile(pack);
    if (single) return single;
    // 目录语音包：读目录内音频，支持轮播
    const dir = path.join(this.packDir(), pack);
    try {
      const files = fs.readdirSync(dir).filter((f) => AUDIO_EXT.has(path.extname(f).toLowerCase())).sort();
      if (!files.length) return null;
      const low = files.filter((f) => /low|低|batt|battery/i.test(f));
      const pool = low.length ? low : files;
      if (pool.length === 1) return path.join(dir, pool[0]);
      if (rotate) {
        this.rr = ((this.rr || 0) + 1) % pool.length;
        return path.join(dir, pool[this.rr]);
      }
      return path.join(dir, pool[Math.floor(Math.random() * pool.length)]);
    } catch {
      return null;
    }
  }

  speak(text, opts = {}) {
    const win = this.ensure();
    const volume = typeof opts.volume === 'number' ? opts.volume : 80;
    const pack = opts.pack || 'default';
    const payload = {
      text,
      volume: Math.max(0, Math.min(1, volume / 100)),
      pack,
      file: this.pickAudio(pack, !!opts.rotate),
    };

    const run = () => {
      try {
        win.webContents.executeJavaScript(`window.__speak(${JSON.stringify(payload)})`).catch(() => {});
      } catch {}
    };
    if (this.ready) run();
    else win.webContents.once('did-finish-load', run);
  }

  async listVoices() {
    const win = this.ensure();
    try {
      return await win.webContents.executeJavaScript(
        `(window.__voices ? window.__voices() : [])`
      );
    } catch {
      return [];
    }
  }
}

module.exports = VoiceService;
