'use strict';
/**
 * asus.js — ASUS / ROG / TUF 无线外设电量（ASUS HID 协议）
 *
 * 协议参考 ASUS 外设通用 HID 报文（G-Helper / rogctl 同源实现）：
 *   请求：[reportId, 0x12, 命令, ...] 零填充到 65 字节
 *   鼠标电量 0x12 0x07 → 响应 byte5 = 电量百分比，byte10 = 1 表示充电
 *   键盘电量 0x12 0x01 → 响应 byte6 = 电量百分比，byte9  = 1 表示充电
 *   响应 byte1..2 = FF AA，或整包全零 → 设备休眠 / 不在范围内（不是没电）
 *
 * 接收器（SpeedNova 8K 0x1AD0、Omni 0x1ACE）本身不报电量，需要按通道
 * 逐条查询：同一个接收器上鼠标走一个 report id，键盘走另一个。
 */

const ASUS_VID = 0x0b05;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RECEIVERS = new Map([
  [0x1ad0, 'ROG SpeedNova 8K'],
  [0x1ace, 'ROG Omni'],
]);

// 有线 / 直连模式下的鼠标与键盘 PID
const WIRED_MICE = new Set([
  0x1908, 0x1906, 0x1c69, 0x1955, 0x18b8, 0x1975, 0x1977, 0x1a1a, 0x1a1b, 0x1a1c,
  0x18b0, 0x1877, 0x1930, 0x1931, 0x1932, 0x1933, 0x1945, 0x1976, 0x1985,
]);
const WIRED_KEYBOARDS = new Set([0x1b04, 0x1b06, 0x193e, 0x19d0, 0x1a07, 0x196b]);

class AsusHid {
  constructor() {
    this.HID = null;
    this.available = false;
    this.lastStatus = { ok: false, message: '尚未扫描', receivers: 0, slots: 0 };
    this.history = new Map();
    try {
      this.HID = require('node-hid');
      this.available = true;
    } catch (e) {
      this.lastStatus = { ok: false, message: '缺少 HID 模块: ' + e.message, receivers: 0, slots: 0 };
    }
  }

  async _query(dev, rid, cmd) {
    const pkt = new Array(65).fill(0);
    pkt[0] = rid;
    pkt[1] = 0x12;
    pkt[2] = cmd;
    try {
      dev.write(pkt);
    } catch {
      return { state: 'write-fail' };
    }
    for (let i = 0; i < 3; i++) {
      await sleep(50);
      let r;
      try {
        r = dev.readTimeout(80);
      } catch {
        continue;
      }
      if (!r || !r.length) continue;
      if (r[0] !== rid) continue;
      if (r[1] === 0xff && r[2] === 0xaa) return { state: 'asleep' };
      const arr = Array.from(r);
      if (arr.slice(3, 20).every((b) => b === 0)) return { state: 'asleep' };
      if (arr[1] !== 0x12) continue;
      return { state: 'ok', data: arr };
    }
    return { state: 'timeout' };
  }

  _parse(batteryByte, chargeByte, data) {
    let level = data[batteryByte];
    if (level === undefined || level === 0 || level > 100) return null;
    return { battery: level, charging: data[chargeByte] === 1 };
  }

