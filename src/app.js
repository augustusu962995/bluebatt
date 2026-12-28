'use strict';

const api = window.bluebatt;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const TYPE_NAME = { headset: '耳机', mouse: '鼠标', keyboard: '键盘', gamepad: '手柄', hid: '外设', other: '设备' };
const TYPE_ICON = {
  headset: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 14.5v-2.5a8 8 0 0 1 16 0v2.5"/><rect x="2.6" y="13.6" width="4.2" height="6.8" rx="1.8"/><rect x="17.2" y="13.6" width="4.2" height="6.8" rx="1.8"/></svg>',
  mouse: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="7.2" y="2.6" width="9.6" height="18.8" rx="4.8"/><path d="M12 6.4v3.8"/></svg>',
  keyboard: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="2.6" y="6.2" width="18.8" height="11.6" rx="2.6"/><path d="M6.4 10h.01M9.8 10h.01M13.2 10h.01M16.6 10h.01M8 14h8"/></svg>',
  gamepad: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M7.2 7h9.6a5 5 0 0 1 4.6 7l-1.3 3a2.4 2.4 0 0 1-4.3.1L14.2 15H9.8l-1.6 2.1a2.4 2.4 0 0 1-4.3-.1l-1.3-3A5 5 0 0 1 7.2 7Z"/><path d="M8.6 11v2.2M7.5 12.1h2.2"/><circle cx="15.8" cy="12" r=".95" fill="currentColor" stroke="none"/></svg>',
  hid: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3.4M12 17.8v3.4M2.8 12h3.4M17.8 12h3.4"/></svg>',
  other: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M8 7h9l4 5-4 5H8l-4-5 4-5Z"/></svg>',
};
const SERIES_COLORS = ['#0067c0', '#16a34a', '#d97706', '#7c3aed', '#dc2626', '#0891b2'];
const DPI_DEFAULT_LEVELS = [400, 800, 1600, 3200, 6400];

// 轻量应用内提示（DPI 写入反馈等），无需预置 DOM/CSS
let __toastTimer = null;
function toast(msg, kind = 'ok') {
  let el = document.getElementById('bb-inline-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'bb-inline-toast';
    el.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:9999;'
      + 'padding:10px 18px;border-radius:10px;font-size:13px;font-weight:500;color:#fff;'
      + 'background:rgba(20,20,26,.94);box-shadow:0 8px 30px rgba(0,0,0,.35);'
      + 'border:1px solid rgba(255,255,255,.12);transition:opacity .25s;pointer-events:none;max-width:80vw;text-align:center';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.borderColor = kind === 'warn' ? 'rgba(245,158,11,.7)' : 'rgba(34,197,94,.7)';
  el.style.opacity = '1';
  clearTimeout(__toastTimer);
  __toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2200);
}

// 取某鼠标的 DPI 配置（缺省给默认档位）
// 支持硬件 DPI 的设备：当前档优先由真实硬件值决定（profile.hw 是最近一次写入成功的回读值）
function dpiProfile(id, device) {
  const all = state.settings.dpiProfiles || {};
  const p = all[id];
  const levels = (p && Array.isArray(p.levels) && p.levels.length) ? [...p.levels] : [...DPI_DEFAULT_LEVELS];
  let current = p ? (p.current | 0) : 2;
  const hw = (p && p.hw) || (device && device.hardwareDpi) || null;
  if (device && device.supportsDpi && hw) {
    let best = -1, bestDiff = Infinity;
    levels.forEach((v, i) => { const diff = Math.abs(v - hw); if (diff < bestDiff) { bestDiff = diff; best = i; } });
    if (best >= 0) current = best;
  }
  current = Math.min(Math.max(0, current), levels.length - 1);
  return { levels, current, hw: (p && p.hw) || null };
}

// 保存 DPI 配置到 settings（走通用 setSettings IPC）
async function saveDpiProfile(id, profile) {
  const all = { ...(state.settings.dpiProfiles || {}) };
  all[id] = profile;
  state.settings.dpiProfiles = all;
  try { await api.setSettings({ dpiProfiles: all }); } catch (e) { console.warn('保存DPI失败', e); }
}

// 应用某个 DPI 值：支持硬件的设备先写硬件，成功后记入配置并刷新界面
async function applyDpi(id, value, device) {
  if (device && device.supportsDpi && api.setDpi) {
    try {
      const r = await api.setDpi(id, value);
      if (r && r.ok) {
        const p = dpiProfile(id, device);
        p.current = Math.max(0, p.levels.indexOf(value));
        p.hw = r.dpi || value; // 记下硬件回读值，作为 active 优先依据
        await saveDpiProfile(id, p);
        renderDevices();
        toast(r.message || `已设为 ${value} DPI`, 'ok');
        return;
      }
      toast((r && r.message) || '写入 DPI 失败', 'warn');
      return;
    } catch (e) {
      toast('写入 DPI 失败：' + e.message, 'warn');
      return;
    }
  }
  // 不支持硬件的鼠标：仅记录软件档位
  const p = dpiProfile(id, device);
  p.current = Math.max(0, p.levels.indexOf(value));
  await saveDpiProfile(id, p);
  renderDevices();
}

// 渲染鼠标卡片的 DPI 档位条
function dpiBarHtml(d) {
  const p = dpiProfile(d.id, d);
  const hwTag = d.supportsDpi ? '<span class="dpi-hw" title="支持真机写入硬件 DPI">硬件</span>' : '<span class="dpi-sw" title="仅软件记录，用鼠标按键切换">软件</span>';
  const levels = p.levels.map((v, i) => `
    <span class="dpi-chip ${i === p.current ? 'active' : ''}" data-dpi-idx="${i}" data-dev="${esc(d.id)}" title="点击设为当前档">
      ${esc(v)}
      <button class="dpi-del" data-dpi-del="${i}" data-dev="${esc(d.id)}" title="删除此档位" aria-label="删除档位">×</button>
    </span>`).join('');
  const hwLine = (d.supportsDpi && d.hardwareDpi) ? `<span class="dpi-current">当前 ${d.hardwareDpi}</span>` : '';
  return `<div class="dpi-bar" data-dpi-dev="${esc(d.id)}">
    <span class="dpi-label">DPI ${hwTag}</span>
    <div class="dpi-chips">${levels}</div>
    <button class="dpi-add" data-dpi-add="${esc(d.id)}" title="新增档位" aria-label="新增档位">+</button>
    ${hwLine}
  </div>`;
}

