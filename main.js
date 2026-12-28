'use strict';

const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, shell, screen, Notification, powerMonitor, clipboard, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const CLI_DEMO = process.argv.includes('--demo');

const { Scanner } = require('./lib/scanner');
const History = require('./lib/history');
const ApiServer = require('./lib/api');
const ToastManager = require('./lib/toast');
const VoiceService = require('./lib/voice');
const Integrations = require('./lib/integrations');
const Hidpp = require('./lib/hidpp');
const AsusHid = require('./lib/asus');
const XInputDevices = require('./lib/xinput');
const { DesktopLayer } = require('./lib/desktop-layer');
const Rtss = require('./lib/rtss');
const ConnectEdge = require('./lib/connect-edge');
const DeviceId = require('./lib/device-id');
const classify = require('./lib/scanner').classify;

/* ---- 设备品牌型号识别缓存 ------------------------------------------ */
// 按原始设备名缓存识别结果（含联网低置信结果），避免每次扫描重复联网。
// 结构：{ [nameKey]: { identity, at } }，nameKey = 规范化后的原名。
// 注意：不能在顶层用 userDataDir（它在下面才用 let 声明，存在暂时性死区），
// 改成首次调用时延迟读取。
let identityCache = null;
let identityFile = null;
const identityPending = new Set(); // 正在联网识别的名字，避免并发重复请求
function loadIdentityCache() {
  if (identityCache !== null) return;
  identityFile = path.join(userDataDir, 'device-identities.json');
  try { identityCache = JSON.parse(fs.readFileSync(identityFile, 'utf8')) || {}; } catch { identityCache = {}; }
}
function saveIdentityCache() {
  loadIdentityCache();
  try { fs.writeFileSync(identityFile, JSON.stringify(identityCache, null, 2)); } catch {}
}
/**
 * 识别设备品牌型号：本地表优先 → 缓存 → 联网兜底（异步，结果存缓存，下次扫描生效）。
 * @param {string} rawName 原始设备名（未被 customNames 覆盖前）
 * @returns {object|null} identity
 */
function identifyDevice(rawName) {
  if (!rawName) return null;
  loadIdentityCache();
  const key = DeviceId.normalize(rawName) || String(rawName).toLowerCase();
  // 1) 本地对照表（高置信）
  const local = DeviceId.identify(rawName);
  if (local) return local;
  // 2) 缓存（含之前的联网结果）
  const hit = identityCache[key];
  if (hit && hit.identity) return hit.identity;
  // 3) 联网兜底：异步识别，结果写缓存，下次扫描自动带上
  if (settings.autoIdentify !== false && !identityPending.has(key)) {
    identityPending.add(key);
    DeviceId.identifyOnline(rawName)
      .then((res) => {
        if (res) { identityCache[key] = { identity: res, at: Date.now() }; saveIdentityCache(); }
      })
      .catch(() => {})
      .finally(() => identityPending.delete(key));
  }
  return null;
}

const isDev = !app.isPackaged;
const ICON_PATH = path.join(__dirname, 'assets', 'icon.png');

// 启动追踪：设置环境变量 BLUEBATT_BOOT_LOG=1 时，把启动各阶段写入
// %APPDATA%/BlueBatt/boot.log，用于排查「打包版卡在启动」这类无控制台问题。
const BOOT_LOG_ON = !!process.env.BLUEBATT_BOOT_LOG;
function bootLog(msg) {
  if (!BOOT_LOG_ON) return;
  try {
    const dir = app.getPath('userData');
    fs.appendFileSync(path.join(dir, 'boot.log'), `${new Date().toISOString()} ${msg}\n`);
  } catch {}
}
bootLog('0 main.js loaded');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

/* ------------------------------------------------------------------ */
/* 基础路径 & 设置                                                      */
/* ------------------------------------------------------------------ */

let userDataDir = app.getPath('userData');
let settingsFile = path.join(userDataDir, 'settings.json');
let historyFile = path.join(userDataDir, 'history.json');

const DEFAULT_SETTINGS = {
  lowThreshold: 20,
  notifyEnabled: true,
  notifyMode: 'inapp',        // inapp | native
  soundEnabled: true,
  voiceEnabled: true,
  voicePack: 'default',
  voiceVolume: 80,
  startup: false,
  closeToTray: true,
  minimizeToTray: true,
  interval: 5,
  demoMode: false,
  apiEnabled: true,
  apiPort: 8760,
  apiExportAll: true,
  aida64Enabled: false,
  rtssEnabled: false,
  osdEnabled: false,
  showLastBattery: true,
  autoStartHidden: true,
  startupSummary: true,
  theme: 'classic',
  trayStyle: 'battery',
  iconStyle: 'line',
  g24Enabled: true,
  islandMode: true,       // 灵动岛模式：顶部刘海/胶囊，电量 + 消息上岛
  islandSkin: 'classic',  // classic | cream | glass-light | glass-dark
  islandShape: 'capsule', // 苹果式纯胶囊（兼容旧设置的 notch / pill，均按胶囊渲染）
  islandHideFullscreen: true,   // 全屏时隐藏（含游戏全屏防误触）
  islandAvoidBrowsers: true,    // 浏览器遮住岛时避让
  islandAvoidApps: [],          // 自定义避让应用（进程名或路径）
  widgetEnabled: false,
  widgetOpacity: 0.92,
  widgetScale: 'm',
  widgetPos: null,
  widgetClickThrough: false,
  widgetDesktopOnly: false,
  customNames: {},
  customArt: {},          // 用户上传的海报图：{ [deviceId]: '绝对路径.png' }，优先于内置/自动匹配
  autoArt: {},            // 自动搜寻到的官方海报缓存：{ [deviceId]: '绝对路径.png' }
  autoFindArt: true,      // 是否启用自动搜寻海报图
  autoIdentify: true,     // 未命中本地表时，是否自动联网识别品牌型号（结果缓存）
  dpiProfiles: {},        // 鼠标 DPI 档位：{ [deviceId]: { levels: [400,800,...], current: 0 } }
  xinputStableName: '',   // XInput 手柄的稳定标识名（首次从 PnP 取到后固定，保证设备 id 不漂移）
  knownTwoG: [],          // 见过的 2.4G 设备 id（接收器槽位）。用来区分「真·新硬件」和「休眠后唤醒」
  alertRepeatMinutes: 0,
  voiceThresholds: [30, 20, 10],
  voiceRotate: true,
  voiceDevices: {},
};

let settings = { ...DEFAULT_SETTINGS };

function loadSettings() {
  try {
    if (fs.existsSync(settingsFile)) {
      const raw = JSON.parse(fs.readFileSync(settingsFile, 'utf8').replace(/^\uFEFF/, ''));
      settings = { ...DEFAULT_SETTINGS, ...raw };
    }
  } catch (e) {
    console.error('读取设置失败', e);
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    // 命令行 --demo 只对本次运行生效，不写进配置，避免下次打开还是演示数据
    const out = CLI_DEMO ? { ...settings, demoMode: false } : settings;
    fs.writeFileSync(settingsFile, JSON.stringify(out, null, 2), 'utf8');
  } catch (e) {
    console.error('保存设置失败', e);
  }
}

/* ------------------------------------------------------------------ */
/* 运行时状态                                                          */
/* ------------------------------------------------------------------ */

const state = {
  devices: [],
  status: { state: 'starting', message: '正在启动采集引擎' },
  lastUpdate: 0,
  rawCount: 0,
};

const chargingState = new Map(); // id -> { lastBattery, lastTs, charging }
const alertState = new Map();    // id -> { fired }
const lastSeenBattery = new Map(); // id -> battery（用于"上次电量"）

let mainWindow = null;
let osdWindow = null;
let island = null;
let widgetWindow = null;
let desktopLayer = null;
let widgetLayerTimer = null;
let widgetLayerState = null;
let connectToastWindow = null;
let connectEdge = null;         // 连接边沿判定器（抖动过滤 / 冷却）
let appReadyAt = 0;             // 程序就绪时刻：启动宽限期内出现的设备视为「开机已有」，不弹窗
const CONNECT_BOOT_GRACE_MS = 30000; // 启动后 30 秒内不因「首次出现」弹窗（覆盖各数据源首轮扫描）
// 抖动过滤：蓝牙每 5 秒、2.4G 每 20 秒扫一次，单轮读失败（休眠/占用/超时）会造成
// 「假离线」。离线不足这个时长的「又回来了」一律视为扫描抖动，不弹连接窗。
const CONNECT_REJOIN_MIN_OFFLINE_MS = 25000;
// 同一台设备 90 秒内最多弹一次，防止多数据源交替抖动时连环弹。
const CONNECT_TOAST_COOLDOWN_MS = 90000;
let trayService = null;
let scanner = null;
let hidpp = null;
let asusHid = null;
let xinputDev = null;
let xinputState = { devices: [], status: { ok: false, message: '未初始化', controllers: 0 } };
let rtss = null;
let history = null;
let artFinder = null;
let apiServer = null;
let toast = null;
let voice = null;
let integrations = null;
let quitting = false;

