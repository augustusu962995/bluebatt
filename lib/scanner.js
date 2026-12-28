'use strict';
/**
 * scanner.js — 蓝牙外设电量采集引擎
 *
 * 原理：Windows 10 1803+ 会把 BLE / 经典蓝牙外设上报的电量写入 PnP 设备属性
 *   DEVPKEY_Bluetooth_Battery = {104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2
 * 相关设备节点：
 *   Class=Bluetooth & InstanceId=BTHLE\*      （BLE 设备）
 *   Class=System    & InstanceId=BTHENUM\*    （经典蓝牙设备）
 * 同一只耳机通常有 2~4 个节点（立体声 / 免手操 / Avrcp / BLE），按 ContainerId 归并。
 */

const { spawn } = require('child_process');
const readline = require('readline');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PS_SCRIPT = String.raw`
param([int]$Interval = 5)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$K_BATTERY   = '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2'
$K_CONTAINER = 'DEVPKEY_Device_ContainerId'
$K_SERVICE   = 'DEVPKEY_Device_Service'
$K_PRESENT   = 'DEVPKEY_Device_IsPresent'

function Emit($payload) {
  $json = $payload | ConvertTo-Json -Depth 6 -Compress
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

Emit @{ type = 'ready'; pid = $PID }

while ($true) {
  $out = New-Object System.Collections.ArrayList
  try {
    $devs = @(Get-PnpDevice -ErrorAction SilentlyContinue | Where-Object {
      ($_.Class -eq 'Bluetooth' -and $_.InstanceId -like 'BTHLE\*') -or
      ($_.Class -eq 'System'    -and $_.InstanceId -like 'BTHENUM\*')
    })

    if ($devs.Count -gt 0) {
      $ids = @($devs | ForEach-Object { $_.InstanceId })

      $battMap = @{}
      foreach ($p in @(Get-PnpDeviceProperty -InstanceId $ids -KeyName $K_BATTERY -ErrorAction SilentlyContinue)) {
        if ($p -and $p.Type -ne 'Empty' -and $null -ne $p.Data) { $battMap[$p.InstanceId] = $p.Data }
      }

      $contMap = @{}
      foreach ($p in @(Get-PnpDeviceProperty -InstanceId $ids -KeyName $K_CONTAINER -ErrorAction SilentlyContinue)) {
        if ($p -and $null -ne $p.Data) { $contMap[$p.InstanceId] = "$($p.Data)" }
      }

      $svcMap = @{}
      foreach ($p in @(Get-PnpDeviceProperty -InstanceId $ids -KeyName $K_SERVICE -ErrorAction SilentlyContinue)) {
        if ($p -and $null -ne $p.Data) { $svcMap[$p.InstanceId] = "$($p.Data)" }
      }

      foreach ($d in $devs) {
        if (-not $battMap.ContainsKey($d.InstanceId)) { continue }
        $b = $battMap[$d.InstanceId]
        if ($null -eq $b) { continue }
        $n = 0
        if (-not [int]::TryParse("$b", [ref]$n)) { continue }
        if ($n -lt 0 -or $n -gt 100) { continue }

        $null = $out.Add([pscustomobject]@{
          name        = "$($d.FriendlyName)"
          instanceId  = "$($d.InstanceId)"
          containerId = $(if ($contMap.ContainsKey($d.InstanceId)) { $contMap[$d.InstanceId] } else { '' })
          service     = $(if ($svcMap.ContainsKey($d.InstanceId))  { $svcMap[$d.InstanceId] }  else { '' })
          class       = "$($d.Class)"
          battery     = $n
          status      = "$($d.Status)"
          present     = [bool]$d.Present
        })
      }
    }
  } catch {
    Emit @{ type = 'error'; message = "$($_.Exception.Message)" }
  }

  Emit @{ type = 'devices'; ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); devices = @($out) }
  Start-Sleep -Seconds $Interval
}
`;

/* ---------------- 归一化 / 归并 ---------------- */

const NOISE_PATTERNS = [
  /avantree|^bluetooth device|personal area network|rfcomm|enumerator|^microsoft /i,
  /hands-?free|免手操|avrcp|stereo|音频接收器|服务$|^service$/i,
];

