'use strict';
/**
 * rtss.js — 通过 RTSS 共享内存把电量写进游戏内 OSD
 *
 * RTSS 创建名为 "RTSSSharedMemoryV2" 的共享内存，头部是 9 个 DWORD：
 *   0 签名('RTSS') | 4 版本 | 8 AppEntrySize | 12 AppArrOffset | 16 AppArrSize
 *   20 OSDEntrySize | 24 OSDArrOffset | 28 OSDArrSize | 32 OSDFrame
 * 每个 OSD 条目 512 字节：szOSD[256] + szOSDOwner[256]。
 *
 * 说明：RTSS 未运行时本模块自动降级，状态会显示在设置页。
 */

class Rtss {
  constructor() {
    this.koffi = null;
    this.ready = false;
    this.error = '';
    this.handle = null;
    this.ptr = null;
    this.owner = 'BlueBatt';
    this.version = 0;
    this.arr = { osdOffset: 0, osdSize: 0, entrySize: 0 };
    this.status = { running: false, ok: false, message: '未检测' };
    this.init();
  }

  init() {
    try {
      this.koffi = require('koffi');
      const k32 = this.koffi.load('kernel32.dll');
      this.OpenFileMappingW = k32.func('void *OpenFileMappingW(uint32, int, const char16_t *)');
      this.MapViewOfFile = k32.func('void *MapViewOfFile(void *, uint32, uint32, uint32, size_t)');
      this.UnmapViewOfFile = k32.func('int UnmapViewOfFile(void *)');
      this.CloseHandle = k32.func('int CloseHandle(void *)');
      this.ready = true;
      this.status = { running: false, ok: false, message: '等待 RTSS 启动' };
    } catch (e) {
      this.ready = false;
      this.error = e.message;
      this.status = { running: false, ok: false, message: '原生模块不可用: ' + e.message };
    }
  }

  attach() {
    if (!this.ready) return false;
    if (this.ptr) return true;

    let h = null;
    try {
      h = this.OpenFileMappingW(0x000f001f, 0, 'RTSSSharedMemoryV2');
    } catch (e) {
      this.status = { running: false, ok: false, message: '打开共享内存失败: ' + e.message };
      return false;
    }
    if (!h) {
      this.status = { running: false, ok: false, message: '未检测到 RTSS，请先安装并启动 RivaTuner Statistics Server' };
      return false;
    }

    const p = this.MapViewOfFile(h, 0x000f001f, 0, 0, 0);
    if (!p) {
      try { this.CloseHandle(h); } catch {}
      this.status = { running: false, ok: false, message: '映射共享内存失败' };
      return false;
    }

    let sig = 0;
    try { sig = this.koffi.decode(p, 0, 'uint32'); } catch {}
    if (sig !== 0x53535452) {
      try { this.UnmapViewOfFile(p); this.CloseHandle(h); } catch {}
      this.status = { running: false, ok: false, message: 'RTSS 共享内存签名不匹配' };
      return false;
    }

    this.handle = h;
    this.ptr = p;
    this.version = this.koffi.decode(p, 4, 'uint32');
    this.arr.entrySize = this.koffi.decode(p, 20, 'uint32');
    this.arr.osdOffset = this.koffi.decode(p, 24, 'uint32');
    this.arr.osdSize = this.koffi.decode(p, 28, 'uint32');

    if (!this.arr.entrySize || !this.arr.osdSize) {
      this.detach();
      this.status = { running: false, ok: false, message: 'RTSS 共享内存结构异常' };
      return false;
    }

    this.status = { running: true, ok: true, message: `已连接 RTSS v${(this.version / 1000).toFixed(1)}` };
    return true;
  }

  detach() {
    try { if (this.ptr) this.UnmapViewOfFile(this.ptr); } catch {}
    try { if (this.handle) this.CloseHandle(this.handle); } catch {}
    this.ptr = null;
    this.handle = null;
  }

  /** 找到可用的 OSD 槽位并写入文本 */
  push(text) {
    if (!text) return false;
    if (!this.attach()) return false;

    const { osdOffset, osdSize, entrySize } = this.arr;
    const t = String(text).replace(/\0/g, '');

    for (let i = 0; i < osdSize; i++) {
      const base = osdOffset + i * entrySize;
      let owner = '';
      try { owner = this.koffi.decode(this.ptr, base + 256, 'char[256]') || ''; } catch { continue; }
      const free = !owner || owner === this.owner;
      if (!free) continue;

      try {
        this.koffi.encode(this.ptr, base, 'char[256]', t.slice(0, 255));
        this.koffi.encode(this.ptr, base + 256, 'char[256]', this.owner);
        this.status = { running: true, ok: true, message: '已写入 RTSS OSD' };
        return true;
      } catch (e) {
        this.status = { running: true, ok: false, message: '写入失败: ' + e.message };
        return false;
      }
    }

    this.status = { running: true, ok: false, message: 'RTSS OSD 槽位已满（可能有其它进程占满）' };
    return false;
  }

  clear() {
    if (!this.ptr) return;
    const { osdOffset, osdSize, entrySize } = this.arr;
    for (let i = 0; i < osdSize; i++) {
      const base = osdOffset + i * entrySize;
      let owner = '';
      try { owner = this.koffi.decode(this.ptr, base + 256, 'char[256]') || ''; } catch { continue; }
      if (owner === this.owner) {
        try {
          this.koffi.encode(this.ptr, base, 'char[256]', '');
          this.koffi.encode(this.ptr, base + 256, 'char[256]', '');
        } catch {}
      }
    }
  }

  getStatus() { return this.status; }
}

module.exports = Rtss;
