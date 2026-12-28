'use strict';

/**
 * device-id.js — 设备名 → 品牌 / 型号 识别
 *
 * 设备连接来源有三路：蓝牙栈、2.4G 接收器、XInput(PnP)，拿到的名字五花八门：
 *   蓝牙："8BitDo Ultimate 2C" / "G304 Lightspeed Wireless Gaming Mouse"
 *   2.4G："LIGHTSPEED Receiver 设备 1" / "ROG SpeedNova 8K"
 *   XInput："Xbox 兼容手柄 1" / "8BitDo Ultimate 3mode Xbox"
 * 本模块把它们归一成 { brand, brandCn, model, display }，并给出置信度。
 *
 * 优先级：本地对照表（高置信） > 联网识别（低置信，缓存） > 用户手动命名（最高，在 main.js 处理）
 */

const fs = require('fs');
const path = require('path');

// 品牌定义：id / 中文名 / 英文名 / 别名（用于从原名里认品牌）
const BRANDS = {
  '8bitdo':      { cn: '八位堂',   en: '8BitDo',       aliases: ['8bitdo', '八位堂', '猎户座'] },
  'xbox':        { cn: '微软',     en: 'Xbox',         aliases: ['xbox', 'microsoft', '微软'] },
  'sony':        { cn: '索尼',     en: 'PlayStation',  aliases: ['sony', 'playstation', 'ps4', 'ps5', 'dualsense', 'dualshock', '索尼', '索尼手柄'] },
  'nintendo':    { cn: '任天堂',   en: 'Nintendo',     aliases: ['nintendo', 'switch', 'joy-con', 'joycon', '任天堂'] },
  'gamesir':     { cn: '盖世小鸡', en: 'GameSir',      aliases: ['gamesir', '盖世小鸡', '小鸡'] },
  'flydigi':     { cn: '飞智',     en: 'Flydigi',      aliases: ['flydigi', '飞智'] },
  'betop':       { cn: '北通',     en: 'Betop',        aliases: ['betop', '北通'] },
  'logitech':    { cn: '罗技',     en: 'Logitech',     aliases: ['logitech', '罗技', 'g304', 'g305', 'g502', 'gpro', 'lightspeed', 'mx master'] },
  'razer':       { cn: '雷蛇',     en: 'Razer',        aliases: ['razer', '雷蛇'] },
  'steelseries': { cn: '赛睿',     en: 'SteelSeries',  aliases: ['steelseries', '赛睿'] },
  'asus':        { cn: '华硕',     en: 'ASUS / ROG',   aliases: ['asus', 'rog', '华硕', 'speednova'] },
  'sony-audio':  { cn: '索尼',     en: 'Sony',         aliases: ['wh-1000xm', 'wh1000xm', 'wf-1000xm'] },
  'keychron':    { cn: 'Keychron', en: 'Keychron',     aliases: ['keychron'] },
  'steam':       { cn: 'Valve',    en: 'Steam',        aliases: ['steam deck', 'steam controller', 'valve'] },
  'generic':     { cn: '通用',     en: 'Generic',      aliases: [] },
};

/**
 * 型号规则表。顺序讲究：具体联名/限定款在前，宽泛型号在后，避免被系列名抢先命中。
 * keys: 命中原名（规范化后）的关键词，任一命中即匹配
 * brand: BRANDS 里的 id
 * model: 规范型号名（中文优先）
 * display: 可选的完整显示名；缺省为 `${品牌中文} ${型号}`
 * series: 可选系列标签
 */
