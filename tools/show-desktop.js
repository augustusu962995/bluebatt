const { app } = require('electron');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const koffi = require('koffi');
  const u = koffi.load('user32.dll');
  const keybd_event = u.func('void keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr_t dwExtraInfo)');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const VK_LWIN = 0x5b, VK_D = 0x44;
  keybd_event(VK_LWIN, 0, 0, 0);
  await sleep(60);
  keybd_event(VK_D, 0, 0, 0);
  await sleep(60);
  keybd_event(VK_D, 0, 2, 0);
  keybd_event(VK_LWIN, 0, 2, 0);
  console.log('WIN_D_SENT');
  await sleep(1500);
  app.quit();
});
