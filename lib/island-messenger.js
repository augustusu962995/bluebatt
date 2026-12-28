'use strict';
/**
 * island-messenger.js — 灵动岛消息来源（仿岛仔的任务栏提醒监听）
 *
 * 原理（只读、不读聊天内容）：
 *   1. RegisterWindowMessageW("SHELLHOOK") + RegisterShellHookWindow(hwnd)
 *      接收资源管理器广播的 HSHELL_FLASH(0x8006) / HSHELL_WINDOWACTIVATED(4) /
 *      HSHELL_RUDEAPPACTIVATED(0x8004)。
 *   2. 用窗口类名与进程可执行文件名识别微信 / 企业微信 / 飞书 / 钉钉。
 *   3. 同一账号 5 秒内的连闪合并为一次「上岛」提醒；该账号已在前台则清除未读。
 *   4. 点击岛上的未读徽标时，把对应客户端主窗口切到前台。
 *
 * 与岛仔一致：微信不读系统通知正文、不解密聊天数据库，只判断「哪个账号有未读」。
 * 这样既不会泄露隐私，也不会被微信版本更新打坏。
 */

const { EventEmitter } = require('events');
const path = require('path');

const CLIENTS = [
  {
    key: 'wechat', name: '微信', color: '#07C160',
    exes: ['weixin.exe', 'wechat.exe'],
    classes: [/^Qt.*QWindowIcon$/, /^WeChatMainWndForPC$/],
    hint: '微信有新消息',
  },
  {
    key: 'wecom', name: '企业微信', color: '#2E8CF0',
    exes: ['wxwork.exe'], classes: [/^WeWorkWindow$/], hint: '企业微信有新消息',
  },
  {
    key: 'feishu', name: '飞书', color: '#3370FF',
    exes: ['feishu.exe'], classes: [/^Feishu$/], hint: '飞书有新消息',
  },
  {
    key: 'dingtalk', name: '钉钉', color: '#1677FF',
    exes: ['dingtalk.exe'], classes: [/^StandardFrame_DingTalk$/], hint: '钉钉有新消息',
  },
];

const WS_POPUP = 0x80000000;
const WS_EX_TOOLWINDOW = 0x00000080;
const MSGFLT_ALLOW = 1;
const HSHELL_WINDOWACTIVATED = 4;
const HSHELL_RUDEAPPACTIVATED = 0x8004;
const HSHELL_FLASH = 0x8006;
const SW_RESTORE = 9;
const SW_SHOW = 5;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const BURST_MS = 5000;

class IslandMessenger extends EventEmitter {
  constructor() {
    super();
    this.available = false;
    this.reason = '';
    this.started = false;
    this.unread = new Map(); // key -> { key, name, color, pid, hwnd, at, count }
    this._lastBurst = new Map(); // pid -> { at, hwnd }
    this._hwnd = null;
    this._wndProc = null;
    this._msgShellHook = 0;
    this._msgTaskbarCreated = 0;
    this._koffi = null;
    this._api = null;
    this._init();
  }

  _init() {
    try {
      const koffi = require('koffi');
      const u = koffi.load('user32.dll');
      const k = koffi.load('kernel32.dll');
      const WndProcType = koffi.proto('intptr_t __stdcall WndProc(void* hwnd, uint32 msg, void* wp, void* lp)');
      const WndProcPtr = koffi.pointer(WndProcType);
      const WNDCLASSEXW = koffi.struct('WNDCLASSEXW', {
        cbSize: 'uint32',
        style: 'uint32',
        lpfnWndProc: WndProcPtr,
        cbClsExtra: 'int32',
        cbWndExtra: 'int32',
        hInstance: 'void*',
        hIcon: 'void*',
        hCursor: 'void*',
        hbrBackground: 'void*',
        lpszMenuName: 'str16',
        lpszClassName: 'str16',
        hIconSm: 'void*',
      });

      this._koffi = koffi;
      this._api = {
        GetModuleHandleW: k.func('void* GetModuleHandleW(str16 lpModuleName)'),
        RegisterClassExW: u.func('uint16 RegisterClassExW(_In_ WNDCLASSEXW* lpwcx)'),
        CreateWindowExW: u.func('void* CreateWindowExW(uint32 dwExStyle, str16 lpClassName, str16 lpWindowName, uint32 dwStyle, int32 X, int32 Y, int32 nWidth, int32 nHeight, void* hWndParent, void* hMenu, void* hInstance, void* lpParam)'),
        DestroyWindow: u.func('int DestroyWindow(void* hWnd)'),
        DefWindowProcW: u.func('intptr_t DefWindowProcW(void* hwnd, uint32 msg, void* wp, void* lp)'),
        RegisterWindowMessageW: u.func('uint32 RegisterWindowMessageW(str16 lpString)'),
        RegisterShellHookWindow: u.func('int RegisterShellHookWindow(void* hWnd)'),
        DeregisterShellHookWindow: u.func('int DeregisterShellHookWindow(void* hWnd)'),
        ChangeWindowMessageFilterEx: u.func('int ChangeWindowMessageFilterEx(void* hWnd, uint32 msg, uint32 action, void* pChangeFilterStruct)'),
        GetClassNameW: u.func('int GetClassNameW(void* hWnd, _Out_ uint16* lpClassName, int32 nMaxCount)'),
        GetWindowThreadProcessId: u.func('uint32 GetWindowThreadProcessId(void* hWnd, _Out_ uint32* lpdwProcessId)'),
        GetForegroundWindow: u.func('void* GetForegroundWindow()'),
        IsWindow: u.func('int IsWindow(void* hWnd)'),
        IsWindowVisible: u.func('int IsWindowVisible(void* hWnd)'),
        ShowWindowAsync: u.func('int ShowWindowAsync(void* hWnd, int32 nCmdShow)'),
        ShowWindow: u.func('int ShowWindow(void* hWnd, int32 nCmdShow)'),
        SetForegroundWindow: u.func('int SetForegroundWindow(void* hWnd)'),
        BringWindowToTop: u.func('int BringWindowToTop(void* hWnd)'),
        OpenProcess: k.func('void* OpenProcess(uint32 dwDesiredAccess, int32 bInheritHandle, uint32 dwProcessId)'),
        QueryFullProcessImageNameW: k.func('int QueryFullProcessImageNameW(void* hProcess, uint32 dwFlags, _Out_ uint16* lpExeName, _Inout_ uint32* lpdwSize)'),
        CloseHandle: k.func('int CloseHandle(void* hObject)'),
      };
      this._wndProcPtrType = WndProcPtr;
      // 保持结构体定义引用，防止被 GC
      this._wndClassDef = WNDCLASSEXW;
      this.available = true;
    } catch (e) {
      this.reason = e.message || String(e);
    }
  }

