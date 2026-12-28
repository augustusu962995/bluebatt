'use strict';
/**
 * desktop-layer.js — 判断当前前台窗口是不是「桌面」
 *
 * Widget 的「仅桌面显示」模式靠它：前台是桌面（或就是 Widget 自己）时显示，
 * 切到游戏、浏览器等任何窗口时隐藏，避免挡住全屏应用。
 *
 * 判断依据是窗口类名：Windows 桌面的壳窗口固定是 Progman / WorkerW，
 * 任务栏是 Shell_TrayWnd；拿不到前台窗口时按桌面处理，避免误隐藏。
 */

const DESKTOP_CLASSES = new Set([
  'Progman', // 主桌面（墙纸 + 图标容器）
  'WorkerW', // 壁纸层，多显示器/幻灯片时出现
  'Shell_TrayWnd', // 任务栏
  'Shell_SecondaryTrayWnd', // 副屏任务栏
  'SysListView32', // 桌面图标列表
  'DV2ControlHost', // 旧式桌面
  'Windows.UI.Core.CoreWindow', // Win11 部分桌面浮层
]);

class DesktopLayer {
  constructor() {
    this.available = false;
    this.reason = '';
    this._koffi = null;
    try {
      const koffi = require('koffi');
      this._koffi = koffi;
      const u = koffi.load('user32.dll');
      this._GetForegroundWindow = u.func('void* GetForegroundWindow()');
      this._GetClassNameW = u.func('int GetClassNameW(void* hWnd, _Out_ uint16* lpClassName, int nMaxCount)');
      this._GetWindowThreadProcessId = u.func('uint32 GetWindowThreadProcessId(void* hWnd, _Out_ uint32* lpdwProcessId)');
      this._IsWindowVisible = u.func('int IsWindowVisible(void* hWnd)');
      this._IsIconic = u.func('int IsIconic(void* hWnd)');
      this._GetWindowRect = u.func('int GetWindowRect(void* hWnd, _Out_ void* lpRect)');
      this._GetMonitorInfoW = u.func('int GetMonitorInfoW(void* hMonitor, _Out_ void* lpmi)');
      this._MonitorFromWindow = u.func('void* MonitorFromWindow(void* hWnd, uint32 dwFlags)');
      this._RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
      this._MONITORINFO = koffi.struct('MONITORINFO', {
        cbSize: 'uint32', rcMonitor: this._RECT, rcWork: this._RECT, dwFlags: 'uint32',
      });
      this.available = true;
    } catch (e) {
      this.reason = e.message;
    }
  }

  /** 当前前台窗口信息：{ hwnd, cls, pid }；无前台窗口时 hwnd 为 null */
  foreground() {
    if (!this.available) return null;
    try {
      const hwnd = this._GetForegroundWindow();
      if (!hwnd) return { hwnd: null, cls: '', pid: 0 };
      const buf = new Uint16Array(256);
      const n = this._GetClassNameW(hwnd, buf, 256);
      let cls = '';
      if (n > 0) cls = String.fromCharCode.apply(null, Array.from(buf.slice(0, n)));
      const pidOut = [0];
      try {
        this._GetWindowThreadProcessId(hwnd, pidOut);
      } catch {
        /* 忽略 */
      }
      return { hwnd, cls, pid: pidOut[0] || 0 };
    } catch {
      return null;
    }
  }

  /**
   * 前台是否处于「桌面」状态。
   * @param {bigint|number|null} selfHwnd Widget 窗口句柄：只有 Widget 自己被点到时才放过，
   *        主窗口/设置页在前台时仍然算「非桌面」，保证「仅在桌面显示」的语义
   */
  isDesktopFor(selfHwnd) {
    const fg = this.foreground();
    if (!fg) return true; // 查询失败时保持可见，宁可多显示也不要闪
    if (!fg.hwnd) return true; // 没有前台窗口
    // Win+D 之后系统有时仍把已最小化的窗口报成前台，这种也算桌面
    try {
      if (!this._IsWindowVisible(fg.hwnd)) return true;
      if (this._IsIconic(fg.hwnd)) return true;
    } catch {
      /* 查询失败不影响后续判断 */
    }
    if (selfHwnd && this._koffi) {
      try {
        if (this._koffi.address(fg.hwnd) === BigInt(selfHwnd)) return true;
      } catch {
        /* 指针比较失败就退回类名判断 */
      }
    }
    return DESKTOP_CLASSES.has(fg.cls);
  }

  /** 兼容旧调用：把本进程任意窗口当作桌面 */
  isDesktop(selfPid) {
    const fg = this.foreground();
    if (!fg) return true;
    if (!fg.hwnd) return true;
    if (selfPid && fg.pid === selfPid) return true;
    return DESKTOP_CLASSES.has(fg.cls);
  }