const MODEL_RULES = [
  // ========== 八位堂 / 猎户座 ==========
  { keys: ['rare 40', 'rare40', '40th', '40周年', '40 周年', 'rare'], brand: '8bitdo', model: '猎户座 RARE 40周年', series: 'Ultimate' },
  { keys: ['tr30th', 'tom raider', '古墓丽影', 'pro 3', 'pro3'], brand: '8bitdo', model: 'Pro 3 古墓丽影联名', series: 'Pro' },
  { keys: ['ultimate xpro', 'ultimatexpro', 'xpro', '猎户座xpro'], brand: '8bitdo', model: '猎户座 XPro', series: 'Ultimate' },
  { keys: ['ultraxpro'], brand: '8bitdo', model: '猎户座 XPro', series: 'Ultimate' },
  { keys: ['wukong', '悟空', '黑神话'], brand: '8bitdo', model: '猎户座 2C 黑神话悟空联名', series: 'Ultimate' },
  { keys: ['wuchang', '明末', '渊虚之羽'], brand: '8bitdo', model: '猎户座 2 明末渊虚之羽联名', series: 'Ultimate' },
  { keys: ['mossy', '海屿青'], brand: '8bitdo', model: '猎户座 3 海屿青', series: 'Ultimate' },
  { keys: ['lavender', '薰衣草', 'ultimate3xbox'], brand: '8bitdo', model: '猎户座 3 薰衣草紫 (Xbox)', series: 'Ultimate' },
  { keys: ['ultimate 3e', 'ultimate3e', '猎户座3e', '猎户座 3e'], brand: '8bitdo', model: '猎户座 3E', series: 'Ultimate' },
  // 3mode 是独立产品线，必须排在 "ultimate 3" 前面，否则被前缀抢走
  { keys: ['3mode', '三模'], brand: '8bitdo', model: '猎户座 3 三模', series: 'Ultimate' },
  { keys: ['ultimate 3', 'ultimate3', '猎户座3', '猎户座 3'], brand: '8bitdo', model: '猎户座 3', series: 'Ultimate' },
  { keys: ['ultimate 2c', 'ultimate2c', '猎户座2c', '猎户座 2c'], brand: '8bitdo', model: '猎户座 2C', series: 'Ultimate' },
  { keys: ['ultimate 2', 'ultimate2', '猎户座2', '猎户座 2'], brand: '8bitdo', model: '猎户座 2', series: 'Ultimate' },
  // 注意：不用 litese 紧凑 key——它会命中 "elite series"→"eliteseries" 里的 litese
  { keys: ['lite se', '猎户座青春', '猎户座lite se'], brand: '8bitdo', model: '猎户座 Lite SE', series: 'Ultimate' },
  { keys: ['lite'], brand: '8bitdo', model: '猎户座 Lite', series: 'Ultimate' },
  { keys: ['sn30pro', 'sn30 pro', 'sn30', 'sfc30'], brand: '8bitdo', model: 'SN30 Pro', series: '经典' },
  { keys: ['m30 xbox', 'm30xbox'], brand: '8bitdo', model: 'M30 (Xbox 版)', series: '经典' },
  { keys: ['m30'], brand: '8bitdo', model: 'M30', series: '经典' },
  { keys: ['n30'], brand: '8bitdo', model: 'N30', series: '经典' },
  { keys: ['64 无线', '64wireless', 'n64'], brand: '8bitdo', model: 'N64 无线手柄', series: '经典' },
  { keys: ['arcade', '街机'], brand: '8bitdo', model: '街机摇杆', series: '街机' },
  { keys: ['pro 2', 'pro2'], brand: '8bitdo', model: 'Pro 2', series: 'Pro' },
  // 兜底：只要名字里有 8bitdo/八位堂，至少认出品牌
  { keys: ['8bitdo', '八位堂'], brand: '8bitdo', model: '手柄' },

  // ========== 微软 Xbox ==========
  { keys: ['elite series 2', 'elite2', 'elite 2'], brand: 'xbox', model: 'Elite 无线手柄 二代', series: 'Elite' },
  { keys: ['elite'], brand: 'xbox', model: 'Elite 无线手柄', series: 'Elite' },
  { keys: ['adaptive'], brand: 'xbox', model: '自适应手柄', series: '特殊' },
  { keys: ['x25'], brand: 'xbox', model: 'X25 25周年纪念版', series: '限定' },
  { keys: ['xbox 360', 'xbox360'], brand: 'xbox', model: 'Xbox 360 手柄', series: '旧世代' },
  { keys: ['xbox one', 'xboxone'], brand: 'xbox', model: 'Xbox One 手柄', series: '旧世代' },
  { keys: ['xbox series', 'xboxseries'], brand: 'xbox', model: 'Xbox Series X|S 手柄', series: '当代' },
  // 注意："Xbox 兼容手柄 N" 是 XInput 给所有第三方手柄的通用占位名，不代表微软原厂，
  // 必须排除，否则误判成 Xbox 手柄。这类设备应由 queryGamepadName 拿到真实 PnP 名再识别。
  { keys: ['xbox wireless', 'xboxwireless', 'xbox controller', 'xbox 手柄', 'xbox手柄'], brand: 'xbox', model: 'Xbox 无线手柄', series: '当代' },

  // ========== 索尼 PlayStation ==========
  { keys: ['dualsense edge', 'dualsenseedge'], brand: 'sony', model: 'DualSense Edge', series: 'PS5' },
  { keys: ['dualsense', 'dual sense', '054cproduct0ce6', '054cproduct0ce5'], brand: 'sony', model: 'DualSense 无线手柄', series: 'PS5' },
  { keys: ['dualshock 4', 'dualshock4', 'ds4'], brand: 'sony', model: 'DualShock 4', series: 'PS4' },
  { keys: ['dualshock 3', 'dualshock3', 'ds3'], brand: 'sony', model: 'DualShock 3', series: 'PS3' },

  // ========== 任天堂 Switch ==========
  { keys: ['switch pro', 'switchpro', 'ns pro'], brand: 'nintendo', model: 'Switch Pro 手柄', series: 'Switch' },
  { keys: ['joy-con', 'joycon'], brand: 'nintendo', model: 'Joy-Con 手柄', series: 'Switch' },
  { keys: ['switch sports'], brand: 'nintendo', model: 'Switch Sports 手柄', series: 'Switch' },

  // ========== 盖世小鸡 GameSir ==========
  { keys: ['tarantula', '狼蛛'], brand: 'gamesir', model: '狼蛛 Tarantula', series: '电竞' },
  { keys: ['g7 pro', 'g7pro'], brand: 'gamesir', model: 'G7 Pro', series: 'G 系列' },
  { keys: ['g7 se', 'g7se'], brand: 'gamesir', model: 'G7 SE', series: 'G 系列' },
  { keys: ['g7'], brand: 'gamesir', model: 'G7', series: 'G 系列' },
  { keys: ['g8 se', 'g8se', 'g8'], brand: 'gamesir', model: 'G8 SE 拉伸手柄', series: 'G 系列' },
  { keys: ['x3 pro', 'x3pro', 'x3'], brand: 'gamesir', model: 'X3 Pro 拉伸手柄', series: 'X 系列' },
  { keys: ['t4', 't3'], brand: 'gamesir', model: 'T 系列手柄', series: 'T 系列' },
  { keys: ['gamesir', '盖世小鸡', '小鸡'], brand: 'gamesir', model: '手柄' },

  // ========== 飞智 Flydigi ==========
  { keys: ['八爪鱼6', '八爪鱼 6', 'vader 6'], brand: 'flydigi', model: '八爪鱼 6', series: '八爪鱼' },
  { keys: ['八爪鱼5', '八爪鱼 5', 'vader 5'], brand: 'flydigi', model: '八爪鱼 5', series: '八爪鱼' },
  { keys: ['八爪鱼4', '八爪鱼 4', 'vader 4'], brand: 'flydigi', model: '八爪鱼 4', series: '八爪鱼' },
  { keys: ['八爪鱼'], brand: 'flydigi', model: '八爪鱼', series: '八爪鱼' },
  { keys: ['黑武士5', '黑武士 5', 'baba 5'], brand: 'flydigi', model: '黑武士 5', series: '黑武士' },
  { keys: ['黑武士4', '黑武士 4', 'baba 4'], brand: 'flydigi', model: '黑武士 4', series: '黑武士' },
  { keys: ['黑武士'], brand: 'flydigi', model: '黑武士', series: '黑武士' },
  { keys: ['沙漠狐'], brand: 'flydigi', model: '沙漠狐', series: '轻量' },
  { keys: ['冰原狼'], brand: 'flydigi', model: '冰原狼', series: '轻量' },
  { keys: ['flydigi', '飞智'], brand: 'flydigi', model: '手柄' },

  // ========== 北通 Betop ==========
  { keys: ['阿米罗'], brand: 'betop', model: '阿米罗', series: '手柄' },
  { keys: ['神鹰'], brand: 'betop', model: '神鹰', series: '手柄' },
  { keys: ['蝙蝠'], brand: 'betop', model: '蝙蝠', series: '手柄' },
  { keys: ['betop', '北通'], brand: 'betop', model: '手柄' },

  // ========== 罗技 Logitech（键鼠）==========
  { keys: ['mx master 3s', 'mxmaster3s'], brand: 'logitech', model: 'MX Master 3S', series: '办公鼠标' },
  { keys: ['mx master 3', 'mxmaster3'], brand: 'logitech', model: 'MX Master 3', series: '办公鼠标' },
  { keys: ['mx master'], brand: 'logitech', model: 'MX Master', series: '办公鼠标' },
  { keys: ['g502'], brand: 'logitech', model: 'G502', series: '游戏鼠标' },
  { keys: ['g304', 'g305'], brand: 'logitech', model: 'G304 / G305', series: '游戏鼠标' },
  { keys: ['g pro', 'gpro'], brand: 'logitech', model: 'G Pro', series: '游戏外设' },
  { keys: ['f710', 'f310'], brand: 'logitech', model: 'F 系列游戏手柄', series: '手柄' },

  // ========== 雷蛇 Razer ==========
  { keys: ['wolverine v3', 'wolverinev3'], brand: 'razer', model: '幻蜂 V3 Pro', series: '手柄' },
  { keys: ['wolverine v2', 'wolverinev2', 'wolverine'], brand: 'razer', model: '幻蜂 V2', series: '手柄' },
  { keys: ['kishi'], brand: 'razer', model: 'Kishi 手机手柄', series: '手游' },
  { keys: ['razer', '雷蛇'], brand: 'razer', model: '外设' },

  // ========== 赛睿 SteelSeries ==========
  { keys: ['steelseries', '赛睿'], brand: 'steelseries', model: '外设' },

  // ========== 华硕 ROG ==========
  { keys: ['speednova', '速度和'], brand: 'asus', model: 'ROG SpeedNova 无线外设', series: 'ROG' },
  { keys: ['rog', 'asus', '华硕'], brand: 'asus', model: 'ROG 外设', series: 'ROG' },

  // ========== 索尼音频 ==========
  { keys: ['wh-1000xm5', 'wh1000xm5', '1000xm5'], brand: 'sony-audio', model: 'WH-1000XM5 耳机', series: '耳机' },
  { keys: ['wh-1000xm4', 'wh1000xm4', '1000xm4'], brand: 'sony-audio', model: 'WH-1000XM4 耳机', series: '耳机' },
  { keys: ['wf-1000xm'], brand: 'sony-audio', model: 'WF-1000XM 真无线耳机', series: '耳机' },

  // ========== 其它 ==========
  { keys: ['keychron'], brand: 'keychron', model: '机械键盘', series: '键盘' },
  { keys: ['steam deck', 'steamdeck'], brand: 'steam', model: 'Steam Deck', series: '掌机' },
  { keys: ['steam controller', 'steamcontroller'], brand: 'steam', model: 'Steam Controller', series: '手柄' },
];

