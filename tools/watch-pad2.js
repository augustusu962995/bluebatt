const { app } = require('electron');
app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const koffi = require('koffi');
  const lib = koffi.load('xinput1_4.dll');
  const GAMEPAD = koffi.struct('XINPUT_GAMEPAD', {
    wButtons: 'uint16', bLeftTrigger: 'uint8', bRightTrigger: 'uint8',
    sThumbLX: 'int16', sThumbLY: 'int16', sThumbRX: 'int16', sThumbRY: 'int16',
  });
  const STATE = koffi.struct('XINPUT_STATE', { dwPacketNumber: 'uint32', Gamepad: GAMEPAD });
  const BAT = koffi.struct('XINPUT_BATTERY_INFORMATION', { BatteryType: 'uint8', BatteryLevel: 'uint8' });
  const GetState = lib.func('int XInputGetState(uint32, _Out_ XINPUT_STATE*)');
  const GetBat = lib.func('int XInputGetBatteryInformation(uint32, uint8, _Out_ XINPUT_BATTERY_INFORMATION*)');
  const TYPES = ['DISCONNECTED', 'WIRED', 'ALKALINE', 'NIMH'];
  const LEVELS = ['EMPTY', 'LOW', 'MEDIUM', 'FULL'];

  let prevPacket = -1;
  let prevBat = '';
  let active = false;
  const t0 = Date.now();
  console.log('WATCH_START');

  for (let i = 0; i < 90; i++) {
    const s = {};
    const rc = GetState(0, s);
    const b = {};
    try { GetBat(0, 0, b); } catch (e) {}
    const batStr = `${TYPES[b.BatteryType] || '?'}/${LEVELS[b.BatteryLevel] || '?'}`;
    if (s.dwPacketNumber !== prevPacket || batStr !== prevBat) {
      active = true;
      console.log(
        `[${((Date.now() - t0) / 1000).toFixed(0)}s] rc=${rc} packet=${s.dwPacketNumber} buttons=0x${(s.Gamepad.wButtons || 0).toString(16)} sticks=${s.Gamepad.sThumbLX},${s.Gamepad.sThumbLY} battery=${batStr}`
      );
      prevPacket = s.dwPacketNumber;
      prevBat = batStr;
    }
    await sleep(1000);
  }
  console.log('WATCH_END active=' + active);
  app.quit();
});
