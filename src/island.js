'use strict';
/* BlueBatt 灵动岛 — 岛仔模式精简版：时间 / 天气 / 微信消息 / 外设电量 */

const api = window.bluebatt;
const $ = (id) => document.getElementById(id);
const el = {
  stage: $('stage'), shell: $('shell'), shapePath: $('shapePath'), glossPath: $('glossPath'),
  pill: $('pill'), pillPct: $('pillPct'), pillTime: $('pillTime'), pillWeather: $('pillWeather'),
  pillUnread: $('pillUnread'), ringFg: $('ringFg'), ringWrap: document.querySelector('.ring-wrap'),
  panel: $('panel'), panelDate: $('panelDate'), panelTime: $('panelTime'),
  page: $('page'), pageDots: $('pageDots'), statusTip: $('statusTip'),
};

const ICON = { headset: '🎧', mouse: '🖱', keyboard: '⌨', gamepad: '🎮', hid: '◉', other: '◈' };
const TINT = { headset: '#0b62b5', mouse: '#1f7a3c', keyboard: '#6140a8', gamepad: '#b2481b', hid: '#52525b', other: '#52525b' };
const WX_SVG = '<svg viewBox="0 0 24 24"><path d="M9.2 3.5C5.1 3.5 2 6.1 2 9.4c0 1.8 1 3.4 2.5 4.5l-.6 2.2 2.4-1.2c.9.3 1.9.5 2.9.5.3 0 .6 0 .9-.1A6.3 6.3 0 0 1 8 12.6c0-3.3 3.1-5.9 7-5.9h.5C14.8 4.4 12.2 3.5 9.2 3.5Zm-2.4 4a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm4.8 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z"/><path d="M22 13.8c0-2.8-2.7-5.1-6-5.1s-6 2.3-6 5.1 2.7 5.1 6 5.1c.7 0 1.4-.1 2-.3l1.9 1-.5-1.8c1.6-.9 2.6-2.3 2.6-4Zm-8.2-1.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Zm4.4 0a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Z"/></svg>';

const WMO = {
  0: ['晴', '☀️'], 1: ['晴间多云', '🌤️'], 2: ['局部多云', '⛅'], 3: ['阴', '☁️'],
  45: ['雾', '🌫️'], 48: ['雾凇', '🌫️'],
  51: ['小毛毛雨', '🌦️'], 53: ['毛毛雨', '🌦️'], 55: ['浓毛毛雨', '🌦️'],
  56: ['冻毛毛雨', '🌧️'], 57: ['浓冻毛毛雨', '🌧️'],
  61: ['小雨', '🌧️'], 63: ['中雨', '🌧️'], 65: ['大雨', '🌧️'],
  66: ['冻雨', '🌧️'], 67: ['强冻雨', '🌧️'],
  71: ['小雪', '❄️'], 73: ['中雪', '❄️'], 75: ['大雪', '❄️'], 77: ['雪粒', '🌨️'],
  80: ['阵雨', '🌦️'], 81: ['强阵雨', '🌧️'], 82: ['暴雨', '🌧️'],
  85: ['阵雪', '🌨️'], 86: ['强阵雪', '❄️'],
  95: ['雷阵雨', '⛈️'], 96: ['雷暴冰雹', '⛈️'], 99: ['强雷暴冰雹', '⛈️'],
};

