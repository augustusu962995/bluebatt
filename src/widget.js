'use strict';

const api = window.bluebatt;

const ICONS = {
  headset: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 14.5v-2.5a8 8 0 0 1 16 0v2.5"/><rect x="2.6" y="13.6" width="4.2" height="6.8" rx="1.9"/><rect x="17.2" y="13.6" width="4.2" height="6.8" rx="1.9"/></svg>',
  mouse: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="7.2" y="2.6" width="9.6" height="18.8" rx="4.8"/><path d="M12 6.4v3.6"/></svg>',
  keyboard: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="2.6" y="6.2" width="18.8" height="11.6" rx="2.6"/><path d="M7 14h10"/></svg>',
  gamepad: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M7.2 7h9.6a5 5 0 0 1 4.6 7l-1.3 3a2.4 2.4 0 0 1-4.3.1L14.2 15H9.8l-1.6 2.1a2.4 2.4 0 0 1-4.3-.1l-1.3-3A5 5 0 0 1 7.2 7Z"/></svg>',
  hid: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3.4M12 17.8v3.4M2.8 12h3.4M17.8 12h3.4"/></svg>',
  other: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M8 7h9l4 5-4 5H8l-4-5 4-5Z"/></svg>',
};

const TINT = { headset: '#0b62b5', mouse: '#1f7a3c', keyboard: '#6140a8', gamepad: '#b2481b', hid: '#52525b', other: '#52525b' };

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function render(devices, settings) {
  const list = (devices || []).filter((d) => d.connected !== false);
  const box = document.getElementById('wgList');
  const empty = document.getElementById('wgEmpty');

  document.body.className = 'theme-' + (settings.theme || 'classic');

  if (!list.length) {
    box.innerHTML = '';
    empty.hidden = false;
  } else {
    empty.hidden = true;
    box.innerHTML = list.slice(0, 6).map((d) => {
      const tint = TINT[d.type] || TINT.other;
      const has = d.battery !== null && d.battery !== undefined;
      const bar = d.charging
        ? '#0ea5e9'
        : !has
        ? '#c8ccd4'
        : d.battery <= 20
        ? '#dc2626'
        : d.battery <= 40
        ? '#d97706'
        : '#16a34a';
      return `<div class="wg-row">
        <div class="wg-ic" style="background:${tint}1f;color:${tint}">${ICONS[d.type] || ICONS.other}</div>
        <div class="wg-mid">
          <div class="wg-name" title="${esc(d.name)}">${esc(d.name)}</div>
          <div class="wg-bar"><i style="width:${has ? Math.max(2, d.battery) : 0}%;background:${bar}"></i></div>
        </div>
        <div class="wg-pct ${d.charging ? 'chg' : ''}">${d.charging ? '<span class="wg-chg">⚡</span>' : ''}${has ? `${d.battery}%` : d.wired ? '有线' : '—'}</div>
      </div>`;
    }).join('');
  }

  const t = new Date();
  document.getElementById('wgTime').textContent =
    `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;

  requestAnimationFrame(() => {
    const h = Math.ceil(document.getElementById('wg').getBoundingClientRect().height) + 2;
    api.widgetHeight(h);
  });
}

let lastDevices = [];
let lastSettings = {};

function apply(payload) {
  lastDevices = payload.devices || lastDevices;
  lastSettings = payload.settings || lastSettings;
  render(lastDevices, lastSettings);
}

document.getElementById('wgClose').addEventListener('click', () => api.widgetClose());

api.getState().then((s) => apply(s));
api.onDevices((s) => apply(s));
api.onSettings((s) => { lastSettings = s; render(lastDevices, lastSettings); });

setInterval(() => render(lastDevices, lastSettings), 30000);
