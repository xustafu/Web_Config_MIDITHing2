/**
 * MIDI Thingy (RP2354) firmware update: FIRMWARE_UPLOAD_PLAN.md, section 8.
 * Same functions as teensyLoader.js, so the page can use either:
 *
 *   checkImage(buf)            UF2 check, before the module is touched (8.3)
 *   getModulePort()            the module's serial port (remembered, or the browser's chooser)
 *   rebootToBootloader(port)   1200 baud + DTR low: the module restarts in BOOTSEL (8.2)
 *   findBootloader(), waitForBootloader()  module in BOOTSEL, if Chrome remembers it
 *   connectBootloader()        WebUSB connection to the PICOBOOT interface (8.4)
 *   flash(dev, image, cb)      erase, write, verify; the first sector last (8.4)
 *   boot(dev)                  restart the module (8.4)
 *
 * PICOBOOT constants from the Pico SDK's boot/picoboot.h and picoboot_constants.h.
 * Protocol only, no DOM. Never name the chip in messages (plan, rule at the top); the
 * bootloader's own USB name ("RP2350 Boot") is the browser's, not ours.
 */

import { parseUf2, Uf2Error, FLASH_BASE, SECTOR_SIZE } from "./uf2.js";
import { UpdateError } from "./updateError.js";

export { UpdateError };
export const MODULE_NAME = "MIDI Thingy";
export const FILE_EXT = "uf2";
export const BOOTLOADER_LIST_NAME = "RP2350 Boot"; // how the browser's list shows it (8.1)
// After the restart the bootloader's USB drive appears and Windows may open a window for
// it, which takes the focus from Chrome and closes its device list at once (tested
// 2026-12-09). So the page asks for a click before opening the list.
export const ASK_BEFORE_BOOTLOADER_LIST = true;
export const WAIT_REMEMBERED_MS = 3000; // the bootloader takes a moment to appear

const RP_VID = 0x2e8a;
const PID_SERIAL = 0x1001;   // running firmware (boards/MidiThingyRP_2354.json)
const PID_BOOTSEL = 0x000f;  // bootloader in the chip's ROM

const PICOBOOT_MAGIC = 0x431fd10b;
const IF_RESET = 0x41;
const IF_CMD_STATUS = 0x42;
const PC_EXCLUSIVE_ACCESS = 0x01;
const PC_FLASH_ERASE = 0x03;
const PC_READ = 0x84;
const PC_WRITE = 0x05;
const PC_EXIT_XIP = 0x06;
const PC_REBOOT2 = 0x0a;
const REBOOT2_NORMAL = 0x0;
const REBOOT2_FLASH_UPDATE = 0x4; // param0 = start of the updated flash, as after a UF2 drop
const REBOOT_DELAY_MS = 100;      // the SDK warns against 0
const TRANSFER_TIMEOUT_MS = 10000;

const STATUS_NAMES = [
  "OK", "unknown command", "invalid command length", "invalid transfer length",
  "invalid address", "bad alignment", "interleaved write", "rebooting", "unknown error",
  "invalid state", "not permitted", "invalid argument", "buffer too small",
  "precondition not met", "modified data", "invalid data", "not found",
  "unsupported modification",
];

const _sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Check a firmware file for MIDI Thingy and prepare it for writing.
 * @param {ArrayBuffer|Uint8Array} buf the .uf2 file's contents
 * @throws {UpdateError} with a message for the user
 */
export function checkImage(buf) {
  if (typeof buf === "string") throw new UpdateError("This is not a MIDI Thingy firmware file (.uf2).");
  let img;
  try {
    img = parseUf2(buf);
  } catch (e) {
    if (e instanceof Uf2Error) throw new UpdateError("This is not a MIDI Thingy firmware file: " + e.message);
    throw e;
  }
  return {
    ...img,
    summary: `${(img.bytes / 1024).toFixed(1)} KB, ${img.sectors.length} sectors to write`,
  };
}

/** True when this browser has the APIs the update needs. */
export function isSupported() {
  return typeof navigator !== "undefined" && "serial" in navigator && "usb" in navigator;
}

/** The running module's serial port: remembered, or the browser's chooser (call from a click). */
export async function getModulePort() {
  const granted = (await navigator.serial.getPorts()).filter((p) => {
    const i = p.getInfo();
    return i.usbVendorId === RP_VID && i.usbProductId === PID_SERIAL;
  });
  if (granted.length === 1) return { port: granted[0], remembered: true };
  try {
    const port = await navigator.serial.requestPort({
      filters: [{ usbVendorId: RP_VID, usbProductId: PID_SERIAL }],
    });
    return { port, remembered: false };
  } catch (e) {
    if (e.name === "NotFoundError") throw new UpdateError("No module was selected.");
    throw new UpdateError("Could not open the module list: " + e.message,
      { needsClick: e.name === "SecurityError" || e.name === "NotAllowedError" });
  }
}