const TYPE_RULES = [
  { type: 'headset', test: /headset|headphone|耳机|airpods|buds|speaker|音箱|audio|wh-|wf-|sound|bose|jbl|edifier|漫步者|hyperx|arctis|旋风黑鲨/i, svc: /bthhfenum|btha2dp|bthavrcp/i, cls: /media|audio/i },
  { type: 'mouse', test: /mouse|鼠标|mx master|mx anywhere|g pro|g502|g304|viper|deathadder|basilisk|zowie|lamzu|pulsar|vaxee|ninjutso|罗技鼠标|雷蛇|炼狱蝰蛇|毒蝰|巴塞利斯/i, cls: /^mouse$/i },
  { type: 'keyboard', test: /keyboard|键盘|keychron|nuphy|akko|hhkb|ducky|realforce|melgeek|iqunix|ganss|高斯|狼蛛|达尔优|迈从|珂芝|黑爵|杜伽|洛斐|御斧|kzzi|rk61|k\d{2}\s*(pro|max|ultra)?/i, cls: /^keyboard$/i },
  { type: 'gamepad', test: /controller|手柄|xbox|dualsense|dualshock|joy-?con|8bitdo|飞智|北通|盖世小鸡|墨将/i },
];

function classify(node) {
  const name = (node.name || '').toLowerCase();
  const svc = (node.service || '').toLowerCase();
  const cls = (node.class || '').toLowerCase();
  for (const rule of TYPE_RULES) {
    if (rule.cls && rule.cls.test(cls)) return rule.type;
    if (rule.svc && rule.svc.test(svc)) return rule.type;
    if (rule.test.test(name)) return rule.type;
  }
  if (/hidbth|hidclass/i.test(cls) || /hid/i.test(svc)) return 'hid';
  return 'other';
}

function cleanName(raw) {
  let n = (raw || '').trim();
  n = n.replace(/\s*(hands-?free ag audio|avrcp transport|stereo|服务|service)$/i, '');
  n = n.replace(/^bluetooth\s+/i, '');
  return n.trim() || raw || '未知设备';
}

function nameScore(raw) {
  const n = (raw || '').trim();
  if (!n) return -999;
  let s = 0;
  if (!NOISE_PATTERNS.some((re) => re.test(n))) s += 50;
  s -= Math.abs(n.length - 14) * 0.6;
  if (/[\u4e00-\u9fa5]/.test(n)) s += 4;
  s -= (n.match(/\s/g) || []).length * 1.5;
  return s;
}

function macOf(instanceId) {
  const m = /Dev_([0-9A-Z]{12})/i.exec(instanceId || '');
  if (m) return m[1].toUpperCase().match(/.{2}/g).join(':');
  const m2 = /([0-9A-F]{2}:){5}[0-9A-F]{2}/i.exec(instanceId || '');
  return m2 ? m2[0].toUpperCase() : '';
}

function groupNodes(nodes) {
  const groups = new Map();
  for (const n of nodes) {
    const mac = macOf(n.instanceId);
    const key = n.containerId || mac || n.instanceId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  }

  const devices = [];
  for (const [key, list] of groups) {
    // 同一容器下的节点：电量取众数（多节点通常同值）
    const counts = new Map();
    for (const n of list) counts.set(n.battery, (counts.get(n.battery) || 0) + 1);
    let battery = list[0].battery;
    let best = -1;
    for (const [val, c] of counts) if (c > best) { best = c; battery = val; }

    const bestNode = list.slice().sort((a, b) => nameScore(b.name) - nameScore(a.name))[0];
    const type = classify(bestNode) !== 'other'
      ? classify(bestNode)
      : (list.map(classify).find((t) => t !== 'other') || 'other');

    devices.push({
      id: key,
      name: cleanName(bestNode.name),
      rawName: bestNode.name,
      type,
      battery,
      connected: list.some((n) => /OK/i.test(n.status) && n.present !== false),
      mac: macOf(bestNode.instanceId),
      nodes: list.length,
    });
  }

  const TYPE_ORDER = { headset: 0, mouse: 1, keyboard: 2, gamepad: 3, hid: 4, other: 5 };
  devices.sort((a, b) => {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    return (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9) || a.name.localeCompare(b.name, 'zh-CN');
  });
  return devices;
}

/* ---------------- 演示模式数据 ---------------- */

const DEMO_SEED = [
  { id: 'demo-headset', name: 'WH-1000XM5', rawName: 'WH-1000XM5', type: 'headset', battery: 78, connected: true, mac: 'AC:80:0A:11:22:33', nodes: 3, transport: 'bluetooth' },
  { id: 'demo-mouse', name: 'MX Master 3S', rawName: 'MX Master 3S', type: 'mouse', battery: 46, connected: true, mac: 'D4:11:22:33:44:55', nodes: 1, transport: 'bluetooth' },
  { id: 'demo-keyboard', name: 'Keychron K3 Pro', rawName: 'Keychron K3 Pro', type: 'keyboard', battery: 91, connected: true, mac: 'E8:33:44:55:66:77', nodes: 1, transport: 'bluetooth' },
  { id: 'demo-g304', name: 'G304 Lightspeed Wireless Gaming Mouse', rawName: 'G304', type: 'mouse', battery: 90, charging: true, connected: true, mac: '', nodes: 0, transport: '2.4g', receiver: 'LIGHTSPEED Receiver', slot: 1 },
  { id: 'demo-pad', name: 'Xbox 兼容手柄 1', rawName: 'Xbox 兼容手柄 1', type: 'gamepad', battery: 64, connected: true, mac: '', nodes: 0, transport: 'xinput', slot: 1 },
];

