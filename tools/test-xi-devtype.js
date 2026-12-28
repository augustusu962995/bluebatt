const { app } = require('electron');
app.disableHardwareAcceleration();
app.whenReady().then(() => {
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
  const Cap = lib.func('int XInputGetCapabilities(uint32, uint32, _Out_ void*)');

  // 结构体：XINPUT_CAPABILITIES { Type, SubType, Flags, Gamepad, Vibration }
  const s = {};
  console.log('state0', GetState(0, s), 'packet', s.dwPacketNumber);
  for (const dt of [0, 1]) {
    const b = {};
    const rc = GetBat(0, dt, b);
    console.log(`devType=${dt} rc=${rc} type=${b.BatteryType} level=${b.BatteryLevel}`);
  }
  // capabilities 看 subtype
  const cap = Buffer.alloc(64);
  const rcCap = Cap(0, 1, cap);
  console.log('caps rc', rcCap, 'type', cap[0], 'subtype', cap[1], 'flags', cap[2]);
  app.quit();
});