/**
 * Restart the running module in BOOTSEL: serial port at 1200 baud, then DTR low. The
 * USB library in the firmware calls reset_usb_boot() when it sees that (8.2).
 */
export async function rebootToBootloader(port) {
  try {
    await port.open({ baudRate: 1200 });
  } catch (e) {
    throw new UpdateError(
      "Could not open the module's serial port. Close any other program using it " +
      "(serial monitor, PlatformIO) and try again. (" + e.message + ")");
  }
  try {
    await port.setSignals({ dataTerminalReady: false });
  } catch (e) {
    // The module may already be restarting.
  }
  try {
    await port.close();
  } catch (e) {
    // already gone
  }
}

// --- PICOBOOT connection ---------------------------------------------------------------

async function _open(usb) {
  if (!usb.opened) await usb.open();
  if (!usb.configuration) await usb.selectConfiguration(1);
  let found = null;
  for (const intf of usb.configuration.interfaces) {
    const alt = intf.alternates[0];
    if (alt.interfaceClass !== 0xff || alt.endpoints.length !== 2) continue;
    const epIn = alt.endpoints.find((e) => e.direction === "in" && e.type === "bulk");
    const epOut = alt.endpoints.find((e) => e.direction === "out" && e.type === "bulk");
    if (epIn && epOut) found = { iface: intf.interfaceNumber, epIn: epIn.endpointNumber, epOut: epOut.endpointNumber };
  }
  if (!found) throw new UpdateError("The module in update mode has no update interface.");
  try {
    await usb.claimInterface(found.iface);
  } catch (e) {
    throw new UpdateError(
      "Could not use the module in update mode. Close any other program using it (picotool) " +
      "and try again. (" + e.message + ")");
  }
  const dev = { usb, ...found, token: 1, written: false };
  await _reset(dev);
  return dev;
}

function _isBootsel(d) {
  return d.vendorId === RP_VID && d.productId === PID_BOOTSEL;
}

/** Module in BOOTSEL that this site may already use, connected; null if none. */
export async function findBootloader() {
  const usb = (await navigator.usb.getDevices()).find(_isBootsel);
  return usb ? _open(usb) : null;
}

/** Wait for findBootloader() after a restart; null when none appeared. */
export async function waitForBootloader(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const dev = await findBootloader();
    if (dev) return dev;
    await _sleep(200);
  }
  return null;
}

/** Connect to the module in BOOTSEL: remembered, or the browser's chooser (call from a click). */
export async function connectBootloader() {
  const found = await findBootloader();
  if (found) return found;
  let usb;
  try {
    usb = await navigator.usb.requestDevice({ filters: [{ vendorId: RP_VID, productId: PID_BOOTSEL }] });
  } catch (e) {
    if (e.name === "NotFoundError") {
      throw new UpdateError(`No module in update mode was selected (browser: ${e.name}: ${e.message}).`);
    }
    throw new UpdateError(`Could not open the device chooser (browser: ${e.name}: ${e.message}).`,
      { needsClick: e.name === "SecurityError" || e.name === "NotAllowedError" });
  }
  return _open(usb);
}

/** The bootloader's USB serial number (expected to be the chip ID; to verify, plan 8.1). */
export function deviceSerial(dev) {
  return dev && dev.usb.serialNumber;
}

// --- PICOBOOT commands -----------------------------------------------------------------

function _ctl(dev, request) {
  return { requestType: "vendor", recipient: "interface", request, value: 0, index: dev.iface };
}

async function _reset(dev) {
  try {
    await dev.usb.controlTransferOut(_ctl(dev, IF_RESET));
  } catch (e) {
    // a stalled reset is cleared by the halts below
  }
  for (const [dir, ep] of [["in", dev.epIn], ["out", dev.epOut]]) {
    try {
      await dev.usb.clearHalt(dir, ep);
    } catch (e) {
      // not halted
    }
  }
}

async function _status(dev) {
  try {
    const r = await dev.usb.controlTransferIn(_ctl(dev, IF_CMD_STATUS), 16);
    const code = r.data.getUint32(4, true);
    return code === 0 ? "no details" : STATUS_NAMES[code] || `status ${code}`;
  } catch (e) {
    return "no status";
  }
}