  async scan() {
    if (!this.available) return { devices: [], status: this.lastStatus };

    let list = [];
    try {
      list = this.HID.devices().filter((d) => d.vendorId === ASUS_VID);
    } catch (e) {
      this.lastStatus = { ok: false, message: '枚举 ASUS HID 失败: ' + e.message, receivers: 0, slots: 0 };
      return { devices: [], status: this.lastStatus };
    }

    // 按物理设备分组：接收器按 PID 合并全部接口，直连设备按 PID+接口区分
    const groups = new Map();
    for (const d of list) {
      if (d.usagePage < 0xff00) continue;
      const m = /pid_([0-9a-f]+)(?:&mi_([0-9a-f]+))?/i.exec(d.path || '');
      const pid = m ? parseInt(m[1], 16) : d.productId;
      const mi = m && m[2] ? m[2] : '00';
      const isRecv = RECEIVERS.has(pid);
      const key = isRecv ? `${pid.toString(16)}` : `${pid.toString(16)}:${mi}`;
      if (!groups.has(key)) groups.set(key, { pid, mi, cols: [] });
      groups.get(key).cols.push(d);
    }

    // 可写的通道排前面：实测 SpeedNova 的 FF02 只读不可写
    for (const g of groups.values()) {
      g.cols.sort((a, b) => {
        const rank = (d) => (d.usagePage === 0xff00 ? 0 : d.usagePage === 0xff01 ? 1 : 2);
        return rank(a) - rank(b);
      });
    }

    const out = [];
    let receivers = 0;
    let asleep = 0;

    for (const [key, g] of groups) {
      const isReceiver = RECEIVERS.has(g.pid);
      const isMouse = WIRED_MICE.has(g.pid);
      const isKeyboard = WIRED_KEYBOARDS.has(g.pid);
      if (!isReceiver && !isMouse && !isKeyboard) continue;

      const recvName = RECEIVERS.get(g.pid) || (g.cols[0].product || 'ASUS 无线设备');
      if (isReceiver) receivers++;

      // 逐个通道尝试；接收器用 report id 2/3，直连设备用 0/1
      const rids = isReceiver ? [2, 3] : [0, 1];
      let mouseHit = null;
      let kbHit = null;
      let sawAsleep = false;

      for (const col of g.cols.slice(0, 4)) {
        if (mouseHit && kbHit) break;
        let dev;
        try {
          dev = new this.HID.HID(col.path);
        } catch {
          continue;
        }
        for (const rid of rids) {
          if (!mouseHit) {
            const r = await this._query(dev, rid, 0x07);
            if (r.state === 'ok') {
              const p = this._parse(5, 10, r.data);
              if (p) mouseHit = { ...p, col, rid };
            } else if (r.state === 'asleep') sawAsleep = true;
          }
          if (!kbHit && isReceiver && !isMouse) {
            const r2 = await this._query(dev, rid, 0x01);
            if (r2.state === 'ok') {
              const p2 = this._parse(6, 9, r2.data);
              if (p2) kbHit = { ...p2, col, rid };
            } else if (r2.state === 'asleep') sawAsleep = true;
          }
          if (mouseHit && kbHit) break;
        }
        try { dev.close(); } catch {}
      }

      const mk = (kind, hit, label) => {
        const id = `24g:asus:${key}:${kind}`;
        const prev = this.history.get(id);
        if (hit) this.history.set(id, { battery: hit.battery, charging: hit.charging, at: Date.now() });
        const use = hit || prev || null;
        return {
          id,
          name: label,
          battery: use ? use.battery : null,
          charging: use ? !!use.charging : false,
          connected: !!hit,
          sleeping: !hit,
          transport: '2.4g',
          receiver: recvName,
          slot: kind === 'mouse' ? 1 : 2,
          proto: 'ASUS HID',
        };
      };

      if (mouseHit) out.push(mk('mouse', mouseHit, `${recvName} 鼠标`));
      if (kbHit) out.push(mk('keyboard', kbHit, `${recvName} 键盘`));

      if (!mouseHit && !kbHit && sawAsleep) asleep++;
    }

    const readable = out.filter((d) => d.battery !== null).length;
    this.lastStatus = {
      ok: receivers > 0 || out.length > 0,
      message: !receivers && !out.length
        ? '未检测到 ASUS 无线设备'
        : out.length
        ? `ASUS：发现 ${out.length} 台设备（可读电量 ${readable} 台）`
        : `ASUS 接收器 ${receivers} 个：设备休眠中，未读到电量`,
      receivers,
      slots: out.length,
      asleep,
    };
    return { devices: out, status: this.lastStatus };
  }
}

module.exports = AsusHid;
