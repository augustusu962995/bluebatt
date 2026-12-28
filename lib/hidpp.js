'use strict';
/**
 * hidpp.js — 2.4G 无线设备电量（Logitech HID++ 2.0/4.x）
 *
 * 原理：罗技 LIGHTSPEED / Unifying / Bolt 接收器对外暴露一个厂商自定义 HID 集合
 *   (usagePage=0xFF00)，通过 HID++ 短报告与接收器通信，再用设备槽位号（1..6）
 *   向每台已配对设备查询电量。
 *    - IRoot(0x0000).getFeature(0x1000)  → 电量特性索引
 *    - 0x1000.getBatteryLevelStatus()    → [电量%, 标志, 充电状态, 外接电源]
 *    - 0x0005 DEVICE_NAME                → 设备名
 *
 * 一个接收器可同时带多台设备，天然解除「同分组多设备」限制。
 */

const VENDOR_USAGE_PAGE = 0xff00;
const LOGITECH_VID = 0x046d;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Hidpp {
  constructor() {
    this.HID = null;
    this.available = false;
    this.names = new Map();
    // DPI 写入目标：deviceId → { path, slot, fi }，scan() 时记录，setDpi() 复用
    this.dpiTargets = new Map();
    this.lastStatus = { ok: false, message: '尚未扫描', receivers: 0, slots: 0 };
    try {
      this.HID = require('node-hid');
      this.available = true;
    } catch (e) {
      this.lastStatus = { ok: false, message: '缺少 HID 模块: ' + e.message, receivers: 0, slots: 0 };
    }
  }

  /* ---------- 底层收发 ---------- */

  async _req(dev, idx, featIdx, func, params = [], tries = 6, wait = 40) {
    const pkt = [0x11, idx, featIdx, ((func & 0x0f) << 4) | 0x0a, ...params, 0, 0, 0].slice(0, 7);
    try { dev.write(pkt); } catch { return null; }
    for (let i = 0; i < tries; i++) {
      await sleep(wait);
      try {
        const r = dev.readTimeout(wait + 40);
        if (!r || !r.length) continue;
        if (r[0] === 0x11 && r[1] === idx && r[2] === featIdx) return Array.from(r);
      } catch { /* 超时继续 */ }
    }
    return null;
  }

  async _feature(dev, idx, featureId) {
    const r = await this._req(dev, idx, 0x00, 0, [featureId >> 8, featureId & 0xff]);
    return r ? r[4] : 0;
  }

  async _name(dev, idx, key) {
    if (this.names.has(key)) return this.names.get(key);
    let name = '';
    const fi = await this._feature(dev, idx, 0x0005);
    if (fi) {
      let acc = '';
      for (let offset = 0; offset < 64; offset += 16) {
        const r = await this._req(dev, idx, fi, 1, [offset]);
        if (!r) break;
        const chunk = r.slice(4, 20).map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '')).join('');
        acc += chunk;
        if (chunk.length < 16) break;
      }
      name = acc.trim();
    }
    if (name) this.names.set(key, name);
    return name;
  }

  /* ---------- 对外 ---------- */

  pickReceiverCollection(devices) {
    const vendor = devices.filter((d) => d.vendorId === LOGITECH_VID && d.usagePage === VENDOR_USAGE_PAGE);
    return vendor.find((d) => d.usage === 2) || vendor[0] || null;
  }

  async scan() {
    if (!this.available) return { devices: [], status: this.lastStatus };

    let list = [];
    try {
      list = this.HID.devices().filter((d) => d.vendorId === LOGITECH_VID && d.usagePage === VENDOR_USAGE_PAGE);
    } catch (e) {
      this.lastStatus = { ok: false, message: '枚举 HID 失败: ' + e.message, receivers: 0, slots: 0 };
      return { devices: [], status: this.lastStatus };
    }

    // 按物理接收器分组：同一 VID/PID/MI 的多个 collection 视为同一个接收器
    const byReceiver = new Map();
    for (const d of list) {
      const m = /vid_([0-9a-f]+)&pid_([0-9a-f]+)(?:&mi_([0-9a-f]+))?/i.exec(d.path || '');
      const key = m ? `${m[1]}:${m[2]}:${m[3] || '0'}` : (d.path || '').slice(0, 40);
      if (!byReceiver.has(key)) byReceiver.set(key, []);
      byReceiver.get(key).push(d);
    }

    const out = [];
    let receivers = 0;

    for (const [key, cols] of byReceiver) {
      const target = this.pickReceiverCollection(cols);
      if (!target) continue;
      let dev;
      try {
        dev = new this.HID.HID(target.path);
      } catch {
        continue;
      }
      receivers++;

      const receiverName = target.product || 'LIGHTSPEED Receiver';

      for (let slot = 1; slot <= 6; slot++) {
        const ping = await this._req(dev, slot, 0x00, 1, [0, 0, 0], 3, 35);
        if (!ping) continue;

        const proto = `${ping[4]}.${ping[5]}`;
        const skillKey = `${key}#${slot}`;
        const name = await this._name(dev, slot, skillKey);

        let battery = null;
        let charging = false;
        const fi = await this._feature(dev, slot, 0x1000);
        if (fi) {
          const r = await this._req(dev, slot, fi, 0, [0]);
          if (r) {
            battery = r[4] > 100 ? null : r[4];
            charging = r[6] === 1 || r[6] === 2 || r[6] === 3;
          }
        }

        const id = `24g:${Buffer.from(key).toString('hex').slice(-16)}:${slot}`;

        // DPI 能力探测（0x2201 Adjustable DPI）：记录写入目标，供 setDpi 使用。
        // 真机 G304 Lightspeed 实测 fi=26，f3 写 [0,hi,lo] 生效，f2 读回确认。
        const dpiIdx = await this._feature(dev, slot, 0x2201);
        let hardwareDpi = null;
        if (dpiIdx) {
          const cur = await this._req(dev, slot, dpiIdx, 2, [0x00], 4, 45);
          if (cur) {
            // 回包 [0x11,devIdx,featIdx,func,sensor,dpiHi,dpiLo,defHi,defLo]
            const d = (cur[5] << 8) | cur[6];
            const def = (cur[7] << 8) | cur[8];
            hardwareDpi = d || def || null;
          }
          this.dpiTargets.set(id, { path: target.path, slot, fi: dpiIdx });
        } else {
          this.dpiTargets.delete(id);
        }

        out.push({
          id,
          name: name || `${receiverName} 设备 ${slot}`,
          battery,
          charging,
          connected: true,
          transport: '2.4g',
          receiver: receiverName,
          slot,
          proto,
          supportsDpi: !!dpiIdx,
          hardwareDpi,
        });
      }

      try { dev.close(); } catch {}
    }

    const withBattery = out.filter((d) => d.battery !== null).length;
    this.lastStatus = {
      ok: true,
      message: receivers ? `已连接 ${receivers} 个接收器，发现 ${withBattery} 台可读电量设备` : '未检测到 2.4G 接收器',
      receivers,
      slots: out.length,
    };
    return { devices: out, status: this.lastStatus };
  }

  /**
   * 读当前硬件 DPI（0x2201 f2）。
   * @returns {number|null} 当前 DPI，不支持/读失败返回 null
   */
  async getDpi(id) {
    const t = this.dpiTargets.get(id);
    if (!t || !this.available) return null;
    let dev;
    try { dev = new this.HID.HID(t.path); } catch { return null; }
    try {
      const cur = await this._req(dev, t.slot, t.fi, 2, [0x00], 5, 50);
      if (!cur) return null;
      const d = (cur[5] << 8) | cur[6];
      const def = (cur[7] << 8) | cur[8];
      return d || def || null;
    } finally {
      try { dev.close(); } catch {}
    }
  }

  /**
   * 写当前硬件 DPI（0x2201 f3：[sensor=0, dpiHi, dpiLo]），写后读回确认。
   * 真机 G304/G305 Lightspeed 实测生效（1600→1650→恢复均成功）。
   * @returns {{ok:boolean, dpi:number|null, supported:boolean, message:string}}
   */
  async setDpi(id, dpi) {
    const t = this.dpiTargets.get(id);
    if (!t) return { ok: false, dpi: null, supported: false, message: '设备不支持硬件 DPI 或未就绪' };
    const v = Math.round(Number(dpi));
    if (!Number.isFinite(v) || v < 50 || v > 32000) return { ok: false, dpi: null, supported: true, message: 'DPI 数值无效' };
    if (!this.available) return { ok: false, dpi: null, supported: true, message: 'HID 模块不可用' };
    let dev;
    try { dev = new this.HID.HID(t.path); } catch (e) {
      return { ok: false, dpi: null, supported: true, message: '打开设备失败: ' + e.message };
    }
    try {
      const w = await this._req(dev, t.slot, t.fi, 3, [0x00, (v >> 8) & 0xff, v & 0xff], 6, 55);
      if (!w) return { ok: false, dpi: null, supported: true, message: '设备未响应写入' };
      await sleep(120);
      const cur = await this._req(dev, t.slot, t.fi, 2, [0x00], 5, 50);
      let actual = null;
      if (cur) {
        const d = (cur[5] << 8) | cur[6];
        const def = (cur[7] << 8) | cur[8];
        actual = d || def || null;
      }
      if (actual === v) return { ok: true, dpi: v, supported: true, message: '已写入硬件 DPI ' + v };
      return { ok: true, dpi: actual, supported: true, message: `已发送 DPI ${v}，回读 ${actual || '未知'}` };
    } finally {
      try { dev.close(); } catch {}
    }
  }
}

module.exports = Hidpp;
