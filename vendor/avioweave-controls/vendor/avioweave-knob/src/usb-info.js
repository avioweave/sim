// usb-info.js - describe a WebUSB device from the descriptors the browser already has, WITHOUT opening it.
//
// Why this exists: public sources (see README) say the knob this library was written for is not a HID device at
// all but a "vendor specific" USB device with two bulk endpoints. If so, WebHID's chooser will never list it. The
// demo's "Is it a plain USB device?" button lets the owner check in one click: navigator.usb.requestDevice() shows
// every USB device, and the browser already knows each one's descriptors (vendor/product, class, interfaces,
// endpoints) before anything is opened. This function only formats those; it never calls open(), claims an
// interface or transfers a byte.
const hex = (n, w = 4) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(w, '0');

const CLASS_NAMES = { 0x00: 'per interface', 0x02: 'communications (CDC)', 0x03: 'HID', 0x08: 'mass storage', 0x09: 'hub', 0x0a: 'CDC data', 0xef: 'miscellaneous', 0xff: 'vendor specific' };
const className = (c) => `${hex(c, 2)} ${CLASS_NAMES[c] || ''}`.trim();

/** Text description of a USBDevice (or anything shaped like one). */
export function describeUsbDevice(d) {
  if (!d) return 'No USB device picked.';
  const v = (a, b, c) => `${a ?? '?'}.${b ?? '?'}.${c ?? '?'}`;
  const lines = [
    `${d.productName || 'USB device'}  vendor ${hex(d.vendorId)} product ${hex(d.productId)}`,
    `maker "${d.manufacturerName || ''}", serial "${d.serialNumber || ''}"`,
    `device class ${className(d.deviceClass)}, subclass ${hex(d.deviceSubclass, 2)}, protocol ${hex(d.deviceProtocol, 2)}`,
    `USB ${v(d.usbVersionMajor, d.usbVersionMinor, d.usbVersionSubminor)}, device version ${v(d.deviceVersionMajor, d.deviceVersionMinor, d.deviceVersionSubminor)}`,
  ];
  for (const cfg of d.configurations || []) {
    lines.push(`configuration ${cfg.configurationValue}${cfg.configurationName ? ` "${cfg.configurationName}"` : ''}`);
    for (const intf of cfg.interfaces || []) {
      for (const alt of intf.alternates || []) {
        lines.push(`  interface ${intf.interfaceNumber} alt ${alt.alternateSetting}: class ${className(alt.interfaceClass)}, subclass ${hex(alt.interfaceSubclass, 2)}, protocol ${hex(alt.interfaceProtocol, 2)}${alt.interfaceName ? ` "${alt.interfaceName}"` : ''}`);
        for (const ep of alt.endpoints || []) {
          lines.push(`    endpoint ${ep.endpointNumber} ${ep.direction} ${ep.type}, ${ep.packetSize} bytes per packet`);
        }
      }
    }
  }
  const hid = (d.configurations || []).some((c) => (c.interfaces || []).some((i) => (i.alternates || []).some((a) => a.interfaceClass === 0x03)));
  lines.push(hid
    ? 'It has a HID interface: Chrome normally hides HID interfaces from WebUSB, so use Connect (WebHID) instead.'
    : 'No HID interface: WebHID cannot read this device, and the Gamepad API will not see it either.');
  return lines.join('\n');
}
