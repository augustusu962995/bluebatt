'use strict';

const fs = require('fs');
const path = require('path');

const MAX_AGE_MS = 90 * 24 * 3600 * 1000;  // 高级统计：保留 90 天
const MIN_GAP_MS = 120 * 1000;              // 同设备最短采样间隔 2 分钟
const DAY = 24 * 3600 * 1000;

/**
 * 历史电量：{ devices: { id: {name,type} }, series: { id: [{t,b}] } }
 * 近期保留原始精度，越早的数据自动降采样，控制文件体积。
 */
class History {
  constructor(file) {
    this.file = file;
    this.data = { devices: {}, series: {} };
    this.saveTimer = null;
    this.dirty = false;
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, ''));
        if (raw && typeof raw === 'object') {
          this.data = { devices: raw.devices || {}, series: raw.series || {} };
        }
      }
    } catch (e) {
      console.error('历史数据损坏，已重置', e);
      this.data = { devices: {}, series: {} };
    }
  }

  record(devices) {
    const now = Date.now();
    let changed = false;

    for (const d of devices) {
      // 有线 / 不报告电量的设备没有曲线可言，只登记元信息
      if (d.battery === null || d.battery === undefined) {
        const prevMeta = this.data.devices[d.id];
        if (!prevMeta || prevMeta.name !== d.name || prevMeta.type !== d.type) {
          this.data.devices[d.id] = { name: d.name, type: d.type };
          changed = true;
        }
        continue;
      }
      const prevMeta = this.data.devices[d.id];
      if (!prevMeta || prevMeta.name !== d.name || prevMeta.type !== d.type) {
        this.data.devices[d.id] = { name: d.name, type: d.type };
        changed = true;
      }
      if (!this.data.series[d.id]) { this.data.series[d.id] = []; changed = true; }

      const arr = this.data.series[d.id];
      const last = arr[arr.length - 1];
      if (!last || now - last.t >= MIN_GAP_MS || last.b !== d.battery) {
        arr.push({ t: now, b: d.battery });
        changed = true;
        if (arr.length > 40000) arr.splice(0, arr.length - 40000);
      }
    }

    const cutoff = now - MAX_AGE_MS;
    for (const id of Object.keys(this.data.series)) {
      const arr = this.data.series[id];
      if (!arr || arr.length === 0) continue;
      if (arr[arr.length - 1].t < cutoff) {
        delete this.data.series[id];
        changed = true;
        continue;
      }
      if (arr[0].t < cutoff) {
        this.data.series[id] = arr.filter((p) => p.t >= cutoff);
        changed = true;
      }
      const thinned = this.thin(this.data.series[id], now);
      if (thinned !== this.data.series[id]) {
        this.data.series[id] = thinned;
        changed = true;
      }
    }

    if (changed) this.scheduleSave();
  }

  /** 7 天内保留原始点；7~30 天 15 分钟一个点；30 天以上 1 小时一个点 */
  thin(arr, now) {
    if (!arr || arr.length < 200) return arr;
    const out = [];
    let bucket = -1;
    for (const p of arr) {
      const age = now - p.t;
      let step = 0;
      if (age > 30 * DAY) step = 3600 * 1000;
      else if (age > 7 * DAY) step = 900 * 1000;
      if (!step) { out.push(p); bucket = -1; continue; }
      const b = Math.floor(p.t / step);
      if (b !== bucket) { out.push(p); bucket = b; }
    }
    return out.length === arr.length ? arr : out;
  }

  scheduleSave() {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 5000);
  }

  flush() {
    if (!this.dirty) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data), 'utf8');
      this.dirty = false;
    } catch (e) {
      console.error('保存历史失败', e);
    }
  }

  query(deviceId, opts = 24) {
    const now = Date.now();
    let from;
    let to = now;

    if (typeof opts === 'object' && opts !== null) {
      if (Number.isFinite(opts.from)) from = opts.from;
      if (Number.isFinite(opts.to)) to = opts.to;
      if (!Number.isFinite(from)) from = now - (opts.hours || 24) * 3600 * 1000;
    } else {
      from = now - Number(opts || 24) * 3600 * 1000;
    }

    const pick = (id) => (this.data.series[id] || []).filter((p) => p.t >= from && p.t <= to);

    if (deviceId && deviceId !== 'all') {
      return { deviceId, from, to, meta: this.data.devices[deviceId] || {}, points: pick(deviceId) };
    }

    const ids = Object.keys(this.data.series);
    return {
      deviceId: 'all',
      from,
      to,
      series: ids.map((id) => ({ id, meta: this.data.devices[id] || {}, points: pick(id) })),
      points: [],
    };
  }

  clear() {
    this.data = { devices: {}, series: {} };
    this.dirty = true;
    this.flush();
  }

  /** 演示模式：生成 30 天的模拟曲线，便于无设备环境预览长周期统计 */
  seedDemo() {
    const now = Date.now();
    const specs = [
      { id: 'demo-headset', name: 'WH-1000XM5', type: 'headset', from: 100, to: 78, span: 26 },
      { id: 'demo-mouse', name: 'MX Master 3S', type: 'mouse', from: 94, to: 46, span: 26 },
      { id: 'demo-keyboard', name: 'Keychron K3 Pro', type: 'keyboard', from: 99, to: 91, span: 26 },
      { id: 'demo-g304', name: 'G304 Lightspeed Wireless Gaming Mouse', type: 'mouse', from: 98, to: 90, span: 26 },
    ];
    let changed = false;
    for (const s of specs) {
      const existing = this.data.series[s.id];
      if (existing && existing.length > 8) continue;
      const arr = [];
      // 26 小时：10 分钟粒度，模拟真实放电曲线
      const n = Math.round((s.span * 60) / 10);
      for (let i = 0; i < n; i++) {
        const t = now - (n - 1 - i) * 10 * 60 * 1000;
        const p = i / (n - 1);
        const base = s.from + (s.to - s.from) * p;
        const wobble = Math.sin(i * 1.7) * 1.4 + (Math.random() - 0.5) * 1.1;
        arr.push({ t, b: Math.max(3, Math.min(100, Math.round(base + wobble))) });
      }
      // 再补 30 天的稀疏历史，用于长周期视图
      for (let d = 30; d >= 2; d--) {
        for (let h = 0; h < 24; h += 3) {
          const t = now - d * DAY + h * 3600 * 1000;
          const base = 100 - ((d * 24 + h) / (30 * 24)) * 55;
          arr.push({ t, b: Math.max(5, Math.min(100, Math.round(base + (Math.random() - 0.5) * 6))) });
        }
      }
      arr.sort((a, b) => a.t - b.t);
      this.data.devices[s.id] = { name: s.name, type: s.type };
      this.data.series[s.id] = arr;
      changed = true;
    }
    if (changed) { this.dirty = true; this.flush(); }
  }

  deviceList() {
    return Object.keys(this.data.series).map((id) => {
      const arr = this.data.series[id] || [];
      return {
        id,
        name: (this.data.devices[id] || {}).name || id,
        type: (this.data.devices[id] || {}).type || 'other',
        points: arr.length,
        last: arr.length ? arr[arr.length - 1] : null,
      };
    }).sort((a, b) => (b.last ? b.last.t : 0) - (a.last ? a.last.t : 0));
  }
}

module.exports = History;
