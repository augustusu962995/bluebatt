const { app } = require('electron');
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const HID = require('node-hid');
  const all = HID.devices();
  console.log('TOTAL', all.length);
  for (const d of all) {
    console.log(
      d.vendorId.toString(16).padStart(4, '0') + ':' + d.productId.toString(16).padStart(4, '0'),
      'up=' + d.usagePage, 'u=' + d.usage, 'iface=' + d.interface,
      '|', (d.product || '').slice(0, 30)
    );
  }
  app.quit();
});