let btDevices = [];
let twoGState = { devices: [], status: { ok: false, message: '未启用', receivers: 0, slots: 0 } };
const twoGSeen = new Map();
let twoGLastGood = 0;
let twoGTimer = null;

/* ------------------------------------------------------------------ */
/* 窗口                                                                */
/* ------------------------------------------------------------------ */

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 720,
    minWidth: 960,
    minHeight: 620,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#F3F3F4', symbolColor: '#1A1A1A', height: 46 },
    backgroundColor: '#F3F3F4',
    roundedCorners: true,
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    const wantHidden = process.argv.includes('--hidden');
    if (!wantHidden) mainWindow.show();
    if (isDev && process.argv.includes('--devtools')) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  mainWindow.on('close', (e) => {
    if (!quitting && settings.closeToTray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('minimize', (e) => {
    if (settings.minimizeToTray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => { mainWindow = null; });

  if (isDev && process.argv.some((a) => a.startsWith('--shot'))) setupShot();

  return mainWindow;
}

/* 开发自检：把界面截图写到项目根目录，便于核对视觉 */
function setupShot() {
  const arg = process.argv.find((a) => a.startsWith('--shot')) || '--shot=devices';
  const view = arg.includes('=') ? arg.split('=')[1] : 'devices';

  mainWindow.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      try {
        if (view === 'toast') {
          toast.show({ title: '电量不足提醒', body: 'WH-1000XM5 电量仅剩 18%，建议尽快充电。', tone: 'warn' });
          await new Promise((r) => setTimeout(r, 900));
          const tw = toast.items[0] && toast.items[0].win;
          if (tw) {
            const timg = await tw.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, 'shot-toast.png'), timg.toPNG());
          }
        } else if (view === 'osd') {
          toggleOsd(true);
          await new Promise((r) => setTimeout(r, 1500));
          if (osdWindow && !osdWindow.isDestroyed()) {
            const oimg = await osdWindow.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, 'shot-osd.png'), oimg.toPNG());
          }
        } else if (view === 'screen') {
          const { desktopCapturer } = require('electron');
          const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1600, height: 900 } });
          if (sources[0]) fs.writeFileSync(path.join(__dirname, 'shot-screen.png'), sources[0].thumbnail.toPNG());
        } else if (view === 'history' || view === 'settings' || view === 'about') {
          const r = await mainWindow.webContents.executeJavaScript(`
            (() => {
              const btn = document.querySelector('.nav-item[data-view="${view}"]');
              if (!btn) return 'no-btn';
              btn.click();
              return document.querySelector('.page.active') ? document.querySelector('.page.active').id : 'none';
            })()
          `);
          console.log('SWITCH', view, '=>', r);
          await new Promise((r2) => setTimeout(r2, 1200));
        }

        if (view !== 'toast' && view !== 'screen' && view !== 'osd') {
          const img = await mainWindow.webContents.capturePage();
          fs.writeFileSync(path.join(__dirname, `shot-${view}.png`), img.toPNG());
        }
        console.log('SHOT_OK', view);
      } catch (e) {
        console.error('SHOT_FAIL', e.message);
      }
      quitting = true;
      app.quit();
    }, 3200);
  });
}