  _toPtr(v) {
    if (typeof v === 'bigint') return v;
    if (typeof v === 'number') return BigInt(v >>> 0);
    return v;
  }

  _className(hwnd) {
    hwnd = this._toPtr(hwnd);
    const buf = new Uint16Array(256);
    const n = this._api.GetClassNameW(hwnd, buf, 256);
    return n > 0 ? String.fromCharCode.apply(null, Array.from(buf.slice(0, n))) : '';
  }

  _pidOf(hwnd) {
    hwnd = this._toPtr(hwnd);
    const out = [0];
    try {
      this._api.GetWindowThreadProcessId(hwnd, out);
    } catch {}
    return out[0] || 0;
  }

  _imagePathOf(pid) {
    if (!pid) return '';
    try {
      const h = this._api.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
      if (!h) return '';
      try {
        const buf = new Uint16Array(1024);
        const size = [1024];
        const ok = this._api.QueryFullProcessImageNameW(h, 0, buf, size);
        if (!ok) return '';
        return String.fromCharCode.apply(null, Array.from(buf.slice(0, size[0])));
      } finally {
        this._api.CloseHandle(h);
      }
    } catch {
      return '';
    }
  }

  _exeOf(pid) {
    return path.basename(this._imagePathOf(pid)).toLowerCase();
  }

  _clientOf(hwnd, pid) {
    const cls = this._className(hwnd);
    const exe = this._exeOf(pid);
    if (!exe) return null;
    for (const c of CLIENTS) {
      if (c.exes.includes(exe)) return { client: c, cls, exe };
    }
    return null;
  }

  /** 与岛仔一致：按进程判断客户端是否已在前台查看 */
  _foregroundPid() {
    try {
      const fg = this._api.GetForegroundWindow();
      return fg ? this._pidOf(fg) : 0;
    } catch {
      return 0;
    }
  }

  _handleShellHook(wp, lp) {
    // koffi 的 void* 参数回调返回 BigInt，统一转成数值再和 HSHELL_* 常量比较
    const code = Number(wp);
    const target = this._toPtr(lp);
    if (!target) return;
    const pid = this._pidOf(target);
    const hit = this._clientOf(target, pid);
    if (!hit) return;
    const { client, cls } = hit;
    const fgPid = this._foregroundPid();
    const viewing = fgPid && (fgPid === pid || this._exeOf(fgPid) === client.exes[0]);

    if (viewing) {
      if (this.unread.has(client.key)) {
        this.unread.delete(client.key);
        this.emit('read', { key: client.key, name: client.name });
      }
      return;
    }

    if (code !== HSHELL_FLASH) return; // 只把「闪动」当作新消息提醒

    const now = Date.now();
    const prev = this._lastBurst.get(pid);
    if (prev && now - prev.at < BURST_MS && prev.hwnd === Number(target)) return;
    this._lastBurst.set(pid, { at: now, hwnd: Number(target) });

    const entry = this.unread.get(client.key);
    const item = {
      key: client.key,
      name: client.name,
      color: client.color,
      hint: client.hint,
      pid,
      hwnd: Number(target),
      cls,
      at: now,
      count: (entry ? entry.count : 0) + 1,
    };
    this.unread.set(client.key, item);
    this.emit('unread', item);
    this.emit('message', {
      key: client.key,
      name: client.name,
      color: client.color,
      title: client.hint,
      body: `点击「${client.name}」打开查看，不读取聊天正文`,
      at: now,
    });
  }