let state = {
  settings: {},
  devices: [],
  status: { state: 'starting', message: '' },
  lastUpdate: 0,
  api: { running: false, port: 0, baseUrl: '' },
  g24: { ok: false, message: '未启用' },
  rtss: { running: false, ok: false, message: '未检测' },
  voicePacks: ['default'],
  version: '1.1.0',
  dataDir: '',
};

let histDevice = 'all';
let histMode = 'preset';
let histHours = 24;
let histFrom = 0;
let histTo = 0;
let histData = null;

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const pad2 = (n) => String(n).padStart(2, '0');

function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function fmtClock(ts) {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 卡片名称原地编辑：回车保存，Esc 取消，留空恢复原厂名 */
function beginRename(id, nameEl) {
  if (!nameEl || !nameEl.parentNode) return;
  if (document.querySelector('.dc-name-input')) return; // 同一时间只允许一个编辑框
  const old = nameEl.textContent;
  const input = document.createElement('input');
  input.className = 'dc-name-input';
  input.value = old;
  input.maxLength = 40;
  input.spellcheck = false;
  nameEl.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  // 把 input 换回文本 span（可指定显示内容）
  const restore = (text) => {
    const span = document.createElement('span');
    span.className = 'dc-name';
    span.title = text;
    span.textContent = text;
    if (input.parentNode) input.replaceWith(span);
    else if (nameEl.parentNode) nameEl.parentNode.appendChild(span);
  };
  const finish = async (save) => {
    if (done) return;
    done = true;
    const val = input.value.replace(/\s+/g, ' ').trim();
    if (!save || val === old) {
      restore(old);
      return;
    }
    // 先把输入框收起（显示新名字），移除 .dc-name-input，
    // 这样后续 state 广播触发的 renderDevices 不会被上面的保护逻辑跳过。
    // 留空保存 = 恢复原厂名，先显示原名避免短暂空白，重绘后自然回到原厂名。
    restore(val || old);
    try {
      await api.renameDevice(id, val);
    } catch {
      restore(old); // 保存失败 → 回滚显示原名
      renderDevices();
    }
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
}

function hasPct(b) { return b !== null && b !== undefined && !Number.isNaN(b); }
function levelClass(b) { return !hasPct(b) ? 'na' : b <= 20 ? 'low' : b <= 40 ? 'mid' : ''; }
function levelKey(b) { return !hasPct(b) ? 'na' : b <= 20 ? 'low' : b <= 40 ? 'mid' : 'good'; }

function setDevSub(count, online) {
  const el = $('#devSub');
  if (!el) return;
  el.textContent = count
    ? `已连接 ${online} 台 · 最后更新 ${fmtTime(state.lastUpdate)} · ${state.settings.demoMode ? '演示数据' : '实时读取'}`
    : '等待设备接入 · 支持蓝牙与罗技 2.4G';
}

/* ------------------------------------------------------------------ */
/* 主题                                                                */
/* ------------------------------------------------------------------ */

function applyThemeClass(theme) {
  document.body.className = 'theme-' + (theme || 'classic');
  const meta = { classic: '经典主题', cyberpunk: '赛博朋克', aurora: '梦幻极光' };
  $('#sideMeta').textContent = `v${state.version} · ${meta[theme] || '经典主题'}`;
  $$('#themeGrid .theme-card').forEach((c) => c.classList.toggle('active', c.dataset.theme === theme));
}

/* ------------------------------------------------------------------ */
/* 导航                                                                */
/* ------------------------------------------------------------------ */

const VIEW_TITLE = { devices: '设备', history: '历史电量', settings: '设置', about: '关于' };

function switchView(view) {
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + view));
  $('#tbTitle').textContent = VIEW_TITLE[view] || 'BlueBatt';
  $('#pages').scrollTop = 0;
  if (view === 'history') loadHistory();
  if (view === 'about') renderAbout();
}

$$('.nav-item').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));

/* ------------------------------------------------------------------ */
/* 设备页                                                              */
/* ------------------------------------------------------------------ */