function showMainWindow() {
  if (!mainWindow) createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/* ------------------------------------------------------------------ */
/* 数据轮询 & 业务逻辑                                                  */
/* ------------------------------------------------------------------ */

function decorateDevices(rawDevices) {
  const now = Date.now();

  for (const d of rawDevices) {
    // 充电态来源分三类：
    //   2.4G —— 协议直报（d.charging 可信）
    //   蓝牙 —— Windows 不提供，用「电量持续上升」推断
    //   手柄（gamepad，含 XInput 与蓝牙）—— 不提供充电态，且档位制电量（5/25/60/100%）
    //     天然跳变，「上升即充电」必然误判，恒 false
    if (d.transport === '2.4g') {
      d.charging = !!d.charging;
    } else if (d.type === 'gamepad') {
      d.charging = false;
      continue; // 手柄不进推断记录，避免充电态残留
    } else {
      const prev = chargingState.get(d.id);
      if (prev) {
        if (d.battery > prev.lastBattery) {
          prev.charging = true;
          prev.lastRiseTs = now;
        } else if (prev.charging && now - (prev.lastRiseTs || 0) > 12 * 60 * 1000) {
          prev.charging = false;
        }
        prev.lastBattery = d.battery;
        prev.lastTs = now;
        d.charging = !!prev.charging;
      } else {
        chargingState.set(d.id, { lastBattery: d.battery, lastTs: now, charging: false, lastRiseTs: 0 });
        d.charging = false;
      }
    }
  }

  // 清理已消失设备
  const alive = new Set(rawDevices.map((d) => d.id));
  for (const key of chargingState.keys()) if (!alive.has(key)) chargingState.delete(key);

  const first = rawDevices.find((d) => d.connected) || rawDevices[0] || null;
  rawDevices.forEach((d, i) => {
    d.index = i + 1;
    d.primary = first ? d.id === first.id : false;
    // 品牌型号识别：必须用覆盖前的原厂名（下面 customNames 会改写 d.name）
    // 用户手动命名优先时，识别结果仍保留在 d.identity，供海报匹配等使用
    const rawNameForId = d.name;
    d.identity = identifyDevice(rawNameForId) || null;
    // 用户自定义名称优先，原厂名保留在 originalName 里
    const custom = (settings.customNames || {})[d.id];
    if (custom) {
      d.originalName = d.name;
      d.name = custom;
    }
    // 电量"上次读数"回退：
    // XInput 手柄经 Steam 增强驱动 / 深度休眠时，XInputGetBatteryInformation 会返回
    // disconnected（reported=false），但历史上明明读到过电量。若直接显示"无线/无电量"，
    // 用户会以为没电或坏了。这里在 showLastBattery 开启时，回退到最近一次有效电量，
    // 并标记 sleeping，让前端显示"休眠 · 上次读数"。时效上限 12 小时，避免显示过期数据。
    if ((d.battery === null || d.battery === undefined) && settings.showLastBattery !== false) {
      const last = lastSeenBattery.get(d.id);
      // 手柄电量变化慢、且第三方手柄常长期不上报，放宽到 7 天；其它设备 12 小时
      const maxAge = d.type === 'gamepad' ? 7 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
      if (last && typeof last.battery === 'number' && now - (last.ts || 0) < maxAge) {
        d.battery = last.battery;
        d.batteryStale = true;
        d.sleeping = true;
      }
    }
    if (d.battery === null || d.battery === undefined) {
      d.level = 'na';
    } else {
      d.level = d.battery <= settings.lowThreshold ? 'low' : d.battery <= 40 ? 'mid' : 'good';
    }
  });
  return rawDevices;
}

/** 合并蓝牙 + 2.4G + XInput 三路数据源 */
function publishDevices(meta = {}) {
  const merged = [...btDevices];
  if (settings.g24Enabled && !settings.demoMode) {
    for (const d of twoGState.devices) {
      merged.push({
        ...d,
        type: d.type || classify({ name: d.name, service: '', class: '' }),
        transport: '2.4g',
      });
    }
  }
  // XInput 手柄：不在蓝牙栈也不走 HID，独立扫描
  if (xinputDev && !settings.demoMode) {
    const r = xinputDev.scan();
    const prevIds = new Set(xinputState.devices.map((d) => d.id));
    xinputState = r;
    // 手柄切到蓝牙后，XInput 侧仍会留一台影子（同一台手柄的两个视图）。
    // 判定：蓝牙侧已有 gamepad，且 XInput 这台电量与某台蓝牙手柄接近（±6%，档位制容忍度），
    // 或 XInput 这台本身无电量（纯影子）时，跳过不重复显示。
    const btGamepads = merged.filter((d) => d.type === 'gamepad');
    for (const d of r.devices) {
      if (btGamepads.length) {
        const dup =
          d.battery === null ||
          btGamepads.some(
            (b) =>
              b.battery !== null &&
              d.battery !== null &&
              Math.abs(b.battery - d.battery) <= 6
          );
        if (dup) continue;
      }
      merged.push({ ...d, type: 'gamepad' });
    }
    const nowIds = new Set(r.devices.map((d) => d.id));
    // 手柄拔出时清掉它的充电判定缓存
    for (const id of prevIds) if (!nowIds.has(id)) chargingState.delete(id);
  }
  onDevices(merged, meta);
}

async function scanTwoG() {
  if (!hidpp || !settings.g24Enabled || settings.demoMode) {
    const message = !settings.g24Enabled
      ? '已关闭'
      : settings.demoMode ? '演示模式下不读取真实 2.4G 设备' : '未就绪';
    if (twoGState.status.message !== message || twoGState.devices.length) {
      twoGState = { devices: [], status: { ok: false, message, receivers: 0, slots: 0 } };
      broadcast('state:g24', twoGState.status);
      publishDevices();
    }
    return;
  }
  try {
    const [lg, az] = await Promise.all([
      hidpp.scan(),
      asusHid
        ? asusHid.scan()
        : Promise.resolve({ devices: [], status: { ok: false, message: '未初始化', receivers: 0, slots: 0 } }),
    ]);

    const devices = [...lg.devices, ...az.devices];
    const receivers = (lg.status.receivers || 0) + (az.status.receivers || 0);
    const now = Date.now();
    const sig = (arr) => arr.map((d) => `${d.id}:${d.battery}:${d.charging ? 1 : 0}:${d.connected === false ? 0 : 1}:${d.sleeping ? 1 : 0}`).join('|');

    // 逐台合并：这次读到的覆盖旧值；读不到但接收器还在的，标记休眠并保留上次读数
    const next = new Map(devices.map((d) => [d.id, d]));
    // 标记「本次之前是否见过」：用于区分真·新硬件与休眠后唤醒。
    // 罗技 2.4G 设备休眠时 ping 不应答，唤醒后第一次出现在列表里，
    // 若当成新设备就会弹窗，这正是「鼠标时不时弹一下」的来源。
    if (!Array.isArray(settings.knownTwoG)) settings.knownTwoG = [];
    let knownChanged = false;
    for (const d of devices) {
      const known = settings.knownTwoG.includes(d.id);
      d.knownTwoG = known;
      if (!known) {
        settings.knownTwoG.push(d.id);
        knownChanged = true;
      }
    }
    if (settings.knownTwoG.length > 32) {
      settings.knownTwoG = settings.knownTwoG.slice(-32);
      knownChanged = true;
    }
    if (knownChanged) saveSettings();
    for (const d of devices) twoGSeen.set(d.id, now);

    if (receivers > 0) {
      for (const old of twoGState.devices) {
        if (next.has(old.id)) continue;
        const seen = twoGSeen.get(old.id) || 0;
        // 2 小时都没应答才算真的离开（拔电池/换地方），否则一直保留记录
        if (now - seen > 2 * 3600 * 1000) continue;
        // 关键：接收器还在、这一轮只是没应答 = 设备为省电休眠了，物理上仍然连着。
        // 旧逻辑标 connected:false，鼠标一休眠就被记成「断开」，等手一碰唤醒了又记成
        // 「重新连接」，于是每唤醒一次就弹一次连接窗。这里改为 connected:true + sleeping:true，
        // 让「休眠/唤醒」不再被识别成连接边沿。
        next.set(old.id, { ...old, connected: true, sleeping: true, lastSeenAt: seen });
        if (!old.sleeping) logConnectEvent('sleep', old);
      }
    }
    const merged = [...next.values()];
    const changed = sig(merged) !== sig(twoGState.devices);

    if (devices.length) twoGLastGood = now;

    const readable = devices.filter((d) => d.battery !== null).length;
    const sleepingCount = merged.filter((d) => d.sleeping).length;
    let message;
    if (!receivers) message = '未检测到 2.4G 接收器';
    else message = `${receivers} 个接收器 · ${readable} 台可读电量`;
    if (sleepingCount) message += ` · ${sleepingCount} 台休眠中`;

    twoGState = {
      devices: merged,
      status: { ok: true, message, receivers, slots: merged.length, byVendor: { logitech: lg.status, asus: az.status } },
    };
    broadcast('state:g24', twoGState.status);
    if (changed) publishDevices();
  } catch (e) {
    twoGState = { devices: twoGState.devices, status: { ok: false, message: '扫描失败: ' + e.message, receivers: 0, slots: 0 } };
  }
}

function onDevices(rawDevices, meta) {  const devices = decorateDevices(rawDevices);
  state.devices = devices;
  state.lastUpdate = Date.now();
  state.rawCount = meta && meta.raw ? meta.raw.length : devices.length;

  // 只记录真实读到的电量，绝不用 null/回退值覆盖历史——
  // 否则手柄读不到电量的那一轮会把之前的 25% 抹掉，回退也就无从谈起。
  for (const d of devices) {
    if (!d.batteryStale && typeof d.battery === 'number') {
      lastSeenBattery.set(d.id, { battery: d.battery, ts: Date.now(), name: d.name, type: d.type });
    }
  }

  if (history) history.record(devices);
  checkLowBattery(devices);
  detectConnectEdges(devices);

  if (trayService) trayService.update(devices, settings);
  if (settings.rtssEnabled && rtss) {
    const lines = devices.slice(0, 8).map((d) => {
      const pct = d.battery === null || d.battery === undefined ? '有线' : `${d.battery}%`;
      return `${TYPE_NAMES[d.type] || '设备'} ${d.name}  ${pct}${d.charging ? ' 充电中' : ''}`;
    });
    rtss.push(lines.length ? 'BlueBatt 电量\n' + lines.join('\n') : 'BlueBatt 电量\n暂无设备');
  }
  broadcast('state:devices', snapshot());
  if (apiServer) apiServer.setPayload(buildApiPayload());
  if (integrations) integrations.push(buildApiPayload(), settings);
  if (osdWindow && !osdWindow.isDestroyed()) osdWindow.webContents.send('osd:devices', devices);

  // 后台自动搜寻海报图：仅对「未上传自定义图、未缓存、未搜过」的设备执行一次，
  // 且只从内置官方图库下载，失败静默回退，不阻塞扫描。
  if (settings.autoFindArt !== false && artFinder) {
    for (const d of devices) {
      if (artFindTried.has(d.id)) continue;
      if ((settings.customArt || {})[d.id] || (settings.autoArt || {})[d.id]) { artFindTried.add(d.id); continue; }
      artFindTried.add(d.id);
      artFinder.find(d).then((p) => {
        if (!p) return;
        if (!settings.autoArt) settings.autoArt = {};
        settings.autoArt[d.id] = p;
        saveSettings();
        publishDevices();
      }).catch(() => {});
    }
  }
}
const artFindTried = new Set();

/** XInput 拿不到设备名，从 PnP 的 BusReportedDeviceDesc 取一次（如 "8BitDo Ultimate 3mode Xbox"） */
function queryGamepadName() {
  if (!xinputDev || !xinputDev.available) return;
  // 已持久化过稳定名 → 直接复用，不再查 PnP（PnP 名字会随驱动/语言变化，
  // 变来变去会让设备 id 漂移，导致重命名失效）
  if (settings.xinputStableName) {
    if (xinputDev.customName !== settings.xinputStableName) {
      xinputDev.customName = settings.xinputStableName;
      publishDevices();
    }
    return;
  }
  const ps =
    "Get-PnpDevice -PresentOnly -Class XboxComposite,XnaComposite -ErrorAction SilentlyContinue | " +
    "Select-Object -First 1 | ForEach-Object { (Get-PnpDeviceProperty -InstanceId $_.InstanceId " +
    "-KeyName DEVPKEY_Device_BusReportedDeviceDesc -ErrorAction SilentlyContinue).Data }";
  execFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', ps],
    { windowsHide: true, timeout: 6000 },
    (err, stdout) => {
      if (err) return;
      const name = String(stdout || '').trim().split(/\r?\n/).filter(Boolean)[0];
      if (!name) return;
      // 首次查到就固定下来并持久化，之后永远用这个名字（保证设备 id 稳定）
      settings.xinputStableName = name;
      saveSettings();
      xinputDev.customName = name;
      publishDevices();
    }
  );
}

function getThresholds() {  const raw = Array.isArray(settings.voiceThresholds) && settings.voiceThresholds.length
    ? settings.voiceThresholds
    : [settings.lowThreshold];
  const list = raw.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 100);
  list.sort((a, b) => b - a);
  return list.length ? [...new Set(list)] : [20];
}

function checkLowBattery(devices) {
  const thresholds = getThresholds();
  const repeatMs = Math.max(0, Number(settings.alertRepeatMinutes) || 0) * 60 * 1000;
  const now = Date.now();

  for (const d of devices) {
    if (d.battery === null || d.battery === undefined) continue; // 有线/未知电量不参与低电量判定
    const st = alertState.get(d.id) || { fired: {} };
    if (!st.fired || typeof st.fired !== 'object') st.fired = {};

    // 充电中不打扰：清掉已触发标记（充满后再掉电可以重新提醒），本轮直接跳过
    if (d.charging) {
      if (process.env.BLUEBATT_DEBUG) console.log('[alert] skip charging', d.name, d.battery + '%');
      if (Object.keys(st.fired).length) st.fired = {};
      alertState.set(d.id, st);
      continue;
    }

    for (const th of thresholds) {
      if (d.battery <= th && d.connected !== false) {
        const last = st.fired[th];
        const lastTs = typeof last === 'number' ? last : 0;
        const due = !lastTs || (repeatMs > 0 && now - lastTs >= repeatMs);
        if (due) {
          st.fired[th] = now;
          if (process.env.BLUEBATT_DEBUG) console.log('[alert] fire', d.name, d.battery + '%', '阈值', th + '%');
          fireLowBatteryAlert(d, th);
        }
      }
      if (d.battery >= th + 5) delete st.fired[th];
    }
    alertState.set(d.id, st);
  }
}