  /**
   * 前台窗口是否「独占全屏」（会吃掉整个屏幕、弹窗会把游戏切出去）。
   * 判定：窗口矩形覆盖它所在显示器的整个工作区（四边都贴满），且不是桌面壳窗口。
   *
   * 【2026-11-22 修复】原来用 SAFE_CLASSES 类名白名单把 UnityWndClass / Qt /
   * ApplicationFrameWindow 等排除掉，结果大量全屏游戏（Unity 引擎、UWP 游戏）被
   * 误判成"普通窗口"，右下角弹窗照常以 screen-saver 级置顶显示，把游戏切回桌面。
   * 现在白名单只保留明确不会切桌面的办公/浏览器窗口；游戏引擎一律按危险处理。
   * 调用方（showConnectToast）也已改为只要铺满屏幕就不弹窗，双保险。
   */
  isForegroundExclusiveFullscreen() {
    if (!this.available) return false;
    const fg = this.foreground();
    if (!fg || !fg.hwnd) return false;
    if (DESKTOP_CLASSES.has(fg.cls)) return false;
    try {
      const rect = new this._RECT();
      if (!this._GetWindowRect(fg.hwnd, rect)) return false;
      const hMon = this._MonitorFromWindow(fg.hwnd, 2 /* MONITOR_DEFAULTTONEAREST */);
      if (!hMon) return false;
      const mi = new this._MONITORINFO();
      mi.cbSize = 40; // sizeof(MONITORINFO)
      if (!this._GetMonitorInfoW(hMon, mi)) return false;
      const m = mi.rcMonitor;
      const covers = rect.left <= m.left && rect.top <= m.top && rect.right >= m.right && rect.bottom >= m.bottom;
      if (!covers) return false;
      // 只放行明确不会因置顶弹窗而退出全屏的窗口：浏览器、Office、资源管理器。
      // Unity / Qt / UWP / Java 等游戏容器一律视为危险，避免再切走全屏游戏。
      const SAFE_CLASSES = /Chrome_WidgetWin|MozillaWindowClass|OpusApp|PPTFrameClass|CabinetWClass/i;
      if (SAFE_CLASSES.test(fg.cls)) return false;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 前台窗口是否「铺满/几乎铺满」屏幕。
   * 【2026-11-22 修复】原来是精确比较（rect 必须完全 >= 显示器边界），
   * 但无边框窗口化游戏、DPI 缩放舍入、任务栏预留都会让矩形差几像素，
   * 导致漏判 → 低电量 toast 照常弹出 → 把全屏游戏切回桌面。
   * 现在改为容忍 8px 误差 + 覆盖显示器 95% 以上即视为全屏。
   */
  isForegroundFullscreen() {
    if (!this.available) return false;
    const fg = this.foreground();
    if (!fg || !fg.hwnd) return false;
    if (DESKTOP_CLASSES.has(fg.cls)) return false;
    try {
      const rect = new this._RECT();
      if (!this._GetWindowRect(fg.hwnd, rect)) return false;
      const hMon = this._MonitorFromWindow(fg.hwnd, 2);
      if (!hMon) return false;
      const mi = new this._MONITORINFO();
      mi.cbSize = 40;
      if (!this._GetMonitorInfoW(hMon, mi)) return false;
      const m = mi.rcMonitor;
      const TOL = 8; // 容忍 DPI 缩放/任务栏造成的几像素偏差
      const covers =
        rect.left <= m.left + TOL &&
        rect.top <= m.top + TOL &&
        rect.right >= m.right - TOL &&
        rect.bottom >= m.bottom - TOL;
      if (covers) return true;
      // 覆盖率兜底：窗口面积 ≥ 显示器 95% 也算全屏
      const mw = m.right - m.left;
      const mh = m.bottom - m.top;
      const ww = Math.min(rect.right, m.right) - Math.max(rect.left, m.left);
      const wh = Math.min(rect.bottom, m.bottom) - Math.max(rect.top, m.top);
      if (mw > 0 && mh > 0 && ww > 0 && wh > 0) {
        return (ww * wh) / (mw * mh) >= 0.95;
      }
      return false;
    } catch {
      return false;
    }
  }

  /**
   * 是否应抑制一切置顶弹窗（全屏游戏/应用）。供 toast、连接弹窗统一调用。
   * 只用矩形覆盖率判定，不引入额外 Win32 API，避免 koffi 签名兼容问题。
   */
  shouldSuppressOverlays() {
    return this.isForegroundFullscreen();
  }
}

module.exports = { DesktopLayer, DESKTOP_CLASSES };
