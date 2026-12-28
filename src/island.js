'use strict';
/* BlueBatt 灵动岛 — 苹果 Dynamic Island 设计语言：时间 / 天气 / 微信消息 / 外设电量 */

const api = window.bluebatt;
const $ = (id) => document.getElementById(id);
const el = {
  stage: $('stage'), island: $('island'), compact: $('compact'), expanded: $('expanded'),
  pillPct: $('pillPct'), pillTime: $('pillTime'), pillWeather: $('pillWeather'),
  pillActivity: $('pillActivity'), ringFg: $('ringFg'), batteryBadge: $('batteryBadge'),
  headIcon: $('headIcon'), headTitle: $('headTitle'), headSub: $('headSub'), headClock: $('headClock'),
  page: $('page'), tabs: $('tabs'),
};

const SVG = {
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  partly: '<svg viewBox="0 0 24 24"><circle cx="8.5" cy="8.5" r="3"/><path d="M8.5 2.5v1.5M3 8.5h1.5M4.6 4.6l1 1"/><path d="M8 18a4 4 0 0 1-.4-8 5.5 5.5 0 0 1 10.6 1.4A3.3 3.3 0 0 1 17.8 18Z"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M6.5 18a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 17.5 18Z"/></svg>',
  fog: '<svg viewBox="0 0 24 24"><path d="M6.5 14a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 17.5 14Z"/><path d="M4 18h16M6 21h12"/></svg>',
  rain: '<svg viewBox="0 0 24 24"><path d="M6.5 14a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 17.5 14Z"/><path d="M8 18l-1 2.5M12 18l-1 2.5M16 18l-1 2.5"/></svg>',
  snow: '<svg viewBox="0 0 24 24"><path d="M6.5 14a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 17.5 14Z"/><path d="M8.5 18v3M7 19.5h3M15.5 18v3M14 19.5h3"/></svg>',
  storm: '<svg viewBox="0 0 24 24"><path d="M6.5 13a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 17.5 13Z"/><path d="M13 14l-3 4h3l-1 4"/></svg>',
  battery: '<svg viewBox="0 0 24 24"><rect x="2" y="7" width="17" height="10" rx="2.5"/><path d="M22 10v4"/><rect x="4.5" y="9.5" width="9" height="5" rx="1" fill="currentColor" stroke="none"/></svg>',
  wechat: '<svg viewBox="0 0 24 24"><path d="M9.2 3.5C5.1 3.5 2 6.1 2 9.4c0 1.8 1 3.4 2.5 4.5l-.6 2.2 2.4-1.2c.9.3 1.9.5 2.9.5.3 0 .6 0 .9-.1A6.3 6.3 0 0 1 8 12.6c0-3.3 3.1-5.9 7-5.9h.5C14.8 4.4 12.2 3.5 9.2 3.5Zm-2.4 4a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm4.8 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z"/><path d="M22 13.8c0-2.8-2.7-5.1-6-5.1s-6 2.3-6 5.1 2.7 5.1 6 5.1c.7 0 1.4-.1 2-.3l1.9 1-.5-1.8c1.6-.9 2.6-2.3 2.6-4Zm-8.2-1.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Zm4.4 0a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Z"/></svg>',
};

const WMO = {
  0: ['晴', 'sun'], 1: ['晴间多云', 'partly'], 2: ['局部多云', 'cloud'], 3: ['阴', 'cloud'],
  45: ['雾', 'fog'], 48: ['雾凇', 'fog'],
  51: ['小毛毛雨', 'rain'], 53: ['毛毛雨', 'rain'], 55: ['浓毛毛雨', 'rain'],
  56: ['冻毛毛雨', 'rain'], 57: ['浓冻毛毛雨', 'rain'],
  61: ['小雨', 'rain'], 63: ['中雨', 'rain'], 65: ['大雨', 'rain'],
  66: ['冻雨', 'rain'], 67: ['强冻雨', 'rain'],
  71: ['小雪', 'snow'], 73: ['中雪', 'snow'], 75: ['大雪', 'snow'], 77: ['雪粒', 'snow'],
  80: ['阵雨', 'rain'], 81: ['强阵雨', 'rain'], 82: ['暴雨', 'rain'],
  85: ['阵雪', 'snow'], 86: ['强阵雪', 'snow'],
  95: ['雷阵雨', 'storm'], 96: ['雷暴冰雹', 'storm'], 99: ['强雷暴冰雹', 'storm'],
};

const TABS = [
  { key: 'time', title: '时间', icon: SVG.clock },
  { key: 'weather', title: '天气', icon: SVG.sun },
  { key: 'wechat', title: '微信', icon: SVG.wechat },
  { key: 'devices', title: '外设电量', icon: SVG.battery },
];
const RING_CIRC = 2 * Math.PI * 11.5;
const HERO_CIRC = 2 * Math.PI * 20.8;