function fireLowBatteryAlert(device, threshold) {
  const cfg = (settings.voiceDevices || {})[device.id] || {};
  const title = '电量不足提醒';
  const body = `${device.name} 电量仅剩 ${device.battery}%，已低于 ${threshold}%。`;

  if (settings.notifyEnabled) {
    if (settings.notifyMode === 'native' && Notification.isSupported()) {
      try {
        const n = new Notification({ title, body, icon: ICON_PATH, silent: !settings.soundEnabled });
        n.on('click', showMainWindow);
        n.show();
      } catch {
        toast.show({ title, body, tone: 'warn' });
      }
    } else {
      toast.show({ title, body, tone: 'warn' });
    }
  }

  const voiceOn = settings.voiceEnabled && cfg.enabled !== false;
  if (voiceOn) {
    const pack = cfg.pack || settings.voicePack;
    voice.speak(`${device.name} 电量不足，剩余 ${device.battery}%，请及时充电`, {
      volume: settings.voiceVolume,
      pack,
      rotate: settings.voiceRotate,
    });
  }
}

function snapshot() {
  return {
    settings,
    devices: state.devices,
    status: state.status,
    lastUpdate: state.lastUpdate,
    rawCount: state.rawCount,
    api: apiServer ? apiServer.info() : { running: false },
    voicePacks: voice ? voice.listPacks() : ['default'],
    g24: twoGState.status,
    rtss: rtss ? rtss.getStatus() : { running: false, ok: false, message: '未初始化' },
    version: app.getVersion(),
    dataDir: userDataDir,
    localIp: getLocalIp(),
    charging: Object.fromEntries([...chargingState].map(([k, v]) => [k, !!v.charging])),
  };
}

function getLocalIp() {
  const os = require('os');
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

function broadcast(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  if (osdWindow && !osdWindow.isDestroyed()) osdWindow.webContents.send(channel, payload);
  if (widgetWindow && !widgetWindow.isDestroyed()) widgetWindow.webContents.send(channel, payload);
  if (island && island.win && !island.win.isDestroyed()) island.win.webContents.send(channel, payload);
}

function buildApiPayload() {
  const list = state.devices;
  const visible = settings.apiExportAll ? list : list.slice(0, 1);
  const map = (d) => ({
    index: d.index,
    id: d.id,
    name: d.name,
    type: d.type,
    typeName: TYPE_NAMES[d.type] || '其他',
    battery: d.battery,
    charging: !!d.charging,
    connected: d.connected !== false,
    level: d.level,
    mac: d.mac || '',
    transport: d.transport || 'bluetooth',
    wired: !!d.wired,
    batteryReported: d.reported === undefined ? d.battery !== null && d.battery !== undefined : !!d.reported,
    sleeping: !!d.sleeping,
    lastSeen: state.lastUpdate,
  });

  return {
    apiVersion: '1.0',
    app: 'BlueBatt',
    appVersion: app.getVersion(),
    timestamp: Date.now(),
    updatedAt: new Date(state.lastUpdate || Date.now()).toISOString(),
    count: list.length,
    visibleCount: visible.length,
    devices: list.map(map),
    visible: visible.map(map),
    primary: visible.length ? map(visible[0]) : null,
    integrations: {
      ...(integrations ? integrations.getStatus() : {}),
      rtss: rtss ? rtss.getStatus() : { running: false, ok: false, message: '未初始化' },
      g24: twoGState.status,
    },
  };
}

const TYPE_NAMES = { headset: '耳机', mouse: '鼠标', keyboard: '键盘', gamepad: '手柄', hid: '外设', other: '其他' };

/* ------------------------------------------------------------------ */
/* 托盘                                                                */
/* ------------------------------------------------------------------ */

class TrayService {
  constructor(iconFactory) {
    this.iconFactory = iconFactory;
    this.tray = null;
    this.build();
  }

  build() {
    const img = this.iconFactory.get(-1, false, settings.trayStyle);
    this.tray = new Tray(img.length ? nativeImage.createFromDataURL(img) : nativeImage.createEmpty());
    this.tray.setToolTip('BlueBatt 蓝牙电量监控');
    this.tray.on('click', () => {
      if (!mainWindow) return showMainWindow();
      if (mainWindow.isVisible() && !mainWindow.isMinimized()) mainWindow.hide();
      else showMainWindow();
    });
    this.tray.on('double-click', showMainWindow);
  }

  update(devices, st) {
    if (!this.tray) return;
    const primary = devices.find((d) => d.connected) || devices[0];
    const dataUrl = this.iconFactory.get(primary ? primary.battery : -1, !!(primary && primary.charging), settings.trayStyle);
    if (dataUrl) this.tray.setImage(nativeImage.createFromDataURL(dataUrl));

    const lines = devices.slice(0, 4).map((d) => `${d.name}  ${d.battery}%${d.charging ? ' ⚡' : ''}`);
    this.tray.setToolTip(['BlueBatt 蓝牙电量', ...(lines.length ? lines : ['未检测到蓝牙设备'])].join('\n'));
    this.rebuildMenu(devices, st);
  }

  rebuildMenu(devices, st) {
    const template = [];
    template.push({ label: 'BlueBatt 蓝牙电量监控', enabled: false });
    template.push({ type: 'separator' });

    if (devices.length === 0) {
      template.push({ label: '未检测到蓝牙设备', enabled: false });
    } else {
      for (const d of devices.slice(0, 8)) {
        template.push({
          label: `${d.name}    ${d.battery}%${d.charging ? '  ⚡充电中' : ''}${d.connected ? '' : '（未连接）'}`,
          click: () => showMainWindow(),
        });
      }
    }

    template.push({ type: 'separator' });
    template.push({ label: '打开主界面', click: showMainWindow });
    template.push({ label: '立即刷新', click: () => scanner && scanner.restart() });
    template.push({
      label: '灵动岛模式（顶部刘海 + 消息上岛）',
      type: 'checkbox',
      checked: settings.islandMode,
      click: (item) => applySettings({ islandMode: item.checked, widgetEnabled: item.checked ? false : settings.widgetEnabled }),
    });
    if (settings.islandMode) {
      template.push({
        label: '全屏隐藏 / 游戏防误触',
        type: 'checkbox',
        checked: settings.islandHideFullscreen !== false,
        click: (item) => applySettings({ islandHideFullscreen: item.checked }),
      });
      template.push({
        label: '浏览器遮岛时避让',
        type: 'checkbox',
        checked: settings.islandAvoidBrowsers !== false,
        click: (item) => applySettings({ islandAvoidBrowsers: item.checked }),
      });
      template.push({
        label: '避让当前前台应用',
        click: () => {
          const pid = island && island.messenger._foregroundPid();
          const exe = pid ? island.messenger._exeOf(pid) : '';
          if (!exe || exe === 'explorer.exe') return;
          const apps = [...(settings.islandAvoidApps || [])];
          const i = apps.indexOf(exe);
          if (i >= 0) apps.splice(i, 1);
          else apps.push(exe);
          applySettings({ islandAvoidApps: apps });
        },
      });
      if ((settings.islandAvoidApps || []).length) {
        template.push({ label: `清空避让清单（${settings.islandAvoidApps.length}）`, click: () => applySettings({ islandAvoidApps: [] }) });
      }
    }
    template.push({
      label: '桌面 Widget（旧版悬浮窗）',
      type: 'checkbox',
      checked: !settings.islandMode && settings.widgetEnabled,
      click: (item) => applySettings({ islandMode: false, widgetEnabled: item.checked }),
    });
    template.push({
      label: '游戏内 OSD 悬浮窗',
      type: 'checkbox',
      checked: settings.osdEnabled,
      click: (item) => applySettings({ osdEnabled: item.checked }),
    });
    template.push({
      label: '演示模式',
      type: 'checkbox',
      checked: settings.demoMode,
      click: (item) => applySettings({ demoMode: item.checked }),
    });
    template.push({ type: 'separator' });
    template.push({ label: `退出 BlueBatt`, click: () => { quitting = true; app.quit(); } });

    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }
}

/* ------------------------------------------------------------------ */
/* 设置应用                                                            */
/* ------------------------------------------------------------------ */

function applySettings(patch, { silent = false } = {}) {
  const prev = { ...settings };
  const clean = { ...patch };
  // 数值型设置在这里夹到合法区间，避免界面/接口传入 0 或离谱值
  if (clean.interval !== undefined) {
    const v = Number(clean.interval);
    clean.interval = Number.isFinite(v) ? Math.max(1, Math.min(600, Math.round(v))) : 5;
  }
  if (clean.alertRepeatMinutes !== undefined) {
    const v = Number(clean.alertRepeatMinutes);
    clean.alertRepeatMinutes = Number.isFinite(v) ? Math.max(0, Math.min(720, Math.round(v))) : 0;
  }
  settings = { ...settings, ...clean };
  saveSettings();
  if (settings.islandMode && island) island.setSettings(settings);

  if (settings.interval !== prev.interval && scanner) scanner.setIntervalSec(settings.interval);
  if (patch.demoMode !== undefined && patch.demoMode !== prev.demoMode) {
    if (settings.demoMode && history) history.seedDemo();
    if (scanner) scanner.setDemo(settings.demoMode);
  }
  if (patch.apiEnabled !== undefined || patch.apiPort !== undefined) restartApi();
  if (patch.startup !== undefined) applyStartup();
  if (patch.osdEnabled !== undefined) toggleOsd(settings.osdEnabled);
  if (patch.aida64Enabled !== undefined && integrations) integrations.setAida64(settings.aida64Enabled);
  if (patch.theme !== undefined) applyTheme();
  if (patch.islandMode !== undefined) syncIsland();
  if (!settings.islandMode && (patch.widgetEnabled !== undefined || patch.widgetScale !== undefined || patch.widgetClickThrough !== undefined || patch.widgetOpacity !== undefined || patch.widgetDesktopOnly !== undefined)) syncWidget();
  if (patch.g24Enabled !== undefined && patch.g24Enabled !== prev.g24Enabled) {
    twoGState = { devices: [], status: { ok: false, message: settings.g24Enabled ? '扫描中' : '已关闭', receivers: 0, slots: 0 } };
    if (settings.g24Enabled) scanTwoG();
    else publishDevices();
  }
  if (patch.rtssEnabled !== undefined && rtss) {
    if (settings.rtssEnabled) rtss.attach();
    else { rtss.clear(); rtss.detach(); }
  }

  if (!silent) broadcast('settings:changed', settings);
  if (trayService) trayService.update(state.devices, settings);
  if (apiServer) apiServer.setPayload(buildApiPayload());
  return settings;
}

function applyStartup() {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!settings.startup,
      path: process.execPath,
      args: settings.autoStartHidden ? ['--hidden'] : [],
    });
  } catch (e) {
    console.error('设置开机自启失败', e);
  }
}

