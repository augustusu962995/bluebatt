'use strict';
/** 验证设备型号 → 海报图匹配逻辑（与 main.js resolveDeviceArt 同构） */
const fs = require('fs');
const path = require('path');

const MODEL_ART = [
  { keys: ['rare 40', 'rare40', '40th', '40 周年', '40周年', '猎户座 rare'], file: 'rare40-blue.png' },
  { keys: ['猎户座xpro', 'xpro', '猎户座 xpro'], file: 'ultraxpro-rare.png' },
  { keys: ['tom raider', '古墓丽影', 'tr30th', 'pro 3', 'pro3'], file: 'pro3-tr30th.png' },
  { keys: ['wukong', '悟空', '黑神话'], file: 'ultimate2c-wukong.png' },
  { keys: ['kong', ' ultimate 2c', 'ultimate2c', '猎户座2c', '猎户座 2c'], file: 'ultimate2c-kong.png' },
  { keys: ['wuchang', '明末', '渊虚之羽'], file: 'ultimate2-wuchang.png' },
  { keys: ['ultimate 3e', 'ultimate3e', '猎户座3e'], file: 'ultimate3e.png' },
  { keys: ['lavender', '薰衣草', ' ultimate 3 xbox'], file: 'ultimate3-lavender.png' },
  { keys: ['30th', '三十周年', '25 周年'], file: 'ultimate3-tr30th.png' },
  { keys: ['猎户座3代', '猎户座 3 代', '海屿青', 'mossy'], file: 'ultimate3-mossy.png' },
  { keys: ['ultimate 3', 'ultimate3', '猎户座3', '猎户座 3'], file: 'ultimate3.png' },
  { keys: ['lite se', 'litese', '猎户座青春'], file: 'lite-se.png' },
  { keys: ['sn30', 'sn30pro', 'sfc30'], file: 'sn30pro.png' },
  { keys: ['m30 xbox', 'm30xbox'], file: 'm30-xbox.png' },
  { keys: ['m30', '猎户座小手柄'], file: 'm30-2.4g.png' },
  { keys: ['n30'], file: 'n30-2.4g.png' },
  { keys: ['64 无线', '64-wireless', 'n64 无线'], file: '64-wireless.png' },
  { keys: ['街机', 'arcade'], file: 'arcade-purple.png' },
  { keys: ['g304', 'g305'], file: 'g304.png' },
  { keys: ['mx master 3', 'mxmaster'], file: 'mxmaster3s.png' },
  { keys: ['wh-1000xm5', 'wh1000xm5', '1000xm5'], file: 'headset.png' },
  { keys: ['keychron k3', 'k3 pro'], file: 'keyboard.png' },
];

function match(name, type) {
  const n = String(name || '').toLowerCase();
  const norm = n.replace(/8bitdo|八位堂/g, '').replace(/[\s_\-–—.,()（）\[\]【】]/g, '');
  for (const m of MODEL_ART) {
    const hit = m.keys.some((k) => {
      if (n.includes(k)) return true;
      const nk = String(k).toLowerCase().replace(/[\s_\-–—.,()（）\[\]【】]/g, '');
      return nk.length >= 3 && norm.includes(nk);
    });
    if (hit) return m.file;
  }
  return `${type}.png (通用)`;
}

const cases = [
  ['猎户座XPro+RARE联名款', 'gamepad', 'ultraxpro-rare.png'],
  ['8BitDo Ultimate XPro Rare', 'gamepad', 'ultraxpro-rare.png'],
  ['猎户座3代XOBX版-海屿青', 'gamepad', 'ultimate3-mossy.png'],
  ['8BitDo Ultimate 3 Mossy Lagoon', 'gamepad', 'ultimate3-mossy.png'],
  ['8BitDo Ultimate 3E 蓝牙版', 'gamepad', 'ultimate3e.png'],
  ['8BitDo Ultimate 2C Wukong', 'gamepad', 'ultimate2c-wukong.png'],
  ['八位堂 猎户座2C 悟空联名', 'gamepad', 'ultimate2c-wukong.png'],
  ['8BitDo Ultimate 2C Wireless', 'gamepad', 'ultimate2c-kong.png'],
  ['8BitDo Pro 3 Tomb Raider', 'gamepad', 'pro3-tr30th.png'],
  ['猎户座 40周年 联名款', 'gamepad', 'rare40-blue.png'],
  ['8BitDo Ultimate 3 Lavender', 'gamepad', 'ultimate3-lavender.png'],
  ['8BitDo Ultimate 3 30th Anniversary', 'gamepad', 'ultimate3-tr30th.png'],
  ['猎户座 Lite SE', 'gamepad', 'lite-se.png'],
  ['8BitDo SN30 Pro', 'gamepad', 'sn30pro.png'],
  ['8BitDo M30 2.4G', 'gamepad', 'm30-2.4g.png'],
  ['8BitDo M30 Xbox 版', 'gamepad', 'm30-xbox.png'],
  ['8BitDo N30 2.4G', 'gamepad', 'n30-2.4g.png'],
  ['8BitDo 64 Wireless', 'gamepad', '64-wireless.png'],
  ['8BitDo Arcade 街机手柄', 'gamepad', 'arcade-purple.png'],
  ['G304 Lightspeed Wireless Gaming Mouse', 'mouse', 'g304.png'],
  ['WH-1000XM5', 'headset', 'headset.png'],
  ['Xbox Wireless Controller', 'gamepad', 'gamepad.png (通用)'],
  ['DualSense 5', 'gamepad', 'gamepad.png (通用)'],
];

let pass = 0, fail = 0;
for (const [name, type, expect] of cases) {
  const got = match(name, type);
  const ok = got === expect;
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(42)} → ${got}${ok ? '' : '   (期望: ' + expect + ')'}`);
}
console.log(`\n${pass}/${pass + fail} 通过`);

// 检查所有图片文件是否存在
const dir = path.join(__dirname, '..', 'assets', 'device-art');
const unref = fs.readdirSync(dir).filter((f) => f.endsWith('.png') && !MODEL_ART.some((m) => m.file === f) && !['gamepad.png','mouse.png','keyboard.png','headset.png','hid.png'].includes(f));
console.log('未被匹配表引用的图:', unref.length ? unref.join(', ') : '无');
process.exit(fail ? 1 : 0);
