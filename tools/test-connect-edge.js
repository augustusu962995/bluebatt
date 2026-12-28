'use strict';
/* 连接边沿判定单测：node tools/test-connect-edge.js */
const ConnectEdge = require('../lib/connect-edge');

let pass = 0, fail = 0;
function eq(name, got, want) {
  if (got === want) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}: got ${got}, want ${want}`); }
}

const T0 = 1_700_000_000_000;
const mk = (over = {}) => ({
  id: '24g:g304:1', name: 'G304', type: 'mouse', transport: '2.4g',
  connected: true, sleeping: false, battery: 90, ...over,
});

function fresh(opts = {}) {
  const toasts = [];
  const ce = new ConnectEdge({
    bootGraceMs: 30000, rejoinMinOfflineMs: 25000, cooldownMs: 90000,
    appReadyAt: T0, onToast: (d) => toasts.push(d.id), log: () => {},
    ...opts,
  });
  return { ce, toasts };
}

// 1. 启动宽限期内出现的设备不弹
{
  const { ce, toasts } = fresh();
  ce.update([mk()], T0 + 5000);
  eq('开机已有设备不弹窗', toasts.length, 0);
}

// 2. 休眠 → 唤醒 不弹（2.4G 设备 connected 保持 true）
{
  const { ce, toasts } = fresh();
  ce.update([mk()], T0 + 5000);             // 开机已有（宽限期内）
  ce.update([mk()], T0 + 60000);            // 在线
  ce.update([mk({ sleeping: true })], T0 + 80000); // 休眠（仍 connected）
  ce.update([mk()], T0 + 300000);           // 唤醒
  ce.update([mk({ sleeping: true })], T0 + 320000);
  ce.update([mk()], T0 + 600000);
  eq('休眠唤醒不弹窗', toasts.length, 0);
}

// 3. 单轮读失败造成 20 秒假离线 → 不弹
{
  const { ce, toasts } = fresh();
  ce.update([mk()], T0 + 5000);
  ce.update([mk()], T0 + 60000);
  ce.update([mk({ connected: false })], T0 + 80000);
  ce.update([mk()], T0 + 100000);           // 离线 20s < 25s
  eq('20 秒抖动不弹窗', toasts.length, 0);
}

// 4. 真断开 60 秒后回来 → 弹
{
  const { ce, toasts } = fresh();
  ce.update([mk()], T0 + 5000);
  ce.update([mk()], T0 + 60000);
  ce.update([mk({ connected: false })], T0 + 70000);
  ce.update([mk({ connected: false })], T0 + 100000);
  ce.update([mk()], T0 + 130000);
  eq('真重连弹窗', toasts.length, 1);
}

// 5. 运行中新接入的蓝牙设备 → 弹
{
  const { ce, toasts } = fresh();
  ce.update([mk()], T0 + 5000);
  ce.update([mk()], T0 + 60000);
  ce.update([mk({ id: 'bt:headset', type: 'headset', transport: 'bluetooth' })], T0 + 70000);
  eq('新蓝牙设备弹窗', toasts.length, 1);
}

// 6. 2.4G 设备以前见过（knownTwoG）→ 运行中首次出现也不弹
{
  const { ce, toasts } = fresh();
  ce.update([], T0 + 60000);
  ce.update([mk({ knownTwoG: true })], T0 + 90000);
  eq('见过的 2.4G 设备不弹窗', toasts.length, 0);
}

// 7. 真新 2.4G 硬件（knownTwoG=false）→ 弹
{
  const { ce, toasts } = fresh();
  ce.update([], T0 + 60000);
  ce.update([mk({ knownTwoG: false })], T0 + 90000);
  eq('新 2.4G 硬件弹窗', toasts.length, 1);
}

// 8. 冷却：90 秒内两次真重连只弹一次
{
  const { ce, toasts } = fresh();
  ce.update([mk()], T0 + 5000);
  ce.update([mk()], T0 + 60000);
  ce.update([mk({ connected: false })], T0 + 70000);
  ce.update([mk()], T0 + 130000);            // 第一次，弹
  ce.update([mk({ connected: false })], T0 + 140000);
  ce.update([mk()], T0 + 200000);            // 距上次 70s < 90s，不弹
  eq('90 秒冷却生效', toasts.length, 1);
  ce.update([mk({ connected: false })], T0 + 300000);
  ce.update([mk()], T0 + 400000);            // 距上次 270s，弹
  eq('冷却过后再弹', toasts.length, 2);
}

// 9. 从列表整体消失 30 秒（接收器重插）→ 回来弹
{
  const { ce, toasts } = fresh();
  ce.update([mk()], T0 + 5000);
  ce.update([mk()], T0 + 60000);
  ce.update([], T0 + 70000);
  ce.update([], T0 + 80000);
  ce.update([mk()], T0 + 110000);
  eq('接收器重插弹窗', toasts.length, 1);
}

// 10. 反复抖动 10 轮（每 20 秒掉一轮）→ 一次都不弹
{
  const { ce, toasts } = fresh();
  ce.update([mk()], T0 + 5000);
  let t = T0 + 60000;
  ce.update([mk()], t);
  for (let i = 0; i < 10; i++) {
    t += 20000;
    ce.update([mk({ connected: false })], t);
    t += 20000;
    ce.update([mk()], t);
  }
  eq('持续单轮抖动不弹窗', toasts.length, 0);
}

// 11. 离线记录 1 小时后自动清理（不误弹）
{
  const { ce, toasts } = fresh();
  ce.update([mk({ id: 'x', connected: false })], T0 + 60000);
  const size1 = ce.seen.size;
  ce.update([], T0 + 60000 + 3600 * 1000 + 1000);
  ce.update([mk({ id: 'x' })], T0 + 60000 + 3600 * 1000 + 5000);
  eq('过期记录被清理', ce.seen.size <= size1, true);
  // 记录过期后再出现，等于「离开很久又回来」，按真重连处理 → 弹 1 次
  eq('隔 1 小时回来算重连', toasts.length, 1);
}

console.log(`\n${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