function restartApi() {
  if (!apiServer) return;
  if (settings.apiEnabled) {
    apiServer.start(settings.apiPort, () => buildApiPayload());
  } else {
    apiServer.stop();
  }
}

/* ------------------------------------------------------------------ */
/* 主题                                                                */
/* ------------------------------------------------------------------ */

const THEME_CHROME = {
  classic: { bar: '#F3F3F4', symbol: '#1A1A1A', win: '#F3F3F4' },
  cyberpunk: { bar: '#0B0816', symbol: '#9BE7FF', win: '#0B0816' },
  aurora: { bar: '#0E1428', symbol: '#CFE6FF', win: '#0E1428' },
};

function applyTheme() {
  const t = THEME_CHROME[settings.theme] || THEME_CHROME.classic;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.setTitleBarOverlay({ color: t.bar, symbolColor: t.symbol, height: 46 });
      mainWindow.setBackgroundColor(t.win);
    } catch (e) { /* 部分环境不支持 overlay 更新 */ }
  }
}

/* ------------------------------------------------------------------ */
/* 桌面 Widget                                                         */
/* ------------------------------------------------------------------ */

function widgetWidth() {
  return settings.widgetScale === 's' ? 236 : 300;
}

function createWidget() {
  if (widgetWindow && !widgetWindow.isDestroyed()) return widgetWindow;

  const wa = screen.getPrimaryDisplay().workArea;
  const w = widgetWidth();
  let pos =
    settings.widgetPos && Number.isFinite(settings.widgetPos.x)
      ? settings.widgetPos
      : { x: wa.x + wa.width - w - 26, y: wa.y + 26 };

  // 显示器数量/分辨率变化后，旧坐标可能落在屏幕外，此时回到默认位置
  const onScreen = screen.getAllDisplays().some((d) => {
    const b = d.workArea;
    return pos.x >= b.x - 40 && pos.x + 120 <= b.x + b.width && pos.y >= b.y - 40 && pos.y + 60 <= b.y + b.height;
  });
  if (!onScreen) {
    pos = { x: wa.x + wa.width - w - 26, y: wa.y + 26 };
    settings.widgetPos = { ...pos };
    saveSettings();
  }

  widgetWindow = new BrowserWindow({
    width: w,
    height: 190,
    x: Math.round(pos.x),
    y: Math.round(pos.y),
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    type: 'toolbar',
    backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });

  applyWidgetLayer(widgetWindow);

  widgetWindow.loadFile(path.join(__dirname, 'src', 'widget.html'));
  widgetWindow.once('ready-to-show', () => {
    if (!widgetWindow || widgetWindow.isDestroyed()) return;
    if (settings.widgetDesktopOnly && desktopLayer && !desktopLayer.isDesktopFor(widgetHwnd())) {
      widgetLayerState = false;
      return;
    }
    widgetWindow.showInactive();
    widgetLayerState = true;
  });

  let moveTimer = null;
  widgetWindow.on('moved', () => {
    if (moveTimer) clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (!widgetWindow || widgetWindow.isDestroyed()) return;
      const [x, y] = widgetWindow.getPosition();
      settings.widgetPos = { x, y };
      saveSettings();
    }, 400);
  });

  widgetWindow.on('closed', () => {
    widgetWindow = null;
    if (settings.widgetEnabled) {
      settings.widgetEnabled = false;
      saveSettings();
      broadcast('settings:changed', settings);
    }
  });

  return widgetWindow;
}

/** 取 Widget 的原生窗口句柄，用于区分「前台是 Widget 自己」与「前台是别的窗口」 */
function widgetHwnd() {
  if (!widgetWindow || widgetWindow.isDestroyed()) return null;
  try {
    const b = widgetWindow.getNativeWindowHandle();
    return b.length === 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0));
  } catch {
    return null;
  }
}

/** 「仅桌面显示」：前台不是桌面就把 Widget 藏起来 */
function startWidgetLayerWatch() {
  if (widgetLayerTimer) return;
  widgetLayerTimer = setInterval(() => {
    if (!widgetWindow || widgetWindow.isDestroyed()) {
      stopWidgetLayerWatch();
      return;
    }
    const onDesktop = desktopLayer ? desktopLayer.isDesktopFor(widgetHwnd()) : true;
    if (process.env.BLUEBATT_DEBUG) {
      const fg = desktopLayer ? desktopLayer.foreground() : null;
      console.log('[widget-layer] onDesktop=', onDesktop, 'self=', process.pid, 'fg=', fg ? `${fg.cls}/${fg.pid}` : 'null', 'prev=', widgetLayerState);
    }
    if (onDesktop === widgetLayerState) {
      // 状态没变，但可能被 Win+D「显示桌面」一起最小化了，需要拉回来
      if (onDesktop && widgetWindow.isMinimized()) {
        widgetWindow.restore();
        widgetWindow.show();
        widgetWindow.moveTop();
      }
      return;
    }
    widgetLayerState = onDesktop;
    if (onDesktop) {
      if (widgetWindow.isMinimized()) widgetWindow.restore();
      if (!widgetWindow.isVisible()) {
        // Win+D 会把窗口一起最小化/隐藏，show() 比 showInactive() 更可靠
        widgetWindow.show();
        widgetWindow.moveTop();
      } else {
        widgetWindow.moveTop();
      }
      if (process.env.BLUEBATT_DEBUG) {
        console.log(
          '[widget-layer] show -> visible=',
          widgetWindow.isVisible(),
          'minimized=',
          widgetWindow.isMinimized(),
          'bounds=',
          JSON.stringify(widgetWindow.getBounds())
        );
      }
    } else if (widgetWindow.isVisible()) {
      widgetWindow.hide();
    }
  }, 450);
}

function stopWidgetLayerWatch() {
  if (widgetLayerTimer) {
    clearInterval(widgetLayerTimer);
    widgetLayerTimer = null;
  }
  widgetLayerState = null;
}

/** 按当前设置套用 Widget 的层级策略 */
function applyWidgetLayer(w) {
  if (!w || w.isDestroyed()) return;
  if (settings.widgetDesktopOnly) {
    // 仍然置顶，但只在桌面时显示：非桌面直接 hide，不会挡住游戏/浏览器。
    // 置顶是必要的——普通 z 序会被 Win+D 的桌面壁纸层压住。
    w.setAlwaysOnTop(true, 'screen-saver');
    try { w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false }); } catch {}
    startWidgetLayerWatch();
  } else {
    w.setAlwaysOnTop(true, 'screen-saver');
    try { w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}
    stopWidgetLayerWatch();
    if (!w.isVisible()) w.showInactive();
  }
}

/** 灵动岛模式与旧版 Widget 互斥：开启灵动岛时收起 Widget */
function syncIsland() {
  if (settings.islandMode) {
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      stopWidgetLayerWatch();
      widgetWindow.close();
    }
    if (!island) {
      const BlueBattIsland = require('./lib/island');
      island = new BlueBattIsland({
        preload: path.join(__dirname, 'preload.js'),
        desktopLayer,
        shouldSuppress: () => !!(desktopLayer && desktopLayer.shouldSuppressOverlays()),
      });
    }
    island.setSettings(settings);
    island.enable();
  } else if (island) {
    island.disable();
  }
}