let devices = [], settings = {}, weather = null, wxUnread = [];
let mode = 'collapsed', page = 3; // 默认落在「外设电量」，与收起态左侧实时活动一致
let hoverTimer = null, leaveTimer = null;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function clockText(t) {
  return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}
function weekText(t) {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][t.getDay()];
}
function connected() {
  return devices.filter((d) => d.connected !== false);
}
function primaryDevice() {
  const list = connected();
  return list.find((d) => typeof d.battery === 'number') || list[0] || null;
}
function weatherIcon(code) {
  return SVG[(WMO[code] || ['', 'cloud'])[1]] || SVG.cloud;
}

function layout() {
  const expanded = mode === 'expanded';
  el.island.classList.toggle('is-open', expanded);
  el.compact.hidden = expanded;
  el.expanded.hidden = !expanded;
  let winW, winH;
  if (expanded) {
    el.island.style.width = '360px';
    winW = 380; winH = 232;
  } else {
    const w = Math.max(176, Math.ceil(el.compact.scrollWidth));
    el.island.style.width = w + 'px';
    winW = 520; winH = 52;
  }
  api.islandBounds({ winW, winH, expanded });
}

function setMode(next) {
  if (mode === next) return;
  mode = next;
  layout();
  if (next === 'expanded') renderPage();
}
function setPage(i) {
  page = (i + TABS.length) % TABS.length;
  renderTabs();
  renderPage();
}

function renderPill() {
  const t = new Date();
  el.pillTime.textContent = clockText(t);
  el.headClock.textContent = clockText(t);

  const primary = primaryDevice();
  const pct = primary && typeof primary.battery === 'number' ? Math.max(0, Math.min(100, primary.battery)) : null;
  el.pillPct.textContent = pct == null ? '--' : String(pct);
  el.ringFg.style.strokeDashoffset = (RING_CIRC * (1 - (pct == null ? 0 : pct / 100))).toFixed(1);
  el.batteryBadge.className = 'battery-badge' + (primary && primary.charging ? ' chg' : pct != null && pct <= 20 ? ' low' : '');
  el.batteryBadge.title = primary ? `${primary.name} ${pct == null ? '电量未知' : pct + '%'}` : '未检测到外设';

  if (weather && weather.temperature != null) {
    el.pillWeather.innerHTML = `${weatherIcon(weather.code)}${Math.round(weather.temperature)}°`;
  } else {
    el.pillWeather.innerHTML = '';
  }

  const wx = wxUnread.find((u) => u.key === 'wechat');
  el.pillActivity.innerHTML = wx
    ? `<span class="wx-badge" title="微信有新消息，轻点打开">${SVG.wechat}<i class="dot"></i></span>`
    : '';
  const badge = el.pillActivity.querySelector('.wx-badge');
  if (badge) badge.addEventListener('click', (e) => { e.stopPropagation(); api.islandOpenClient('wechat'); });

  // 胶囊内容变化时平滑调整宽度（苹果多活动时的形变）
  if (mode === 'collapsed') {
    el.island.style.width = Math.max(176, Math.ceil(el.compact.scrollWidth)) + 'px';
  }
}

function renderTabs() {
  const wx = wxUnread.some((u) => u.key === 'wechat');
  el.tabs.innerHTML = TABS.map((tab, i) =>
    `<button class="tab ${i === page ? 'on' : ''} ${tab.key === 'wechat' ? 'wx-tab' : ''}" data-p="${i}" title="${tab.title}">` +
    `${tab.icon}${tab.key === 'wechat' && wx ? '<i class="badge"></i>' : ''}</button>`
  ).join('');
  el.tabs.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    setPage(Number(b.dataset.p));
  }));
}

function renderHead() {
  const tab = TABS[page];
  const t = new Date();
  el.headIcon.className = 'head-icon' + (tab.key === 'wechat' ? ' wx' : '');
  el.headIcon.innerHTML = tab.icon;
  el.headTitle.textContent = tab.title;
  el.headClock.textContent = clockText(t);

  if (page === 0) {
    el.headSub.textContent = `${t.getMonth() + 1}月${t.getDate()}日 ${weekText(t)}`;
  } else if (page === 1) {
    el.headSub.textContent = weather ? `实时天气 · ${weather.city || '本地'}` : '天气获取中…';
  } else if (page === 2) {
    const wx = wxUnread.find((u) => u.key === 'wechat');
    el.headSub.textContent = wx ? `${wx.count} 条未读提醒 · 不读取聊天正文` : '暂无未读提醒';
  } else {
    const n = connected().length;
    el.headSub.textContent = n ? `${n} 台设备已连接 · 实时电量` : '未检测到外设';
  }
}

