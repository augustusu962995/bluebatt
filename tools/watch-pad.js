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
  let prev = -1;
  for (let i = 0; i < 12; i++) {
    const s = {};
    const rc = GetState(0, s);
    const b = {};
    const rc2 = GetBat(0, 0, b);
    const changed = s.dwPacketNumber !== prev;
    console.log(
      `t=${i}s rc=${rc} packet=${s.dwPacketNumber}${changed ? ' *' : ''} buttons=0x${(s.Gamepad.wButtons || 0).toString(16)} bat_rc=${rc2} ${TYPES[b.BatteryType]}/${LEVELS[b.BatteryLevel]}`
    );
    prev = s.dwPacketNumber;
    await sleep(1000);
  }
  app.quit();
});