function _timeout(promise, what) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, rej) => {
      timer = setTimeout(() => rej(new UpdateError(`${what}: no answer from the module`)), TRANSFER_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * One PICOBOOT command: 32-byte command, optional data phase, then the acknowledgement
 * (a zero-length packet in the opposite direction). On a stall, read the status, reset
 * the interface and throw.
 * @returns {Promise<DataView|undefined>} data read, for IN commands
 */
async function _cmd(dev, id, args, transferLength = 0, dataOut = null) {
  const name = `command 0x${id.toString(16)}`;
  const cmd = new Uint8Array(32);
  const dv = new DataView(cmd.buffer);
  dv.setUint32(0, PICOBOOT_MAGIC, true);
  dv.setUint32(4, dev.token++, true);
  cmd[8] = id;
  cmd[9] = args.length;
  dv.setUint32(12, transferLength, true);
  cmd.set(args, 16);

  const isIn = (id & 0x80) !== 0;
  const fail = async () => {
    const status = await _status(dev);
    await _reset(dev);
    throw new UpdateError(`The module refused ${name} (${status}).`);
  };

  let r = await _timeout(dev.usb.transferOut(dev.epOut, cmd), name);
  if (r.status !== "ok") return fail();
  let data;
  if (transferLength) {
    if (isIn) {
      r = await _timeout(dev.usb.transferIn(dev.epIn, transferLength), name);
      if (r.status !== "ok" || r.data.byteLength !== transferLength) return fail();
      data = r.data;
    } else {
      r = await _timeout(dev.usb.transferOut(dev.epOut, dataOut), name);
      if (r.status !== "ok") return fail();
    }
  }
  r = isIn
    ? await _timeout(dev.usb.transferOut(dev.epOut, new Uint8Array(0)), name)
    : await _timeout(dev.usb.transferIn(dev.epIn, 64), name);
  if (r.status !== "ok") return fail();
  return data;
}

function _range(addr, size) {
  const a = new Uint8Array(8);
  const dv = new DataView(a.buffer);
  dv.setUint32(0, addr, true);
  dv.setUint32(4, size, true);
  return a;
}

const _exclusive = (dev, on) => _cmd(dev, PC_EXCLUSIVE_ACCESS, new Uint8Array([on ? 1 : 0]));
const _erase = (dev, off) => _cmd(dev, PC_FLASH_ERASE, _range(FLASH_BASE + off, SECTOR_SIZE));
const _write = (dev, off, bytes) => _cmd(dev, PC_WRITE, _range(FLASH_BASE + off, bytes.length), bytes.length, bytes);
const _read = (dev, off, size) => _cmd(dev, PC_READ, _range(FLASH_BASE + off, size), size);

async function _verify(dev, image, off) {
  const got = await _read(dev, off, SECTOR_SIZE);
  for (let i = 0; i < SECTOR_SIZE; i++) {
    if (got.getUint8(i) !== image.data[off + i]) {
      throw new UpdateError(`Check after writing failed at 0x${(FLASH_BASE + off + i).toString(16)}.`);
    }
  }
}

/**
 * Write the image (8.4). The first sector is erased first and written last, so an
 * interrupted update leaves no bootable image and the module stays in update mode.
 * Everything else is verified before the first sector is written.
 * @param {(done: number, total: number) => void} [onProgress]
 */
export async function flash(dev, image, onProgress) {
  const rest = image.sectors.filter((s) => s !== 0);
  const total = rest.length * 2 + 2; // write + verify each, then the first sector
  let done = 0;
  const step = () => onProgress && onProgress(++done, total);
  const sector = (off) => image.data.subarray(off, off + SECTOR_SIZE);
  try {
    await _exclusive(dev, true);
    await _cmd(dev, PC_EXIT_XIP, new Uint8Array(0));
    await _erase(dev, 0);
    dev.written = true;
    for (const off of rest) {
      await _erase(dev, off);
      await _write(dev, off, sector(off));
      step();
    }
    for (const off of rest) {
      await _verify(dev, image, off);
      step();
    }
    await _write(dev, 0, sector(0));
    step();
    await _verify(dev, image, 0);
    step();
  } catch (e) {
    try {
      await _erase(dev, 0); // never leave a half-written image bootable
    } catch (e2) {
      // the module may be gone; it has no valid first sector unless the last write finished
    }
    const msg = e instanceof UpdateError ? e.message : e.message || String(e);
    throw new UpdateError(
      `Writing stopped (${msg}). The module stays in update mode: start the update again.`);
  }
  try {
    await _exclusive(dev, false); // the image is complete and verified: a failure here is harmless
  } catch (e) {
    // ignored
  }
}

/** Restart the module: after a write as after a UF2 drop, otherwise a normal boot. */
export async function boot(dev) {
  const args = new Uint8Array(16);
  const dv = new DataView(args.buffer);
  dv.setUint32(0, dev.written ? REBOOT2_FLASH_UPDATE : REBOOT2_NORMAL, true);
  dv.setUint32(4, REBOOT_DELAY_MS, true);
  dv.setUint32(8, dev.written ? FLASH_BASE : 0, true);
  try {
    await _cmd(dev, PC_REBOOT2, args);
  } catch (e) {
    // the module may restart before acknowledging
  }
  try {
    await dev.usb.close();
  } catch (e) {
    // already gone
  }
}
