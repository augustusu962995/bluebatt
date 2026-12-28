const { app } = require('electron');
app.disableHardwareAcceleration();

app.whenReady().then(() => {
  const koffi = require('koffi');
  let xi;
  for (const dll of ['xinput1_4.dll', 'xinput1_3.dll', 'xinput9_1_0.dll']) {
    try {
      xi = koffi.load(dll);
      console.log('loaded', dll);
      break;
    } catch (e) {
      console.log('miss', dll);
    }
  }
  if (!xi) {
    console.log('NO_XINPUT');
    app.quit();
    return;
  }

  const GAMEPAD = koffi.struct('XINPUT_GAMEPAD', {
    wButtons: 'uint16',
    bLeftTrigger: 'uint8',
    bRightTrigger: 'uint8',
    sThumbLX: 'int16',
    sThumbLY: 'int16',
    sThumbRX: 'int16',
    sThumbRY: 'int16',
  });
  const STATE = koffi.struct('XINPUT_STATE', { dwPacketNumber: 'uint32', Gamepad: GAMEPAD });
  const BAT = koffi.struct('XINPUT_BATTERY_INFORMATION', {
    BatteryType: 'uint8',
    BatteryLevel: 'uint8',
  });

  const GetState = xi.func('int XInputGetState(uint32, _Out_ XINPUT_STATE*)');
  const GetBat = xi.func('int XInputGetBatteryInformation(uint32, uint8, _Out_ XINPUT_BATTERY_INFORMATION*)');

  const TYPES = ['DISCONNECTED', 'WIRED', 'ALKALINE', 'NIMH'];
  const LEVELS = ['EMPTY', 'LOW', 'MEDIUM', 'FULL'];

  for (let i = 0; i < 4; i++) {
    const s = {};
    let rc = -1;
    try {
      rc = GetState(i, s);
    } catch (e) {
      console.log(i, 'STATE_ERR', e.message.slice(0, 60));
    }
    const b = {};
    let rc2 = -1;
    try {
      rc2 = GetBat(i, 0, b);
    } catch (e) {
      console.log(i, 'BAT_ERR', e.message.slice(0, 60));
    }
    console.log(
      `slot ${i}: state=${rc} battery=${rc2} type=${TYPES[b.BatteryType] || b.BatteryType} level=${LEVELS[b.BatteryLevel] || b.BatteryLevel}`
    );
  }

  app.quit();
});