/** 噪音词：标准化时去掉，避免干扰匹配 */
const NOISE = [
  'wireless', 'bluetooth', 'bt', 'standard', 'gamepad', 'controller',
  'gaming', 'mouse', 'keyboard', 'headset', 'receiver', 'device',
  '无线', '蓝牙', '手柄', '接收器', '设备', '游戏', '标准',
];

/** 规范化：小写 + 去标点空格 + 去常见噪音词 */
function normalize(raw) {
  let n = String(raw || '').toLowerCase();
  n = n.replace(/[\s_\-–—.,()（）\[\]【】:：;；'"“”]/g, '');
  for (const w of NOISE) n = n.split(w).join('');
  return n;
}

/** 判断关键词是否命中原名。英文短词用词边界，避免 lite 命中 elite 这类子串误伤 */
function keyHit(key, rawLower, norm) {
  const k = String(key).toLowerCase();
  const isCn = /[\u4e00-\u9fa5]/.test(k);
  if (isCn) {
    if (rawLower.includes(k)) return true;
  } else {
    // 英文/数字：用词边界（前后非字母数字），避免 elite 里的 lite、3e 里的 3 等误命中
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(rawLower)) return true;
  }
  // norm 兜底：中文 key 直接匹配；英文 key 只在【本身无空格】时用（紧凑 token 如
  // ultimate2c / g304，误伤少）。含空格的英文 key（如 "lite se"）去空格后
  // "litese" 会在 "elite series"→"eliteseries" 里误命中，必须排除。
  const nk = normalize(k);
  if (isCn) return nk.length >= 2 && norm.includes(nk);
  if (/\s/.test(k)) return false;
  // 紧凑英文 key 至少 5 字符才走 norm 兜底：更短的（lite/g304 之外如 3e）在
  // 去空格长串里极易误命中（elite→lite、series→litese）。g304 等 4 字符
  // 由上面的原文词边界分支负责，不走这里。
  return nk.length >= 5 && norm.includes(nk);
}

/**
 * 本地识别：设备原名 → 品牌型号
 * @returns {Object|null} { brand, brandCn, brandEn, model, display, series, confidence, source, raw }
 */
function identify(rawName) {
  if (!rawName) return null;
  const name = String(rawName).trim();
  const rawLower = name.toLowerCase();
  const norm = normalize(rawName);

  // XInput 通用占位名（"Xbox 兼容手柄 1" / "Xbox Compatible Gamepad" 等）不能
  // 当成微软原厂手柄——那是所有第三方 XInput 手柄的共用名，识别了反而误导。
  if (/^xbox\s*(兼容|compatible)\s*(手柄|gamepad|controller)?\s*\d*$/i.test(name)) return null;
  if (/^generic\s*(gamepad|controller|xbox)/i.test(name)) return null;

  for (const rule of MODEL_RULES) {
    if (!rule.keys.some((k) => keyHit(k, rawLower, norm))) continue;
    const b = BRANDS[rule.brand] || BRANDS.generic;
    const display = rule.display || `${b.cn} ${rule.model}`;
    // 品牌兜底规则（model === '手柄'/'外设'）置信度低一些
    const generic = ['手柄', '外设', '键鼠'].includes(rule.model);
    return {
      brand: rule.brand,
      brandCn: b.cn,
      brandEn: b.en,
      model: rule.model,
      display,
      series: rule.series || '',
      confidence: generic ? 'low' : 'high',
      source: 'local',
      raw: String(rawName),
    };
  }
  return null;
}

/**
 * 从 Bing 搜索结果里低置信度提取品牌型号（兜底，结果需谨慎展示）。
 * 只在本地表未命中时调用；调用方负责缓存，避免重复请求。
 */
async function identifyOnline(rawName, fetchImpl) {
  const fetchFn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn || !rawName) return null;
  try {
    const q = encodeURIComponent(`"${rawName}" 手柄 型号 品牌`);
    const res = await fetchFn(`https://www.bing.com/search?q=${q}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
    });
    if (!res.ok) return null;
    const html = await res.text();
    // 从搜索结果标题提取：含品牌+型号的完整短语
    const titles = Array.from(html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g))
      .slice(0, 6)
      .map((m) => String(m[1]).replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim());
    if (!titles.length) return null;
    // 找本地表里任一品牌别名，命中则拼出品牌 + 原始名（保守，不臆造具体型号）
    for (const [id, b] of Object.entries(BRANDS)) {
      if (id === 'generic') continue;
      const hit = titles.some((t) => b.aliases.some((a) => a && t.toLowerCase().includes(a.toLowerCase())));
      if (hit) {
        return {
          brand: id,
          brandCn: b.cn,
          brandEn: b.en,
          model: String(rawName).slice(0, 32),
          display: `${b.cn} ${String(rawName).slice(0, 32)}`,
          series: '',
          confidence: 'low',
          source: 'online',
          raw: String(rawName),
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** 供 UI 展示的识别摘要（简短） */
function summarize(id) {
  if (!id) return '';
  return id.display || `${id.brandCn || ''} ${id.model || ''}`.trim();
}

module.exports = {
  BRANDS,
  MODEL_RULES,
  normalize,
  identify,
  identifyOnline,
  summarize,
};