/* ---------------- 采集器 ---------------- */

class Scanner {
  constructor(options = {}) {
    this.interval = options.interval || 5;
    this.demo = !!options.demo;
    this.onDevices = options.onDevices || (() => {});
    this.onStatus = options.onStatus || (() => {});
    this.proc = null;
    this.buffer = '';
    this.restartTimer = null;
    this.stopped = false;
    this.lastRaw = [];
    this.demoState = DEMO_SEED.map((d) => ({ ...d }));
    this.demoTimer = null;
    this.scriptPath = path.join(os.tmpdir(), 'bluebatt-monitor.ps1');
  }

  start() {
    this.stopped = false;
    if (this.demo) return this.startDemo();
    this.stopDemo();
    this.writeScript();
    this.spawnProc();
    return undefined;
  }

  writeScript() {
    try {
      fs.writeFileSync(this.scriptPath, '\uFEFF' + PS_SCRIPT, 'utf8');
    } catch (e) {
      this.onStatus({ state: 'error', message: '无法写入采集脚本: ' + e.message });
    }
  }

  spawnProc() {
    if (this.stopped) return;
    this.onStatus({ state: 'starting' });
    const ps = process.env.SystemRoot
      ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : 'powershell.exe';

    try {
      this.proc = spawn(ps, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-WindowStyle', 'Hidden', '-File', this.scriptPath, '-Interval', String(Math.max(2, this.interval)),
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      this.onStatus({ state: 'error', message: e.message });
      this.scheduleRestart();
      return;
    }

    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => this.handleLine(line));

    this.proc.stderr.on('data', (d) => {
      const text = d.toString().trim();
      if (text) this.onStatus({ state: 'warn', message: text.slice(0, 300) });
    });

    this.proc.on('exit', (code) => {
      this.proc = null;
      if (this.stopped) return;
      this.onStatus({ state: 'restarting', message: 'code ' + code });
      this.scheduleRestart();
    });
  }

  scheduleRestart() {
    if (this.restartTimer || this.stopped) return;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.spawnProc();
    }, 3000);
  }

  handleLine(line) {
    const text = line.trim();
    if (!text || text[0] !== '{') return;
    let msg;
    try { msg = JSON.parse(text); } catch { return; }

    if (msg.type === 'ready') {
      this.onStatus({ state: 'ready', message: '采集引擎已就绪' });
      return;
    }
    if (msg.type === 'error') {
      this.onStatus({ state: 'warn', message: msg.message || '采集异常' });
      return;
    }
    if (msg.type === 'devices') {
      const list = Array.isArray(msg.devices) ? msg.devices : (msg.devices ? [msg.devices] : []);
      this.lastRaw = list;
      if (list.length === 0 && this.lastRaw.length === 0) {
        // 正常空态
      }
      const devices = groupNodes(list);
      this.onDevices(devices, { raw: list, ts: msg.ts });
      this.onStatus({ state: 'ready', message: '监控中' });
    }
  }

  /* ---- 演示模式：可复现的假数据，用于无设备环境验证 UI ---- */
  startDemo() {
    if (this.demoTimer) return;
    this.onStatus({ state: 'ready', message: '演示模式（模拟数据）' });
    const tick = () => {
      this.demoState = this.demoState.map((d, i) => {
        let b = d.battery;
        if (b === null || b === undefined) return { ...d }; // 有线设备没有电量，不参与波动
        const drift = (Math.random() * 2 - 1.15) * (i % 2 === 0 ? 0.8 : 0.5);
        b = Math.max(3, Math.min(100, b + drift));
        return { ...d, battery: Math.round(b) };
      });
      this.onDevices(this.demoState.map((d) => ({ ...d })), { raw: [], ts: Date.now(), demo: true });
    };
    tick();
    this.demoTimer = setInterval(tick, Math.max(3, this.interval) * 1000 * 2);
  }

  stopDemo() {
    if (this.demoTimer) { clearInterval(this.demoTimer); this.demoTimer = null; }
  }

  setIntervalSec(sec) {
    this.interval = sec;
    if (this.demo) return;
    this.restart();
  }

  setDemo(on) {
    this.demo = !!on;
    this.stop();
    this.start();
  }

  restart() {
    this.stop();
    this.start();
  }

  stop() {
    this.stopped = true;
    this.stopDemo();
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    if (this.proc) {
      try { this.proc.kill(); } catch {}
      this.proc = null;
    }
  }
}

module.exports = { Scanner, groupNodes, classify, cleanName };
