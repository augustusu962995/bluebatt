'use strict';

/**
 * 连接边沿判定（带抖动过滤）。
 *
 * 目标：只在「设备真的接上了」时弹窗，以下两种情况都不弹：
 *   1) 2.4G 设备省电休眠 → 唤醒（物理上一直连着，只是 ping 不应答）
 *   2) 单轮扫描读失败造成的「假离线」→ 下一轮又读到
 *
 * 判定规则：
 *   - connected === false 才算离线；sleeping 仍算在线
 *   - 「离线 → 在线」必须离线时长 ≥ rejoinMinOfflineMs 才算真重连
 *   - 「首次出现」必须是运行中新增的设备，且启动宽限期已过，且不是以前见过的 2.4G 设备
 *   - 同一设备 cooldownMs 内最多弹一次
 */
class ConnectEdge {
  constructor(opts = {}) {
    this.bootGraceMs = Number(opts.bootGraceMs) || 30000;
    this.rejoinMinOfflineMs = Number(opts.rejoinMinOfflineMs) || 25000;
    this.cooldownMs = Number(opts.cooldownMs) || 90000;
    this.onToast = opts.onToast || (() => {});
    this.log = opts.log || (() => {});
    this.appReadyAt = opts.appReadyAt || Date.now();
    this.seen = new Map();       // id -> boolean 上次是否在线
    this.offlineAt = new Map();  // id -> 首次发现离线的时刻
    this.lastToast = new Map();  // id -> 上次弹窗时刻
  }

  /** 启动完成时刻：之前出现的设备视为「开机已有」，不弹窗 */
  markReady(ts = Date.now()) {
    this.appReadyAt = ts;
  }

  /**
   * @param {Array} devices 当前设备列表
   * @param {number} now 当前时间（便于测试注入）
   * @returns {Array} 本次应弹窗的设备
   */
  update(devices = [], now = Date.now()) {
    const booting = now - this.appReadyAt < this.bootGraceMs;
    const fired = [];
    const nowIds = new Set(devices.map((d) => d.id));

    for (const d of devices) {
      const id = d.id;
      const isOnline = d.connected !== false;
      const prev = this.seen.get(id);

      if (isOnline) {
        const offlineSince = this.offlineAt.get(id);
        const realRejoin =
          prev === false && offlineSince !== undefined && now - offlineSince >= this.rejoinMinOfflineMs;
        // knownTwoG=true 表示这台 2.4G 设备以前就见过，只是休眠刚醒，不是新硬件
        const firstSeen = prev === undefined && !booting && !d.knownTwoG;
        const cooled = now - (this.lastToast.get(id) || 0) >= this.cooldownMs;

        if ((realRejoin || firstSeen) && cooled) {
          this.log(realRejoin ? 'toast:rejoin' : 'toast:new', d);
          this.lastToast.set(id, now);
          fired.push(d);
          if (this.onToast) this.onToast(d, realRejoin ? 'rejoin' : 'new');
        }
        this.seen.set(id, true);
        this.offlineAt.delete(id);
      } else {
        // 只记第一次离线时刻，后面每轮不能刷新，否则离线时长累计不到阈值
        if (prev !== false) {
          this.offlineAt.set(id, now);
          this.log('offline', d);
        }
        this.seen.set(id, false);
      }
    }

    // 从列表整体消失的设备：记为离线，保留 1 小时供重连判定，再清理
    for (const key of [...this.seen.keys()]) {
      if (nowIds.has(key)) continue;
      if (this.seen.get(key) !== false) {
        this.seen.set(key, false);
        this.offlineAt.set(key, now);
      } else if (now - (this.offlineAt.get(key) || 0) > 3600 * 1000) {
        this.seen.delete(key);
        this.offlineAt.delete(key);
        this.lastToast.delete(key);
      }
    }

    return fired;
  }
}

module.exports = ConnectEdge;