function syncWidget() {
  if (settings.islandMode) return;
  if (settings.widgetEnabled) {
    const w = createWidget();
    if (w && !w.isDestroyed()) {
      w.setSize(widgetWidth(), w.getSize()[1]);
      try { w.setOpacity(Math.max(0.3, Math.min(1, settings.widgetOpacity ?? 0.92))); } catch {}
      if (settings.widgetClickThrough) w.setIgnoreMouseEvents(true, { forward: true });
      else w.setIgnoreMouseEvents(false);
      applyWidgetLayer(w);
    }
  } else if (widgetWindow && !widgetWindow.isDestroyed()) {
    stopWidgetLayerWatch();
    widgetWindow.close();
  }
}

/* ------------------------------------------------------------------ */
/* OSD 悬浮窗                                                          */
/* ------------------------------------------------------------------ */

function toggleOsd(on) {
  if (on) {
    if (osdWindow && !osdWindow.isDestroyed()) { osdWindow.show(); return; }
    const { workArea } = screen.getPrimaryDisplay();
    osdWindow = new BrowserWindow({
      width: 268,
      height: 76,
      x: workArea.x + workArea.width - 288,
      y: workArea.y + 24,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
    });
    osdWindow.setAlwaysOnTop(true, 'screen-saver');
    osdWindow.setIgnoreMouseEvents(false);
    osdWindow.loadFile(path.join(__dirname, 'src', 'osd.html'));
    osdWindow.once('ready-to-show', () => {
      osdWindow.showInactive();
      osdWindow.webContents.send('osd:devices', state.devices);
    });
    osdWindow.on('closed', () => { osdWindow = null; });
  } else if (osdWindow && !osdWindow.isDestroyed()) {
    osdWindow.close();
    osdWindow = null;
  }
}

/* ------------------------------------------------------------------ */
/* 设备连接弹窗                                                        */
/* ------------------------------------------------------------------ */

const TYPE_NAME_CN = { headset: '耳机', mouse: '鼠标', keyboard: '键盘', gamepad: '手柄', hid: '外设', other: '设备' };

/** 型号 → 图片文件名 的匹配表（device-art/ 下，按设备名关键词匹配） */
const MODEL_ART = [
  // ---- 八位堂 / 猎户座系列（内置官方白底图，已抠透明）----
  // 顺序讲究：更具体的联名/限定款放前面，泛型号放后面，避免被 'ultimate' 抢先命中
  { keys: ['rare 40', 'rare40', '40th', '40 周年', '40周年', '猎户座 rare'], file: 'rare40-blue.png' },
  { keys: ['猎户座xpro', 'xpro', '猎户座 xpro'], file: 'ultraxpro-rare.png' },
  { keys: ['tom raider', '古墓丽影', 'tr30th', 'pro 3', 'pro3'], file: 'pro3-tr30th.png' },
  { keys: ['wukong', '悟空', '黑神话'], file: 'ultimate2c-wukong.png' },
  // 普通 2C 官网只有场景图，无白底产品图；用同系列联名款代替，好过通用图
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
  // ---- 主流手柄（官方产品图已抠透明，内置免联网）----
  // PS5 DualSense（XInput 下系统名常为 "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)"）
  { keys: ['dualsense', 'dual sense', 'ps5 手柄', 'ps5手柄', 'dual sense edge', '054c product: 0ce6', '054c product: 0ce5', 'vendor: 054c'], file: 'dualsense-blue.png' },
  // Switch Pro 手柄（XInput 下可能显示 Vendor: 057e）
  { keys: ['switch pro', 'switchpro', 'ns pro', 'switch 专业手柄', 'vendor: 057e'], file: 'switch-pro-black.png' },
  // 盖世小鸡 GameSir（G7 Pro 等 Xbox 布局手柄）
  { keys: ['gamesir g7 pro', 'g7 pro', 'g7pro', '盖世小鸡 g7'], file: 'gamesir-g7pro-black.png' },
  { keys: ['gamesir g7 se', 'g7 se', 'g7se'], file: 'gamesir-white.png' },
  { keys: ['gamesir', '盖世小鸡', '小鸡手柄', 'tarantula', '狼蛛'], file: 'gamesir-orange.png' },
  // Xbox 原厂手柄（绿 / 粉两种常见配色）
  { keys: ['xbox elite', 'xbox one', 'xbox 360', 'xbox 手柄', 'xbox无线', 'xbox 无线'], file: 'xbox-green.png' },
  { keys: ['xbox series', 'xbox series x', 'xbox series s'], file: 'xbox-pink.png' },
  { keys: ['xbox wireless controller', 'xbox controller', '微软手柄'], file: 'xbox-green.png' },
  // ---- 键鼠 ----
  { keys: ['g304', 'g305'], file: 'g304.png' },
  { keys: ['mx master 3', 'mxmaster'], file: 'mxmaster3s.png' },
  { keys: ['wh-1000xm5', 'wh1000xm5', '1000xm5'], file: 'headset.png' },
  { keys: ['keychron k3', 'k3 pro'], file: 'keyboard.png' },
];

/**
 * 解析设备图：优先按设备型号匹配真实产品图，回退到类型通用图。
 * 返回 file:// 绝对路径；找不到则返回空串（渲染层会回退到类型相对路径）。
 */
function resolveDeviceArt(device) {
  const type = device.type || 'other';
  const name = String(device.name || '').toLowerCase();
  // 标准化：去品牌前缀和标点，让 "8BitDo Ultimate 2C Wireless" 能命中 "ultimate2c"
  const norm = name.replace(/8bitdo|八位堂/g, '').replace(/[\s_\-–—.,()（）\[\]【】]/g, '');
  // 0. 用户上传的自定义海报（最高优先级）
  const custom = (settings.customArt || {})[device.id];
  if (custom && fs.existsSync(custom)) return 'file://' + custom.replace(/\\/g, '/');
  // 0.5 自动搜寻并缓存的官方海报
  const auto = (settings.autoArt || {})[device.id];
  if (auto && fs.existsSync(auto)) return 'file://' + auto.replace(/\\/g, '/');
  // 1. 型号匹配：原文优先，再试标准化名（避免误伤，标准化 key 至少 3 字符）
  for (const m of MODEL_ART) {
    const hit = m.keys.some((k) => {
      if (name.includes(k)) return true;
      const nk = String(k).toLowerCase().replace(/[\s_\-–—.,()（）\[\]【】]/g, '');
      return nk.length >= 3 && norm.includes(nk);
    });
    if (hit) {
      const f = path.join(__dirname, 'assets', 'device-art', m.file);
      if (fs.existsSync(f)) return 'file://' + f.replace(/\\/g, '/');
    }
  }
  // 2. 类型图兜底
  const tf = path.join(__dirname, 'assets', 'device-art', `${type}.png`);
  if (fs.existsSync(tf)) return 'file://' + tf.replace(/\\/g, '/');
  return '';
}

/** 创建（或复用）连接弹窗的无边框透明窗口，覆盖整个主屏 */
function connectToastWindowRef() {
  if (connectToastWindow && !connectToastWindow.isDestroyed()) return connectToastWindow;
  const { bounds } = screen.getPrimaryDisplay();
  connectToastWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });
  // screen-saver 级置顶会打断独占全屏游戏；这里降到 floating，
  // 全屏时更是由 showConnectToast / showBatterySummary 直接不显示，双保险。
  connectToastWindow.setAlwaysOnTop(true, 'floating');
  connectToastWindow.setIgnoreMouseEvents(true);
  connectToastWindow.loadFile(path.join(__dirname, 'src', 'connect-toast.html'));
  connectToastWindow.on('closed', () => { connectToastWindow = null; });
  return connectToastWindow;
}

/**
 * 设备连接时弹窗提示。
 * 【2026-11-22】只要前台铺满屏幕（含 Unity 等游戏的全屏）就一律不弹窗，
 * 只保留声音提醒；之前按类名区分独占/窗口化全屏，Unity 全屏被误判成普通窗口，
 * 弹窗把游戏切回桌面。宁可全屏时不弹，也不能打断游戏。
 */
