'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const AIDA64_KEY = 'HKCU\\Software\\FinalWire\\AIDA64\\ImportValues';

/**
 * 外部显示集成
 *  1) 文件桥：userData/public/latest.json + latest.txt（任何工具都能读）
 *  2) AIDA64 ImportValues：写注册表 Str1..Str10 / DW1..DW10
 */
class Integrations {
  constructor(userDataDir) {
    this.publicDir = path.join(userDataDir, 'public');
    this.aida64Enabled = false;
    this.timer = null;
    this.lastSignature = '';
    this.status = { aida64: { enabled: false, ok: false, message: '未启用' }, file: { ok: false, path: '' } };
    try { fs.mkdirSync(this.publicDir, { recursive: true }); } catch {}
  }

  push(payload, settings) {
    const signature = JSON.stringify(payload.visible || []);
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;

    this.writeFiles(payload);
    if (this.aida64Enabled) this.writeAida64(payload);
  }

  writeFiles(payload) {
    try {
      fs.writeFileSync(path.join(this.publicDir, 'latest.json'), JSON.stringify(payload, null, 2), 'utf8');
      const lines = (payload.devices || []).map((d) => `${d.name}\t${d.battery}%\t${d.connected ? 'connected' : 'offline'}`);
      fs.writeFileSync(
        path.join(this.publicDir, 'latest.txt'),
        [`BlueBatt ${payload.appVersion}`, `updated=${payload.updatedAt}`, ...lines].join('\r\n'),
        'utf8'
      );
      this.status.file = { ok: true, path: this.publicDir };
    } catch (e) {
      this.status.file = { ok: false, path: this.publicDir, message: e.message };
    }
  }

  setAida64(on) {
    this.aida64Enabled = !!on;
    this.status.aida64 = { enabled: this.aida64Enabled, ok: this.aida64Enabled, message: this.aida64Enabled ? '已启用，写入 ImportValues' : '未启用' };
    if (this.aida64Enabled) {
      this.lastSignature = '';
    }
  }

  writeAida64(payload) {
    const visible = (payload.visible || []).slice(0, 10);
    const key = 'HKCU:\\Software\\FinalWire\\AIDA64\\ImportValues';

    // 用 PowerShell 写注册表（比 reg.exe 更少被安全软件拦截）
    const lines = [
      `$p = '${key}'`,
      `if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }`,
    ];
    for (let i = 1; i <= 10; i++) {
      const d = visible[i - 1];
      const str = d ? `${d.name} ${d.battery}%` : '';
      const dw = d ? d.battery : 0;
      const esc = String(str).replace(/'/g, "''");
      lines.push(`Set-ItemProperty -Path $p -Name 'Str${i}' -Value '${esc}' -Type String -Force`);
      lines.push(`Set-ItemProperty -Path $p -Name 'DW${i}' -Value ${dw} -Type DWord -Force`);
    }

    const ps = process.env.SystemRoot
      ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : 'powershell.exe';

    execFile(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', lines.join('; ')],
      { windowsHide: true },
      (err) => {
        this.status.aida64 = err
          ? { enabled: true, ok: false, message: err.message.split('\n')[0] }
          : { enabled: true, ok: true, message: '已写入 AIDA64 ImportValues' };
      });
  }

  getStatus() { return this.status; }
}

module.exports = Integrations;