function renderDevices() {
  // 正在原地改名时跳过整表重绘：扫描周期（默认 10 秒）会把 <input> 一起销毁，
  // 导致编辑框突然消失、输入内容丢失。改名结束后由 finish() 主动恢复并触发重绘。
  if (document.querySelector('.dc-name-input')) return;

  const devices = state.devices || [];
  const online = devices.filter((d) => d.connected !== false);
  const list = online.length ? online : devices;

  $('#navCount').textContent = String(list.length);

  const grid = $('#deviceGrid');
  const empty = $('#emptyState');
  const solid = state.settings.iconStyle === 'solid' ? ' solid' : '';

  if (!list.length) {
    grid.innerHTML = '';
    grid.style.display = 'none';
    empty.hidden = false;
  } else {
    grid.style.display = '';
    empty.hidden = true;
    grid.innerHTML = list.map((d, i) => {
      const primary = i === 0 && d.primary !== false;
      const radio = d.transport === '2.4g' ? '2.4G' : d.transport === 'xinput' ? 'XInput' : '蓝牙';
      // 品牌型号识别：未手动命名时，卡片主标题用识别出的规范型号名，
      // 原始蓝牙/PnP 名保留在 title 和 meta 里，随时可查
      const custom = state.settings.customNames && state.settings.customNames[d.id];
      const ident = d.identity;
      const shownName = (!custom && ident && ident.display) ? ident.display : d.name;
      const identTag = ident && !custom
        ? `<span class="dc-brand" title="${esc(ident.brandEn || ident.brandCn || '')}">${esc(ident.brandCn || ident.brand)}</span>` : '';
      return `
      <div class="device-card ${d.connected === false ? 'offline' : ''}">
        <div class="dc-top">
          <div class="dev-icon t-${esc(d.type)}${solid}">${TYPE_ICON[d.type] || TYPE_ICON.other}</div>
          <div class="dc-name-wrap">
            <div class="dc-name-row">
              <span class="dc-name" title="${esc(d.originalName || d.name)}">${esc(shownName)}</span>
              ${identTag}
              ${primary ? '<span class="dc-primary">主设备</span>' : ''}
              <button class="dc-art ${state.settings.customArt && state.settings.customArt[d.id] ? 'has-custom' : ''}" data-art="${esc(d.id)}" title="上传/更换海报图（自动抠图）" aria-label="更换海报">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.4"/><circle cx="8.5" cy="9" r="1.6"/><path d="m4 17 5-5 4 4 3-3 4 4"/></svg>
              </button>
              <button class="dc-edit" data-id="${esc(d.id)}" title="重命名（留空恢复原名）" aria-label="重命名">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
              </button>
            </div>
            <div class="dc-meta">
              <span>${TYPE_NAME[d.type] || '设备'}</span>
              <i class="sep"></i>
              <span>${d.sleeping ? '休眠中' : d.connected === false ? '未连接' : '已连接'}</span>
              ${d.nodes > 1 ? `<i class="sep"></i><span>${d.nodes} 节点</span>` : ''}
              ${(!custom && ident && ident.display && d.name && ident.display !== d.name) ? `<i class="sep"></i><span title="系统报告的设备名">原名: ${esc(d.name.slice(0, 26))}</span>` : ''}
            </div>
          </div>
          <div class="dc-pct ${levelClass(d.battery)}">${hasPct(d.battery) ? `${d.battery}<span style="font-size:12.5px;font-weight:500">%</span>` : `<span class="dc-na">${d.wired ? '有线' : '无线'}</span>`}</div>
        </div>
        <div class="dc-bar"><i class="bar-${levelKey(d.battery)}" style="width:${hasPct(d.battery) ? Math.max(2, d.battery) : 0}%"></i></div>
        <div class="dc-foot">
          <span class="dc-tag ${d.charging ? 'charge' : d.sleeping || d.connected === false ? 'offline' : 'radio'}">
            ${d.charging ? '⚡ 充电中' : !hasPct(d.battery) ? (d.wired ? '有线连接' : '无线连接') : d.sleeping ? '休眠 · 上次读数' : d.connected === false ? '离线' : radio}
          </span>
          <span class="dc-spark">${d.mac ? esc(d.mac) : d.receiver ? esc(d.receiver) + ' · 槽位 ' + d.slot : d.wired ? 'USB 有线 · 不报告电池' : d.reported === false ? '无线 · 接收器未上报电量' : d.batteryLevel ? '电量档位 ' + esc(d.batteryLevel) : '更新于 ' + fmtTime(state.lastUpdate)}</span>
        </div>
        ${d.type === 'mouse' ? dpiBarHtml(d) : ''}
      </div>`;
    }).join('');
  }

  const count = list.length;
  $('#statCount').textContent = String(count);
  const types = [...new Set(list.map((d) => TYPE_NAME[d.type] || '设备'))];
  $('#statTypes').textContent = count ? types.join(' · ') : '等待设备接入';

  if (count) {
    const withPct = list.filter((d) => hasPct(d.battery));
    if (withPct.length) {
      const avg = Math.round(withPct.reduce((s, d) => s + d.battery, 0) / withPct.length);
      $('#statAvg').innerHTML = `${avg}<small>%</small>`;
      const minDev = withPct.slice().sort((a, b) => a.battery - b.battery)[0];
      $('#statMin').innerHTML = `${minDev.battery}<small>%</small>`;
      $('#statMinHint').textContent = minDev.name;
      $('#statAvgHint').textContent =
        withPct.length === count ? `${count} 台设备平均` : `${withPct.length} 台可读电量设备平均`;
    } else {
      $('#statAvg').textContent = '--';
      $('#statMin').textContent = '--';
      $('#statAvgHint').textContent = '当前设备均不报告电量';
      $('#statMinHint').textContent = '—';
    }
  } else {
    $('#statAvg').textContent = '--';
    $('#statMin').textContent = '--';
    $('#statAvgHint').textContent = '仅统计已连接设备';
    $('#statMinHint').textContent = '—';
  }

  setDevSub(count, online.length);

  $('#btnDemo').textContent = state.settings.demoMode ? '退出演示' : '演示模式';
  $('#btnWidget').textContent = state.settings.widgetEnabled ? '关闭悬浮窗' : '桌面悬浮窗';

  const notice = $('#notice');
  if (state.settings.demoMode) {
    notice.hidden = false;
    notice.innerHTML = '<b>演示模式已开启。</b> 当前显示的是模拟数据，用于在没有设备时预览界面。关闭后立即恢复真实读取。';
  } else if (state.status && state.status.state === 'warn' && state.status.message) {
    notice.hidden = false;
    notice.innerHTML = `<b>采集提示：</b> ${esc(String(state.status.message).slice(0, 180))}`;
  } else {
    notice.hidden = true;
  }

  renderVoiceDevices();
}

/* ------------------------------------------------------------------ */
/* 引擎状态                                                            */
/* ------------------------------------------------------------------ */

function renderEngine() {
  const pill = $('#enginePill');
  const text = $('#engineText');
  const st = (state.status && state.status.state) || 'starting';
  const map = {
    ready: ['', '监控中'],
    starting: ['busy', '启动中'],
    restarting: ['warn', '重连中'],
    warn: ['warn', '采集提示'],
    error: ['err', '异常'],
  };
  const [cls, label] = map[st] || ['busy', '运行中'];
  pill.className = 'engine-pill ' + cls;
  text.textContent = label;
}

/* ------------------------------------------------------------------ */
/* 历史                                                                */
/* ------------------------------------------------------------------ */

async function loadHistory() {
  try {
    const devs = await api.historyDevices();
    renderHistChips(devs || []);
  } catch { renderHistChips([]); }

  try {
    const q = histMode === 'custom'
      ? { deviceId: histDevice, from: histFrom, to: histTo }
      : { deviceId: histDevice, hours: histHours };
    histData = await api.queryHistory(q);
  } catch { histData = { points: [], series: [] }; }

  drawChart();
  renderPrediction();
}

function renderHistChips(devs) {
  const box = $('#histDevices');
  const chips = [{ id: 'all', name: '全部设备' }, ...devs.map((d) => ({ id: d.id, name: d.name }))];
  if (!chips.some((c) => c.id === histDevice)) histDevice = 'all';
  box.innerHTML = chips.map((c) => `
    <button class="chip ${c.id === histDevice ? 'active' : ''}" data-id="${esc(c.id)}">
      ${esc(c.name)}
    </button>`).join('');
  $$('.chip', box).forEach((b) => b.addEventListener('click', () => {
    histDevice = b.dataset.id;
    $$('.chip', box).forEach((x) => x.classList.toggle('active', x === b));
    loadHistory();
  }));
}

function seriesFromData(data) {
  if (!data) return [];
  if (Array.isArray(data.series)) {
    return data.series
      .filter((s) => s.points && s.points.length)
      .map((s, i) => ({ id: s.id, name: (s.meta && s.meta.name) || s.id, points: s.points, color: SERIES_COLORS[i % SERIES_COLORS.length] }));
  }
  if (data.points && data.points.length) {
    return [{ id: data.deviceId, name: (data.meta && data.meta.name) || '设备', points: data.points, color: SERIES_COLORS[0] }];
  }
  return [];
}