function showConnectToast(device) {
  const type = device.type || 'other';
  const name = device.name || (TYPE_NAME_CN[type] || '设备');
  const sub = `${TYPE_NAME_CN[type] || '设备'}已连接`;
  // 电量：手柄等设备连接时顺带显示当前电量（有电量值且非 null 才显示）
  const battery = (device.battery === null || device.battery === undefined) ? null : device.battery;

  // 任何铺满屏幕的前台应用（独占全屏游戏、Unity/UWP 全屏游戏、窗口化全屏）——
  // 一律只声音、不创建/不显示任何置顶窗口，避免把游戏切回桌面。
  if (desktopLayer && desktopLayer.shouldSuppressOverlays()) {
    if (settings.soundEnabled && voice) {
      const btxt = battery === null ? '' : `，电量 ${battery}%`;
      voice.speak(`${name} 已连接${btxt}`, { volume: settings.voiceVolume, pack: settings.voicePack, rotate: false });
    }
    return;
  }

  const win = connectToastWindowRef();
  // 能走到这里的前台一定不是全屏，直接居中大弹窗（不用再判断 corner）
  const corner = false;
  // 设备图：优先按型号匹配真实产品图，回退类型图
  const art = resolveDeviceArt(device);
  const payload = { mode: corner ? 'corner' : 'center', type, name, sub, art, battery, ttl: corner ? 3200 : 4000 };

  // 透明覆盖层常驻显示（非弹窗时为空、鼠标穿透），收到消息才渲染具体卡片
  if (!win.isVisible()) win.showInactive();
  win.webContents.send('connect:show', payload);
}

/** 连接事件诊断日志：userData/connect-events.log（超过 128KB 自动清空重写） */
function logConnectEvent(kind, d) {
  try {
    const file = path.join(userDataDir, 'connect-events.log');
    let prev = '';
    try {
      const st = fs.statSync(file);
      if (st.size > 128 * 1024) fs.writeFileSync(file, '');
      else prev = fs.readFileSync(file, 'utf8');
    } catch {}
    const line = `${new Date().toISOString()} ${kind} ${d && d.type || '?'} ${d && d.name || ''} ${d && d.id || ''}` +
      `${d && d.transport ? ' transport=' + d.transport : ''}${d && d.sleeping ? ' sleeping' : ''}\n`;
    fs.writeFileSync(file, prev + line);
  } catch {}
}

/**
 * 检测「断开→连接」边沿并弹窗。
 * 判定逻辑（抖动过滤）在 lib/connect-edge.js 里，单测覆盖：
 * 休眠唤醒不弹、单轮读失败不弹、真重连才弹、同设备 90 秒内只弹一次。
 */
function detectConnectEdges(devices) {
  if (!connectEdge) {
    connectEdge = new ConnectEdge({
      bootGraceMs: CONNECT_BOOT_GRACE_MS,
      rejoinMinOfflineMs: CONNECT_REJOIN_MIN_OFFLINE_MS,
      cooldownMs: CONNECT_TOAST_COOLDOWN_MS,
      appReadyAt: appReadyAt || Date.now(),
      onToast: (d) => showConnectToast(d),
      log: (kind, d) => logConnectEvent(kind, d),
    });
  }
  if (appReadyAt && connectEdge.appReadyAt !== appReadyAt) connectEdge.markReady(appReadyAt);
  connectEdge.update(devices);
}

/**
 * 开机自启首次启动时，弹出各设备电量汇总。
 * 复用 connect-toast 窗口的 summary 模式，列出所有在线设备。
 */
function showBatterySummary() {
  if (!settings.startupSummary) return;
  // 全屏游戏时不弹汇总窗（screen-saver/floating 置顶窗都会把游戏切回桌面）
  if (desktopLayer && desktopLayer.shouldSuppressOverlays()) return;
  const devices = state.devices || [];
  const online = devices.filter((d) => d.connected !== false);
  const list = online.map((d) => ({
    type: d.type || 'other',
    name: d.name,
    battery: d.battery,
    charging: !!d.charging,
    wired: !!d.wired,
    art: resolveDeviceArt(d),
  }));

  const win = connectToastWindowRef();
  if (!win.isVisible()) win.showInactive();
  // 全屏已提前 return，这里一定是普通窗口，直接居中汇总
  const corner = false;
  win.webContents.send('connect:show', {
    mode: corner ? 'summary-corner' : 'summary',
    devices: list,
    ttl: corner ? 4200 : 7000,
  });
}