const RING_CIRC = 2 * Math.PI * 14.5;
const PAGES = ['时间', '天气', '微信', '外设电量'];
let devices = [], settings = {}, weather = null, wxUnread = [];
let mode = 'collapsed', page = 0;
let hoverTimer = null, leaveTimer = null;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 与岛仔 shape.rs 一致：顶部外翻肩 (1-t)^2.4 + 竖直侧边 + 底部大圆角 */
function outlinePath(w, h, shape) {
  if (shape === 'pill') {
    const r = Math.min(h / 2, 26);
    return `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
  }
  const flare = 15, fh = 15, r = Math.min(26, h * 0.45);
  const right = [], left = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const wing = flare * Math.pow(1 - t, 2.4);
    right.push(`${(w - wing).toFixed(1)} ${(fh * t).toFixed(1)}`);
    left.unshift(`${wing.toFixed(1)} ${(fh * t).toFixed(1)}`);
  }
  return `M 0 0 H ${w} L ${right.join(' L ')} L ${w - flare} ${h - r} ` +
    `A ${r} ${r} 0 0 1 ${w - flare - r} ${h} H ${flare + r} ` +
    `A ${r} ${r} 0 0 1 ${flare} ${h - r} L ${left.join(' L ')} Z`;
}

function glossPath(w, h, shape) {
  if (shape === 'pill') return `M ${Math.min(h / 2, 26)} 1.5 H ${w - Math.min(h / 2, 26)}`;
  const flare = 15, fh = 15, right = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    right.push(`${(w - flare * Math.pow(1 - t, 2.4) - 1.5).toFixed(1)} ${(fh * t + 1).toFixed(1)}`);
  }
  return `M 6 1.5 H ${w - 6} L ${right.join(' L ')}`;
}

function layout() {
  const shape = settings.islandShape === 'pill' ? 'pill' : 'notch';
  const shellW = mode === 'expanded' ? 380 : 340;
  const shellH = mode === 'expanded' ? 232 : 42;
  const winW = mode === 'expanded' ? shellW : 520;
  const winH = shellH + (mode === 'expanded' ? (shape === 'pill' ? 10 : 0) : 14);
  el.shell.style.width = shellW + 'px';
  el.shell.style.height = shellH + 'px';
  el.shapePath.setAttribute('d', outlinePath(shellW, shellH, shape));
  el.glossPath.setAttribute('d', glossPath(shellW, shellH, shape));
  api.islandBounds({ winW, winH, expanded: mode === 'expanded' });
}

function setMode(next) {
  if (mode === next) return;
  mode = next;
  el.pill.hidden = next !== 'collapsed';
  el.panel.hidden = next !== 'expanded';
  layout();
  if (next === 'expanded') renderPage();
}

function setPage(i) {
  page = (i + PAGES.length) % PAGES.length;
  renderPage();
}

function renderPill() {
  const list = devices.filter((d) => d.connected !== false);
  const primary = list.find((d) => typeof d.battery === 'number') || list[0];
  const pct = primary && typeof primary.battery === 'number' ? Math.max(0, Math.min(100, primary.battery)) : null;
  el.pillPct.textContent = pct == null ? '--' : String(pct);
  el.ringFg.style.strokeDasharray = RING_CIRC.toFixed(1);
  el.ringFg.style.strokeDashoffset = (RING_CIRC * (1 - (pct == null ? 0 : pct / 100))).toFixed(1);
  el.ringWrap.className = 'ring-wrap' + (primary && primary.charging ? ' chg' : pct != null && pct <= 20 ? ' low' : '');
  el.ringWrap.title = primary ? `${primary.name} ${pct == null ? '电量未知' : pct + '%'}` : '未检测到外设';

  const t = new Date();
  el.pillTime.textContent = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  el.panelDate.textContent = `${t.getMonth() + 1}月${t.getDate()}日 ${['周日','周一','周二','周三','周四','周五','周六'][t.getDay()]}`;
  el.panelTime.textContent = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;

  if (weather && weather.temperature != null) {
    const [desc, emoji] = WMO[weather.code] || ['', '🌡️'];
    el.pillWeather.innerHTML = `<span class="wicon">${emoji}</span>${Math.round(weather.temperature)}°`;
  } else {
    el.pillWeather.innerHTML = '';
  }

  const wx = wxUnread.find((u) => u.key === 'wechat');
  el.pillUnread.innerHTML = wx
    ? `<span class="uicon" title="微信有新消息">${WX_SVG}<i class="udot blink"></i></span>`
    : '';
  const u = el.pillUnread.querySelector('.uicon');
  if (u) u.addEventListener('click', (e) => { e.stopPropagation(); api.islandOpenClient('wechat'); });
}

function renderPage() {
  el.pageDots.innerHTML = PAGES.map((_, i) => `<i class="${i === page ? 'on' : ''}" data-p="${i}"></i>`).join('');
  el.pageDots.querySelectorAll('i').forEach((d) => d.addEventListener('click', () => setPage(Number(d.dataset.p))));
  const t = new Date();
  const hour = t.getHours();
  const greet = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';

  if (page === 0) {
    el.page.innerHTML = `<div class="time-page">
      <div class="time-big">${String(hour).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}</div>
      <div class="time-sub">${t.getFullYear()}年${t.getMonth() + 1}月${t.getDate()}日 · ${['周日','周一','周二','周三','周四','周五','周六'][t.getDay()]} · ${greet}</div>
    </div>`;
  } else if (page === 1) {
    if (weather && weather.temperature != null) {
      const [desc, emoji] = WMO[weather.code] || ['未知天气', '🌡️'];
      el.page.innerHTML = `<div class="weather-page">
        <div class="weather-top">
          <span class="weather-emoji">${emoji}</span>
          <div><div class="weather-temp">${Math.round(weather.temperature)}°C</div><div class="weather-desc">${desc}</div></div>
          <span class="weather-city">${esc(weather.city || '涞水')}</span>
        </div>
        <div class="weather-meta">
          <span>最高 ${weather.max != null ? Math.round(weather.max) + '°' : '--'}</span>
          <span>最低 ${weather.min != null ? Math.round(weather.min) + '°' : '--'}</span>
          <span>湿度 ${weather.humidity != null ? Math.round(weather.humidity) + '%' : '--'}</span>
        </div>
      </div>`;
    } else {
      el.page.innerHTML = `<div class="time-page"><div class="time-sub">天气获取中…</div></div>`;
    }
  } else if (page === 2) {
    const wx = wxUnread.find((u) => u.key === 'wechat');
    el.page.innerHTML = `<div class="wx-page" id="wxPage">
      <div class="wx-hero">${WX_SVG}${wx ? '<i class="udot blink"></i>' : ''}</div>
      <div><div class="wx-title">微信</div><div class="wx-sub">${wx ? `${wx.count} 条未读提醒 · 点击切换窗口` : '暂无未读提醒'}</div></div>
    </div>`;
    const p = $('wxPage');
    if (p) p.addEventListener('click', () => { if (wx) api.islandOpenClient('wechat'); });
  } else {
    const list = devices.filter((d) => d.connected !== false).slice(0, 5);
    el.page.innerHTML = list.length ? `<div class="dev-list">${list.map((d) => {
      const has = typeof d.battery === 'number';
      const bar = d.charging ? '#0ea5e9' : !has ? '#8b93a3' : d.battery <= 20 ? '#ef4444' : d.battery <= 40 ? '#f59e0b' : '#22c55e';
      return `<div class="dev-row">
        <div class="dev-ic" style="background:${TINT[d.type] || TINT.other}33;color:#fff">${ICON[d.type] || ICON.other}</div>
        <div class="dev-mid"><div class="dev-name" title="${esc(d.name)}">${esc(d.name)}</div>
          <div class="dev-bar"><i style="width:${has ? Math.max(2, d.battery) : 0}%;background:${bar}"></i></div></div>
        <div class="dev-pct ${d.charging ? 'chg' : ''}">${d.charging ? '⚡' : ''}${has ? `${d.battery}%` : d.wired ? '有线' : '—'}</div>
      </div>`;
    }).join('')}</div>` : `<div class="dev-empty">未检测到外设电量</div>`;
  }
}

function scheduleExpand() {
  if (hoverTimer) clearTimeout(hoverTimer);
  if (leaveTimer) clearTimeout(leaveTimer);
  hoverTimer = setTimeout(() => setMode('expanded'), 160);
}
function scheduleCollapse() {
  if (hoverTimer) clearTimeout(hoverTimer);
  if (leaveTimer) clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => setMode('collapsed'), 240);
}

el.stage.addEventListener('mouseenter', scheduleExpand);
el.stage.addEventListener('mouseleave', scheduleCollapse);
el.pill.addEventListener('click', scheduleExpand);
el.pillUnread.addEventListener('click', (e) => { if (e.target.closest('.uicon')) e.stopPropagation(); });
$('btnPrev').addEventListener('click', () => setPage(page - 1));
$('btnNext').addEventListener('click', () => setPage(page + 1));
el.panel.addEventListener('wheel', (e) => { e.preventDefault(); setPage(page + (e.deltaY > 0 ? 1 : -1)); }, { passive: false });

api.getState().then((s) => {
  devices = s.devices || [];
  settings = s.settings || {};
  document.body.className = `skin-${settings.islandSkin || 'classic'} shape-${settings.islandShape === 'pill' ? 'pill' : 'notch'}`;
  renderPill();
  layout();
});
api.onDevices((s) => { devices = s.devices || devices; settings = s.settings || settings; renderPill(); if (mode === 'expanded') renderPage(); });
api.onSettings((s) => {
  settings = s || {};
  document.body.className = `skin-${settings.islandSkin || 'classic'} shape-${settings.islandShape === 'pill' ? 'pill' : 'notch'}`;
  renderPill();
  layout();
});
api.onIslandUnread((list) => {
  wxUnread = (list || []).filter((u) => u.key === 'wechat');
  renderPill();
  if (mode === 'expanded') renderPage();
});
api.onIslandWeather((w) => {
  weather = w || null;
  renderPill();
  if (mode === 'expanded') renderPage();
});
api.onIslandListener((info) => {
  el.statusTip.textContent = info && info.started ? '微信提醒已就绪' : '微信提醒未开启';
});

setInterval(renderPill, 30000);
