'use strict';
/**
 * art-finder.js — 自动识别设备并搜寻海报图
 *
 * 策略（可靠性优先，绝不用通用图片搜索——中文设备名会被搜索引擎曲解）：
 *   1. 内置「关键词 → 官方产品图 URL」知识库（开发时逐个验证过的真实官网地址）
 *   2. 按设备名关键词命中后，联网从官方 CDN 下载原图
 *   3. 自动抠图（复用 bgremove）、缓存到 userData/art/auto/
 *   4. 以后直接用缓存，不再联网
 * 未命中或失败时静默返回 null，由上层回退到类型通用图。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 官方产品图知识库：keys 命中设备名（小写）→ 官方原图 URL（透明底优先）
// URL 均为各品牌官网真实地址（开发时验证）；url 为空表示「已内置产品图，无需联网」。
// 注意：与 main.js 的 MODEL_ART 内置图保持一致，避免对已有图的设备重复下载覆盖。
const OFFICIAL_ART = [
  // === 已内置官方白底抠图（assets/device-art/），跳过联网 ===
  // 八位堂 / 猎户座全系列
  { keys: ['猎户座 xpro', '猎户座xpro', 'ultimate xpro', 'xpro'], url: '' },
  { keys: ['rare 40', 'rare40', '40th', '40 周年'], url: '' },
  { keys: ['猎户座3代', '猎户座 3 代', '海屿青', 'mossy'], url: '' },
  { keys: ['ultimate 3e', 'ultimate3e', '猎户座3e'], url: '' },
  { keys: ['ultimate 3', 'ultimate3', '猎户座3', '猎户座 3'], url: '' },
  { keys: ['tom raider', '古墓丽影', 'tr30th', 'pro 3', 'pro3'], url: '' },
  { keys: ['wukong', '悟空', '黑神话'], url: '' },
  { keys: ['ultimate 2c', 'ultimate2c', '猎户座2c', '猎户座 2c'], url: '' },
  { keys: ['wuchang', '明末', '渊虚之羽'], url: '' },
  { keys: ['lite se', 'litese', '猎户座青春'], url: '' },
  { keys: ['sn30', 'sn30pro'], url: '' },
  { keys: ['m30', 'n30', '64 wireless', '64 无线'], url: '' },
  { keys: ['arcade', '街机手柄'], url: '' },
  // 主流手柄（官方产品图已抠透明内置）
  { keys: ['dualsense', 'dual sense', 'ps5 手柄', 'ps5手柄'], url: '' },
  { keys: ['switch pro', 'switchpro', 'ns pro'], url: '' },
  { keys: ['gamesir', '盖世小鸡', '小鸡', 'g7 pro', 'g7pro', 'g7 se', 'g7se', 'tarantula', '狼蛛'], url: '' },
  { keys: ['xbox elite', 'xbox one', 'xbox 360', 'xbox series', 'xbox 手柄', 'xbox无线', 'xbox 无线', 'xbox controller', '微软手柄'], url: '' },
  // 键鼠
  { keys: ['g304', 'g305'], url: '' },
  { keys: ['mx master 3', 'mxmaster'], url: '' },
  { keys: ['wh-1000xm5', '1000xm5'], url: '' },

  // === 未内置：命中时按官方白名单联网下载并自动抠图，缓存到 userData ===
  // 八位堂其它联名款（官网直链，带 Referer）
  { keys: ['ultimate 2 wireless', '猎户座2代', '猎户座 2 代'], url: 'https://www.8bitdo.cn/images/2025/40th/handle.png' },
  { keys: ['mossy lagoon', '海屿青联名'], url: 'https://www.8bitdo.cn/images/2026/mossy-lagoon/mossy-lagoon.png' },
  // 盖世小鸡其它型号（官网 CDN 白底图，无防盗链）
  { keys: ['tarantula', '狼蛛', 'g8 se', 'g8se'], url: 'https://cdn.shopify.com/s/files/1/2241/8433/files/gamesir-tarantula-8k-pc-wired-esports-controller-for-pc-9496467.png' },
  { keys: ['g7 pro royal', 'royal 2', 'g7 pro 8k'], url: 'https://cdn.shopify.com/s/files/1/2241/8433/files/gamesir-g7-pro-8k-pc-royal2-edition-wireless-esports-controller-for-pc-4016587.png' },
  // 注：飞智/北通等官网为 JS 渲染、无稳定图片直链，不做猜测，
  //     走通用 gamepad.png 或用户手动上传自定义海报。
];

class ArtFinder {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.cacheDir = path.join(userDataDir, 'art', 'auto');
    this.inFlight = new Map(); // id -> Promise，避免并发重复搜寻
    try { fs.mkdirSync(this.cacheDir, { recursive: true }); } catch {}
  }

  /**
   * 名称标准化：去品牌前缀、空格/标点、统一大小写，提高关键词命中率。
   * 例："8BitDo Ultimate 2C Wireless" → "ultimate2cwireless"
   */
  _normalize(raw) {
    return String(raw || '')
      .toLowerCase()
      .replace(/8bitdo|八位堂/g, '')
      .replace(/[\s_\-–—.,()（）\[\]【】]/g, '');
  }

  /** 关键词标准化（同样去空格标点），用于与标准化名称比对 */
  _normalizeKey(key) {
    return String(key || '').toLowerCase().replace(/[\s_\-–—.,()（）\[\]【】]/g, '');
  }

  /**
   * 分层搜索：
   *   1) 标准化后包含（最准，支持 "Ultimate 2C" vs "ultimate2c"）
   *   2) 原文包含（兼容中文别名）
   *   3) 标准化后关键词至少 3 字符的双向包含（容错品牌前缀差异）
   */
  _officialUrl(name) {
    const raw = String(name || '').toLowerCase();
    const norm = this._normalize(raw);
    let fallback = null;

    for (const item of OFFICIAL_ART) {
      if (!item.url) continue;
      for (const key of item.keys) {
        const nk = this._normalizeKey(key);
        if (!nk) continue;
        if (norm.includes(nk) || raw.includes(String(key).toLowerCase())) return item.url;
        // 容错：长关键词（≥3 字符）出现在名称里，或名称核心词出现在关键词里
        if (nk.length >= 3 && (norm.includes(nk) || nk.includes(norm) && norm.length >= 3)) {
          fallback = fallback || item.url;
        }
      }
    }
    return fallback;
  }

  _cachePath(name, url) {
    const key = crypto.createHash('md5').update(name + '|' + url).digest('hex').slice(0, 16);
    return path.join(this.cacheDir, `auto_${key}.png`);
  }

  /**
   * 为设备自动搜寻海报图，返回抠图后的本地 PNG 路径；失败返回 null。
   * 结果会缓存在 userData，后续调用直接命中缓存。
   */
  async find(device) {
    const name = device && device.name;
    if (!name) return null;
    const url = this._officialUrl(name);
    if (!url) return null; // 没有可靠的官方来源，不猜测
    const cache = this._cachePath(name, url);
    if (fs.existsSync(cache)) return cache;

    // 并发去重
    if (this.inFlight.has(cache)) return this.inFlight.get(cache);
    const p = (async () => {
      try {
        const res = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            'Referer': new URL(url).origin + '/', // 8bitdo.cn 等有防盗链，必须带来源页
          },
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 2000 || buf.length > 20 * 1024 * 1024) return null;
        const tmp = path.join(this.cacheDir, path.basename(cache, '.png') + '_src.png'); // 必须是 .png 后缀，bgremove 按扩展名识别
        fs.writeFileSync(tmp, buf);
        const Bg = require('./bgremove');
        const r = await Bg.removeBackground(tmp, cache, 34);
        Bg.closeWindow();
        try { fs.unlinkSync(tmp); } catch {}
        if (!r.ok) return null;
        return cache;
      } catch {
        return null;
      } finally {
        this.inFlight.delete(cache);
      }
    })();
    this.inFlight.set(cache, p);
    return p;
  }

  /** 后台批量为未匹配设备搜寻海报，找到后回调 (id, localPath) */
  async findForDevices(devices, cb) {
    for (const d of devices || []) {
      try {
        const p = await this.find(d);
        if (p && typeof cb === 'function') cb(d.id, p);
      } catch {}
    }
  }
}

module.exports = ArtFinder;