function drawChart() {
  const svg = $('#chart');
  const W = 900, H = 268;
  const padL = 36, padR = 16, padT = 14, padB = 28;
  const iw = W - padL - padR, ih = H - padT - padB;

  const series = seriesFromData(histData);
  const now = Date.now();
  const from = histData && histData.from ? histData.from : now - histHours * 3600 * 1000;
  const to = histData && histData.to ? histData.to : now;
  const spanMs = Math.max(60000, to - from);

  const allValues = series.flatMap((s) => s.points.filter((p) => p.t >= from).map((p) => p.b));
  let yMin = 0;
  if (allValues.length) {
    const dataMin = Math.min(...allValues);
    yMin = Math.min(90, Math.max(0, Math.floor((dataMin - 6) / 10) * 10));
  }
  const yMax = 100;
  const ySpan = yMax - yMin || 100;

  const x = (t) => padL + ((t - from) / spanMs) * iw;
  const y = (b) => padT + (1 - (b - yMin) / ySpan) * ih;

  let defs = '';
  let body = '';

  const yTicks = 4;
  for (let i = 0; i <= yTicks; i++) {
    const v = yMin + (ySpan * i) / yTicks;
    const yy = y(v);
    body += `<line class="grid-line" x1="${padL}" y1="${yy.toFixed(1)}" x2="${W - padR}" y2="${yy.toFixed(1)}" />`;
    body += `<text class="axis-label" x="${padL - 9}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end">${Math.round(v)}</text>`;
  }

  const ticks = 4;
  const longRange = spanMs > 3 * 24 * 3600 * 1000;
  for (let i = 0; i <= ticks; i++) {
    const t = from + (spanMs * i) / ticks;
    let label;
    if (longRange) {
      const d = new Date(t);
      label = `${d.getMonth() + 1}/${d.getDate()}`;
    } else {
      label = i === ticks && histMode !== 'custom' ? '现在' : fmtClock(t);
    }
    const anchor = i === 0 ? 'start' : i === ticks ? 'end' : 'middle';
    body += `<text class="axis-label" x="${x(t).toFixed(1)}" y="${H - 8}" text-anchor="${anchor}">${label}</text>`;
  }

  series.forEach((s, si) => {
    const pts = s.points.filter((p) => p.t >= from && p.t <= to).sort((a, b) => a.t - b.t);
    if (pts.length < 1) return;

    const gid = `g${si}`;
    defs += `<linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${s.color}" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="${s.color}" stop-opacity="0"/>
    </linearGradient>`;

    let d = '';
    pts.forEach((p, i) => {
      d += (i === 0 ? 'M' : 'L') + x(p.t).toFixed(1) + ',' + y(p.b).toFixed(1) + ' ';
    });

    if (pts.length > 1 && si === 0) {
      const area = d + `L${x(pts[pts.length - 1].t).toFixed(1)},${(padT + ih).toFixed(1)} L${x(pts[0].t).toFixed(1)},${(padT + ih).toFixed(1)} Z`;
      body += `<path class="series-area" d="${area}" fill="url(#${gid})" />`;
    }
    body += `<path class="series-line" d="${d}" stroke="${s.color}" ${si > 0 ? 'stroke-opacity="0.72"' : ''} />`;

    const last = pts[pts.length - 1];
    body += `<circle class="dot" cx="${x(last.t).toFixed(1)}" cy="${y(last.b).toFixed(1)}" r="3.6" fill="${s.color}" />`;
  });

  if (!series.length) {
    body += `<text x="${W / 2}" y="${H / 2 - 6}" text-anchor="middle" class="axis-label" font-size="13">暂无历史数据</text>`;
    body += `<text x="${W / 2}" y="${H / 2 + 16}" text-anchor="middle" class="axis-label" font-size="11.5">保持程序运行，电量变化会自动记录</text>`;
  }

  svg.innerHTML = `<defs>${defs}</defs>${body}`;

  $('#chartLegend').innerHTML = series.slice(0, 6).map((s) =>
    `<span class="lg"><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('');

  let rangeText;
  if (histMode === 'custom') {
    const d1 = new Date(from), d2 = new Date(to);
    rangeText = `${d1.getMonth() + 1}/${d1.getDate()} ${fmtClock(from)} — ${d2.getMonth() + 1}/${d2.getDate()} ${fmtClock(to)}`;
  } else {
    rangeText = histHours === 1 ? '最近 1 小时'
      : histHours === 24 ? '最近 24 小时'
      : histHours === 168 ? '最近 7 天' : '最近 30 天';
  }
  $('#chartTitle').textContent = histDevice === 'all' ? '全部设备' : (series[0] ? series[0].name : '设备');
  $('#chartSub').textContent = rangeText;

  const all = series.flatMap((s) => s.points.filter((p) => p.t >= from));
  if (all.length) {
    const bs = all.map((p) => p.b);
    const max = Math.max(...bs), min = Math.min(...bs);
    const avg = Math.round(bs.reduce((a, b) => a + b, 0) / bs.length);
    $('#chartStats').innerHTML = `
      <div class="cs-item">最高电量<b>${max}%</b></div>
      <div class="cs-item">最低电量<b>${min}%</b></div>
      <div class="cs-item">平均电量<b>${avg}%</b></div>
      <div class="cs-item">采样点<b>${all.length}</b></div>
      <div class="cs-item">曲线<b>${series.length}</b></div>`;
  } else {
    $('#chartStats').innerHTML = '<div class="cs-item">暂无样本<b>—</b></div>';
  }

  attachHover(svg, series, from, to, x, y, padL, W, padR, padT, ih);
}

function attachHover(svg, series, from, to, x, y, padL, W, padR, padT, ih) {
  const tip = $('#chartTip');
  if (!series.length) { tip.style.display = 'none'; return; }
  const spanMs = Math.max(60000, to - from);

  let hoverLine = null;

  const onMove = (e) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * 900;
    if (relX < padL - 6 || relX > W - padR + 6) {
      tip.style.display = 'none';
      if (hoverLine) { hoverLine.remove(); hoverLine = null; }
      return;
    }

    const t = from + ((relX - padL) / (W - padL - padR)) * spanMs;

    let best = null;
    for (const s of series) {
      for (const p of s.points) {
        if (!best || Math.abs(p.t - t) < Math.abs(best.p.t - t)) best = { p, s };
      }
    }
    if (!best) return;

    if (!hoverLine) {
      hoverLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      hoverLine.setAttribute('class', 'hover-line');
      svg.appendChild(hoverLine);
    }
    const px = x(best.p.t);
    hoverLine.setAttribute('x1', px);
    hoverLine.setAttribute('x2', px);
    hoverLine.setAttribute('y1', padT);
    hoverLine.setAttribute('y2', padT + ih);

    const d = new Date(best.p.t);
    tip.innerHTML = `${esc(best.s.name)} · ${best.p.b}%<br><span style="opacity:.65">${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${fmtClock(best.p.t)}</span>`;
    tip.style.display = 'block';
    tip.style.left = ((px / 900) * rect.width) + 'px';
    tip.style.top = ((y(best.p.b) / 268) * rect.height) + 'px';
  };

  svg.addEventListener('mousemove', onMove);
  svg.addEventListener('mouseleave', () => {
    tip.style.display = 'none';
    if (hoverLine) { hoverLine.remove(); hoverLine = null; }
  });
}

/* ---------------------------- 续航预测 ---------------------------- */

function predictOne(points, currentBattery, charging) {
  if (charging) return { state: 'charging' };
  if (!points || points.length < 4) return { state: 'nodata' };

  const now = Date.now();
  const winStart = now - 6 * 3600 * 1000;
  const seg = points.filter((p) => p.t >= winStart && p.t <= now).sort((a, b) => a.t - b.t);
  if (seg.length < 4) return { state: 'nodata' };

  const first = seg[0], last = seg[seg.length - 1];
  const hours = (last.t - first.t) / 3600000;
  if (hours < 0.25) return { state: 'nodata' };

  const drop = first.b - last.b;
  if (drop <= 0.4) return { state: 'stable', rate: 0 };

  const rate = drop / hours;         // %/小时
  const remainH = Math.max(0, currentBattery / rate);
  return { state: 'ok', rate: -rate, remainH, hours };
}

function fmtDuration(h) {
  if (!Number.isFinite(h) || h <= 0) return '—';
  if (h >= 48) return `${Math.round(h / 24)} 天`;
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return hh + ' 小时' + (mm ? ' ' + mm + ' 分' : '');
}

function renderPrediction() {
  const grid = $('#predGrid');
  const badge = $('#predBadge');
  const series = seriesFromData(histData);
  if (!series.length) {
    badge.textContent = '暂无数据';
    grid.innerHTML = '<div class="vd-empty">需要至少几小时的历史数据才能估算续航。</div>';
    return;
  }

  const devMap = new Map((state.devices || []).map((d) => [d.id, d]));
  let okCount = 0;

  grid.innerHTML = series.slice(0, 6).map((s) => {
    const dev = devMap.get(s.id);
    const battery = dev ? dev.battery : (s.points.length ? s.points[s.points.length - 1].b : 0);
    const charging = !!(dev && dev.charging);
    const r = predictOne(s.points, battery, charging);

    if (r.state === 'ok') {
      okCount++;
      const eta = new Date(Date.now() + r.remainH * 3600 * 1000);
      return `<div class="pred-item">
        <div class="pred-name">${esc(s.name)}</div>
        <div class="pred-val">${fmtDuration(r.remainH)}</div>
        <div class="pred-sub">${r.rate.toFixed(1)}%/h · 约 ${pad2(eta.getHours())}:${pad2(eta.getMinutes())} 耗尽</div>
      </div>`;
    }
    if (r.state === 'charging') {
      return `<div class="pred-item"><div class="pred-name">${esc(s.name)}</div>
        <div class="pred-val">充电中</div><div class="pred-sub">充满后重新估算</div></div>`;
    }
    if (r.state === 'stable') {
      return `<div class="pred-item"><div class="pred-name">${esc(s.name)}</div>
        <div class="pred-val">几乎不掉电</div><div class="pred-sub">最近 6 小时无明显放电</div></div>`;
    }
    return `<div class="pred-item"><div class="pred-name">${esc(s.name)}</div>
      <div class="pred-val">数据不足</div><div class="pred-sub">继续运行一段时间后可用</div></div>`;
  }).join('');

  badge.textContent = okCount ? `${okCount} 台可预测` : '数据积累中';
}

/* ------------------------------------------------------------------ */
/* 设置                                                                */
/* ------------------------------------------------------------------ */

const bindSwitch = (id, key) => {
  const el = $(id);
  if (!el) return;
  el.addEventListener('click', () => api.setSettings({ [key]: !state.settings[key] }));
};

const bindSelect = (id, key, cast = (v) => v) => {
  const el = $(id);
  if (!el) return;
  el.addEventListener('change', () => api.setSettings({ [key]: cast(el.value) }));
};

/** 数字输入：失焦/回车时取整并夹到 [min,max]，回写输入框避免留空 */
const bindNumber = (id, key, min, max, fallback) => {
  const el = $(id);
  if (!el) return;
  const commit = () => {
    let v = Number(el.value);
    if (!Number.isFinite(v)) v = fallback;
    v = Math.round(Math.min(max, Math.max(min, v)));
    el.value = String(v);
    if (v !== state.settings[key]) api.setSettings({ [key]: v });
  };
  el.addEventListener('change', commit);
  el.addEventListener('blur', commit);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      el.blur();
    }
  });
};

/** 快捷预设 chip 组：点击写入设置并高亮，输入框改动后同步高亮状态 */
const bindPresets = (containerId, key, syncInput) => {
  const box = $(containerId);
  if (!box) return;
  const paint = (val) => {
    box.querySelectorAll('.chip').forEach((c) => {
      c.classList.toggle('active', Number(c.dataset.v) === Number(val));
    });
  };
  box.querySelectorAll('.chip').forEach((c) => {
    c.addEventListener('click', () => {
      const v = Number(c.dataset.v);
      api.setSettings({ [key]: v });
      if (syncInput) syncInput(v);
      paint(v);
    });
  });
  // 暴露给 syncSettings 调用，输入框手填时也同步 chip 高亮
  box.dataset.bindKey = key;
  state._presetPainters = state._presetPainters || {};
  state._presetPainters[key] = paint;
};

function syncSettings() {
  const s = state.settings;
  const on = (id, val) => { const el = $(id); if (el) el.classList.toggle('on', !!val); };

  applyThemeClass(s.theme);

  on('#swStartup', s.startup);
  on('#swAutoHidden', s.autoStartHidden);
  on('#swStartupSummary', s.startupSummary);
  on('#swCloseTray', s.closeToTray);
  on('#swMinTray', s.minimizeToTray);
  on('#swNotify', s.notifyEnabled);
  on('#swVoice', s.voiceEnabled);
  on('#swVoiceRotate', s.voiceRotate);
  on('#swApi', s.apiEnabled);
  on('#swOsd', s.osdEnabled);
  on('#swAida', s.aida64Enabled);
  on('#swRtss', s.rtssEnabled);
  on('#swG24', s.g24Enabled);
  on('#swAutoArt', s.autoFindArt !== false);
  on('#swAutoIdentify', s.autoIdentify !== false);
  on('#swWidget', s.widgetEnabled);
  on('#swWidgetClick', s.widgetClickThrough);
  on('#swWidgetDesktop', s.widgetDesktopOnly);

  if ($('#numInterval')) $('#numInterval').value = String(s.interval);
  if ($('#numAlertRepeat')) $('#numAlertRepeat').value = String(s.alertRepeatMinutes ?? 0);
  if (state._presetPainters) {
    if (state._presetPainters.interval) state._presetPainters.interval(s.interval);
    if (state._presetPainters.alertRepeatMinutes) state._presetPainters.alertRepeatMinutes(s.alertRepeatMinutes ?? 0);
  }
  if ($('#selNotifyMode')) $('#selNotifyMode').value = s.notifyMode;
  if ($('#selApiScope')) $('#selApiScope').value = s.apiExportAll ? 'all' : 'primary';
  if ($('#numPort')) $('#numPort').value = String(s.apiPort);
  if ($('#selTrayStyle')) $('#selTrayStyle').value = s.trayStyle || 'battery';
  if ($('#selIconStyle')) $('#selIconStyle').value = s.iconStyle || 'line';
  if ($('#selWidgetScale')) $('#selWidgetScale').value = s.widgetScale || 'm';
  if ($('#inpThresholds')) $('#inpThresholds').value = (s.voiceThresholds || []).join(',');

  if ($('#rngVolume')) { $('#rngVolume').value = String(s.voiceVolume); $('#valVolume').textContent = s.voiceVolume + '%'; }
  if ($('#rngWidgetOpacity')) {
    const v = Math.round((s.widgetOpacity ?? 0.92) * 100);
    $('#rngWidgetOpacity').value = String(v);
    $('#valWidgetOpacity').textContent = v + '%';
  }

  if ($('#btnDemo')) $('#btnDemo').textContent = s.demoMode ? '退出演示' : '演示模式';
  if ($('#btnWidget')) $('#btnWidget').textContent = s.widgetEnabled ? '关闭悬浮窗' : '桌面悬浮窗';

  renderApiBox();
  renderG24();
  renderRtss();
  renderVoicePacks();
  if ($('#dataDirPath')) $('#dataDirPath').textContent = state.dataDir || '—';
}

function renderApiBox() {
  const a = state.api || {};
  const url = a.running ? `http://127.0.0.1:${a.port}` : '未启用';
  if ($('#apiUrl')) $('#apiUrl').textContent = url;
  const st = $('#apiStatus');
  if (st) {
    st.className = 'status' + (a.running ? '' : ' off');
    st.innerHTML = `<i>●</i> ${a.running ? '运行中' : '已停止'}`;
  }
  if ($('#fileBridge') && state.dataDir) $('#fileBridge').textContent = state.dataDir + '\\public';
  if ($('#abApi')) $('#abApi').textContent = a.running ? url + '/api/v1/status' : '未启用';
}

function renderG24() {
  const g = state.g24 || {};
  const el = $('#g24Status');
  if (!el) return;
  const off = !state.settings.g24Enabled;
  el.textContent = off ? '已关闭' : (g.message || '扫描中…');
  el.style.color = off ? '' : (g.ok ? '' : 'var(--mid)');
}

function renderRtss() {
  const r = state.rtss || {};
  const el = $('#rtssStatus');
  if (!el) return;
  if (!state.settings.rtssEnabled) {
    el.textContent = '需要安装并运行 RivaTuner Statistics Server';
    el.style.color = '';
  } else {
    el.textContent = r.message || '等待 RTSS';
    el.style.color = r.ok ? 'var(--good)' : 'var(--mid)';
  }
}

let voicePacksLoaded = false;
/** 语音包显示名：去掉 1-/2- 序号前缀，让下拉框更易读（value 仍用原始包名） */
function packLabel(p) {
  if (p === 'default') return '默认语音（系统 TTS）';
  return String(p).replace(/^\d+[-_.、\s]*/, '');
}
function renderVoicePacks() {
  const sel = $('#selVoicePack');
  if (!sel) return;
  const packs = state.voicePacks && state.voicePacks.length ? state.voicePacks : ['default'];
  const cur = state.settings.voicePack || 'default';
  sel.innerHTML = packs.map((p) => `<option value="${esc(p)}">${esc(packLabel(p))}</option>`).join('');
  sel.value = packs.includes(cur) ? cur : 'default';
  voicePacksLoaded = true;
}

function renderVoiceDevices() {
  const box = $('#voiceDeviceList');
  if (!box) return;
  const list = (state.devices || []).filter((d) => d.connected !== false);
  if (!list.length) {
    box.innerHTML = '<div class="vd-empty">连接设备后可单独指定语音包</div>';
    return;
  }
  const packs = state.voicePacks && state.voicePacks.length ? state.voicePacks : ['default'];
  const cfgMap = state.settings.voiceDevices || {};

  box.innerHTML = list.map((d) => {
    const cfg = cfgMap[d.id] || {};
    const cur = cfg.enabled === false ? '__off' : (cfg.pack || '');
    const opts = [
      `<option value="" ${cur === '' ? 'selected' : ''}>跟随默认</option>`,
      `<option value="__off" ${cur === '__off' ? 'selected' : ''}>不提醒</option>`,
      ...packs.map((p) => `<option value="${esc(p)}" ${cur === p ? 'selected' : ''}>${p === 'default' ? '系统 TTS' : esc(packLabel(p))}</option>`),
    ].join('');
    return `<div class="vd-row">
      <span class="vd-name" title="${esc(d.name)}">${esc(d.name)}</span>
      <select data-dev="${esc(d.id)}">${opts}</select>
      <button class="btn sm" data-test="${esc(d.id)}">试听</button>
    </div>`;
  }).join('');

  $$('select[data-dev]', box).forEach((sel) => {
    sel.addEventListener('change', () => {
      const id = sel.dataset.dev;
      const val = sel.value;
      const next = { ...(state.settings.voiceDevices || {}) };
      if (val === '') delete next[id];
      else if (val === '__off') next[id] = { ...(next[id] || {}), enabled: false };
      else next[id] = { enabled: true, pack: val };
      api.setSettings({ voiceDevices: next });
    });
  });

  $$('button[data-test]', box).forEach((btn) => {
    btn.addEventListener('click', () => api.previewVoice({ deviceId: btn.dataset.test }));
  });
}

function bindSettings() {
  bindSwitch('#swStartup', 'startup');
  bindSwitch('#swAutoHidden', 'autoStartHidden');
  bindSwitch('#swStartupSummary', 'startupSummary');
  bindSwitch('#swCloseTray', 'closeToTray');
  bindSwitch('#swMinTray', 'minimizeToTray');
  bindSwitch('#swNotify', 'notifyEnabled');
  bindSwitch('#swVoice', 'voiceEnabled');
  bindSwitch('#swVoiceRotate', 'voiceRotate');
  bindSwitch('#swApi', 'apiEnabled');
  bindSwitch('#swOsd', 'osdEnabled');
  bindSwitch('#swAida', 'aida64Enabled');
  bindSwitch('#swRtss', 'rtssEnabled');
  bindSwitch('#swG24', 'g24Enabled');
  bindSwitch('#swAutoArt', 'autoFindArt');
  bindSwitch('#swAutoIdentify', 'autoIdentify');
  bindSwitch('#swWidget', 'widgetEnabled');
  bindSwitch('#swWidgetClick', 'widgetClickThrough');
  bindSwitch('#swWidgetDesktop', 'widgetDesktopOnly');

  bindNumber('#numInterval', 'interval', 1, 600, 5);
  bindNumber('#numAlertRepeat', 'alertRepeatMinutes', 0, 720, 0);

  // 刷新间隔 / 提醒间隔的快捷预设：点一下即写入并高亮
  bindPresets('#intervalPresets', 'interval', (v) => {
    const el = $('#numInterval');
    if (el) el.value = String(v);
  });
  bindPresets('#repeatPresets', 'alertRepeatMinutes', (v) => {
    const el = $('#numAlertRepeat');
    if (el) el.value = String(v);
  });

  bindSelect('#selNotifyMode', 'notifyMode');
  bindSelect('#selApiScope', 'apiExportAll', (v) => v === 'all');
  bindSelect('#selVoicePack', 'voicePack');
  bindSelect('#selTrayStyle', 'trayStyle');
  bindSelect('#selIconStyle', 'iconStyle');
  bindSelect('#selWidgetScale', 'widgetScale');

  $$('#themeGrid .theme-card').forEach((card) => {
    card.addEventListener('click', () => {
      applyThemeClass(card.dataset.theme);
      api.setSettings({ theme: card.dataset.theme });
    });
  });

  $('#numPort')?.addEventListener('change', () => {
    const v = Math.max(1024, Math.min(65535, Number($('#numPort').value) || 8760));
    api.setSettings({ apiPort: v });
  });

  $('#inpThresholds')?.addEventListener('change', () => {
    const raw = $('#inpThresholds').value.split(/[,，\s]+/).map(Number).filter((n) => n > 0 && n <= 100);
    const uniq = [...new Set(raw.sort((a, b) => b - a))].slice(0, 5);
    api.setSettings({ voiceThresholds: uniq.length ? uniq : [20] });
    $('#inpThresholds').value = (uniq.length ? uniq : [20]).join(',');
  });

  $('#rngVolume')?.addEventListener('input', () => {
    $('#valVolume').textContent = $('#rngVolume').value + '%';
  });
  $('#rngVolume')?.addEventListener('change', () => api.setSettings({ voiceVolume: Number($('#rngVolume').value) }));

  $('#rngWidgetOpacity')?.addEventListener('input', () => {
    $('#valWidgetOpacity').textContent = $('#rngWidgetOpacity').value + '%';
  });
  $('#rngWidgetOpacity')?.addEventListener('change', () => {
    api.setSettings({ widgetOpacity: Number($('#rngWidgetOpacity').value) / 100 });
  });

  $('#btnTestNotify')?.addEventListener('click', () => api.testNotify());
  $('#btnTestVoice')?.addEventListener('click', () => api.previewVoice());
  $('#btnOpenVoice')?.addEventListener('click', () => api.openVoiceFolder());

  $('#btnCopyApi')?.addEventListener('click', () => {
    const a = state.api || {};
    if (a.running) navigator.clipboard.writeText(`http://127.0.0.1:${a.port}/api/v1/status`);
  });
  $('#btnOpenApi')?.addEventListener('click', () => {
    const a = state.api || {};
    if (a.running) api.openExternal(`http://127.0.0.1:${a.port}/`);
  });

  $('#btnOpenPublic')?.addEventListener('click', () => api.openDataDir());
  $('#btnOpenData')?.addEventListener('click', () => api.openDataDir());
  $('#btnOpenData2')?.addEventListener('click', () => api.openDataDir());
  $('#btnQuit')?.addEventListener('click', () => api.quit());

  $('#btnG24Scan')?.addEventListener('click', async () => {
    $('#g24Status').textContent = '正在扫描接收器…';
    const st = await api.g24Scan();
    state.g24 = st || {};
    renderG24();
  });

  $('#btnArtDir')?.addEventListener('click', () => api.openArtDir());

  $('#btnRtssCheck')?.addEventListener('click', async () => {
    const st = await api.rtssStatus();
    state.rtss = st || {};
    renderRtss();
    $('#rtssStatus').textContent = (st && st.message) || '未检测到 RTSS';
  });

  $('#btnDiag')?.addEventListener('click', async () => {
    const text = await api.diagnostics();
    $('#btnDiag').textContent = '已生成';
    await api.copyText(text);
    setTimeout(() => { $('#btnDiag').textContent = '生成'; }, 2200);
  });
  $('#btnCopyDiag')?.addEventListener('click', async () => {
    const text = await api.diagnostics();
    await api.copyText(text);
    $('#btnCopyDiag').textContent = '已复制 ✓';
    setTimeout(() => { $('#btnCopyDiag').textContent = '复制到剪贴板'; }, 2200);
  });

  $('#btnShortcut')?.addEventListener('click', async () => {
    const r = await api.createShortcut();
    $('#btnShortcut').textContent = r && r.ok ? '已创建快捷方式 ✓' : '创建失败';
    setTimeout(() => { $('#btnShortcut').textContent = '创建桌面快捷方式'; }, 2600);
  });

  $('#btnClearHist')?.addEventListener('click', async () => {
    if (!confirm('确定清空所有历史电量记录？此操作不可撤销。')) return;
    await api.clearHistory();
    loadHistory();
  });

  // 历史范围
  $$('#histRange button').forEach((b) => b.addEventListener('click', () => {
    histMode = 'preset';
    histHours = Number(b.dataset.h);
    $$('#histRange button').forEach((x) => x.classList.toggle('active', x === b));
    $('#rangePanel').hidden = true;
    loadHistory();
  }));

  $('#btnCustomRange')?.addEventListener('click', () => {
    const panel = $('#rangePanel');
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      const now = new Date();
      const past = new Date(Date.now() - 24 * 3600 * 1000);
      const toLocal = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      if (!$('#rangeFrom').value) $('#rangeFrom').value = toLocal(past);
      if (!$('#rangeTo').value) $('#rangeTo').value = toLocal(now);
    }
  });

  $('#btnApplyRange')?.addEventListener('click', () => {
    const f = new Date($('#rangeFrom').value).getTime();
    const t = new Date($('#rangeTo').value).getTime();
    if (!Number.isFinite(f) || !Number.isFinite(t) || t <= f) {
      alert('时间范围无效，请检查起始与结束时间。');
      return;
    }
    histMode = 'custom';
    histFrom = f;
    histTo = t;
    $$('#histRange button').forEach((x) => x.classList.remove('active'));
    loadHistory();
  });

  $('#btnResetRange')?.addEventListener('click', () => {
    histMode = 'preset';
    histHours = 24;
    $('#rangePanel').hidden = true;
    $$('#histRange button').forEach((x) => x.classList.toggle('active', x.dataset.h === '24'));
    loadHistory();
  });
}

/* ------------------------------------------------------------------ */
/* 关于                                                                */
/* ------------------------------------------------------------------ */

async function renderAbout() {
  try {
    const s = await api.getState();
    state = { ...state, ...s };
  } catch {}
  $('#aboutVer').textContent = `v${state.version} · 全功能版`;
  $('#abDataDir').textContent = state.dataDir || '—';
  $('#abVersion').textContent = 'v' + state.version;
  $('#abEngine').textContent = (state.status && state.status.message) || '监控中';
  $('#abUpdate').textContent = fmtTime(state.lastUpdate);
  renderApiBox();
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

function applyState(snap) {
  state = { ...state, ...snap };
  renderDevices();
  renderEngine();
  syncSettings();
  if ($('#page-about').classList.contains('active')) renderAbout();
}

async function boot() {
  bindSettings();

  $('#btnRefresh')?.addEventListener('click', () => api.refresh());
  $('#btnDemo')?.addEventListener('click', () => api.setSettings({ demoMode: !state.settings.demoMode }));
  $('#btnDemoEmpty')?.addEventListener('click', () => api.setSettings({ demoMode: true }));
  $('#btnWidget')?.addEventListener('click', () => api.setSettings({ widgetEnabled: !state.settings.widgetEnabled }));
  $('#btnOpenBt')?.addEventListener('click', () => api.openExternal('ms-settings:bluetooth'));

  const snap = await api.getState();
  applyState(snap);

  api.onDevices((s) => applyState(s));
  api.onStatus((s) => {
    state.status = s;
    renderEngine();
    renderDevices();
  });
  api.onSettings((s) => {
    state.settings = s;
    syncSettings();
    renderDevices();
  });
  api.onG24((g) => {
    state.g24 = g;
    renderG24();
  });

  setInterval(() => {
    if (!state.lastUpdate) return;
    const online = (state.devices || []).filter((d) => d.connected !== false).length;
    const total = (state.devices || []).length;
    setDevSub(total ? (online || total) : 0, online);
  }, 5000);

  // 重命名：事件委托，卡片重绘后依然有效
  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('.dc-edit');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const card = btn.closest('.device-card');
    const nameEl = card ? card.querySelector('.dc-name') : null;
    beginRename(btn.dataset.id, nameEl);
  });

  // 上传/更换海报图：自动抠图。已有自定义图时可恢复默认。
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest && e.target.closest('.dc-art');
    if (!btn) return;
    e.preventDefault(); e.stopPropagation();
    const id = btn.dataset.art;
    const hasCustom = !!(state.settings.customArt && state.settings.customArt[id]);
    if (hasCustom && !window.confirm('该设备已有自定义海报。\n\n【确定】更换为新图片\n【取消】恢复默认海报')) {
      const r = await api.resetArt(id);
      if (r && r.ok) { toast('已恢复默认海报', 'ok'); renderDevices(); }
      return;
    }
    toast('正在抠图，请稍候…', 'ok');
    const r = await api.uploadArt(id);
    if (r && r.ok) {
      toast(`海报已更新（${r.width}×${r.height}）`, 'ok');
      renderDevices();
    } else if (r && r.canceled) {
      // 用户取消选择，不提示
    } else {
      toast('上传失败：' + ((r && r.message) || '未知错误'), 'warn');
    }
  });

  // 鼠标 DPI 档位：事件委托（删除 / 设为当前 / 新增）
  document.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    const findDev = (id) => (state.devices || []).find((d) => d.id === id) || null;

    // 删除档位（仅改软件档位表，不动硬件）
    const del = e.target.closest('.dpi-del');
    if (del) {
      e.preventDefault(); e.stopPropagation();
      const id = del.dataset.dev;
      const idx = Number(del.dataset.dpiDel);
      const p = dpiProfile(id, findDev(id));
      if (p.levels.length <= 1) return; // 至少保留一档
      p.levels.splice(idx, 1);
      p.current = Math.min(p.current, p.levels.length - 1);
      saveDpiProfile(id, p).then(renderDevices);
      return;
    }

    // 设为当前档：支持硬件的鼠标会真正写入物理 DPI
    const chip = e.target.closest('.dpi-chip');
    if (chip) {
      e.preventDefault(); e.stopPropagation();
      const id = chip.dataset.dev;
      const dev = findDev(id);
      const p = dpiProfile(id, dev);
      const value = p.levels[Number(chip.dataset.dpiIdx)];
      if (value === undefined) return;
      applyDpi(id, value, dev);
      return;
    }

    // 新增档位并设为当前
    const add = e.target.closest('.dpi-add');
    if (add) {
      e.preventDefault(); e.stopPropagation();
      const id = add.dataset.dev;
      const dev = findDev(id);
      const p = dpiProfile(id, dev);
      const val = window.prompt('新增 DPI 档位（数值，如 1250）：', '1250');
      if (val === null) return;
      const n = Number(val);
      if (!Number.isFinite(n) || n < 50 || n > 32000) { alert('请输入 50 ~ 32000 之间的数值'); return; }
      if (p.levels.includes(n)) { alert('该档位已存在'); return; }
      p.levels.push(n);
      p.levels.sort((a, b) => a - b);
      saveDpiProfile(id, p).then(() => applyDpi(id, n, dev));
      return;
    }
  });
}

boot();