function renderPage() {
  renderHead();
  renderTabs();
  const t = new Date();
  const hour = t.getHours();
  const greet = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';

  if (page === 0) {
    el.page.innerHTML = `<div class="time-page">
      <div class="time-big">${clockText(t)}</div>
      <div class="time-sub">${t.getFullYear()}年${t.getMonth() + 1}月${t.getDate()}日 ${weekText(t)} · ${greet}</div>
    </div>`;
  } else if (page === 1) {
    if (weather && weather.temperature != null) {
      const [desc] = WMO[weather.code] || ['未知天气', 'cloud'];
      el.page.innerHTML = `<div class="weather-hero">
        ${weatherIcon(weather.code)}
        <div class="weather-temp">${Math.round(weather.temperature)}°</div>
        <div class="weather-info"><div class="weather-desc">${esc(desc)}</div><div class="weather-city">${esc(weather.city || '本地')}</div></div>
      </div>
      <div class="weather-meta">
        <span>最高<b>${weather.max != null ? Math.round(weather.max) + '°' : '--'}</b></span>
        <span>最低<b>${weather.min != null ? Math.round(weather.min) + '°' : '--'}</b></span>
        <span>湿度<b>${weather.humidity != null ? Math.round(weather.humidity) + '%' : '--'}</b></span>
      </div>`;
    } else {
      el.page.innerHTML = `<div class="dev-empty">天气获取中…</div>`;
    }
  } else if (page === 2) {
    const wx = wxUnread.find((u) => u.key === 'wechat');
    el.page.innerHTML = `<div class="wx-card" id="wxPage">
      <div class="wx-hero">${SVG.wechat}${wx ? '<i class="dot"></i>' : ''}</div>
      <div style="min-width:0"><div class="wx-title">${wx ? '微信有新消息' : '微信'}</div>
        <div class="wx-sub">${wx ? `${wx.count} 条未读提醒 · 不读取聊天正文` : '暂无未读提醒'}</div></div>
      <span class="wx-chevron">›</span>
    </div>`;
    const p = $('wxPage');
    if (p) p.addEventListener('click', () => { if (wx) api.islandOpenClient('wechat'); });
  } else {
    const list = connected();
    const primary = primaryDevice();
    if (!primary) {
      el.page.innerHTML = `<div class="dev-empty">未检测到外设电量</div>`;
      return;
    }
    const pct = typeof primary.battery === 'number' ? Math.max(0, Math.min(100, primary.battery)) : null;
    const cls = primary.charging ? ' chg' : pct != null && pct <= 20 ? ' low' : '';
    const rest = list.filter((d) => d !== primary).slice(0, 2);
    el.page.innerHTML = `<div class="dev-hero">
      <div class="dev-hero-ring${cls}">
        <svg viewBox="0 0 48 48"><circle class="track" cx="24" cy="24" r="20.8"/><circle class="fill" cx="24" cy="24" r="20.8" stroke-dasharray="${HERO_CIRC.toFixed(1)}" stroke-dashoffset="${(HERO_CIRC * (1 - (pct == null ? 0 : pct / 100))).toFixed(1)}"/></svg>
        <span>${pct == null ? '--' : pct + '%'}</span>
      </div>
      <div style="min-width:0"><div class="dev-hero-name" title="${esc(primary.name)}">${esc(primary.name)}</div>
        <div class="dev-hero-sub">${primary.charging ? '正在充电' : pct == null ? '电量未知' : pct <= 20 ? '电量偏低' : '实时电量'}</div></div>
    </div>` + (rest.length ? `<div class="dev-more">${rest.map((d) => {
      const has = typeof d.battery === 'number';
      return `<div class="dev-row"><span class="name" title="${esc(d.name)}">${esc(d.name)}</span>
        <span class="bar"><i style="width:${has ? Math.max(2, d.battery) : 0}%"></i></span>
        <span class="pct"${d.charging ? ' style="color:var(--blue)"' : ''}>${has ? d.battery + '%' : '—'}</span></div>`;
    }).join('')}</div>` : '');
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
el.compact.addEventListener('click', scheduleExpand);
el.page.addEventListener('click', (e) => { e.stopPropagation(); });

api.getState().then((s) => {
  devices = s.devices || [];
  settings = s.settings || {};
  document.body.className = `skin-${settings.islandSkin || 'classic'}`;
  renderPill();
  renderTabs();
  layout();
});
api.onDevices((s) => { devices = s.devices || devices; settings = s.settings || settings; renderPill(); if (mode === 'expanded') renderPage(); });
api.onSettings((s) => {
  settings = s || {};
  document.body.className = `skin-${settings.islandSkin || 'classic'}`;
  renderPill();
  if (mode === 'expanded') renderPage();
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

setInterval(renderPill, 30000);