  start() {
    if (!this.available || this.started) return { ok: this.started, reason: this.reason };
    const a = this._api;
    try {
      const hInstance = a.GetModuleHandleW(null);
      const className = 'BlueBattIslandListener';
      const self = this;
      const wndProc = (hwnd, msg, wp, lp) => {
        try {
          if (msg === self._msgTaskbarCreated && self._msgTaskbarCreated) {
            a.RegisterShellHookWindow(hwnd);
          }
          if (msg === self._msgShellHook && self._msgShellHook) {
            // Electron 主进程的消息循环由 Chromium 驱动，setImmediate 可能不被唤醒，
            // 因此在 WndProc 内同步处理（内部已有 try/catch，只做轻量查询与事件分发）。
            try { self._handleShellHook(wp, lp); } catch (e) { console.error('[island-messenger]', e); }
          }
          if (msg === 0x0082 /* WM_NCDESTROY */) {
            a.DeregisterShellHookWindow(hwnd);
          }
        } catch (e) {
          console.error('[island-messenger wndproc]', e);
        }
        return a.DefWindowProcW(hwnd, msg, wp, lp);
      };
      this._registeredCallback = this._koffi.register(wndProc, this._wndProcPtrType);
      const wc = {
        cbSize: process.arch === 'x64' ? 80 : 48, // sizeof(WNDCLASSEXW)
        style: 0,
        lpfnWndProc: this._registeredCallback,
        cbClsExtra: 0,
        cbWndExtra: 0,
        hInstance,
        hIcon: null,
        hCursor: null,
        hbrBackground: null,
        lpszMenuName: null,
        lpszClassName: className,
        hIconSm: null,
      };
      const atom = a.RegisterClassExW(wc);
      if (!atom && !String(className).startsWith('__')) {
        // 类已存在（热重载），继续尝试创建窗口
      }
      const hwnd = a.CreateWindowExW(WS_EX_TOOLWINDOW, className, 'BlueBattIslandListener', WS_POPUP, 0, 0, 0, 0, null, null, hInstance, null);
      if (!hwnd) throw new Error('无法创建消息监听窗口');

      this._msgShellHook = a.RegisterWindowMessageW('SHELLHOOK');
      this._msgTaskbarCreated = a.RegisterWindowMessageW('TaskbarCreated');
      for (const m of [this._msgShellHook, this._msgTaskbarCreated]) {
        if (m) a.ChangeWindowMessageFilterEx(hwnd, m, MSGFLT_ALLOW, null);
      }
      const ok = a.RegisterShellHookWindow(hwnd);
      if (!ok) {
        a.DestroyWindow(hwnd);
        throw new Error('RegisterShellHookWindow 失败');
      }
      this._hwnd = hwnd;
      this._activeWndProc = wndProc;
      this.started = true;
      this.emit('started', { shellHook: this._msgShellHook });
      return { ok: true };
    } catch (e) {
      this.reason = e.message || String(e);
      this.started = false;
      return { ok: false, reason: this.reason };
    }
  }

  stop() {
    if (!this.started) return;
    try {
      if (this._hwnd) {
        this._api.DeregisterShellHookWindow(this._hwnd);
        this._api.DestroyWindow(this._hwnd);
      }
    } catch {}
    this._hwnd = null;
    if (this._registeredCallback) {
      try { this._koffi.unregister(this._registeredCallback); } catch {}
      this._registeredCallback = null;
    }
    this.started = false;
    this.unread.clear();
    this._lastBurst.clear();
  }

  /** 点击岛上的应用徽标：把对应客户端切到前台 */
  openClient(key) {
    const item = this.unread.get(key);
    if (!item) return { ok: false, reason: '没有未读提醒' };
    const a = this._api;
    try {
      const hwnd = item.hwnd ? this._toPtr(item.hwnd) : 0;
      if (hwnd && a.IsWindow(hwnd)) {
        a.ShowWindowAsync(hwnd, SW_SHOW);
        a.ShowWindowAsync(hwnd, SW_RESTORE);
        a.BringWindowToTop(hwnd);
        a.SetForegroundWindow(hwnd);
      }
      this.unread.delete(key);
      this.emit('read', { key, name: item.name });
      return { ok: true, name: item.name };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }

  /** 调试/演示：手动触发一条上岛消息 */
  simulate(key = 'wechat') {
    const client = CLIENTS.find((c) => c.key === key) || CLIENTS[0];
    const item = {
      key: client.key, name: client.name, color: client.color, hint: client.hint,
      pid: 0, hwnd: 0, cls: '', at: Date.now(),
      count: (this.unread.get(client.key)?.count || 0) + 1,
    };
    this.unread.set(client.key, item);
    this.emit('unread', item);
    this.emit('message', {
      key: client.key, name: client.name, color: client.color,
      title: client.hint, body: '演示消息：点击岛上徽标可唤起客户端', at: item.at,
    });
    return item;
  }

  snapshot() {
    return {
      available: this.available,
      reason: this.reason,
      started: this.started,
      shellHook: this._msgShellHook,
      unread: Array.from(this.unread.values()),
    };
  }
}

module.exports = IslandMessenger;
