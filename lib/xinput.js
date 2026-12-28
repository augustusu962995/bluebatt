'use strict';
/**
 * xinput.js — Xbox 兼容手柄电量（XInput）
 *
 * 走 XInput 的手柄（Xbox 官方、8BitDo/北通等 Xbox 模式）不在蓝牙协议栈里，
 * 也没有可写的 HID 集合，只能通过 xinput1_4.dll 查询：
 *   XInputGetState            → 0 表示该槽位有手柄
 *   XInputGetBatteryInformation → 电池类型 + 电量档位
 *
 * 注意：XInput 只给 4 档电量（空/低/中/满），不是百分比；有线连接返回
 * WIRED / DISCONNECTED，此时没有可用电量，只标记为"有线"。
 */

const TYPES = { 0: 'disconnected', 1: 'wired', 2: 'alkaline', 3: 'nimh' };
const LEVEL_PCT = { 0: 5, 1: 25, 2: 60, 3: 100 };
const LEVEL_NAME = { 0: '空', 1: '低', 2: '中', 3: '满' };

let API = null;
let loadError = '';

function ensureApi() {
  if (API) return API;
  const koffi = require('koffi');
  let lib = null;
  for (const dll of ['xinput1_4.dll', 'xinput1_3.dll']) {
    try {
      lib = koffi.load(dll);
      break;
    } catch {
      /* 换下一个 */
    }
  }
  if (!lib) throw new Error('找不到 xinput dll');

  const GAMEPAD = koffi.struct('XINPUT_GAMEPAD', {
    wButtons: 'uint16',
    bLeftTrigger: 'uint8',
    bRightTrigger: 'uint8',
    sThumbLX: 'int16',
    sThumbLY: 'int16',
    sThumbRX: 'int16',
    sThumbRY: 'int16',
  });
  const STATE = koffi.struct('XINPUT_STATE', { dwPacketNumber: 'uint32', Gamepad: GAMEPAD });
  const BAT = koffi.struct('XINPUT_BATTERY_INFORMATION', {
    BatteryType: 'uint8',
    BatteryLevel: 'uint8',
  });

  API = {
    GetState: lib.func('int XInputGetState(uint32, _Out_ XINPUT_STATE*)'),
    GetBat: lib.func('int XInputGetBatteryInformation(uint32, uint8, _Out_ XINPUT_BATTERY_INFORMATION*)'),
    structs: { STATE, BAT },
  };
  return API;
}

class XInputDevices {
  constructor() {
    this.available = false;
    this.customName = '';
    this.lastStatus = { ok: false, message: '尚未扫描', controllers: 0 };
    try {
      ensureApi();
      this.available = true;
    } catch (e) {
      loadError = e.message;
      this.lastStatus = { ok: false, message: 'XInput 不可用: ' + loadError, controllers: 0 };
    }
  }

  scan() {
    if (!this.available) return { devices: [], status: this.lastStatus };

    const api = ensureApi();
    const out = [];
    for (let i = 0; i < 4; i++) {
      const st = {};
      let rc = -1;
      try {
        rc = api.GetState(i, st);
      } catch {
        continue;
      }
      if (rc !== 0) continue;

      const bat = {};
      let rc2 = -1;
      try {
        rc2 = api.GetBat(i, 0, bat);
      } catch {
        rc2 = -1;
      }

      const type = rc2 === 0 ? TYPES[bat.BatteryType] || 'unknown' : 'unknown';
      // WIRED 才是真的插线；DISCONNECTED 表示"设备在、但没上报电池"
      // （第三方 2.4G 接收器常见，手柄本身是无线连接的）
      const wired = type === 'wired';
      const reported = type === 'alkaline' || type === 'nimh';
      const level = rc2 === 0 ? bat.BatteryLevel : 0;
      const battery = reported ? LEVEL_PCT[level] ?? null : null;

      const label = this.customName || `Xbox 兼容手柄 ${i + 1}`;
      // id 用物理槽位编号：一台手柄一个 slot，天然区分两台同品牌手柄，
      // 重命名不会互相串（customName 是全实例共用的，绝不能拿来做 id）。
      // slot 编号经实测稳定（同一手柄反复扫描 pkt/slot 不变）。
      out.push({
        id: `xinput:${i}`,
        _slot: i,
        name: label,
        battery,
        charging: false,
        connected: true,
        wired,
        reported,
        batteryType: type,
        batteryLevel: reported ? LEVEL_NAME[level] || '未知' : null,
        transport: 'xinput',
        slot: i + 1,
        proto: 'XInput',
      });
    }

    // 多槽位去重：第三方手柄（8BitDo 等）单台在 XInput 下有时占两个槽位——
    // 一个报 NIMH（内置电池）、一个报 ALKALINE/WIRED（模拟通道），本质是同一台。
    // 判定必须非常保守，否则会把「两台同品牌手柄」误合并：
    //   仅当【恰好 2 个槽位】且【一个 NIMH + 一个 ALKALINE/WIRED】
    //   且【两者都有电量上报】时，才视为同一台的双通道并合并。
    // 用户当前场景是 ALKALINE(有电) + DISCONNECTED(无电) —— 这是两台独立手柄，
    // 绝不能合并（DISCONNECTED 只表示那台没上报电量）。
    if (out.length === 2) {
      const a = out[0];
      const b = out[1];
      const dualChannel =
        ((a.batteryType === 'nimh' && (b.batteryType === 'alkaline' || b.batteryType === 'wired')) ||
         (b.batteryType === 'nimh' && (a.batteryType === 'alkaline' || a.batteryType === 'wired'))) &&
        a.reported && b.reported; // 两个都必须有真实电量上报
      if (dualChannel) {
        // 同一台的双通道：保留 NIMH（真实内置电池）那个，去掉模拟通道
        const keeper = out.find((d) => d.batteryType === 'nimh') || out[0];
        out.splice(0, out.length, keeper);
        out[0].name = this.customName || out[0].name;
      }
    }

    // 多台独立手柄：按槽位补序号，避免显示同名（id 仍然各自独立，不串改名）
    if (out.length > 1) {
      out.forEach((d, idx) => {
        const base = d.name || this.customName || 'Xbox 兼容手柄';
        // 去掉已有的尾号再重编，避免 "xxx 1 2" 这种叠加
        d.name = `${base.replace(/\s+\d+$/, '')} ${idx + 1}`;
      });
    }

    this.lastStatus = {
      ok: true,
      message: out.length
        ? `XInput：${out.length} 个手柄${
            out.every((d) => d.reported) ? '' : '（接收器未上报电量）'
          }`
        : '未检测到 XInput 手柄',
      controllers: out.length,
    };
    return { devices: out, status: this.lastStatus };
  }
}

module.exports = XInputDevices;