function registerIpc() {
  ipcMain.handle('state:get', () => snapshot());
  ipcMain.handle('settings:set', (_e, patch) => applySettings(patch));
  ipcMain.handle('app:refresh', () => { if (scanner) scanner.restart(); return true; });

  ipcMain.handle('device:rename', (_e, payload = {}) => {
    const id = String(payload.id || '');
    if (!id) return { ok: false };
    const name = String(payload.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!settings.customNames) settings.customNames = {};
    if (name) settings.customNames[id] = name;
    else delete settings.customNames[id];
    saveSettings();
    publishDevices();
    broadcast('settings:changed', settings);
    return { ok: true, name: name || null };
  });

  // 用户上传海报图：选文件 → 自动抠图 → 保存到 userData/art → 写入 settings.customArt
  ipcMain.handle('art:upload', async (_e, deviceId) => {
    const id = String(deviceId || '');
    if (!id) return { ok: false, message: '缺少设备' };
    const main = BrowserWindow.getFocusedWindow() || mainWindow;
    const picked = await dialog.showOpenDialog(main, {
      title: '选择海报图片',
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
    const src = picked.filePaths[0];
    const artDir = path.join(userDataDir, 'art');
    try { fs.mkdirSync(artDir, { recursive: true }); } catch {}
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(-40);
    const out = path.join(artDir, `custom_${safeId}.png`);
    try {
      const BgRemove = require('./lib/bgremove');
      const r = await BgRemove.removeBackground(src, out, 34);
      BgRemove.closeWindow();
      if (!r.ok) return { ok: false, message: r.message };
      if (!settings.customArt) settings.customArt = {};
      settings.customArt[id] = out;
      saveSettings();
      publishDevices();
      broadcast('settings:changed', settings);
      return { ok: true, path: out, width: r.width, height: r.height };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  });

  // 恢复某设备的默认海报（删除自定义上传）
  ipcMain.handle('art:reset', async (_e, deviceId) => {
    const id = String(deviceId || '');
    if (settings.customArt && settings.customArt[id]) {
      try { fs.unlinkSync(settings.customArt[id]); } catch {}
      delete settings.customArt[id];
      saveSettings();
      publishDevices();
      broadcast('settings:changed', settings);
    }
    return { ok: true };
  });

  // 手动重新搜寻某设备的官方海报（清除缓存与"已尝试"标记后重试）
  ipcMain.handle('art:refind', async (_e, deviceId) => {
    const id = String(deviceId || '');
    const d = (state.devices || []).find((x) => x.id === id);
    if (!d || !artFinder) return { ok: false, message: '设备未就绪' };
    artFindTried.delete(id);
    if (settings.autoArt && settings.autoArt[id]) {
      try { fs.unlinkSync(settings.autoArt[id]); } catch {}
      delete settings.autoArt[id];
    }
    const p = await artFinder.find(d);
    if (p) {
      if (!settings.autoArt) settings.autoArt = {};
      settings.autoArt[id] = p;
      saveSettings();
      publishDevices();
      broadcast('settings:changed', settings);
      return { ok: true, path: p };
    }
    return { ok: false, message: '未找到可靠的官方海报' };
  });

  // 打开自定义海报所在目录
  ipcMain.handle('art:openDir', async () => {
    const artDir = path.join(userDataDir, 'art');
    try { fs.mkdirSync(artDir, { recursive: true }); } catch {}
    shell.openPath(artDir);
    return true;
  });

  // 硬件 DPI：罗技 2.4G 鼠标（G304/G305 等）经 HID++ 0x2201 真机写入
  ipcMain.handle('device:getDpi', async (_e, id) => {
    if (!hidpp || !id) return null;
    return hidpp.getDpi(String(id));
  });
  ipcMain.handle('device:setDpi', async (_e, payload = {}) => {
    const id = String(payload.id || '');
    const dpi = Number(payload.dpi);
    if (!hidpp || !id) return { ok: false, message: '设备未就绪' };
    const r = await hidpp.setDpi(id, dpi);
    if (r.ok) publishDevices(); // 让设备状态里的 hardwareDpi 同步更新
    return r;
  });

  ipcMain.handle('history:query', (_e, opts = {}) => {
    if (!history) return { points: [], series: [] };
    const deviceId = opts.deviceId || 'all';
    if (Number.isFinite(opts.from) && Number.isFinite(opts.to)) {
      return history.query(deviceId, { from: opts.from, to: opts.to });
    }
    return history.query(deviceId, opts.hours || 24);
  });

  ipcMain.handle('history:devices', () => (history ? history.deviceList() : []));

  ipcMain.handle('history:clear', () => {
    if (history) { history.clear(); }
    return true;
  });

  ipcMain.handle('notify:test', () => {
    if (settings.notifyMode === 'native' && Notification.isSupported()) {
      new Notification({ title: '测试通知', body: '这是一条 BlueBatt 测试通知。', icon: ICON_PATH }).show();
    } else {
      toast.show({ title: '测试通知', body: '低电量提醒将以这种样式弹出，位于屏幕右下角。', tone: 'info' });
    }
    return true;
  });

  ipcMain.handle('voice:preview', (_e, arg) => {
    const devId = typeof arg === 'object' && arg ? arg.deviceId : null;
    const cfg = devId ? ((settings.voiceDevices || {})[devId] || {}) : {};
    voice.speak('设备电量不足，请及时充电', {
      volume: settings.voiceVolume,
      pack: cfg.pack || settings.voicePack,
      rotate: settings.voiceRotate,
    });
    return true;
  });
  ipcMain.handle('voice:list', () => voice.listVoices());
  ipcMain.handle('voice:openFolder', () => { shell.openPath(voice.packDir()); return true; });

  ipcMain.handle('app:minimize', () => { if (mainWindow) mainWindow.minimize(); return true; });
  ipcMain.handle('app:hide', () => { if (mainWindow) mainWindow.hide(); return true; });
  ipcMain.handle('app:quit', () => { quitting = true; app.quit(); return true; });

  ipcMain.handle('shell:openDataDir', () => { shell.openPath(userDataDir); return true; });
  ipcMain.handle('shell:openExternal', (_e, url) => { shell.openExternal(url); return true; });

  ipcMain.handle('shortcut:create', () => {
    try {
      const target = process.execPath;
      const link = path.join(app.getPath('desktop'), 'BlueBatt 蓝牙电量.lnk');
      const ok = shell.writeShortcutLink(link, 'create', {
        target,
        args: '',
        description: 'BlueBatt 蓝牙电量监控',
        icon: target,
        iconIndex: 0,
      });
      return { ok, path: link };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle('osd:set', (_e, on) => { applySettings({ osdEnabled: !!on }); return true; });
  ipcMain.handle('osd:close', () => { applySettings({ osdEnabled: false }); return true; });

  // ---- 桌面 Widget ----
  ipcMain.on('widget:height', (e, h) => {
    if (!widgetWindow || widgetWindow.isDestroyed() || e.sender !== widgetWindow.webContents) return;
    const height = Math.max(80, Math.min(700, Math.round(h)));
    const [w] = widgetWindow.getSize();
    if (Math.abs(widgetWindow.getSize()[1] - height) > 1) widgetWindow.setContentSize(w, height);
  });
  ipcMain.handle('widget:close', () => { applySettings({ widgetEnabled: false }); return true; });
  ipcMain.handle('widget:openMain', () => { showMainWindow(); return true; });

  // ---- 灵动岛 ----
  ipcMain.on('island:bounds', (e, bounds) => {
    if (!island || !island.win || e.sender !== island.win.webContents) return;
    island.islandBounds(bounds || {});
  });
  ipcMain.handle('island:openClient', (_e, key) => island ? island.openClient(key) : { ok: false });
  ipcMain.handle('island:simulate', (_e, key) => island ? island.simulate(key) : { ok: false });
  ipcMain.handle('island:status', () => island ? island.status() : { available: false, started: false, unread: [] });
  ipcMain.handle('island:close', () => { applySettings({ islandMode: false }); return true; });
  ipcMain.handle('island:openMain', () => { showMainWindow(); return true; });

  // ---- 外部集成 / 诊断 ----
  ipcMain.handle('rtss:status', () => {
    if (rtss) { rtss.attach(); return rtss.getStatus(); }
    return { running: false, ok: false, message: '未初始化' };
  });

  ipcMain.handle('g24:scan', async () => {
    await scanTwoG();
    return twoGState.status;
  });

  ipcMain.handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text || '')); return true; });

  ipcMain.handle('app:diagnostics', () => {
    const lines = [
      'BlueBatt 诊断信息',
      '生成时间: ' + new Date().toLocaleString('zh-CN'),
      '版本: ' + app.getVersion(),
      'Electron: ' + process.versions.electron + ' / Chrome: ' + process.versions.chrome,
      '系统: ' + process.platform + ' ' + require('os').release() + ' (' + require('os').arch() + ')',
      '数据目录: ' + userDataDir,
      '采集状态: ' + JSON.stringify(state.status),
      '蓝牙设备数: ' + btDevices.length,
      '2.4G 状态: ' + JSON.stringify(twoGState.status),
      '2.4G 设备: ' + JSON.stringify(twoGState.devices.map((d) => ({ name: d.name, battery: d.battery, slot: d.slot }))),
      'RTSS: ' + JSON.stringify(rtss ? rtss.getStatus() : {}),
      '数据接口: ' + JSON.stringify(apiServer ? apiServer.info() : {}),
      '主题: ' + settings.theme + ' / 托盘风格: ' + settings.trayStyle,
      '设备快照:',
      ...state.devices.map((d) => `  - ${d.name} | ${d.type} | ${d.battery}% | ${d.transport || 'bluetooth'} | ${d.id}`),
    ];
    return lines.join('\n');
  });
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());

  app.whenReady().then(async () => {
    appReadyAt = Date.now();
    bootLog('1 whenReady');
    app.setAppUserModelId('com.bluebatt.monitor');
    // 允许持久化数据目录可写
    try { fs.mkdirSync(userDataDir, { recursive: true }); } catch {}

    loadSettings();
    bootLog('2 settings loaded');
    if (CLI_DEMO) settings.demoMode = true;

    history = new History(historyFile);
    // 用历史数据预热"上次电量"：程序刚启动时手柄可能读不到电量（休眠/Steam 驱动），
    // 此时先拿 history.json 里每个设备最后一个电量点上屏，避免开局空白。
    try {
      for (const info of history.deviceList()) {
        const p = info.last;
        if (p && typeof p.b === 'number') {
          lastSeenBattery.set(info.id, { battery: p.b, ts: p.t || Date.now(), name: info.name, type: info.type });
        }
      }
    } catch {}
    // 全屏时不弹应用内 toast（避免切走全屏游戏）；系统通知/声音不受影响
    toast = new ToastManager(
      path.join(__dirname, 'src', 'toast.html'),
      () => mainWindow,
      () => !!(desktopLayer && desktopLayer.shouldSuppressOverlays())
    );
    voice = new VoiceService(path.join(__dirname, 'src', 'voice.html'), userDataDir);
    apiServer = new ApiServer();
    integrations = new Integrations(userDataDir);

    createMainWindow();
    bootLog('3 main window created');
    registerIpc();
    bootLog('4 ipc registered');

    const iconFactory = new (require('./lib/tray-icon').IconFactory)(path.join(__dirname, 'src', 'tray.html'));
    await iconFactory.init();
    bootLog('5 icon factory ready');
    trayService = new TrayService(iconFactory);

    if (settings.apiEnabled) apiServer.start(settings.apiPort, () => buildApiPayload());
    if (settings.aida64Enabled) integrations.setAida64(true);
    if (settings.demoMode) history.seedDemo();

    // 接口监听是异步的，稍后补一次状态广播，避免界面显示"未启用"
    setTimeout(() => { if (mainWindow && !mainWindow.isDestroyed()) broadcast('state:devices', snapshot()); }, 900);

    scanner = new Scanner({
      interval: settings.interval,
      demo: settings.demoMode,
      onDevices: (devs, meta) => {
        btDevices = devs;
        publishDevices(meta);
      },
      onStatus: (s) => {
        state.status = s;
        broadcast('state:status', s);
      },
    });
    scanner.start();
    bootLog('6 scanner started');

    hidpp = new Hidpp();
    bootLog('7 hidpp constructed');
    asusHid = new AsusHid();
    const ArtFinder = require('./lib/art-finder');
    artFinder = new ArtFinder(userDataDir);
    xinputDev = new XInputDevices();
    desktopLayer = new DesktopLayer();
    rtss = new Rtss();
    setTimeout(queryGamepadName, 2500);
    setInterval(() => {
      if (xinputDev && !xinputDev.customName) queryGamepadName();
    }, 60000);
    bootLog('8 modules ready');
    scanTwoG();
    if (twoGTimer) clearInterval(twoGTimer);
    twoGTimer = setInterval(scanTwoG, 20000);

    applyStartup();
    applyTheme();
    if (settings.osdEnabled) toggleOsd(true);
    if (settings.islandMode) syncIsland();
    else if (settings.widgetEnabled) syncWidget();

    // 空闲时降频，避免无谓唤醒设备
    powerMonitor.on('suspend', () => scanner && scanner.stop());
    powerMonitor.on('resume', () => scanner && scanner.start());

    // 每次启动（含开机自启和手动双击）都弹一次「全部已连接设备」汇总海报。
    // 设备数据是分批到的（蓝牙约10s、2.4G约20s、XInput约2.5s），
    // 故延迟到数据基本齐全后弹；若首轮没设备，稍后再补一次。
    if (settings.startupSummary) {
      const summaryOnce = () => {
        if (state.devices && state.devices.length) {
          showBatterySummary();
          return true;
        }
        return false;
      };
      setTimeout(() => { if (!summaryOnce()) setTimeout(summaryOnce, 9000); }, 5000);
    }

    app.on('activate', () => showMainWindow());
  });

  app.on('before-quit', () => {
    quitting = true;
    if (island) island.disable();
    if (scanner) scanner.stop();
    if (apiServer) apiServer.stop();
    if (history) history.flush();
  });

  app.on('window-all-closed', () => {
    if (!settings.closeToTray) app.quit();
  });
}
